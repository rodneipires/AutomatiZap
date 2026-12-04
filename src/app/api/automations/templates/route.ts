import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { listAutomationTemplates } from '@/lib/automations/templates'
import { getServerLocale } from '@/i18n/server-locale'

/**
 * GET /api/automations/templates
 *
 * Shallow template gallery (slug + name + description) for the
 * "Quick-start templates" cards on the automations list page — the
 * icon is a client-side lookup keyed by slug, and the full step tree
 * is only fetched on demand via GET /api/automations/templates/[slug]
 * once the user actually picks a card. Mirrors the analogous split in
 * /api/flows/templates.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const templates = (await listAutomationTemplates(await getServerLocale())).map(
    (t) => ({
      slug: t.slug,
      name: t.name,
      description: t.description,
    }),
  )
  return NextResponse.json({ templates })
}
