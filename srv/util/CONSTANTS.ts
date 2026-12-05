export const MODELS = {
  GPT_4O: "gpt-4o",
  GPT_4O_MINI: "gpt-4o-mini",
} as const;

export type ModelName = (typeof MODELS)[keyof typeof MODELS];
