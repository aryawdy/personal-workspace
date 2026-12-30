// Shared with the browser. The names are Claude Code aliases, so they follow new releases.
export const MODELS = ['fable', 'opus', 'sonnet', 'haiku'] as const;
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Choice = { model?: (typeof MODELS)[number]; effort?: (typeof EFFORTS)[number] };

/** Keeps only known values; anything else means "use the default". */
export function parseChoice(input: { model?: unknown; effort?: unknown }): Choice {
  return {
    model: MODELS.find((m) => m === input.model),
    effort: EFFORTS.find((e) => e === input.effort),
  };
}
