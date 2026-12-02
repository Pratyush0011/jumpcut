import "server-only";
import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";
import { LIMITS } from "@/lib/models.config";

/**
 * Server-side counters. Upstash when configured (shared across serverless instances),
 * otherwise an in-memory fallback (per instance — fine for local dev, documented as such).
 */
const redis =
  process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
    ? new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN })
    : null;

const limiter = redis ? new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(30, "1 m"), prefix: "virasat:rl" }) : null;
const mem = new Map<string, number>();
const memHits = new Map<string, number[]>();

const day = () => new Date().toISOString().slice(0, 10);
const DAILY = Number(process.env.DAILY_BUDGET_USD ?? 2);

async function get(key: string) {
  if (redis) return Number((await redis.get<number>(key)) ?? 0);
  return mem.get(key) ?? 0;
}
async function incr(key: string, by: number) {
  if (redis) { await redis.incrbyfloat(key, by); await redis.expire(key, 60 * 60 * 48); return; }
  mem.set(key, (mem.get(key) ?? 0) + by);
}

export async function rateLimit(id: string): Promise<boolean> {
  if (limiter) return (await limiter.limit(id)).success;
  const now = Date.now();
  const hits = (memHits.get(id) ?? []).filter((t) => now - t < 60_000);
  hits.push(now);
  memHits.set(id, hits);
  return hits.length <= 30;
}

export type BudgetState = { calls: number; usd: number; dailyUsd: number; paidAllowed: boolean; reason?: string };

/** filmId scopes the per-film caps; visitor scopes nothing else for now. */
export async function budget(filmId: string): Promise<BudgetState> {
  const [calls, usd, dailyUsd] = await Promise.all([get(`virasat:calls:${filmId}`), get(`virasat:usd:${filmId}`), get(`virasat:daily:${day()}`)]);
  let reason: string | undefined;
  if (process.env.KILL_SWITCH === "1") reason = "kill switch is on";
  else if (calls >= LIMITS.callsPerFilm) reason = `film hit ${LIMITS.callsPerFilm} calls`;
  else if (usd >= LIMITS.usdPerFilm) reason = `film hit $${LIMITS.usdPerFilm}`;
  else if (dailyUsd >= DAILY) reason = `global daily cap $${DAILY} hit`;
  return { calls, usd, dailyUsd, paidAllowed: !reason, reason };
}

export async function charge(filmId: string, calls: number, usd: number) {
  await Promise.all([incr(`virasat:calls:${filmId}`, calls), incr(`virasat:usd:${filmId}`, usd), incr(`virasat:daily:${day()}`, usd)]);
}
