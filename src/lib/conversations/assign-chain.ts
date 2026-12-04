// Mirrors src/lib/contacts/tag-chain.ts — same anti-loop guard, applied
// to `conversation_assigned` instead of `tag_added`. A standalone leaf
// module (no dependency on the automations engine) so both the engine
// itself and the writer in ./assign.ts can import it without a
// circular dependency.
export const MAX_ASSIGN_CHAIN_DEPTH = 3;

export function getAssignChainDepth(context?: {
  vars?: Record<string, unknown>;
}): number {
  const raw = context?.vars?._assign_chain_depth;
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
    ? Math.floor(raw)
    : 0;
}
