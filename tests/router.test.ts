import { beforeEach, describe, expect, it } from "vitest";
import { _resetBreaker, extractJson, route, type ModelCall } from "@/lib/router";
import { PairwiseSchema } from "@/lib/schemas";
import { TIERS } from "@/lib/models.config";

const ok = JSON.stringify({ better: "A", reason: "sharper" });
const base = { task: "pairwise" as const, tier: "VISION_LO" as const, system: "s", prompt: "p", schema: PairwiseSchema, available: () => true };

beforeEach(() => _resetBreaker());

describe("eval: router fallback", () => {
  it("forced 503 on hop 1 → hop 2 answers and the trace shows the switch", async () => {
    const call: ModelCall = async (spec) => {
      if (spec.id === TIERS.VISION_LO[0].id) throw Object.assign(new Error("503 Service Unavailable"), { statusCode: 503 });
      return { text: ok, inTokens: 100, outTokens: 20 };
    };
    const r = await route({ ...base, call });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.hop).toBe(2);
    expect(r.model).toBe(TIERS.VISION_LO[1].id);
    expect(r.trace[0].outcome).toMatch(/breaker/);
  });

  it("breaker stays open: the next call skips the failed model without calling it", async () => {
    let hop1Calls = 0;
    const call: ModelCall = async (spec) => {
      if (spec.id === TIERS.VISION_LO[0].id) { hop1Calls++; throw new Error("429"); }
      return { text: ok, inTokens: 1, outTokens: 1 };
    };
    await route({ ...base, call });
    const r2 = await route({ ...base, call });
    expect(hop1Calls).toBe(1);
    expect(r2.trace[0].outcome).toMatch(/breaker open/);
  });

  it("bad JSON → one repair on the same model with the error fed back", async () => {
    const prompts: string[] = [];
    const call: ModelCall = async (_s, req) => {
      prompts.push(req.prompt);
      return prompts.length === 1 ? { text: '{"better":"maybe"}', inTokens: 1, outTokens: 1 } : { text: ok, inTokens: 1, outTokens: 1 };
    };
    const r = await route({ ...base, call });
    expect(r.ok && r.hop).toBe(1);
    expect(prompts[1]).toMatch(/rejected by the schema check/);
  });

  it("unavailable models (no key / no budget) are skipped", async () => {
    const call: ModelCall = async () => ({ text: ok, inTokens: 1, outTokens: 1 });
    const r = await route({ ...base, call, available: (s) => s.free && s.provider === "openrouter" });
    expect(r.ok && r.model).toBe("nvidia/nemotron-3.5-super-vl:free");
  });

  it("everything fails → ok:false so the route can fall back to offline code", async () => {
    const call: ModelCall = async () => { throw new Error("timeout"); };
    const r = await route({ ...base, call });
    expect(r.ok).toBe(false);
  });
});

describe("extractJson", () => {
  it("handles fences and chatter", () => {
    expect(extractJson('Sure!\n```json\n{"a":{"b":"}"}}\n```')).toEqual({ a: { b: "}" } });
  });
});
