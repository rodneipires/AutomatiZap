import type { AiProvider } from './types'

// ============================================================
// Curated, locked model list. Single provider (Gemini) and, for now, a
// single model — no tier picker in the UI while there's only one
// option. Kept in this shape (not a bare constant) so a second tier
// slots in later without reshaping callers: this is still the one
// place to update, and `findModelOption` still guards the config route
// against a bad/typo'd model id.
// ============================================================

export type AiModelTier = 'fast' | 'balanced' | 'capable'

export interface AiModelOption {
  id: string
  /** Display name — a product name, not translated. */
  name: string
  /** Which translated tier hint to show next to the name. */
  tier: AiModelTier
}

export const AI_PROVIDER_MODELS: Record<AiProvider, AiModelOption[]> = {
  gemini: [{ id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', tier: 'fast' }],
}

export function findModelOption(
  provider: AiProvider,
  modelId: string,
): AiModelOption | undefined {
  return AI_PROVIDER_MODELS[provider].find((m) => m.id === modelId)
}
