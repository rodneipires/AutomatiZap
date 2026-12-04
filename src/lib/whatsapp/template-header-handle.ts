import { uploadResumableMedia } from '@/lib/whatsapp/meta-api'
import type { TemplatePayload } from '@/lib/whatsapp/template-validators'

/**
 * Meta requires an `example.header_handle` (from the Resumable Upload
 * API) to create/edit a template with a media header — a plain public
 * URL is not accepted at creation time, for IMAGE, VIDEO, or DOCUMENT
 * alike. This helper turns the template's `header_media_url` (whether
 * the user uploaded a file or pasted a link) into a handle and writes
 * it onto the payload, so both the upload path and the legacy URL path
 * actually succeed.
 *
 * No-op unless the header is a media type that has a URL but no handle
 * yet.
 */

type MediaHeaderType = 'image' | 'video' | 'document'

const MEDIA_HEADER_SPECS: Record<
  MediaHeaderType,
  { maxBytes: number; extensionByType: Record<string, string>; label: string }
> = {
  image: {
    maxBytes: 5 * 1024 * 1024,
    extensionByType: { 'image/jpeg': 'jpg', 'image/png': 'png' },
    label: 'JPEG or PNG',
  },
  video: {
    maxBytes: 16 * 1024 * 1024,
    extensionByType: { 'video/mp4': 'mp4' },
    label: 'MP4',
  },
  document: {
    maxBytes: 16 * 1024 * 1024,
    extensionByType: { 'application/pdf': 'pdf' },
    label: 'PDF',
  },
}

function isMediaHeaderType(value: string | undefined): value is MediaHeaderType {
  return value === 'image' || value === 'video' || value === 'document'
}

export async function ensureMediaHeaderHandle(
  payload: TemplatePayload,
  accessToken: string,
): Promise<void> {
  if (!isMediaHeaderType(payload.header_type)) return
  if (payload.header_handle) return // already have one
  if (!payload.header_media_url) return // validator already requires url-or-handle

  const kind = payload.header_type
  const spec = MEDIA_HEADER_SPECS[kind]

  const appId = process.env.META_APP_ID
  if (!appId) {
    throw new Error(
      'Media-header templates need META_APP_ID set (used for Meta’s Resumable Upload). Add it to your environment, or remove the header.',
    )
  }

  // Fetch the sample media bytes (works for our uploaded chat-media URL
  // and for a manually-pasted public link).
  let res: Response
  try {
    res = await fetch(payload.header_media_url)
  } catch {
    throw new Error('Could not fetch the header media URL. Make sure it is publicly reachable.')
  }
  if (!res.ok) {
    throw new Error(`Header media URL returned ${res.status}. It must be publicly reachable.`)
  }

  const allowedTypes = Object.keys(spec.extensionByType)
  const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (contentType && !allowedTypes.includes(contentType)) {
    throw new Error(`Header ${kind} must be ${spec.label} (got ${contentType}).`)
  }

  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.byteLength === 0) {
    throw new Error(`Header ${kind} is empty.`)
  }
  if (bytes.byteLength > spec.maxBytes) {
    throw new Error(
      `Header ${kind} is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB — the limit is ${(spec.maxBytes / 1024 / 1024).toFixed(0)} MB.`,
    )
  }

  const mimeType = allowedTypes.includes(contentType) ? contentType : allowedTypes[0]
  const fileName = `header.${spec.extensionByType[mimeType]}`

  const { handle } = await uploadResumableMedia({
    appId,
    accessToken,
    fileName,
    mimeType,
    bytes,
  })
  payload.header_handle = handle
}
