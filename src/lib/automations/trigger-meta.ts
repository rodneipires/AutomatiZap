import type { useTranslations } from 'next-intl'
import type { AutomationTriggerType } from '@/types'

export interface TriggerMeta {
  /** Tailwind classes for the Badge pill on the list row. */
  pillClass: string
}

// The pill's visible text comes from the caller via
// `t(\`triggers.${type}.label\`)` against `Automations.builder` (the
// same translated label set the builder's own trigger picker uses) —
// this map only carries the per-type color, which isn't translatable.
export const TRIGGER_META: Record<AutomationTriggerType, TriggerMeta> = {
  new_message_received: {
    pillClass: 'border-blue-500/30 bg-blue-500/10 text-blue-300',
  },
  first_inbound_message: {
    pillClass: 'border-teal-500/30 bg-teal-500/10 text-teal-300',
  },
  keyword_match: {
    pillClass: 'border-purple-500/30 bg-purple-500/10 text-purple-300',
  },
  new_contact_created: {
    pillClass: 'border-primary/30 bg-primary/10 text-primary',
  },
  conversation_assigned: {
    pillClass: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
  },
  tag_added: {
    pillClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  },
  time_based: {
    pillClass: 'border-slate-500/30 bg-slate-500/10 text-muted-foreground',
  },
  interactive_reply: {
    pillClass: 'border-pink-500/30 bg-pink-500/10 text-pink-300',
  },
}

export function triggerMeta(t: AutomationTriggerType | string): TriggerMeta {
  return (
    TRIGGER_META[t as AutomationTriggerType] ?? {
      pillClass: 'border-slate-500/30 bg-slate-500/10 text-muted-foreground',
    }
  )
}

/**
 * Relative "last run" wording, translated. Callers pass whichever
 * `useTranslations` instance already has the `relative*` keys —
 * `Automations.list` and `Automations.logs` each carry their own copy
 * (small, self-contained set, same convention as this codebase's other
 * per-page string namespaces).
 */
export function formatRelative(
  iso: string | null | undefined,
  t: ReturnType<typeof useTranslations>,
): string {
  if (!iso) return t('relativeNever')
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return t('relativeNever')
  const diffSec = Math.round((Date.now() - then) / 1000)
  if (diffSec < 60) return t('relativeJustNow')
  if (diffSec < 3600) return t('relativeMinutes', { count: Math.floor(diffSec / 60) })
  if (diffSec < 86400) return t('relativeHours', { count: Math.floor(diffSec / 3600) })
  if (diffSec < 2_592_000) return t('relativeDays', { count: Math.floor(diffSec / 86400) })
  return new Date(iso).toLocaleDateString()
}
