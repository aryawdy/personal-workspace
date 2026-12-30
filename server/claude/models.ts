// Shared with the browser. Exact ids, so the version shown is the one that runs. Update when new ones come out.
export const MODELS = [
  { id: 'claude-fable-5-2', name: 'Fable 5.2' },
  { id: 'claude-opus-5-6', name: 'Opus 5.6' },
  { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6' },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5' },
] as const;
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Choice = { model?: (typeof MODELS)[number]['id']; effort?: (typeof EFFORTS)[number] };

/** Keeps only known values; anything else means "use the default". */
export function parseChoice(input: { model?: unknown; effort?: unknown }): Choice {
  return {
    model: MODELS.find((m) => m.id === input.model)?.id,
    effort: EFFORTS.find((e) => e === input.effort),
  };
}
