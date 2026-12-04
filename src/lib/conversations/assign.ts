import type { SupabaseClient } from '@supabase/supabase-js';

import {
  runAutomationsForTrigger,
  type AutomationContext,
} from '@/lib/automations/engine';
import { MAX_ASSIGN_CHAIN_DEPTH, getAssignChainDepth } from './assign-chain';

export { MAX_ASSIGN_CHAIN_DEPTH, getAssignChainDepth } from './assign-chain';

interface DispatchConversationAssignedInput {
  accountId: string;
  contactId: string;
  agentId: string;
  context?: AutomationContext;
}

export interface AssignDispatchResult {
  dispatched: boolean;
  reason?: 'max_depth';
}

/**
 * Fire `conversation_assigned` for an assignment that's already been
 * written. Caps chained assignment automations the same way tag_added
 * does (see tag-events.ts) — an automation whose own "Atribuir
 * conversa" action reassigns the thread could otherwise loop forever
 * through another automation's conversation_assigned trigger.
 */
export async function dispatchConversationAssigned(
  input: DispatchConversationAssignedInput,
): Promise<AssignDispatchResult> {
  const depth = getAssignChainDepth(input.context);
  if (depth >= MAX_ASSIGN_CHAIN_DEPTH) {
    console.warn('[automations] conversation_assigned chain depth limit reached', {
      accountId: input.accountId,
      contactId: input.contactId,
      agentId: input.agentId,
      depth,
    });
    return { dispatched: false, reason: 'max_depth' };
  }

  await runAutomationsForTrigger({
    accountId: input.accountId,
    triggerType: 'conversation_assigned',
    contactId: input.contactId,
    context: {
      ...input.context,
      agent_id: input.agentId,
      vars: {
        ...(input.context?.vars ?? {}),
        _assign_chain_depth: depth + 1,
      },
    },
  });

  return { dispatched: true };
}

interface AssignConversationAndDispatchInput {
  db: SupabaseClient;
  accountId: string;
  conversationId: string;
  contactId: string;
  agentId: string;
  context?: AutomationContext;
}

/**
 * Write `assigned_agent_id` and dispatch `conversation_assigned` in one
 * call — for sites that only ever change the assignment (nothing else
 * bundled into the same update). Sites that combine the assignment with
 * other field writes (AI handoff, Flows handoff node, the AI takeover
 * route) do their own `.update()` and call `dispatchConversationAssigned`
 * directly afterward instead.
 */
export async function assignConversationAndDispatch(
  input: AssignConversationAndDispatchInput,
): Promise<AssignDispatchResult> {
  await input.db
    .from('conversations')
    .update({ assigned_agent_id: input.agentId })
    .eq('id', input.conversationId)
    .eq('account_id', input.accountId);

  return dispatchConversationAssigned({
    accountId: input.accountId,
    contactId: input.contactId,
    agentId: input.agentId,
    context: input.context,
  });
}
