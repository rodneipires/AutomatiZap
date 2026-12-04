// ============================================================
// Shared "how many contacts does this audience reach" estimator.
//
// Used by both the audience-selection step (step2-select-audience.tsx)
// and the review-and-send step (step4-schedule-send.tsx). Before this
// was extracted, each step had its OWN copy of this logic and they'd
// drifted apart — step4's copy never excluded contacts who opted out
// of marketing (`contacts.marketing_opted_out`) or excluded tags,
// so it could show a reach > 0 for an audience that
// `useBroadcastSending`'s `resolveAudience` (the function that
// actually resolves who gets sent to) would resolve to zero, letting
// a send proceed only to fail with "no contacts found".
//
// This is intentionally a lighter-weight COUNT, not a full row fetch
// like `resolveAudience` does — for `type: 'all'` it uses
// `count: 'exact', head: true` rather than fetching every contact
// just to read `.length`. `type: 'csv'` never mutates anything here
// (unlike `resolveAudience`, which upserts new contacts from the CSV
// at actual send time) — it only reads existing contacts by phone to
// see which CSV rows already match an opted-out contact.
// ============================================================

import type { createClient } from '@/lib/supabase/client';
import type { AudienceConfig } from '@/hooks/use-broadcast-sending';

type SupabaseClient = ReturnType<typeof createClient>;

/** `null` means the audience isn't fully configured yet (e.g. a custom-field filter with no value set) — callers should show nothing rather than a misleading 0. */
export async function estimateAudienceReach(
  supabase: SupabaseClient,
  audience: AudienceConfig,
): Promise<number | null> {
  // CSV rows are provided directly, not queried — but still need the
  // same opt-out check as every other audience type: a CSV row whose
  // phone already matches an existing opted-out contact must not
  // count. This is a read-only lookup — never creates anything (that
  // upsert only happens at actual send time).
  if (audience.type === 'csv') {
    const rows = audience.csvContacts ?? [];
    if (rows.length === 0) return null;

    const phones = rows.map((r) => r.phone).filter(Boolean);
    const { data: matched } = await supabase
      .from('contacts')
      .select('phone, marketing_opted_out')
      .in('phone', phones);
    const optedOutPhones = new Set(
      (matched ?? []).filter((c) => c.marketing_opted_out).map((c) => c.phone),
    );
    return rows.filter((r) => !optedOutPhones.has(r.phone)).length;
  }

  // Base query — the superset before opt-out/exclude are subtracted.
  let baseIds: Set<string> | null = null; // null means "all contacts"

  if (audience.type === 'all') {
    // Handled below — full-table count adjusted by excludes.
  } else if (audience.type === 'tags' && audience.tagIds && audience.tagIds.length > 0) {
    const { data } = await supabase
      .from('contact_tags')
      .select('contact_id')
      .in('tag_id', audience.tagIds);
    baseIds = new Set((data ?? []).map((r) => r.contact_id));
  } else if (
    audience.type === 'custom_field' &&
    audience.customField?.fieldId &&
    audience.customField.value
  ) {
    const { fieldId, operator, value } = audience.customField;
    let q = supabase
      .from('contact_custom_values')
      .select('contact_id')
      .eq('custom_field_id', fieldId);
    if (operator === 'is') q = q.eq('value', value);
    else if (operator === 'is_not') q = q.neq('value', value);
    else q = q.ilike('value', `%${value}%`);
    const { data } = await q;
    baseIds = new Set((data ?? []).map((r) => r.contact_id));
  } else {
    // Partially-configured audience (e.g. 'tags' with no tagIds yet,
    // or 'custom_field' with no value yet) — wait for the user to finish.
    return null;
  }

  // Exclude tags — applies to every contact-derived audience type above.
  let excludeSet: Set<string> | null = null;
  if (audience.excludeTagIds && audience.excludeTagIds.length > 0) {
    const { data: excludeRows } = await supabase
      .from('contact_tags')
      .select('contact_id')
      .in('tag_id', audience.excludeTagIds);
    excludeSet = new Set((excludeRows ?? []).map((r) => r.contact_id));
  }

  // Marketing opt-outs are excluded the same way the real send does
  // (useBroadcastSending's resolveAudience) — merged into the same
  // set so the preview count matches what will actually be sent.
  const { data: optedOutRows } = await supabase
    .from('contacts')
    .select('id')
    .eq('marketing_opted_out', true);
  if (optedOutRows && optedOutRows.length > 0) {
    excludeSet = excludeSet ?? new Set();
    for (const row of optedOutRows) excludeSet.add(row.id);
  }

  if (baseIds) {
    const effective = [...baseIds].filter((id) => !excludeSet?.has(id));
    return effective.length;
  }

  // "All" — fetch the total, then subtract the exclude set if any.
  const { count } = await supabase.from('contacts').select('*', { count: 'exact', head: true });
  const total = count ?? 0;
  return excludeSet ? Math.max(0, total - excludeSet.size) : total;
}
