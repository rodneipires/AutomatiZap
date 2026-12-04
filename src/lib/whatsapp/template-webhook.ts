/**
 * Handlers for Meta's template-lifecycle webhook events.
 *
 * Meta delivers three template-related webhook fields, each with a
 * different `value` shape:
 *
 *   - message_template_status_update      — APPROVED / REJECTED / PAUSED / etc.
 *   - message_template_quality_update     — GREEN / YELLOW / RED quality score
 *   - message_template_components_update  — Meta auto-modified the template
 *
 * The route handler at /api/whatsapp/webhook receives every change and
 * delegates here when `change.field` starts with `message_template_`.
 *
 * ─── Setup requirement (out-of-band) ──────────────────────────────
 * These fields are NOT subscribed to by default. In Meta App Dashboard
 * → WhatsApp → Configuration → Webhooks, you must explicitly toggle
 * each of the three fields above. There is no API to do this for
 * Cloud API apps — it's a one-time manual step per app. Until that's
 * done, status updates only land via the manual "Sync from Meta"
 * button (the legacy fallback, intentionally preserved).
 *
 * ─── Multi-tenant note ────────────────────────────────────────────
 * `meta_template_id` is globally unique per WABA — the lookup doesn't
 * filter by user_id. If two crmrod tenants somehow ended up with the
 * same id (impossible in practice, but a theoretical race during
 * cross-tenant moves), the handler updates both rows and logs a
 * warning so operators can investigate.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeStatus } from './template-status-normalize';
import { decrypt } from './encryption';
import {
  META_API_BASE,
  META_TEMPLATE_FIELDS,
  metaErrorMessage,
  metaTemplateToFields,
  type MetaTemplate,
} from './template-from-meta';

/** Injectable for tests: the network call and the token decryption. */
export interface TemplateWebhookDeps {
  fetch: typeof fetch;
  decrypt: (ciphertext: string) => string;
}

const defaultDeps: TemplateWebhookDeps = {
  fetch: (...args) => fetch(...args),
  decrypt,
};

const TEMPLATE_WEBHOOK_FIELDS = new Set([
  'message_template_status_update',
  'message_template_quality_update',
  'message_template_components_update',
]);

export function isTemplateWebhookField(field: string): boolean {
  return TEMPLATE_WEBHOOK_FIELDS.has(field);
}

interface TemplateStatusUpdateValue {
  event?: string;
  message_template_id?: string | number;
  message_template_name?: string;
  message_template_language?: string;
  reason?: string;
}

interface TemplateQualityUpdateValue {
  message_template_id?: string | number;
  message_template_name?: string;
  message_template_language?: string;
  previous_quality_score?: string;
  new_quality_score?: string;
}

interface TemplateComponentsUpdateValue {
  message_template_id?: string | number;
  message_template_name?: string;
  message_template_language?: string;
}

export interface TemplateWebhookChange {
  field: string;
  value: unknown;
}

/**
 * Dispatch a single change record to the matching handler. Returns
 * silently on unrecognised fields — the caller already pre-filtered
 * via isTemplateWebhookField, but treat unknown values as no-ops
 * defensively in case Meta adds new template fields later.
 */
export async function handleTemplateWebhookChange(
  change: TemplateWebhookChange,
  // SupabaseClient typed loosely — the webhook route lazy-initialises
  // the admin client and exposes it as `any`. Type as the generic
  // SupabaseClient here so this module is testable in isolation.
  supabase: SupabaseClient,
  deps: TemplateWebhookDeps = defaultDeps
): Promise<void> {
  switch (change.field) {
    case 'message_template_status_update':
      await handleStatusUpdate(
        change.value as TemplateStatusUpdateValue,
        supabase
      );
      return;
    case 'message_template_quality_update':
      await handleQualityUpdate(
        change.value as TemplateQualityUpdateValue,
        supabase
      );
      return;
    case 'message_template_components_update':
      await handleComponentsUpdate(
        change.value as TemplateComponentsUpdateValue,
        supabase,
        deps
      );
      return;
  }
}

async function handleStatusUpdate(
  value: TemplateStatusUpdateValue,
  supabase: SupabaseClient
): Promise<void> {
  const metaTemplateId =
    value.message_template_id !== undefined
      ? String(value.message_template_id)
      : null;
  if (!metaTemplateId || !value.event) {
    console.warn(
      '[template-webhook] status update missing message_template_id or event:',
      value
    );
    return;
  }

  // TEMPORARY diagnostic — confirming the exact `event` value Meta sends
  // for a template's final deletion (past the PENDING_DELETION grace
  // period), since it isn't in normalizeStatus's ALLOWED list yet and we
  // want the real payload instead of guessing. Remove once confirmed.
  console.warn(
    `[template-webhook] status update event="${value.event}" for meta_template_id=${metaTemplateId} (${value.message_template_name ?? '?'})`,
    JSON.stringify(value)
  );

  const status = normalizeStatus(value.event);

  // Persist the rejection reason on REJECTED — that's the only event
  // where Meta sends a human-readable explanation. Clear it on any
  // other status flip so the UI doesn't show a stale REJECTED banner
  // after Meta re-approves a resubmitted template.
  const update: Record<string, unknown> = {
    status,
    rejection_reason:
      status === 'REJECTED' ? (value.reason ?? 'Rejected by Meta') : null,
    submission_error: null,
  };

  const { data, error } = await supabase
    .from('message_templates')
    .update(update)
    .eq('meta_template_id', metaTemplateId)
    .select('id');

  if (error) {
    console.error(
      '[template-webhook] status update failed for meta_template_id',
      metaTemplateId,
      error.message
    );
    return;
  }
  if (!data || data.length === 0) {
    console.warn(
      '[template-webhook] status update received for unknown template:',
      metaTemplateId,
      value.message_template_name
    );
    return;
  }
  if (data.length > 1) {
    console.warn(
      `[template-webhook] status update matched ${data.length} rows for meta_template_id ${metaTemplateId} — investigate.`
    );
  }
}

async function handleQualityUpdate(
  value: TemplateQualityUpdateValue,
  supabase: SupabaseClient
): Promise<void> {
  const metaTemplateId =
    value.message_template_id !== undefined
      ? String(value.message_template_id)
      : null;
  if (!metaTemplateId) {
    console.warn(
      '[template-webhook] quality update missing message_template_id:',
      value
    );
    return;
  }

  const raw = value.new_quality_score;
  const score =
    raw && ['GREEN', 'YELLOW', 'RED'].includes(raw.toUpperCase())
      ? (raw.toUpperCase() as 'GREEN' | 'YELLOW' | 'RED')
      : null;

  const { error } = await supabase
    .from('message_templates')
    .update({ quality_score: score })
    .eq('meta_template_id', metaTemplateId);

  if (error) {
    console.error(
      '[template-webhook] quality update failed for meta_template_id',
      metaTemplateId,
      error.message
    );
  }
}

/**
 * Meta changed a template's content (e.g. reworded it or moved it to
 * another category after review). What customers receive is Meta's new
 * version, so we pull it right away and overwrite the local copy, the
 * same way "Sync from Meta" does, instead of showing stale content.
 * Failures are logged; the manual sync button still works as a fallback.
 */
async function handleComponentsUpdate(
  value: TemplateComponentsUpdateValue,
  supabase: SupabaseClient,
  deps: TemplateWebhookDeps
): Promise<void> {
  const metaTemplateId =
    value.message_template_id !== undefined
      ? String(value.message_template_id)
      : null;
  if (!metaTemplateId) {
    console.warn(
      '[template-webhook] components update missing message_template_id:',
      value
    );
    return;
  }

  // The same Meta template can only belong to the account that owns its
  // WABA, but read every match defensively.
  const { data: rows, error: lookupErr } = await supabase
    .from('message_templates')
    .select('id, account_id')
    .eq('meta_template_id', metaTemplateId);
  if (lookupErr) {
    console.error(
      '[template-webhook] components update lookup failed:',
      lookupErr.message
    );
    return;
  }
  if (!rows || rows.length === 0) {
    console.info(
      '[template-webhook] components update for a template not in the catalog:',
      metaTemplateId,
      value.message_template_name
    );
    return;
  }

  for (const row of rows as { id: string; account_id: string }[]) {
    const { data: config } = await supabase
      .from('whatsapp_config')
      .select('access_token')
      .eq('account_id', row.account_id)
      .maybeSingle();
    if (!config?.access_token) {
      console.warn(
        '[template-webhook] no WhatsApp config to refresh template',
        metaTemplateId
      );
      continue;
    }

    let template: MetaTemplate;
    try {
      const res = await deps.fetch(
        `${META_API_BASE}/${metaTemplateId}?fields=${META_TEMPLATE_FIELDS}`,
        {
          headers: {
            Authorization: `Bearer ${deps.decrypt(config.access_token)}`,
          },
        }
      );
      if (!res.ok) {
        console.error(
          '[template-webhook] could not fetch updated template',
          metaTemplateId,
          await metaErrorMessage(res)
        );
        continue;
      }
      template = (await res.json()) as MetaTemplate;
    } catch (err) {
      console.error(
        '[template-webhook] fetching updated template failed:',
        err instanceof Error ? err.message : err
      );
      continue;
    }

    const { error: updErr } = await supabase
      .from('message_templates')
      .update(metaTemplateToFields(template))
      .eq('id', row.id);
    if (updErr) {
      console.error(
        '[template-webhook] saving updated template failed:',
        updErr.message
      );
    }
  }
}
