import { NextResponse } from "next/server";
import { TASK_SCHEMAS, TASKS, type TaskName, type TaskResponse } from "@/lib/schemas";
import { TASK_TIER, type Tier } from "@/lib/models.config";
import { route } from "@/lib/router";
import { prompt } from "@/lib/prompts";
import { callModel, hasKey } from "@/lib/providers";
import { budget, charge, rateLimit } from "@/lib/budget";
import * as offline from "@/lib/offline";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_IMAGES = 24;
const MAX_IMAGE_CHARS = 1_400_000; // ~1 MB per base64 image after client downscale

const OFFLINE: Record<TaskName, (input: any) => unknown> = {
  read_product: () => offline.readProduct(),
  write_film: offline.writeFilm,
  revise_shot: offline.reviseShot,
  critique: offline.critique,
  pairwise: offline.pairwise,
  transcribe: offline.transcribe,
  plan_edit: offline.planEdit,
};

export async function POST(req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  if (!(TASKS as readonly string[]).includes(name)) return NextResponse.json({ ok: false, error: "unknown task", trace: [] }, { status: 404 });
  const task = name as TaskName;

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!(await rateLimit(ip))) return NextResponse.json({ ok: false, error: "rate limited: slow down (30 calls/min)", trace: [] }, { status: 429 });

  let body: { input: any; images?: string[]; audio?: string; filmId?: string; escalate?: boolean; tier?: Tier };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "bad json", trace: [] }, { status: 400 }); }
  const images = (body.images ?? []).slice(0, MAX_IMAGES);
  if (images.some((u) => typeof u !== "string" || !u.startsWith("data:image/") || u.length > MAX_IMAGE_CHARS))
    return NextResponse.json({ ok: false, error: "images must be downscaled data:image URLs", trace: [] }, { status: 400 });
  const audio = typeof body.audio === "string" && body.audio.startsWith("data:audio/wav;base64,") && body.audio.length < 4_200_000 ? body.audio : undefined;
  if (task === "transcribe" && !audio) return NextResponse.json({ ok: false, error: "transcribe needs a data:audio/wav URL under ~3 MB (about 90 s)", trace: [] }, { status: 400 });
  const filmId = String(body.filmId ?? ip).slice(0, 64);

  const b = await budget(filmId);
  // Only VISION_HI may be requested explicitly (uncertainty escalation); otherwise the task decides.
  let tier: Tier = body.tier === "VISION_HI" ? "VISION_HI" : TASK_TIER[task];
  let mode: "model" | "free_only" = "model";
  if (!b.paidAllowed) { tier = "FREE_ONLY"; mode = "free_only"; }

  const { system, prompt: p } = prompt(task, { ...body.input, photo_count: body.input?.photo_count ?? images.length });
  const result = await route({
    task,
    tier,
    system,
    prompt: p,
    images,
    audio,
    schema: TASK_SCHEMAS[task],
    call: callModel,
    available: (spec) => hasKey(spec) && (spec.free || b.paidAllowed),
    startHop: body.escalate && tier === "PLAN" ? 4 : 1,
    signal: req.signal,
  });

  await charge(filmId, result.trace.filter((t) => t.tokens > 0 || t.outcome.startsWith("ok")).length || 1, result.ok ? result.est_cost : 0);

  if (result.ok) {
    const out: TaskResponse = { ...result, mode };
    return NextResponse.json(out);
  }
  if (result.error === "stopped") return NextResponse.json({ ok: false, error: "stopped", trace: result.trace }, { status: 499 });

  // Every model failed or none is configured → deterministic offline fallback, clearly labelled.
  const data = TASK_SCHEMAS[task].parse(OFFLINE[task](body.input));
  const trace = [...result.trace, { task, model: "offline-code", hop: 0, ms: 0, tokens: 0, est_cost: 0, outcome: `ok (offline fallback${b.reason ? `; ${b.reason}` : ""})`, at: new Date().toISOString() }];
  const out: TaskResponse = { ok: true, data, model: "offline-code", hop: 0, ms: 0, tokens: 0, est_cost: 0, trace, mode: "offline" };
  return NextResponse.json(out);
}
