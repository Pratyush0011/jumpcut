import type { z } from "zod";
import { LIMITS, TIERS, type ModelSpec, type Tier } from "@/lib/models.config";
import type { TaskName, TraceEntry } from "@/lib/schemas";

export type ModelCall = (
  spec: ModelSpec,
  req: { system: string; prompt: string; images: string[]; audio?: string; signal: AbortSignal },
) => Promise<{ text: string; inTokens: number; outTokens: number }>;

export type RouteResult<T> =
  | { ok: true; data: T; model: string; hop: number; ms: number; tokens: number; est_cost: number; trace: TraceEntry[] }
  | { ok: false; error: string; trace: TraceEntry[] };

/** Circuit breaker: model id → time it may be retried. Module-level, so it lives per server instance. */
const breaker = new Map<string, number>();
export const _resetBreaker = () => breaker.clear();

export function estCost(spec: ModelSpec, inT: number, outT: number) {
  return (inT * spec.price[0] + outT * spec.price[1]) / 1_000_000;
}

/** Pull the first JSON object/array out of a model reply (handles ```json fences and chatter). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error("No JSON in reply");
  const open = body[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return JSON.parse(body.slice(start, i + 1));
  }
  throw new Error("Unterminated JSON in reply");
}

export type RouteOpts<T> = {
  task: TaskName;
  tier: Tier;
  system: string;
  prompt: string;
  images?: string[];
  audio?: string;
  schema: z.ZodType<T>;
  call: ModelCall;
  available: (spec: ModelSpec) => boolean; // key present, budget allows paid, etc.
  startHop?: number; // escalation: start further down the chain
  signal?: AbortSignal;
};

/**
 * Walk the tier chain. Per model: skip if breaker open / unavailable / needs vision it lacks;
 * call with timeout; parse JSON + Zod; on parse failure repair ONCE on the same model with the
 * error fed back verbatim; then fall through to the next model.
 */
export async function route<T>(o: RouteOpts<T>): Promise<RouteResult<T>> {
  const chain = TIERS[o.tier];
  const trace: TraceEntry[] = [];
  const images = o.images ?? [];
  const log = (spec: ModelSpec, hop: number, ms: number, tokens: number, cost: number, outcome: string) =>
    trace.push({ task: o.task, model: spec.id, hop, ms, tokens, est_cost: cost, outcome, at: new Date().toISOString() });

  for (let hop = (o.startHop ?? 1) - 1; hop < chain.length; hop++) {
    const spec = chain[hop];
    const until = breaker.get(spec.id) ?? 0;
    if (until > Date.now()) { log(spec, hop + 1, 0, 0, 0, "skipped: breaker open"); continue; }
    if (images.length && !spec.vision) { log(spec, hop + 1, 0, 0, 0, "skipped: no vision"); continue; }
    if (!o.available(spec)) { log(spec, hop + 1, 0, 0, 0, "skipped: unavailable (no key or budget)"); continue; }

    let prompt = o.prompt;
    let tokens = 0, cost = 0;
    const t0 = Date.now();
    for (let attempt = 0; attempt <= LIMITS.maxRepairs; attempt++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(new Error("timeout")), LIMITS.timeoutMs[o.tier]);
      const onOuter = () => ctl.abort(new Error("stopped"));
      o.signal?.addEventListener("abort", onOuter);
      try {
        const r = await o.call(spec, { system: o.system, prompt, images, audio: o.audio, signal: ctl.signal });
        tokens += r.inTokens + r.outTokens;
        cost += estCost(spec, r.inTokens, r.outTokens);
        let parsed: unknown;
        try { parsed = extractJson(r.text); } catch (e) { throw Object.assign(new Error(String((e as Error).message)), { parse: true }); }
        const z = o.schema.safeParse(parsed);
        if (z.success) {
          const ms = Date.now() - t0;
          log(spec, hop + 1, ms, tokens, cost, attempt ? "ok after repair" : "ok");
          return { ok: true, data: z.data, model: spec.id, hop: hop + 1, ms, tokens, est_cost: cost, trace };
        }
        throw Object.assign(new Error(z.error.issues.slice(0, 6).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")), { parse: true });
      } catch (e) {
        const err = e as Error & { parse?: boolean; statusCode?: number };
        const msg = err.message || String(e);
        if (o.signal?.aborted) { log(spec, hop + 1, Date.now() - t0, tokens, cost, "stopped by user"); return { ok: false, error: "stopped", trace }; }
        if (err.parse && attempt < LIMITS.maxRepairs) {
          log(spec, hop + 1, Date.now() - t0, tokens, cost, `schema fail → repair: ${msg.slice(0, 120)}`);
          prompt = `${o.prompt}\n\nYour previous reply was rejected by the schema check:\n${msg}\nReply again with ONLY valid JSON that fixes these errors.`;
          continue;
        }
        if (!err.parse) {
          // 503 / 429 / timeout / network → trip breaker for this model
          breaker.set(spec.id, Date.now() + LIMITS.breakerMs);
          log(spec, hop + 1, Date.now() - t0, tokens, cost, `error → breaker 60s: ${msg.slice(0, 120)}`);
        } else {
          log(spec, hop + 1, Date.now() - t0, tokens, cost, `schema fail twice → next model: ${msg.slice(0, 120)}`);
        }
        break;
      } finally {
        clearTimeout(timer);
        o.signal?.removeEventListener("abort", onOuter);
      }
    }
  }
  return { ok: false, error: `Every model in ${o.tier} failed or was unavailable`, trace };
}
