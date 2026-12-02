"use client";
import { RUBRIC, type Critique, type Film, type LockedSheet, type Pairwise, type ProductSheet, type Shot, type TaskName, type TaskResponse, type TraceEntry } from "@/lib/schemas";
import { errors, validateFilm, type Issue } from "@/lib/validate";
import { sampleFrames } from "@/lib/render";
import { activeLessons, db, learn } from "@/lib/memory";
import { LIMITS } from "@/lib/models.config";

export type Phase =
  | "INTAKE" | "READ_PRODUCT" | "SHEET_REVIEW" | "SHEET_LOCKED" | "PLAN" | "VALIDATE"
  | "RENDER_TEST" | "CRITIQUE" | "DECIDE" | "REVISE_SHOT" | "APPROVAL" | "EXPORT" | "DONE" | "STOPPED" | "REFUSED";

export type LogLine = { at: string; phase: Phase; msg: string; kind?: "info" | "ok" | "warn" | "error" };
export type TakeLog = { shot: string; round: number; oldScore: number; newScore: number; pairwise: string; kept: boolean; reason: string };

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
  shotIssues: Record<string, string[]>;
  takes: TakeLog[];
  log: LogLine[];
  trace: TraceEntry[];
  modes: string[];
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

export class Orchestrator {
  s: OrchState = { phase: "INTAKE", round: 0, calls: 0, cost: 0, issues: [], scores: {}, shotIssues: {}, takes: [], log: [], trace: [], modes: [] };
  private ctl = new AbortController();
  constructor(
    public project: string,
    public photos: { dataUrl: string; bitmap: ImageBitmap }[],
    public brand_story: string,
    public description: string,
    private onUpdate: (s: OrchState) => void,
  ) {}

  private set(p: Partial<OrchState>) { this.s = { ...this.s, ...p }; this.onUpdate(this.s); }
  private log(msg: string, kind: LogLine["kind"] = "info") {
    this.set({ log: [...this.s.log, { at: new Date().toLocaleTimeString(), phase: this.s.phase, msg, kind }] });
  }
  private go(phase: Phase, msg?: string) { this.set({ phase }); if (msg) this.log(msg); }
  get stopped() { return this.ctl.signal.aborted; }

  stop(reason = "Stopped by you. The best take so far is kept.") {
    if (this.stopped) return;
    this.ctl.abort();
    this.go("STOPPED", reason);
  }

  /** One tool call = one server route = one model task. */
  private async task<T>(name: TaskName, input: unknown, images: string[] = [], extra: Record<string, unknown> = {}): Promise<T> {
    if (this.stopped) throw new Error("stopped");
    if (this.s.calls >= LIMITS.callsPerFilm) { this.stop(`Call cap (${LIMITS.callsPerFilm}) reached. Best-so-far kept.`); throw new Error("stopped"); }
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
    if (!j.ok) throw new Error(j.error);
    if (j.mode !== "model" && !this.s.modes.includes(j.mode)) this.set({ modes: [...this.s.modes, j.mode] });
    const switched = trace.filter((t) => !t.outcome.startsWith("ok")).length;
    this.log(`${name} → ${j.model} (hop ${j.hop}, ${j.ms} ms${switched ? `, ${switched} fallback step(s)` : ""}${j.mode === "offline" ? ", OFFLINE code fallback" : ""})`, j.mode === "offline" ? "warn" : "ok");
    return j.data;
  }

  /* ---------------- READ_PRODUCT → SHEET_REVIEW ---------------- */
  async readProduct() {
    this.go("READ_PRODUCT", "Reading the product from your photos…");
    const sheet = await this.task<ProductSheet>("read_product", { photo_count: this.photos.length }, this.photos.map((p) => p.dataUrl));
    if (sheet.has_person) {
      this.set({ sheetDraft: sheet });
      this.go("REFUSED", "A photo appears to show a person. Virasat only works with product-only photos. Please remove it and start again.");
      return;
    }
    this.set({ sheetDraft: sheet });
    this.go("SHEET_REVIEW", "Check the product sheet. Nothing is used until you lock it.");
  }

  /** Human gate #1. */
  async lockSheet(edited: ProductSheet, brandFacts: string[]) {
    const prev = await db.sheets.where("project").equals(this.project).count();
    const sheet: LockedSheet = { ...edited, version: prev + 1, locked_at: new Date().toISOString(), brand_facts: brandFacts.filter(Boolean).map((claim) => ({ claim, by: "brand" })), photo_count: this.photos.length };
    await db.sheets.add({ project: this.project, sheet });
    this.set({ sheet });
    this.go("SHEET_LOCKED", `Sheet v${sheet.version} locked.`);
  }

  private input() {
    return { sheet: this.s.sheet!, brand_story: this.brand_story, description: this.description };
  }

  /* ---------------- PLAN → VALIDATE (repair ≤2, escalate) ---------------- */
  async plan() {
    const lessons = await activeLessons();
    if (lessons.length) this.log(`Using ${lessons.length} lesson(s) from earlier runs.`);
    let film: Film | undefined;
    let errs: Issue[] = [];
    for (let attempt = 0; attempt <= MAX_PLAN_REPAIRS; attempt++) {
      this.go("PLAN", attempt ? `Repairing the plan (try ${attempt}/${MAX_PLAN_REPAIRS})…` : "Writing the film plan…");
      const extraLessons = errs.length ? [`Your previous plan was rejected by code checks: ${errs.map((e) => e.msg).join(" ")}`] : [];
      film = await this.task<Film>("write_film", { ...this.input(), lessons: [...lessons, ...extraLessons] }, [], { escalate: attempt >= 2 });
      this.go("VALIDATE");
      const issues = validateFilm(film, this.s.sheet!);
      errs = errors(issues);
      this.set({ film, issues });
      for (const e of errs) await learn(e.code, e.msg.replace(/Shot \w+ /, "A shot "));
      if (!errs.length) { this.log(`Plan passed all code validators (${film.shots.length} shots).`, "ok"); break; }
      this.log(`Validators rejected the plan: ${errs.length} error(s).`, "warn");
    }
    // Last resort: fix failing shots one by one.
    if (errs.length && film) {
      for (const id of [...new Set(errs.map((e) => e.shot).filter(Boolean))] as string[]) {
        const shotErrs = errs.filter((e) => e.shot === id).map((e) => e.msg);
        const fixed: Shot = await this.task<Shot>("revise_shot", { ...this.input(), lessons: [], film, shot_id: id, issues: shotErrs });
        const cur: Film = film;
        film = { ...cur, shots: cur.shots.map((s): Shot => (s.id === id ? { ...fixed, id } : s)) };
      }
      const issues = validateFilm(film, this.s.sheet!);
      errs = errors(issues);
      this.set({ film, issues });
    }
    if (errs.length) {
      this.set({ error: errs.map((e) => e.msg).join("\n") });
      this.stop("The plan still breaks a rule after every repair, so I stopped rather than show you a bad film.");
      return false;
    }
    await db.films.add({ project: this.project, round: 0, film: film! });
    return true;
  }

  private async critique(shots: Shot[], tier?: "VISION_HI") {
    const images = shots.flatMap((s) => sampleFrames(this.photos.map((p) => p.bitmap), s));
    return this.task<Critique>("critique", { shots }, images, tier ? { tier } : {});
  }

  /** Critique with uncertainty escalation: scores within ±1 of the threshold are re-checked on VISION_HI. */
  private async scoreShots(shots: Shot[]) {
    const c = await this.critique(shots);
    const out = new Map(c.shots.map((x) => [x.id, x]));
    const close = c.shots.filter((x) => Math.abs(total(x) - KEEP_THRESHOLD) <= 1).map((x) => x.id);
    if (close.length && !this.stopped) {
      this.log(`Close call on ${close.join(", ")}; re-checking with the stronger vision tier.`);
      const hi = await this.critique(shots.filter((s) => close.includes(s.id)), "VISION_HI");
      for (const x of hi.shots) out.set(x.id, x);
    }
    return out;
  }

  /* ---------------- RENDER_TEST → CRITIQUE → DECIDE → REVISE_SHOT (≤3 rounds) ---------------- */
  async loop() {
    let film = this.s.film!;
    for (let round = 1; round <= MAX_ROUNDS && !this.stopped; round++) {
      this.set({ round });
      this.go("RENDER_TEST", `Round ${round}: rendering 3 test frames per shot.`);
      this.go("CRITIQUE", "Critic is scoring the frames…");
      const crit = await this.scoreShots(film.shots);
      const scores: Record<string, number> = {}, shotIssues: Record<string, string[]> = {};
      for (const s of film.shots) {
        const c = crit.get(s.id);
        scores[s.id] = c ? total(c) : 0;
        shotIssues[s.id] = c ? [...c.issues, ...RUBRIC.filter((k) => c.scores[k] === 0).map((k) => `${k} scored 0`)] : ["critic returned no score"];
      }
      this.set({ scores, shotIssues });
      const failing = film.shots.filter((s) => scores[s.id] < KEEP_THRESHOLD);
      this.go("DECIDE", failing.length ? `${failing.length} shot(s) under ${KEEP_THRESHOLD}/10: ${failing.map((s) => s.id).join(", ")}.` : "Every shot meets the bar.");
      if (!failing.length) break;

      for (const old of failing) {
        if (this.stopped) break;
        this.go("REVISE_SHOT", `Revising ${old.id} only (issues: ${shotIssues[old.id].join("; ") || "low score"}).`);
        const before = Object.fromEntries(film.shots.filter((s) => s.id !== old.id).map((s) => [s.id, hashShot(s)]));
        let cand = await this.task<Shot>("revise_shot", { ...this.input(), lessons: [], film, shot_id: old.id, issues: shotIssues[old.id] });
        cand = { ...cand, id: old.id, beat: old.beat, duration: old.duration }; // code enforces locality of timing
        const next: Film = { ...film, shots: film.shots.map((s) => (s.id === old.id ? cand : s)) };

        // Locality proof: other shots must be byte-identical.
        const after = Object.fromEntries(next.shots.filter((s) => s.id !== old.id).map((s) => [s.id, hashShot(s)]));
        if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Locality check failed: a one-shot edit changed another shot.");

        const take: TakeLog = { shot: old.id, round, oldScore: scores[old.id], newScore: 0, pairwise: "-", kept: false, reason: "" };
        const vErrs = errors(validateFilm(next, this.s.sheet!)).filter((e) => !e.shot || e.shot === old.id);
        if (vErrs.length) {
          take.reason = `rejected by validators: ${vErrs.map((e) => e.code).join(", ")}`;
        } else {
          const newCrit = (await this.scoreShots([cand])).get(cand.id);
          take.newScore = newCrit ? total(newCrit) : 0;
          // Pairwise with randomised A/B order.
          const newIsA = Math.random() < 0.5;
          const [a, b] = newIsA ? [cand, old] : [old, cand];
          const frames = [...sampleFrames(this.photos.map((p) => p.bitmap), a), ...sampleFrames(this.photos.map((p) => p.bitmap), b)];
          const pw = await this.task<Pairwise>("pairwise", { beat: old.beat, issues: shotIssues[old.id], a, b }, frames);
          const prefersNew = pw.better === (newIsA ? "A" : "B");
          take.pairwise = pw.better === "same" ? "same" : prefersNew ? "new" : "old";
          take.kept = take.newScore > take.oldScore && prefersNew;
          take.reason = take.kept ? `score ${take.oldScore}→${take.newScore} and pairwise prefers new (${pw.reason})` : `kept old: score ${take.oldScore}→${take.newScore}, pairwise ${take.pairwise} (${pw.reason})`;
          if (take.kept) {
            film = next;
            scores[old.id] = take.newScore;
            for (const k of RUBRIC) if (newCrit && crit.get(old.id)?.scores[k] !== undefined && crit.get(old.id)!.scores[k] < 2 && newCrit.scores[k] === 2)
              await learn(`${k} low with camera ${old.camera}`, `use camera ${cand.camera}${cand.caption.length < old.caption.length ? ", shorter caption" : ""}`);
          }
        }
        await db.takes.add({ project: this.project, shot: old.id, round, take: cand, score: take.newScore, kept: take.kept, reason: take.reason, pairwise: take.pairwise });
        this.set({ takes: [...this.s.takes, take], film, scores });
        this.log(`${old.id}: ${take.kept ? "KEPT new take" : "kept old take"} (${take.reason})`, take.kept ? "ok" : "warn");
      }
      await db.films.add({ project: this.project, round, film });
    }
    if (!this.stopped) this.go("APPROVAL", "Review the story and narration. Nothing is exported until you approve.");
  }

  /** Human gate #2: approval of story + narration (edits are re-validated by code). */
  approve(edited: Film): Issue[] {
    const issues = validateFilm(edited, this.s.sheet!);
    this.set({ issues });
    if (errors(issues).length) return issues;
    this.set({ film: edited });
    this.go("EXPORT", "Approved. Confirm export when ready.");
    return issues;
  }

  done() { this.go("DONE", "Exported. The MP4 never left your browser."); }
}
