/**
 * The model proposes an EditPlan; this file decides. It builds one timeline per hook variant and
 * checks every rule from the creator's editing handoff in code. Pure functions, unit-testable.
 */
import type { EditPlan } from "@/lib/schemas";

export type Seg = { start: number; end: number; text: string };
export type Clip = { s0: number; s1: number; o0: number; seg: number; zoom: number };
export type Word = { w: string; o0: number; o1: number; hi: boolean };
export type Chunk = { o0: number; o1: number; words: Word[] };
export type Timeline = { hook: "A" | "B" | "C"; label: string; clips: Clip[]; chunks: Chunk[]; dur: number; topText: string; location: string };
export type Issue = { level: "error" | "warn" | "fixed"; msg: string };

export const RULES = {
  maxGap: 0.45, // no silence of 0.45 s or longer while he speaks
  keepSilence: 0.12, // a long pause is cut down to this
  titleSec: 2.5, // titles stay 2-3 s
  maxSeconds: 90,
  maxFaceHold: 8, // never more than ~8 s of one angle
  hookSpeaksBy: 1.2, // speech from (almost) frame one
  maxDropShare: 0.4,
  captionWords: 4,
};

const STOP = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "is", "it", "this", "that", "for", "with", "what", "why", "how", "does", "do", "you", "your", "i", "my", "me"]);
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}.]/gu, "").replace(/\.$/, "");

/** Clean model timestamps: sort, clamp to the clip, remove overlaps. */
export function cleanSegments(segs: Seg[], duration: number): { segs: Seg[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const out = segs
    .map((s) => ({ start: Math.max(0, Math.min(s.start, duration)), end: Math.max(0, Math.min(s.end, duration)), text: s.text.trim() }))
    .filter((s) => s.end - s.start > 0.15)
    .sort((a, b) => a.start - b.start);
  for (let i = 1; i < out.length; i++) if (out[i].start < out[i - 1].end) { out[i].start = out[i - 1].end; }
  const kept = out.filter((s) => s.end - s.start > 0.15);
  if (kept.length < segs.length) issues.push({ level: "fixed", msg: `code removed ${segs.length - kept.length} empty or overlapping transcript segment(s)` });
  return { segs: kept, issues };
}

/** Numbers and proper names on screen must appear in what was actually said. */
export function ungrounded(text: string, transcript: string): string[] {
  const said = new Set(transcript.split(/\s+/).map(norm).filter(Boolean));
  const saidDigits = transcript.replace(/,/g, "");
  const bad: string[] = [];
  text.split(/\s+/).forEach((raw, i) => {
    const w = norm(raw);
    if (!w || STOP.has(w)) return;
    if (/\d/.test(w)) { if (!saidDigits.includes(w.replace(/,/g, ""))) bad.push(raw); return; }
    const proper = i > 0 && /^[A-Z]/.test(raw.replace(/^[^\p{L}]+/u, ""));
    if (proper && !said.has(w)) bad.push(raw);
  });
  return bad;
}

/** Words about a person's looks or identity. On-screen text may use them only if the speaker said them. */
export const IDENTITY = ["handsome", "pretty", "ugly", "fat", "thin-faced", "skinny", "dark-skinned", "fair", "old", "young", "boy", "girl", "man", "woman", "male", "female", "hindu", "muslim", "christian", "sikh", "caste", "brahmin", "dalit", "accent", "disabled", "gay", "straight"];
export function identityWords(text: string, transcript: string): string[] {
  const said = new Set(transcript.split(/\s+/).map(norm));
  return text.split(/\s+/).map(norm).filter((w) => IDENTITY.includes(w) && !said.has(w));
}

export function validatePlan(plan: EditPlan, segs: Seg[]): Issue[] {
  const issues: Issue[] = [];
  const n = segs.length;
  const transcript = segs.map((s) => s.text).join(" ");
  const err = (msg: string) => issues.push({ level: "error", msg });
  for (const d of plan.drop) if (d >= n) err(`drop: segment ${d} does not exist (0-${n - 1})`);
  if (plan.drop.length > Math.floor(n * RULES.maxDropShare)) err(`drop: ${plan.drop.length} of ${n} segments dropped; at most 40% may go`);
  const ids = new Set<string>();
  for (const h of plan.hooks) {
    if (ids.has(h.id)) err(`hooks: duplicate id ${h.id}`);
    ids.add(h.id);
    if (h.open_with >= n) err(`hook ${h.id}: open_with ${h.open_with} does not exist`);
    if (h.open_with >= 0 && plan.drop.includes(h.open_with)) err(`hook ${h.id}: opens with segment ${h.open_with}, which is dropped`);
    if (h.open_with >= 0 && h.open_with < n && segs[h.open_with].end - segs[h.open_with].start > 6.5) err(`hook ${h.id}: segment ${h.open_with} is ${(segs[h.open_with].end - segs[h.open_with].start).toFixed(1)} s; a hook line must be under 6.5 s`);
    if (h.on_screen.split(/\s+/).filter(Boolean).length > 8) err(`hook ${h.id}: on_screen text over 8 words`);
    const bad = ungrounded(h.on_screen, transcript);
    if (bad.length) err(`hook ${h.id}: on-screen text uses ${bad.join(", ")}, which is not in the transcript (no invented facts)`);
  }
  for (const t of [plan.title, plan.location, ...plan.hooks.map((h) => h.on_screen), ...plan.notes]) {
    const id = identityWords(t, transcript);
    if (id.length) err(`text describes the speaker's looks or identity (${id.join(", ")}); never comment on the person`);
  }
  if (plan.title.split(/\s+/).filter(Boolean).length > 7) err("title: over 7 words");
  const bt = ungrounded(plan.title, transcript);
  if (bt.length) err(`title uses ${bt.join(", ")}, which is not in the transcript (no invented facts)`);
  if (plan.location) {
    const said = transcript.toLowerCase();
    const missing = plan.location.split(/[\s,]+/).filter((w) => w.length > 2 && !STOP.has(w.toLowerCase()) && !said.includes(w.toLowerCase()));
    if (missing.length) err(`location "${plan.location}" is not spoken in the transcript (${missing.join(", ")})`);
  }
  for (const p of plan.punch_ins) if (p.seg >= n) issues.push({ level: "warn", msg: `punch_in for segment ${p.seg} ignored (no such segment)` });
  return issues;
}

/** Build one variant: order the kept segments, cut long silences, map words to output time. */
export function buildTimeline(plan: EditPlan, hookId: "A" | "B" | "C", segs: Seg[], silences: [number, number][], duration: number): { tl: Timeline; issues: Issue[] } {
  const issues: Issue[] = [];
  const hook = plan.hooks.find((h) => h.id === hookId)!;
  const drop = new Set(plan.drop);
  let order = segs.map((_, i) => i).filter((i) => !drop.has(i));
  if (hook.open_with >= 0) order = [hook.open_with, ...order.filter((i) => i !== hook.open_with)];
  const zoomOf = new Map(plan.punch_ins.map((p) => [p.seg, p.zoom]));

  // padded source ranges per segment, minus long silences inside them
  const ranges = (i: number): [number, number][] => {
    const s = segs[i];
    const prevEnd = i > 0 ? segs[i - 1].end : 0;
    const nextStart = i < segs.length - 1 ? segs[i + 1].start : duration;
    let parts: [number, number][] = [[Math.max(prevEnd, s.start - 0.06), Math.min(nextStart, s.end + 0.1)]];
    for (const [a, b] of silences) {
      if (b - a < RULES.maxGap) continue;
      const k = RULES.keepSilence / 2;
      parts = parts.flatMap(([x, y]): [number, number][] => (a + k >= y || b - k <= x ? [[x, y]] : [[x, Math.max(x, a + k)], [Math.min(y, b - k), y]])).filter(([p, q]) => q - p > 0.04);
    }
    return parts;
  };

  const clips: Clip[] = [];
  let o = 0;
  order.forEach((i, k) => {
    const zoom = zoomOf.get(i) ?? [1, 1.25, 1, 1.5][k % 4];
    for (const [a, b] of ranges(i)) { clips.push({ s0: a, s1: b, o0: o, seg: i, zoom }); o += b - a; }
  });
  const dur = o;

  // rule: never more than ~8 s on one angle -> code alternates the zoom
  let run = 0, fixedHolds = 0;
  for (let c = 0; c < clips.length; c++) {
    const len = clips[c].s1 - clips[c].s0;
    if (c > 0 && clips[c].zoom === clips[c - 1].zoom) run += len; else run = len;
    if (run > RULES.maxFaceHold) { clips[c].zoom = clips[c].zoom === 1.25 ? 1 : 1.25; run = len; fixedHolds++; }
  }
  if (fixedHolds) issues.push({ level: "fixed", msg: `variant ${hookId}: code changed angle ${fixedHolds}× so no angle holds over ${RULES.maxFaceHold} s` });

  // words: spread over their segment by length, then mapped through the clips
  const hi = new Set(plan.highlights.map(norm));
  const toOut = (seg: number, t: number) => {
    const cs = clips.filter((c) => c.seg === seg);
    for (const c of cs) if (t < c.s1) return c.o0 + Math.max(0, t - c.s0);
    const last = cs[cs.length - 1];
    return last ? last.o0 + (last.s1 - last.s0) : 0;
  };
  const words: Word[] = [];
  for (const i of order) {
    const s = segs[i];
    const toks = s.text.split(/\s+/).filter(Boolean);
    const total = toks.reduce((a, w) => a + w.length + 1, 0) || 1;
    let acc = 0;
    for (const w of toks) {
      const a = s.start + ((s.end - s.start) * acc) / total;
      acc += w.length + 1;
      const b = s.start + ((s.end - s.start) * acc) / total;
      words.push({ w, o0: toOut(i, a), o1: toOut(i, b), hi: hi.has(norm(w)) || /\d/.test(w) });
    }
  }
  const chunks: Chunk[] = [];
  for (const w of words) {
    const cur = chunks[chunks.length - 1];
    const prev = cur?.words[cur.words.length - 1];
    if (!cur || cur.words.length >= RULES.captionWords || /[.!?,]$/.test(prev!.w) || w.o0 - cur.o1 > 0.3) chunks.push({ o0: w.o0, o1: w.o1, words: [w] });
    else { cur.words.push(w); cur.o1 = w.o1; }
  }

  const topText = hook.on_screen || (hook.id === "A" ? plan.title : "") || plan.title;
  return { tl: { hook: hookId, label: hook.label, clips, chunks, dur, topText, location: plan.location }, issues };
}

/** Checks on the assembled cut. */
export function validateTimeline(tl: Timeline, silences: [number, number][]): Issue[] {
  const issues: Issue[] = [];
  if (tl.dur > RULES.maxSeconds) issues.push({ level: "error", msg: `variant ${tl.hook}: ${tl.dur.toFixed(1)} s is over the ${RULES.maxSeconds} s cap; drop more retakes` });
  if (!tl.clips.length) issues.push({ level: "error", msg: `variant ${tl.hook}: nothing left to play` });
  // first speech in the output
  const first = tl.clips[0];
  if (first) {
    const sil = silences.find(([a, b]) => first.s0 >= a - 1e-3 && first.s0 < b);
    const lead = sil ? Math.min(sil[1], first.s1) - first.s0 : 0;
    if (lead > RULES.hookSpeaksBy) issues.push({ level: "error", msg: `variant ${tl.hook}: no speech for the first ${lead.toFixed(1)} s; the hook must speak from frame one` });
  }
  // silences that survived inside the cut
  for (const c of tl.clips) for (const [a, b] of silences) {
    const ov = Math.min(b, c.s1) - Math.max(a, c.s0);
    if (ov >= RULES.maxGap) { issues.push({ level: "error", msg: `variant ${tl.hook}: a ${ov.toFixed(2)} s gap survives at ${(c.o0 + Math.max(0, a - c.s0)).toFixed(1)} s` }); break; }
  }
  for (const ch of tl.chunks) if (ch.words.length > RULES.captionWords) { issues.push({ level: "error", msg: "caption chunk over 4 words" }); break; }
  return issues;
}
