/**
 * The ONLY place model IDs live. Every call names a tier; the router walks the chain.
 * Prices: USD per 1M tokens (input / output), OpenRouter list prices read 2 Dec 2026 16:40 IST.
 * Gemini direct free tier is priced at 0 for budget purposes.
 */
export type Provider = "google" | "openrouter";
export type ModelSpec = {
  id: string;
  provider: Provider;
  vision: boolean;
  price: [number, number];
  free: boolean;
};
export type Tier = "PLAN" | "VISION_LO" | "VISION_HI" | "FREE_ONLY" | "AUDIO";

const m = (id: string, provider: Provider, vision: boolean, price: [number, number], free = false): ModelSpec => ({ id, provider, vision, price, free });

export const TIERS: Record<Tier, ModelSpec[]> = {
  PLAN: [
    m("gemini-3.5-flash-lite", "google", true, [0, 0], true),
    m("deepseek/deepseek-v4.1-flash", "openrouter", false, [0.051, 0.567]),
    m("qwen/qwen3.7-flash", "openrouter", true, [0.03, 0.13]),
    m("anthropic/claude-haiku-5.5", "openrouter", true, [1, 5]), // escalation only (hop 4)
  ],
  VISION_LO: [
    m("gemini-3.5-flash-lite", "google", true, [0, 0], true),
    m("qwen/qwen3.7-flash", "openrouter", true, [0.03, 0.13]),
    m("nvidia/nemotron-3.5-super-vl:free", "openrouter", true, [0, 0], true),
  ],
  VISION_HI: [
    m("gemini-3.5-flash-lite", "google", true, [0, 0], true),
    m("anthropic/claude-haiku-5.5", "openrouter", true, [1, 5]),
    m("google/gemini-3.8-flash", "openrouter", true, [0.1, 0.5]),
  ],
  AUDIO: [
    m("gemini-3.5-flash-lite", "google", true, [0, 0], true),
    m("google/gemini-3.8-flash", "openrouter", true, [0.1, 0.5]),
  ],
  FREE_ONLY: [
    m("google/gemma-4-31b-it:free", "openrouter", true, [0, 0], true),
    m("nvidia/nemotron-3.5-super-vl:free", "openrouter", true, [0, 0], true),
  ],
};

/** Which tier each task uses by default. */
export const TASK_TIER = {
  read_product: "VISION_HI",
  write_film: "PLAN",
  revise_shot: "PLAN",
  critique: "VISION_LO",
  pairwise: "VISION_LO",
  transcribe: "AUDIO",
  plan_edit: "PLAN",
} as const satisfies Record<string, Tier>;

export const LIMITS = {
  timeoutMs: { PLAN: 20000, VISION_LO: 15000, VISION_HI: 20000, FREE_ONLY: 20000, AUDIO: 50000 } as Record<Tier, number>,
  breakerMs: 60_000,
  callsPerFilm: 40,
  usdPerFilm: 0.1,
  maxRepairs: 1,
};
