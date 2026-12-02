"use client";
import { useEffect, useRef, useState } from "react";
import { Square, TriangleAlert, WifiOff, Wallet, Check } from "lucide-react";
import { Orchestrator, type OrchState, type Phase, type Tone } from "@/lib/orchestrator";
import { db, deleteEverything } from "@/lib/memory";
import { downscale, exportMp4, type Format } from "@/lib/render";
import type { Film, ProductSheet, Shot } from "@/lib/schemas";
import { MAX_MB, MAX_PHOTOS, MAX_TEXT, type Photo } from "@/components/start";
import { Landing } from "@/components/landing";
import biasResults from "@/evals/bias-results.json";

const BIAS = { groups: new Set(biasResults.rows.map((r: { group: string }) => r.group)).size, leaks: biasResults.summary.identity_leaks.length, spread: biasResults.summary.word_spread };
import { AgentPane, Inspector, Preview, Timeline } from "@/components/studio";
import { ApproveGate, ExportGate, Refused, SheetGate, type ExportJob } from "@/components/gates";

const STATUS: Record<Phase, string> = {
  INTAKE: "ready", READ_PRODUCT: "reading photos", SHEET_REVIEW: "waiting for you · sheet review", SHEET_LOCKED: "sheet locked",
  PLAN: "planning", VALIDATE: "validating", RENDER_TEST: "rendering test frames", CRITIQUE: "critiquing", DECIDE: "deciding",
  REVISE_SHOT: "revising one shot", APPROVAL: "waiting for you · approval", EXPORT: "ready to export", DONE: "done", STOPPED: "stopped · best take kept", REFUSED: "refused",
};

export default function Home() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [story, setStory] = useState("");
  const [desc, setDesc] = useState("");
  const [rights, setRights] = useState(false);
  const [tone, setTone] = useState<Tone>("Heritage story");
  const [fmt, setFmt] = useState<Format>("9:16");
  const [msg, setMsg] = useState("");
  const [st, setSt] = useState<OrchState | null>(null);
  const [selected, setSelected] = useState<string>();
  const [tab, setTab] = useState<"sheet" | "shot" | "takes" | "trace">("sheet");
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [showApprove, setShowApprove] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showSheet, setShowSheet] = useState(true);
  const [jobs, setJobs] = useState<ExportJob[]>([]);
  const orch = useRef<Orchestrator | null>(null);
  const exportCtl = useRef<AbortController | null>(null);
  const seen = useRef(new Set<Phase>());

  const phase: Phase = st?.phase ?? "INTAKE";
  const film = st?.film;
  const busy = !!st?.busy;
  const canEdit = phase === "APPROVAL" && !busy;

  // Open each gate once when the orchestrator reaches it; select the first shot when a film appears.
  useEffect(() => {
    if (seen.current.has(phase)) return;
    seen.current.add(phase);
    if (phase === "APPROVAL") setShowApprove(true);
    if (phase === "EXPORT") setShowExport(true);
    if (phase === "SHEET_LOCKED") setTab("shot");
  }, [phase]);
  useEffect(() => { if (film && !selected) setSelected(film.shots[0].id); }, [film, selected]);

  async function addFiles(files: FileList | File[]) {
    setMsg("");
    const next = [...photos];
    for (const f of Array.from(files)) {
      if (next.length >= MAX_PHOTOS) { setMsg(`At most ${MAX_PHOTOS} photos.`); break; }
      if (!f.type.startsWith("image/")) { setMsg(`${f.name} isn't an image.`); continue; }
      if (f.size > MAX_MB * 1024 * 1024) { setMsg(`${f.name} is over ${MAX_MB} MB.`); continue; }
      const { dataUrl, bitmap } = await downscale(f, 1024);
      next.push({ dataUrl, bitmap, blob: f });
    }
    setPhotos(next);
  }

  const fail = (e: unknown) => {
    const m = (e as Error).message;
    if (m !== "stopped" && !/abort/i.test(m)) orch.current?.log("error", m, "error");
  };

  async function start() {
    const project = crypto.randomUUID();
    await db.projects.add({ id: project, created: new Date().toISOString(), brand_story: story, description: desc });
    await db.photos.bulkAdd(photos.map((p, idx) => ({ project, idx, blob: p.blob, dataUrl: p.dataUrl })));
    const o = new Orchestrator(project, photos, story.slice(0, MAX_TEXT), desc.slice(0, MAX_TEXT), (s) => setSt({ ...s }), tone);
    orch.current = o;
    try { await o.readProduct(); } catch (e) { fail(e); }
  }

  async function lock(sheet: ProductSheet, facts: string[]) {
    const o = orch.current!;
    try {
      await o.lockSheet(sheet, facts);
      if (await o.plan()) await o.loop();
    } catch (e) { fail(e); }
  }

  async function direct(note: string) {
    const o = orch.current!;
    try { const reply = await o.direct(note, selected); o.log("agent", reply, "info"); } catch (e) { fail(e); }
  }

  function editShot(id: string, patch: Partial<Shot>) { orch.current?.editShot(id, patch); }

  function approve(f: Film) {
    const issues = orch.current!.approve(f);
    if (!issues.some((i) => i.level === "error")) setShowApprove(false);
    return issues;
  }

  async function runExport(fmts: Format[]) {
    const o = orch.current!;
    exportCtl.current = new AbortController();
    setJobs(fmts.map((f) => ({ fmt: f, progress: 0 })));
    for (const f of fmts) {
      o.exporting(f);
      try {
        const blob = await exportMp4(o.photos.map((p) => p.bitmap), o.s.film!, (p) => setJobs((js) => js.map((j) => (j.fmt === f ? { ...j, progress: p } : j))), exportCtl.current.signal, f);
        const url = URL.createObjectURL(blob);
        setJobs((js) => js.map((j) => (j.fmt === f ? { ...j, progress: 1, url } : j)));
      } catch (e) {
        const m = (e as Error).message;
        setJobs((js) => js.map((j) => (j.fmt === f ? { ...j, error: m === "stopped" ? "stopped" : m } : j)));
        if (m === "stopped") break;
      }
    }
    if (o.s.phase === "EXPORT") o.done();
  }

  const restart = () => location.reload();
  const onDelete = () => { if (confirm("Delete every project, photo, film and lesson stored in this browser? This can't be undone.")) deleteEverything(); };

  const placeholder = phase === "READ_PRODUCT" ? "reading photos…\nread_product → VISION_HI"
    : phase === "SHEET_REVIEW" ? "waiting for you\nlock the product sheet to start planning"
    : ["SHEET_LOCKED", "PLAN", "VALIDATE"].includes(phase) ? "planning the film…\nwrite_film → PLAN → 7 validators"
    : phase === "STOPPED" ? "stopped before a plan passed validation\nsee the agent log for why"
    : "";

  const running = busy || ["READ_PRODUCT", "SHEET_LOCKED", "PLAN", "VALIDATE", "RENDER_TEST", "CRITIQUE", "DECIDE", "REVISE_SHOT"].includes(phase);

  return (
    <div className={st ? "app" : ""}>
      {st && <header className="topbar">
        <span className="wordmark">Virasat<i>.</i></span>
        {st && (
          <span className="phase mono">
            <span className={`pulse ${running ? "" : phase === "STOPPED" || phase === "REFUSED" ? "err" : "idle"}`} />
            {STATUS[phase]}{phase === "CRITIQUE" || phase === "REVISE_SHOT" || phase === "DECIDE" ? ` · round ${st.round} of 3` : ""}{st.revising ? ` · ${st.revising}` : ""}
          </span>
        )}
        <span className="spacer" />
        {st && <span className="mono dim" title="Estimated from token counts × list price">{st.calls}/40 calls · est. ${st.cost.toFixed(4)}</span>}
        {st && running && <button className="btn stop sm" onClick={() => orch.current?.stop()}><Square size={11} fill="currentColor" /> Stop</button>}
        {film && (phase === "APPROVAL" || phase === "STOPPED") && !busy && <button className="btn primary sm" onClick={() => setShowApprove(true)}><Check size={14} /> Approve story</button>}
        {film && (phase === "EXPORT" || phase === "DONE") && <button className="btn primary sm" onClick={() => setShowExport(true)}>Export MP4</button>}
        {st && <button className="btn ghost sm" onClick={restart}>New film</button>}
      </header>}

      {st?.modes.includes("offline") && <div className="banner warn"><WifiOff size={14} /><span><b>Offline mode.</b> No model was reachable, so deterministic code stood in for some steps (marked <span className="mono">offline</span> in the log). It can&apos;t see your photos, and its critic scores are heuristics.</span></div>}
      {st?.modes.includes("free_only") && <div className="banner warn"><Wallet size={14} /><span><b>Budget reached.</b> Only free models are used for the rest of this film.</span></div>}
      {st?.error && <div className="banner err"><TriangleAlert size={14} /><span style={{ whiteSpace: "pre-wrap" }}><b>Stopped on a rule.</b> {st.error}</span></div>}

      {!st && (
        <Landing bias={BIAS} photos={photos} addFiles={addFiles} removePhoto={(i) => setPhotos(photos.filter((_, j) => j !== i))} story={story} setStory={setStory} desc={desc} setDesc={setDesc}
          rights={rights} setRights={setRights} tone={tone} setTone={setTone} fmt={fmt} setFmt={setFmt} onStart={start} onDelete={onDelete} msg={msg} />
      )}

      {st && (
        <main className="studio">
          <AgentPane log={st.log} canDirect={phase === "APPROVAL"} busy={busy} onDirect={direct} />
          <Preview film={film} photos={photos} fmt={fmt} t={t} setT={setT} playing={playing} setPlaying={setPlaying} placeholder={placeholder} />
          <Inspector st={st} film={film} selected={selected} tab={tab} setTab={setTab} canEdit={canEdit} onEdit={editShot} sheetDraft={st.sheetDraft} onReviewSheet={() => setShowSheet(true)} />
          <Timeline film={film} photos={photos} t={t} setT={(n) => { setPlaying(false); setT(n); }} selected={selected} setSelected={(id) => { setSelected(id); if (tab === "sheet" || tab === "trace") setTab("shot"); }}
            revising={st.revising} scores={st.scores} canEdit={canEdit} onRegenerate={(id) => orch.current?.regenerate(id).catch(fail)} onCamera={(id, cam) => editShot(id, { camera: cam })}
            onEditLine={(id) => { setSelected(id); setTab("shot"); setTimeout(() => document.getElementById(`line-${id}`)?.focus(), 50); }} />
        </main>
      )}

      {phase === "SHEET_REVIEW" && st?.sheetDraft && showSheet && <SheetGate draft={st.sheetDraft} photos={photos} onLock={lock} />}
      {showApprove && film && st?.sheet && <ApproveGate film={film} sheet={st.sheet} onApprove={approve} onClose={() => setShowApprove(false)} />}
      {showExport && film && <ExportGate film={film} defaultFmt={fmt} jobs={jobs} onExport={runExport} onCancel={() => exportCtl.current?.abort()} onClose={() => setShowExport(false)} />}
      {phase === "REFUSED" && <Refused onRestart={restart} />}
    </div>
  );
}
