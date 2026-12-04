import type {
  AutomationStepConfig,
  AutomationStepType,
  AutomationTriggerConfig,
  AutomationTriggerType,
} from '@/types'
import type { Locale } from '../../i18n/config'

export type TemplateSlug =
  | 'welcome_message'
  | 'out_of_office'
  | 'lead_qualifier'
  | 'follow_up_reminder'

export interface TemplateStepSeed {
  step_type: AutomationStepType
  step_config: AutomationStepConfig
  branch?: 'yes' | 'no' | null
  /** Index (within this seed list) of the Condition parent, if nested. */
  parent_index?: number | null
}

export interface AutomationTemplateDefinition {
  slug: TemplateSlug
  name: string
  description: string
  trigger_type: AutomationTriggerType
  trigger_config: AutomationTriggerConfig
  steps: TemplateStepSeed[]
}

// Text (name, description, message bodies) comes from the
// `Automations.templates` namespace in `messages/{locale}.json` — the
// created automation's content should read in the account's chosen
// language, not always English. `trigger_config.keywords` for
// lead_qualifier is customer-facing text too (it's matched against a
// real incoming message in `triggerMatches`, engine.ts) — NOT a
// structural id, so it's translated per locale same as the message
// bodies. Only `step_type`/`trigger_type`/config keys (e.g. `mode`,
// `amount`, `unit`) stay language-neutral, in code.
interface WelcomeMessageStrings {
  name: string
  description: string
  greetingText: string
}

interface OutOfOfficeStrings {
  name: string
  description: string
  replyText: string
}

interface LeadQualifierStrings {
  name: string
  description: string
  triggerKeywords: string[]
  askText: string
}

interface FollowUpReminderStrings {
  name: string
  description: string
  nudgeText: string
}

interface AutomationTemplateMessages {
  welcomeMessage: WelcomeMessageStrings
  outOfOffice: OutOfOfficeStrings
  leadQualifier: LeadQualifierStrings
  followUpReminder: FollowUpReminderStrings
}

function buildWelcomeMessage(s: WelcomeMessageStrings): AutomationTemplateDefinition {
  return {
    slug: 'welcome_message',
    name: s.name,
    description: s.description,
    // first_inbound_message (added in PR #33) catches both brand-new
    // contacts AND manually-added/imported contacts on their first-ever
    // reply, which is what a user setting up a "welcome" automation
    // almost always wants. new_contact_created would miss the
    // manually-imported case.
    trigger_type: 'first_inbound_message',
    trigger_config: {},
    steps: [
      {
        step_type: 'send_message',
        step_config: { text: s.greetingText },
      },
      {
        step_type: 'add_tag',
        step_config: { tag_id: '' },
      },
    ],
  }
}

function buildOutOfOffice(s: OutOfOfficeStrings): AutomationTemplateDefinition {
  return {
    slug: 'out_of_office',
    name: s.name,
    description: s.description,
    trigger_type: 'new_message_received',
    trigger_config: {},
    steps: [
      {
        step_type: 'condition',
        step_config: {
          subject: 'time_of_day',
          operand: '18:00-09:00',
        },
      },
      {
        step_type: 'send_message',
        step_config: { text: s.replyText },
        parent_index: 0,
        branch: 'yes',
      },
    ],
  }
}

function buildLeadQualifier(s: LeadQualifierStrings): AutomationTemplateDefinition {
  return {
    slug: 'lead_qualifier',
    name: s.name,
    description: s.description,
    trigger_type: 'keyword_match',
    trigger_config: {
      keywords: s.triggerKeywords,
      match_type: 'contains',
    },
    steps: [
      {
        step_type: 'send_message',
        step_config: { text: s.askText },
      },
      {
        step_type: 'wait',
        step_config: { amount: 10, unit: 'minutes' },
      },
      {
        step_type: 'assign_conversation',
        step_config: { mode: 'round_robin' },
      },
    ],
  }
}

function buildFollowUpReminder(s: FollowUpReminderStrings): AutomationTemplateDefinition {
  return {
    slug: 'follow_up_reminder',
    name: s.name,
    description: s.description,
    trigger_type: 'new_message_received',
    trigger_config: {},
    steps: [
      {
        step_type: 'wait',
        step_config: { amount: 1, unit: 'days' },
      },
      {
        step_type: 'send_message',
        step_config: { text: s.nudgeText },
      },
    ],
  }
}

async function loadAutomationTemplateMessages(
  locale: Locale,
): Promise<AutomationTemplateMessages> {
  let messages
  try {
    messages = (await import(`../../../messages/${locale}.json`)).default
  } catch {
    messages = (await import(`../../../messages/en.json`)).default
  }
  return messages.Automations.templates as AutomationTemplateMessages
}

async function buildTemplates(
  locale: Locale,
): Promise<Record<TemplateSlug, AutomationTemplateDefinition>> {
  const s = await loadAutomationTemplateMessages(locale)
  return {
    welcome_message: buildWelcomeMessage(s.welcomeMessage),
    out_of_office: buildOutOfOffice(s.outOfOffice),
    lead_qualifier: buildLeadQualifier(s.leadQualifier),
    follow_up_reminder: buildFollowUpReminder(s.followUpReminder),
  }
}

export async function getAutomationTemplate(
  slug: string,
  locale: Locale,
): Promise<AutomationTemplateDefinition | null> {
  const templates = await buildTemplates(locale)
  return templates[slug as TemplateSlug] ?? null
}

export async function listAutomationTemplates(
  locale: Locale,
): Promise<AutomationTemplateDefinition[]> {
  return Object.values(await buildTemplates(locale))
}
