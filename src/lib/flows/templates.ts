/**
 * Starter flow templates.
 *
 * Three pre-canned flows users can clone with one click instead of
 * building from scratch. Each template is a plain JS object describing
 * the same shape `/api/flows` PUT accepts — name, trigger config,
 * entry_node_id, fallback_policy, nodes[] — keyed by a stable
 * `slug`.
 *
 * The clone path (`/api/flows` POST with `template_slug`) creates a
 * NEW flow_row + flow_nodes rows for the user. `node_key`s are kept
 * verbatim (they're stable strings, not UUIDs, so cloning never
 * needs to rewrite edge references).
 *
 * Choosing a single static module over a DB-backed gallery for v1
 * because: (a) the set is small and changes with code releases, not
 * data; (b) keeps templates portable across self-hosted instances
 * without migrations; (c) editing in source is the lowest-friction
 * way to add the next template.
 *
 * Text (name, description, every message/button/prompt/handoff note)
 * comes from the `Flows.templates` namespace in `messages/{locale}.json`
 * — the cloned flow's content should read in the account's chosen
 * language, not always English. Only structural bits (node graph
 * shape, trigger keywords, reply_id/var_key identifiers) stay in code,
 * language-neutral. Built dynamically per `Locale` rather than through
 * next-intl's React-bound `useTranslations`, since this runs in plain
 * Route Handlers, not components — and a straight object lookup also
 * sidesteps ICU parsing, so the flow engine's own `{{vars.x}}`
 * placeholders in the translated strings pass through untouched.
 */

import type { Locale } from "../../i18n/config";
import type {
  CollectInputNodeConfig,
  ConditionNodeConfig,
  HandoffNodeConfig,
  KeywordTriggerConfig,
  SendButtonsNodeConfig,
  SendListNodeConfig,
  SendMessageNodeConfig,
  StartNodeConfig,
} from "./types";

export type FlowTemplateNodeType =
  | "start"
  | "send_message"
  | "send_buttons"
  | "send_list"
  | "collect_input"
  | "condition"
  | "set_tag"
  | "handoff"
  | "end";

export interface FlowTemplateNode {
  node_key: string;
  node_type: FlowTemplateNodeType;
  config:
    | StartNodeConfig
    | SendMessageNodeConfig
    | SendButtonsNodeConfig
    | SendListNodeConfig
    | CollectInputNodeConfig
    | ConditionNodeConfig
    | HandoffNodeConfig
    | Record<string, unknown>;
}

export interface FlowTemplate {
  slug: string;
  name: string;
  description: string;
  /** Used by the gallery to surface a relevant icon. lucide-react name. */
  icon: "MessageSquare" | "HelpCircle" | "UserPlus";
  trigger_type: "keyword" | "first_inbound_message" | "manual";
  trigger_config: KeywordTriggerConfig | Record<string, unknown>;
  entry_node_id: string;
  nodes: FlowTemplateNode[];
}

interface WelcomeMenuStrings {
  name: string;
  description: string;
  /** Words a customer actually types — text, not a structural id, so
   *  it must come from the translated strings like everything else. */
  triggerKeywords: string[];
  welcomeText: string;
  welcomeFooter: string;
  existingButton: string;
  newButton: string;
  existingNote: string;
  newNote: string;
}

interface FaqBotStrings {
  name: string;
  description: string;
  triggerKeywords: string[];
  topicsText: string;
  topicsButtonLabel: string;
  commonQuestionsSection: string;
  hoursRow: string;
  pricingRow: string;
  refundsRow: string;
  otherSection: string;
  humanRow: string;
  hoursAnswer: string;
  pricingAnswer: string;
  refundsAnswer: string;
  humanNote: string;
}

interface LeadCaptureStrings {
  name: string;
  description: string;
  introText: string;
  askName: string;
  askEmail: string;
  askCompany: string;
  handoffNote: string;
}

interface FlowTemplateMessages {
  welcomeMenu: WelcomeMenuStrings;
  faqBot: FaqBotStrings;
  leadCapture: LeadCaptureStrings;
}

// ============================================================
// 1. Welcome menu — the example from the owner's brief
// ============================================================
function buildWelcomeMenu(s: WelcomeMenuStrings): FlowTemplate {
  return {
    slug: "welcome_menu",
    name: s.name,
    description: s.description,
    icon: "MessageSquare",
    trigger_type: "keyword",
    trigger_config: { keywords: s.triggerKeywords, match_type: "contains" },
    entry_node_id: "start",
    nodes: [
      {
        node_key: "start",
        node_type: "start",
        config: { next_node_key: "welcome" },
      },
      {
        node_key: "welcome",
        node_type: "send_buttons",
        config: {
          text: s.welcomeText,
          footer_text: s.welcomeFooter,
          buttons: [
            {
              reply_id: "existing",
              title: s.existingButton,
              next_node_key: "cliente_existente",
            },
            {
              reply_id: "new",
              title: s.newButton,
              next_node_key: "cliente_novo",
            },
          ],
        } as SendButtonsNodeConfig,
      },
      {
        node_key: "cliente_existente",
        node_type: "handoff",
        config: { note: s.existingNote } as HandoffNodeConfig,
      },
      {
        node_key: "cliente_novo",
        node_type: "handoff",
        config: { note: s.newNote } as HandoffNodeConfig,
      },
    ],
  };
}

// ============================================================
// 2. FAQ bot — list-message answers, fully automated
// ============================================================
function buildFaqBot(s: FaqBotStrings): FlowTemplate {
  return {
    slug: "faq_bot",
    name: s.name,
    description: s.description,
    icon: "HelpCircle",
    trigger_type: "keyword",
    trigger_config: {
      keywords: s.triggerKeywords,
      match_type: "contains",
    },
    entry_node_id: "start",
    nodes: [
      {
        node_key: "start",
        node_type: "start",
        config: { next_node_key: "topicos" },
      },
      {
        node_key: "topicos",
        node_type: "send_list",
        config: {
          text: s.topicsText,
          button_label: s.topicsButtonLabel,
          sections: [
            {
              title: s.commonQuestionsSection,
              rows: [
                { reply_id: "hours", title: s.hoursRow, next_node_key: "resposta_horario" },
                { reply_id: "pricing", title: s.pricingRow, next_node_key: "resposta_precos" },
                { reply_id: "refunds", title: s.refundsRow, next_node_key: "resposta_reembolso" },
              ],
            },
            {
              title: s.otherSection,
              rows: [
                { reply_id: "human", title: s.humanRow, next_node_key: "atendimento_humano" },
              ],
            },
          ],
        } as SendListNodeConfig,
      },
      {
        node_key: "resposta_horario",
        node_type: "send_message",
        config: { text: s.hoursAnswer, next_node_key: "end" } as SendMessageNodeConfig,
      },
      {
        node_key: "resposta_precos",
        node_type: "send_message",
        config: { text: s.pricingAnswer, next_node_key: "end" } as SendMessageNodeConfig,
      },
      {
        node_key: "resposta_reembolso",
        node_type: "send_message",
        config: { text: s.refundsAnswer, next_node_key: "end" } as SendMessageNodeConfig,
      },
      {
        node_key: "atendimento_humano",
        node_type: "handoff",
        config: { note: s.humanNote } as HandoffNodeConfig,
      },
      {
        node_key: "end",
        node_type: "end",
        config: {},
      },
    ],
  };
}

// ============================================================
// 3. Lead capture — collect_input chain, ends in a handoff
// ============================================================
function buildLeadCapture(s: LeadCaptureStrings): FlowTemplate {
  return {
    slug: "lead_capture",
    name: s.name,
    description: s.description,
    icon: "UserPlus",
    trigger_type: "first_inbound_message",
    trigger_config: {},
    entry_node_id: "start",
    nodes: [
      {
        node_key: "start",
        node_type: "start",
        config: { next_node_key: "introducao" },
      },
      {
        node_key: "introducao",
        node_type: "send_message",
        config: { text: s.introText, next_node_key: "perguntar_nome" } as SendMessageNodeConfig,
      },
      {
        node_key: "perguntar_nome",
        node_type: "collect_input",
        config: {
          prompt_text: s.askName,
          var_key: "name",
          next_node_key: "perguntar_email",
        } as CollectInputNodeConfig,
      },
      {
        node_key: "perguntar_email",
        node_type: "collect_input",
        config: {
          prompt_text: s.askEmail,
          var_key: "email",
          next_node_key: "perguntar_empresa",
        } as CollectInputNodeConfig,
      },
      {
        node_key: "perguntar_empresa",
        node_type: "collect_input",
        config: {
          prompt_text: s.askCompany,
          var_key: "company",
          next_node_key: "transferir_vendas",
        } as CollectInputNodeConfig,
      },
      {
        node_key: "transferir_vendas",
        node_type: "handoff",
        config: { note: s.handoffNote } as HandoffNodeConfig,
      },
    ],
  };
}

// ============================================================
// Locale-aware registry
// ============================================================

async function loadFlowTemplateMessages(locale: Locale): Promise<FlowTemplateMessages> {
  let messages;
  try {
    messages = (await import(`../../../messages/${locale}.json`)).default;
  } catch {
    messages = (await import(`../../../messages/en.json`)).default;
  }
  return messages.Flows.templates as FlowTemplateMessages;
}

async function buildTemplates(locale: Locale): Promise<Record<string, FlowTemplate>> {
  const s = await loadFlowTemplateMessages(locale);
  return {
    welcome_menu: buildWelcomeMenu(s.welcomeMenu),
    faq_bot: buildFaqBot(s.faqBot),
    lead_capture: buildLeadCapture(s.leadCapture),
  };
}

export async function getFlowTemplate(
  slug: string,
  locale: Locale,
): Promise<FlowTemplate | null> {
  const templates = await buildTemplates(locale);
  return templates[slug] ?? null;
}

export async function listFlowTemplates(locale: Locale): Promise<FlowTemplate[]> {
  return Object.values(await buildTemplates(locale));
}
