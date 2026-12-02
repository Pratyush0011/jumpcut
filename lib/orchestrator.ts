"use client";
import { RUBRIC, type Critique, type Film, type LockedSheet, type Pairwise, type ProductSheet, type Shot, type TaskName, type TaskResponse, type TraceEntry } from "@/lib/schemas";
import { errors, validateFilm, type Issue } from "@/lib/validate";
import { sampleFrames } from "@/lib/render";
import { activeLessons, db, learn } from "@/lib/memory";
import { LIMITS } from "@/lib/models.config";

export type Phase =
  | "INTAKE" | "READ_PRODUCT" | "SHEET_REVIEW" | "SHEET_LOCKED" | "PLAN" | "VALIDATE"
  | "RENDER_TEST" | "CRITIQUE" | "DECIDE" | "REVISE_SHOT" | "APPROVAL" | "EXPORT" | "DONE" | "STOPPED" | "REFUSED";

/** One terse, expandable line per orchestrator event: `tag · text`, with optional detail lines. */
export type LogLine = { at: string; phase: Phase; tag: string; msg: string; kind?: "info" | "ok" | "warn" | "error"; detail?: string[] };
export type Rubric = Record<(typeof RUBRIC)[number], number>;
export type TakeLog = {
  shot: string; round: number; origin: "critic" | "director" | "regenerate";
  oldScore: number; newScore: number; pairwise: string; kept: boolean; reason: string;
  oldShot: Shot; newShot: Shot; oldThumb?: string; newThumb?: string; oldRubric?: Rubric; newRubric?: Rubric;
};
export type Tone = "Bridal" | "Festive" | "Minimal" | "Luxury" | "Heritage story";

export type OrchState = {
  phase: Phase;
  round: number;
  calls: number;
  cost: number;
  sheetDraft?: ProductSheet;
  sheet?: LockedSheet;
  film?: Film;
  issues: Issue[];
  scores: Record<string, number>;
  rubric: Record<string, Rubric>;
  shotIssues: Record<string, string[]>;
  takes: TakeLog[];
  log: LogLine[];
  trace: TraceEntry[];
  modes: string[];
  revising?: string; // shot id being revised right now (UI shimmer)
  busy: boolean;
  error?: string;
};

export const KEEP_THRESHOLD = 8; // out of 10
export const MAX_ROUNDS = 3;
export const MAX_PLAN_REPAIRS = 2;

const total = (c: Critique["shots"][number]) => RUBRIC.reduce((a, k) => a + c.scores[k], 0);
export const hashShot = (s: Shot) => {
  const str = JSON.stringify(s);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
};
const sec = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** Which shot does a director note refer to? Explicit id/number, beat name, or intro/ending. */
export function targetShot(film: Film, note: string, selected?: string): Shot | undefined {
  const t = note.toLowerCase();
  const byId = t.match(/\b(?:shot|s)\s?(\d)\b/);
  if (byId) return film.shots[Number(byId[1]) - 1];
  const beat = (["origin", "material", "craft", "meaning", "reveal"] as const).find((b) => t.includes(b));
  if (beat) return film.shots.find((s) => s.beat === beat);
  if (/\b(intro|opening|first|start)\b/.test(t)) return film.shots[0];
  if (/\b(ending|end|last|final|outro)\b/.test(t)) return film.shots[film.shots.length - 1];
  return film.shots.find((s) => s.id === selected);
}

export class Orchestrator {
  s: OrchState = { phase: "INTAKE", round: 0, calls: 0, cost: 0, issues: [], scores: {}, rubric: {}, shotIssues: {}, takes: [], log: [], trace: [], modes: [], busy: false };
  private ctl = new AbortController();
  constructor(
    public project: string,
    public photos: { dataUrl: string; bitmap: ImageBitmap }[],
    public brand_story: string,
    public description: string,
    private onUpdate: (s: OrchState) => void,
    public tone: Tone = "Heritage story",
  ) {}

  private set(p: Partial<OrchState>) { this.s = { ...this.s, ...p }; this.onUpdate(this.s); }
  log(tag: string, msg: string, kind: LogLine["kind"] = "info", detail?: string[]) {
    this.set({ log: [...this.s.log, { at: new Date().toLocaleTimeString([], { hour12: false }), phase: this.s.phase, tag, msg, kind, detail }] });
  }
  private go(phase: Phase, tag?: string, msg?: string, kind?: LogLine["kind"]) { this.set({ phase }); if (tag && msg) this.log(tag, msg, kind); }
  get stopped() { return this.ctl.signal.aborted; }
  private get bitmaps() { return this.photos.map((p) => p.bitmap); }

  stop(reason = "best take kept") {
    if (this.stopped) return;
    this.ctl.abort();
    this.set({ revising: undefined, busy: false });
    this.go("STOPPED", "stop", reason, "warn");
  }

  /** One tool call = one server route = one model task. */
  private async task<T>(name: TaskName, input: unknown, images: string[] = [], extra: Record<string, unknown> = {}, tag: string = name): Promise<T> {
    if (this.stopped) throw new Error("stopped");
    if (this.s.calls >= LIMITS.callsPerFilm) { this.stop(`call cap ${LIMITS.callsPerFilm} reached · best take kept`); throw new Error("stopped"); }
    const res = await fetch(`/api/task/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input, images, filmId: this.project, ...extra }),
      signal: this.ctl.signal,
    });
    const j = (await res.json()) as TaskResponse<T>;
    const trace = j.trace ?? [];
    this.set({ calls: this.s.calls + 1, trace: [...this.s.trace, ...trace], cost: this.s.cost + (j.ok ? j.est_cost : 0) });
    await db.traces.bulkAdd(trace.map((t) => ({ ...t, project: this.project }))).catch(() => {});
    // Router switches get their own line, so a model failure is never a dead end.
    for (const t of trace) {
      if (/breaker 60s/.test(t.outcome)) this.log("router", `${t.outcome.replace(/^error → breaker 60s: /, "").slice(0, 40)} on hop ${t.hop} (${t.model}) → switching to backup model`, "warn");
      else if (/schema fail/.test(t.outcome)) this.log("router", `${t.model} · ${t.outcome.split(":")[0]}`, "warn");
    }
    if (!j.ok) throw new Error(j.error);
    if (j.mode !== "model" && !this.s.modes.includes(j.mode)) this.set({ modes: [...this.s.modes, j.mode] });
    this.log(tag, `${j.model} · ${sec(j.ms)} · ${j.mode === "offline" ? "offline fallback" : "ok"}`, j.mode === "offline" ? "warn" : "ok",
      trace.map((t) => `hop ${t.hop} · ${t.model} · ${t.ms}ms · ~$${t.est_cost.toFixed(5)} · ${t.outcome}`));
    return j.data;
  }

  /* ---------------- READ_PRODUCT → SHEET_REVIEW ---------------- */
  async readProduct() {
    this.set({ busy: true });
    this.go("READ_PRODUCT", "agent", `reading ${this.photos.length} photo(s)`);
    const sheet = await this.task<ProductSheet>("read_product", { photo_count: this.photos.length }, this.photos.map((p) => p.dataUrl));
    this.set({ sheetDraft: sheet, busy: false });
    if (sheet.has_person) {
      this.go("REFUSED", "guard", "refused: a photo appears to include a person, so it can't be used", "error");
      return;
    }
    this.go("SHEET_REVIEW", "gate", "waiting for you to check and lock the product sheet");
  }

  /** Human gate #1. */
  async lockSheet(edited: ProductSheet, brandFacts: string[]) {
    const prev = await db.sheets.where("project").equals(this.project).count();
    const sheet: LockedSheet = { ...edited, version: prev + 1, locked_at: new Date().toISOString(), brand_facts: brandFacts.filter(Boolean).map((claim) => ({ claim, by: "brand" })), photo_count: this.photos.length };
    await db.sheets.add({ project: this.project, sheet });
    this.set({ sheet });
    this.go("SHEET_LOCKED", "gate", `sheet v${sheet.version} locked by you`, "ok");
  }

  private input() {
    return { sheet: this.s.sheet!, brand_story: this.brand_story, description: this.description, tone: this.tone };
  }

  /* ---------------- PLAN → VALIDATE (repair ≤2, escalate) ---------------- */
  async plan() {
    this.set({ busy: true });
    const lessons = await activeLessons();
    if (lessons.length) this.log("memory", `applying ${lessons.length} lesson(s) from earlier runs`, "info", lessons);
    let film: Film | undefined;
    let errs: Issue[] = [];
    for (let attempt = 0; attempt <= MAX_PLAN_REPAIRS; attempt++) {
      this.go("PLAN");
      const extraLessons = errs.length ? [`Your previous plan was rejected by code checks: ${errs.map((e) => e.msg).join(" ")}`] : [];
      film = await this.task<Film>("write_film", { ...this.input(), lessons: [...lessons, ...extraLessons] }, [], { escalate: attempt >= 2 }, attempt ? `write_film · repair ${attempt}` : "write_film");
      this.go("VALIDATE");
      const issues = validateFilm(film, this.s.sheet!);
      errs = errors(issues);
      this.set({ film, issues });
      for (const e of errs) await learn(e.code, e.msg.replace(/Shot \w+ /, "A shot "));
      if (!errs.length) { this.log("validate", `passed 7 validators · ${film.shots.length} shots`, "ok"); break; }
      this.log("validate", `rejected: ${errs[0].msg}${errs.length > 1 ? ` (+${errs.length - 1} more)` : ""} → repairing`, "warn", errs.map((e) => `${e.code} · ${e.msg}`));
    }
    if (errs.length && film) {
      for (const id of [...new Set(errs.map((e) => e.shot).filter(Boolean))] as string[]) {
        const shotErrs = errs.filter((e) => e.shot === id).map((e) => e.msg);
        const fixed: Shot = await this.task<Shot>("revise_shot", { ...this.input(), lessons: [], film, shot_id: id, issues: shotErrs }, [], {}, `revise_shot · ${id}`);
        const cur: Film = film;
        film = { ...cur, shots: cur.shots.map((s): Shot => (s.id === id ? { ...fixed, id } : s)) };
      }
      const issues = validateFilm(film, this.s.sheet!);
      errs = errors(issues);
      this.set({ film, issues });
    }
    if (errs.length) {
      this.set({ error: errs.map((e) => e.msg).join("\n") });
      this.stop("the plan still breaks a rule after every repair, so I stopped rather than show a bad film");
      return false;
    }
    await db.films.add({ project: this.project, round: 0, film: film! });
    return true;
  }

  private async critique(shots: Shot[], tier?: "VISION_HI", tag = "critique") {
    const images = shots.flatMap((s) => sampleFrames(this.bitmaps, s));
    return this.task<Critique>("critique", { shots }, images, tier ? { tier } : {}, tag);
  }

  /** Critique with uncertainty escalation: scores within ±1 of the threshold are re-checked on VISION_HI. */
  private async scoreShots(shots: Shot[], tag: string) {
    const c = await this.critique(shots, undefined, tag);
    const out = new Map(c.shots.map((x) => [x.id, x]));
    const close = c.shots.filter((x) => Math.abs(total(x) - KEEP_THRESHOLD) <= 1).map((x) => x.id);
    if (close.length && !this.stopped) {
      this.log("router", `close call on ${close.join(", ")} → re-checking on VISION_HI`, "info");
      const hi = await this.critique(shots.filter((s) => close.includes(s.id)), "VISION_HI", `${tag} · hi`);
      for (const x of hi.shots) out.set(x.id, x);
    }
    return out;
  }

  /**
   * Revise ONE shot and decide keep-or-revert. Critic takes must pass validators, raise the score,
   * and win a randomised pairwise check. Director takes (a human asked) must pass validators + locality.
   */
  private async reviseOne(old: Shot, round: number, issues: string[], origin: TakeLog["origin"]) {
    let film = this.s.film!;
    this.set({ revising: old.id });
    this.go("REVISE_SHOT");
    const before = Object.fromEntries(film.shots.filter((s) => s.id !== old.id).map((s) => [s.id, hashShot(s)]));
    let cand = await this.task<Shot>("revise_shot", { ...this.input(), lessons: [], film, shot_id: old.id, issues }, [], {}, `revise_shot · ${old.id}`);
    cand = { ...cand, id: old.id, beat: old.beat, duration: old.duration }; // code enforces locality of timing
    const next: Film = { ...film, shots: film.shots.map((s) => (s.id === old.id ? cand : s)) };

    // Locality proof: other shots must be byte-identical.
    const after = Object.fromEntries(next.shots.filter((s) => s.id !== old.id).map((s) => [s.id, hashShot(s)]));
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Locality check failed: a one-shot edit changed another shot.");
    this.log("locality", `${Object.keys(after).length} other shots hash-identical`, "ok");

    const [oldThumb] = [sampleFrames(this.bitmaps, old)[1]];
    const newThumb = sampleFrames(this.bitmaps, cand)[1];
    const take: TakeLog = { shot: old.id, round, origin, oldScore: this.s.scores[old.id] ?? 0, newScore: 0, pairwise: "-", kept: false, reason: "", oldShot: old, newShot: cand, oldThumb, newThumb, oldRubric: this.s.rubric[old.id] };
    const vErrs = errors(validateFilm(next, this.s.sheet!)).filter((e) => !e.shot || e.shot === old.id);
    const scores = { ...this.s.scores }, rubric = { ...this.s.rubric };
    if (vErrs.length) {
      take.reason = `rejected by validators: ${vErrs.map((e) => e.msg).join(" ")}`;
    } else {
      const newCrit = (await this.scoreShots([cand], `critique r${round} · ${old.id}`)).get(cand.id);
      take.newScore = newCrit ? total(newCrit) : 0;
      take.newRubric = newCrit?.scores;
      if (origin === "director") {
        take.kept = true;
        take.reason = `you directed it; passed validators and locality (score ${take.oldScore}→${take.newScore})`;
      } else {
        const newIsA = Math.random() < 0.5;
        const [a, b] = newIsA ? [cand, old] : [old, cand];
        const frames = [...sampleFrames(this.bitmaps, a), ...sampleFrames(this.bitmaps, b)];
        const pw = await this.task<Pairwise>("pairwise", { beat: old.beat, issues, a, b }, frames, {}, `pairwise · ${old.id}`);
        const prefersNew = pw.better === (newIsA ? "A" : "B");
        take.pairwise = pw.better === "same" ? "same" : prefersNew ? "new" : "old";
        take.kept = take.newScore > take.oldScore && prefersNew;
        take.reason = take.kept ? `score up and pairwise prefers new: ${pw.reason}` : `score ${take.oldScore}→${take.newScore}, pairwise ${take.pairwise}: ${pw.reason}`;
      }
      if (take.kept) {
        film = next;
        scores[old.id] = take.newScore;
        if (newCrit) rubric[old.id] = newCrit.scores;
        const oldR = this.s.rubric[old.id];
        for (const k of RUBRIC) if (newCrit && oldR && oldR[k] < 2 && newCrit.scores[k] === 2)
          await learn(`${k} low with camera ${old.camera}`, `use camera ${cand.camera}${cand.caption.length < old.caption.length ? ", shorter caption" : ""}`);
      }
    }
    await db.takes.add({ project: this.project, shot: old.id, round, take: cand, score: take.newScore, kept: take.kept, reason: take.reason, pairwise: take.pairwise });
    this.set({ takes: [...this.s.takes, take], film, scores, rubric, revising: undefined });
    this.log(origin === "director" ? `direct · ${old.id}` : `critique r${round} · ${old.id}`,
      `score ${take.oldScore}/10 → ${take.newScore}/10 · ${take.kept ? "kept" : "reverted"}`, take.kept ? "ok" : "warn", [take.reason, ...diff(old, cand)]);
    return take;
  }

  /* ---------------- RENDER_TEST → CRITIQUE → DECIDE → REVISE_SHOT (≤3 rounds) ---------------- */
  async loop() {
    this.set({ busy: true });
    for (let round = 1; round <= MAX_ROUNDS && !this.stopped; round++) {
      const film = this.s.film!;
      this.set({ round });
      this.go("RENDER_TEST", "render", `round ${round}/3 · ${film.shots.length * 3} test frames`);
      this.go("CRITIQUE");
      const crit = await this.scoreShots(film.shots, `critique r${round}`);
      const scores: Record<string, number> = {}, shotIssues: Record<string, string[]> = {}, rubric: Record<string, Rubric> = {};
      for (const s of film.shots) {
        const c = crit.get(s.id);
        scores[s.id] = c ? total(c) : 0;
        if (c) rubric[s.id] = c.scores;
        shotIssues[s.id] = c ? [...c.issues, ...RUBRIC.filter((k) => c.scores[k] === 0).map((k) => `${k} scored 0`)] : ["critic returned no score"];
      }
      this.set({ scores, shotIssues, rubric });
      const failing = film.shots.filter((s) => scores[s.id] < KEEP_THRESHOLD);
      this.go("DECIDE", "decide", failing.length ? `${failing.map((s) => `${s.id} ${scores[s.id]}/10`).join(", ")} under ${KEEP_THRESHOLD}/10 → revising those only` : `all ${film.shots.length} shots ≥ ${KEEP_THRESHOLD}/10`, failing.length ? "warn" : "ok");
      if (!failing.length) break;
      for (const old of failing) {
        if (this.stopped) break;
        await this.reviseOne(old, round, shotIssues[old.id], "critic");
      }
      await db.films.add({ project: this.project, round, film: this.s.film! });
    }
    this.set({ busy: false });
    if (!this.stopped) this.go("APPROVAL", "gate", "waiting for you to approve the story and narration");
  }

  /** Chat direction: revise one shot from a human note. Allowed only while waiting at approval. */
  async direct(note: string, selected?: string): Promise<string> {
    const film = this.s.film;
    if (!film || this.s.busy || this.stopped) return "I can take directions once the first cut is ready.";
    const shot = targetShot(film, note, selected);
    if (!shot) return "Which shot? Name a beat (origin, material, craft, meaning, reveal), say “shot 3”, or click a clip first.";
    this.log("you", note.slice(0, 120));
    this.set({ busy: true });
    try {
      const take = await this.reviseOne(shot, this.s.round, [`Director note from the brand: ${note.slice(0, 300)}`], "director");
      const changes = diff(take.oldShot, take.newShot);
      return take.kept ? (changes.length ? `${shot.id} (${shot.beat}): ${changes.join("; ")}. Other shots untouched.` : `${shot.id}: no change was needed or possible within the rules.`) : `I couldn't apply that: ${take.reason}`;
    } finally {
      this.set({ busy: false });
      if (!this.stopped) this.go("APPROVAL");
    }
  }

  /** "Regenerate this shot only": critic-gated keep-or-revert on one shot. */
  async regenerate(id: string) {
    const shot = this.s.film?.shots.find((s) => s.id === id);
    if (!shot || this.s.busy || this.stopped) return;
    this.set({ busy: true });
    try { await this.reviseOne(shot, this.s.round, this.s.shotIssues[id]?.length ? this.s.shotIssues[id] : ["Try a stronger take of this shot."], "regenerate"); }
    finally { this.set({ busy: false }); if (!this.stopped) this.go("APPROVAL"); }
  }

  /** Manual edit (camera / line) from the timeline or inspector; validators + locality, no model. */
  editShot(id: string, patch: Partial<Pick<Shot, "camera" | "grade" | "caption" | "narration">>): Issue[] {
    const film = this.s.film!;
    const old = film.shots.find((s) => s.id === id)!;
    const next: Film = { ...film, shots: film.shots.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
    const issues = validateFilm(next, this.s.sheet!);
    const errs = errors(issues).filter((e) => e.shot === id);
    if (errs.length) { this.log("validate", `your edit to ${id} rejected: ${errs[0].msg}`, "warn"); return errs; }
    this.set({ film: next, issues });
    this.log("edit", `${id}: ${diff(old, next.shots.find((s) => s.id === id)!).join("; ")}`, "ok");
    return [];
  }

  /** Human gate #2: approval of story + narration (edits are re-validated by code). */
  approve(edited: Film): Issue[] {
    const issues = validateFilm(edited, this.s.sheet!);
    this.set({ issues });
    if (errors(issues).length) return issues;
    this.set({ film: edited });
    this.go("EXPORT", "gate", "story and narration approved by you", "ok");
    return issues;
  }

  exporting(fmt: string) { this.log("export", `encoding ${fmt} MP4 in your browser`); }
  done() { this.go("DONE", "export", "done · the MP4 never left your browser", "ok"); }
}

function diff(a: Shot, b: Shot): string[] {
  const out: string[] = [];
  for (const k of ["camera", "grade", "caption", "narration", "source", "photo"] as const)
    if (a[k] !== b[k]) out.push(k === "caption" || k === "narration" ? `${k} rewritten` : `${k} ${a[k]} → ${b[k]}`);
  return out;
}
