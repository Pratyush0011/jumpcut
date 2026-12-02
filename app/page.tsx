"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { EditPlan, TaskResponse, Transcript } from "@/lib/schemas";
import { ingest, type Ingest } from "@/lib/reel/ingest";
import { buildTimeline, cleanSegments, validatePlan, validateTimeline, type Issue, type Seg, type Timeline } from "@/lib/reel/timeline";
import { drawFrame, exportReel, playTimeline, W, H } from "@/lib/reel/draw";

type Phase = "INTAKE" | "INGEST" | "TRANSCRIBE" | "PLAN" | "VALIDATE" | "REVIEW" | "EXPORT" | "DONE" | "STOPPED";
type Line = { tag: string; msg: string; kind?: "ok" | "warn" | "err" | "fix" };

/** Seeded from the creator's editing handoff: the standing rules every plan must follow. */
const DEFAULT_MEMORY = [
  "No gaps while I speak: inserted pauses lose attention. Cut silences, never add them.",
  "Hook speaks from frame one; a spoken line plus a bold on-screen line together.",
  "Titles stay on screen 2-3 s, in the sky above my head, on yellow highlighter boxes.",
  "Use the page name (handle), not my personal name, on the lower third.",
  "Vox documentary style: simulated wide/medium/close angles, cut mid-sentence; snap zoom on the turn.",
  "Captions short: 1-4 words, the spoken word boxed in yellow; key words and numbers in yellow.",
  "I cut my own takes; only drop obvious retakes and false starts.",
  "On-screen facts must be exactly what I said. Never round or invent a number.",
  "Trial reels: same body, only the opening changes, so the hooks can be compared.",
];
const MEM_KEY = "jumpcut.memory.v1";
const MAX_PLAN_ROUNDS = 3;

export default function Jumpcut() {
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [handle, setHandle] = useState("@pratyushontrack");
  const [rotate, setRotate] = useState(false);
  const [rights, setRights] = useState(false);
  const [memory, setMemory] = useState<string[]>(DEFAULT_MEMORY);
  const [phase, setPhase] = useState<Phase>("INTAKE");
  const [log, setLog] = useState<Line[]>([]);
  const [segs, setSegs] = useState<Seg[]>([]);
  const [plan, setPlan] = useState<EditPlan | null>(null);
  const [tls, setTls] = useState<Timeline[]>([]);
  const [active, setActive] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [calls, setCalls] = useState(0);
  const [cost, setCost] = useState(0);
  const [mode, setMode] = useState<string>("");
  const [outs, setOuts] = useState<{ hook: string; url?: string; ext?: string; p: number; err?: string }[]>([]);
  const [playing, setPlaying] = useState(false);
  const ing = useRef<Ingest | null>(null);
  const ctl = useRef<AbortController>(new AbortController());
  const playCtl = useRef<AbortController | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => { try { const m = JSON.parse(localStorage.getItem(MEM_KEY) ?? "null"); if (Array.isArray(m) && m.length) setMemory(m); } catch {} }, []);
  const saveMemory = (m: string[]) => { setMemory(m); localStorage.setItem(MEM_KEY, JSON.stringify(m)); };

  const say = (tag: string, msg: string, kind?: Line["kind"]) => setLog((l) => [...l, { tag, msg, kind }]);
  const tl = tls[active];
  const opts = useMemo(() => ({ handle: handle.startsWith("@") ? handle : `@${handle}`, rotate }), [handle, rotate]);

  // draw a still whenever the timeline or options change
  useEffect(() => {
    const c = canvas.current, v = video.current;
    if (!c || !v || !tl || playing) return;
    const ctx = c.getContext("2d")!;
    const draw = () => drawFrame(ctx, v, tl, 1.0, opts);
    v.currentTime = tl.clips[0]?.s0 + 1.0 || 0;
    v.addEventListener("seeked", draw, { once: true });
  }, [tl, opts, playing]);

  async function task<T>(name: string, input: unknown, audio?: string): Promise<{ data: T; model: string; mode: string }> {
    const r = await fetch(`/api/task/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input, audio, filmId: "jumpcut" }), signal: ctl.current.signal });
    const j = (await r.json()) as TaskResponse<T>;
    setCalls((n) => n + j.trace.length);
    if (!j.ok) throw new Error(j.error);
    setCost((c) => c + j.est_cost);
    if (j.mode !== "model") setMode(j.mode);
    say(name, `${j.model} · ${(j.ms / 1000).toFixed(1)} s · hop ${j.hop}${j.mode === "offline" ? " · OFFLINE fallback (no model reachable)" : ""}`, j.mode === "offline" ? "warn" : "ok");
    return { data: j.data, model: j.model, mode: j.mode };
  }

  async function start() {
    if (!file || !rights) return;
    ctl.current = new AbortController();
    setBusy(true); setLog([]); setOuts([]);
    try {
      setPhase("INGEST");
      say("ingest", "decoding audio, finding speech and silence by loudness (code)");
      const g = await ingest(file, url);
      ing.current = g;
      const long = g.silences.filter(([a, b]) => b - a >= 0.45);
      say("ingest", `${g.duration.toFixed(1)} s · ${g.w}×${g.h}${g.w > g.h ? " · landscape: will crop to 9:16" : ""} · ${g.regions.length} speech regions · ${long.length} pauses ≥ 0.45 s to cut`, "ok");

      setPhase("TRANSCRIBE");
      say("transcribe", "sending 16 kHz mono audio to the AUDIO tier");
      const t = await task<Transcript>("transcribe", { duration: g.duration, regions: g.regions }, g.wav);
      const cleaned = cleanSegments(t.data.segments, g.duration);
      cleaned.issues.forEach((i) => say("validate", i.msg, "fix"));
      if (!cleaned.segs.length) throw new Error("No speech found in the clip.");
      setSegs(cleaned.segs);
      say("transcribe", `${cleaned.segs.length} segments, ${cleaned.segs.reduce((a, s) => a + s.text.split(/\s+/).filter(Boolean).length, 0)} words`, "ok");
      await replan(cleaned.segs, "");
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  /** PLAN → VALIDATE loop: model proposes, code checks every rule, errors go back verbatim. */
  async function replan(s: Seg[], creatorNote: string) {
    const g = ing.current!;
    let issues: string[] = [];
    for (let round = 1; round <= MAX_PLAN_ROUNDS; round++) {
      if (ctl.current.signal.aborted) throw new Error("stopped");
      setPhase("PLAN");
      say("plan", `round ${round} of ${MAX_PLAN_ROUNDS}${issues.length ? ` · fixing ${issues.length} rejected rule(s)` : ""}`);
      const p = (await task<EditPlan>("plan_edit", { segments: s, memory, note: creatorNote, issues })).data;
      setPhase("VALIDATE");
      const all: Issue[] = validatePlan(p, s);
      const built: Timeline[] = [];
      if (!all.some((i) => i.level === "error")) {
        for (const h of p.hooks) {
          const b = buildTimeline(p, h.id, s, g.silences, g.duration);
          all.push(...b.issues, ...validateTimeline(b.tl, g.silences));
          built.push(b.tl);
        }
      }
      const errs = all.filter((i) => i.level === "error");
      all.filter((i) => i.level !== "error").forEach((i) => say("validate", i.msg, i.level === "fixed" ? "fix" : "warn"));
      if (!errs.length) {
        say("validate", `plan passed every rule · ${built.map((b) => `${b.hook} ${b.dur.toFixed(1)} s`).join(" · ")}`, "ok");
        p.notes.forEach((n) => say("agent", n));
        setPlan(p); setTls(built); setActive(0); setPhase("REVIEW");
        return;
      }
      errs.forEach((i) => say("validate", `rejected: ${i.msg}`, "err"));
      issues = errs.map((i) => i.msg);
    }
    // never ship a plan that breaks a rule: fall back to the safe plan (keep everything, no text)
    say("validate", `no plan passed in ${MAX_PLAN_ROUNDS} rounds; using the safe plan (no cuts, no on-screen text)`, "warn");
    const safe: EditPlan = { title: "", location: "", hooks: [{ id: "A", label: "original order", open_with: -1, on_screen: "" }], drop: [], highlights: [], punch_ins: [], notes: [] };
    const b = buildTimeline(safe, "A", s, g.silences, g.duration);
    setPlan(safe); setTls([b.tl]); setActive(0); setPhase("REVIEW");
  }

  async function direct() {
    const n = note.trim();
    if (!n) return;
    const m = [...memory, n].slice(-20);
    saveMemory(m);
    say("memory", `saved your note as a standing rule: "${n}"`, "ok");
    setNote("");
    ctl.current = new AbortController();
    setBusy(true);
    try { await replan(segs, n); } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function play() {
    const v = video.current, c = canvas.current;
    if (!v || !c || !tl) return;
    if (playing) { playCtl.current?.abort(); return; }
    playCtl.current = new AbortController();
    setPlaying(true);
    const ctx = c.getContext("2d")!;
    try { await playTimeline(v, tl, (o) => drawFrame(ctx, v, tl, o, opts), playCtl.current.signal); } finally { v.pause(); setPlaying(false); }
  }

  async function exportAll() {
    if (!confirm(`Export ${tls.length} reel(s) in real time (about ${Math.ceil(tls.reduce((a, t) => a + t.dur + 1.5, 0))} s)? Files stay on this computer; nothing is posted.`)) return;
    ctl.current = new AbortController();
    setPhase("EXPORT"); setBusy(true);
    setOuts(tls.map((t) => ({ hook: t.hook, p: 0 })));
    for (const t of tls) {
      try {
        say("export", `rendering variant ${t.hook} (${t.label})`);
        const r = await exportReel(url, t, opts, (p) => setOuts((o) => o.map((x) => (x.hook === t.hook ? { ...x, p } : x))), ctl.current.signal);
        setOuts((o) => o.map((x) => (x.hook === t.hook ? { ...x, p: 1, url: URL.createObjectURL(r.blob), ext: r.ext } : x)));
        say("export", `variant ${t.hook} ready · ${(r.blob.size / 1e6).toFixed(1)} MB ${r.ext}`, "ok");
      } catch (e) {
        const m = (e as Error).message;
        setOuts((o) => o.map((x) => (x.hook === t.hook ? { ...x, err: m } : x)));
        if (m === "stopped") break;
      }
    }
    setBusy(false); setPhase(ctl.current.signal.aborted ? "STOPPED" : "DONE");
  }

  function stop() { ctl.current.abort(); playCtl.current?.abort(); say("stop", "stopped by you · best plan so far kept", "warn"); setBusy(false); if (phase !== "REVIEW") setPhase(plan ? "REVIEW" : "STOPPED"); }
  function fail(e: unknown) { const m = (e as Error).message; if (m === "stopped" || /abort/i.test(m)) return; say("error", m, "err"); setPhase(plan ? "REVIEW" : "STOPPED"); }

  const dropped = new Set(plan?.drop ?? []);
  const hookSeg = new Map((plan?.hooks ?? []).filter((h) => h.open_with >= 0).map((h) => [h.open_with, h.id]));

  return (
    <div className="jc">
      <style>{CSS}</style>
      <header className="jc-top">
        <b className="jc-logo">Jumpcut<i>.</i></b>
        <span className="jc-sub">the editing agent for talking-head reels</span>
        <span className="jc-phase"><span className={`dot ${busy ? "on" : ""}`} />{phase}</span>
        <span className="sp" />
        <span className="mono dim">{calls} model calls · est. ${cost.toFixed(4)}{mode ? ` · ${mode}` : ""}</span>
        {busy && <button className="b stop" onClick={stop}>■ Stop</button>}
      </header>

      <main className="jc-grid">
        <section className="col">
          <h3>1 · Your recording</h3>
          <label className="drop">
            <input type="file" accept="video/*" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; setFile(f); setUrl(URL.createObjectURL(f)); }} />
            {file ? <span>{file.name} · {(file.size / 1e6).toFixed(0)} MB</span> : <span>Drop a talking-head clip (≤ 90 s, takes already trimmed)</span>}
          </label>
          <label className="row">Page handle <input value={handle} onChange={(e) => setHandle(e.target.value)} /></label>
          <label className="row"><input type="checkbox" checked={rotate} onChange={(e) => setRotate(e.target.checked)} /> Footage is sideways (rotate 90°)</label>
          <label className="row"><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /> This is my footage and I have the right to edit it</label>
          <button className="b primary" disabled={!file || !rights || busy} onClick={start}>Edit my reel</button>

          <h3>Creator memory <span className="dim">({memory.length} rules · stored in this browser)</span></h3>
          <ul className="mem">{memory.map((m, i) => <li key={i}>{m}<button title="forget" onClick={() => saveMemory(memory.filter((_, j) => j !== i))}>×</button></li>)}</ul>
          <button className="b ghost" onClick={() => saveMemory(DEFAULT_MEMORY)}>Reset to handoff rules</button>
        </section>

        <section className="col center">
          <div className="tabs">{tls.map((t, i) => <button key={t.hook} className={i === active ? "on" : ""} onClick={() => { playCtl.current?.abort(); setActive(i); }}>Hook {t.hook} · {t.label} · {t.dur.toFixed(1)} s</button>)}</div>
          <div className="stage">
            <canvas ref={canvas} width={W} height={H} />
            {!tl && <div className="ph">{phase === "INTAKE" ? "your reel appears here" : `${phase.toLowerCase()}…`}</div>}
          </div>
          <video ref={video} src={url || undefined} playsInline preload="auto" style={{ display: "none" }} />
          {tl && <div className="ctrls">
            <button className="b" onClick={play} disabled={busy}>{playing ? "■ Stop preview" : "▶ Preview"}</button>
            <button className="b primary" onClick={exportAll} disabled={busy || playing}>Approve & export {tls.length} reel{tls.length > 1 ? "s" : ""}</button>
          </div>}
          {outs.length > 0 && <div className="outs">{outs.map((o) => <div key={o.hook}>Hook {o.hook}: {o.url ? <a href={o.url} download={`reel-hook-${o.hook}.${o.ext}`}>download .{o.ext}</a> : o.err ? <span className="err">{o.err}</span> : <progress value={o.p} max={1} />}</div>)}</div>}
          {tl && <p className="dim small">Claude can&apos;t watch or listen: the checks are rules on timings and text. Watch each reel before you post. Nothing is ever posted for you.</p>}
        </section>

        <section className="col">
          <h3>Agent log</h3>
          <div className="log">{log.map((l, i) => <div key={i} className={l.kind}><span className="tag">{l.tag}</span>{l.msg}</div>)}</div>
          {phase === "REVIEW" && <div className="direct">
            <textarea placeholder='Give a note, like a director: "title too long", "open on the 372.5 line", "keep the retake at 0:12"' value={note} onChange={(e) => setNote(e.target.value)} />
            <button className="b" disabled={busy || !note.trim()} onClick={direct}>Send note · re-plan</button>
          </div>}
          {plan && <>
            <h3>Plan</h3>
            <div className="small">Title: <b>{plan.title || "—"}</b>{plan.location && <> · Location: <b>{plan.location}</b></>}</div>
            {plan.hooks.map((h) => <div className="small" key={h.id}>Hook {h.id}: {h.open_with >= 0 ? `opens on #${h.open_with}` : "original order"} · “{h.on_screen || plan.title}”</div>)}
          </>}
          {segs.length > 0 && <>
            <h3>Transcript</h3>
            <ol className="tr" start={0}>{segs.map((s, i) => <li key={i} className={dropped.has(i) ? "cut" : ""}><span className="mono dim">{s.start.toFixed(1)}</span> {s.text || <i className="dim">(no words: offline)</i>}{hookSeg.has(i) && <em> hook {hookSeg.get(i)}</em>}{dropped.has(i) && <em> cut</em>}</li>)}</ol>
          </>}
        </section>
      </main>
    </div>
  );
}

const CSS = `
.jc{min-height:100vh;background:#0f0f11;color:#eee;font-family:var(--font-sans),system-ui,sans-serif}
.jc-top{display:flex;align-items:center;gap:14px;padding:12px 20px;border-bottom:1px solid #26262b}
.jc-logo{font-size:22px;letter-spacing:-.5px}.jc-logo i{color:#FFF100}
.jc-sub{color:#999;font-size:13px}.sp{flex:1}.dim{color:#8a8a92}.small{font-size:13px;margin:4px 0}.mono{font-family:var(--font-mono),monospace;font-size:12px}
.jc-phase{font-family:var(--font-mono),monospace;font-size:12px;background:#1b1b1f;padding:4px 10px;border-radius:99px;display:flex;align-items:center;gap:6px}
.dot{width:7px;height:7px;border-radius:9px;background:#555}.dot.on{background:#FFF100;animation:pl 1s infinite}@keyframes pl{50%{opacity:.3}}
.jc-grid{display:grid;grid-template-columns:320px 1fr 380px;gap:18px;padding:18px 20px}
.col h3{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:#bbb;margin:18px 0 8px}.col h3:first-child{margin-top:0}
.drop{display:block;border:1.5px dashed #444;border-radius:10px;padding:22px 14px;text-align:center;cursor:pointer;font-size:14px;color:#ccc}.drop input{display:none}
.row{display:flex;gap:8px;align-items:center;font-size:13px;margin:10px 0}.row input:not([type]){flex:1;background:#1b1b1f;border:1px solid #333;color:#eee;border-radius:6px;padding:6px 8px}
.b{background:#1f1f24;color:#eee;border:1px solid #3a3a40;border-radius:8px;padding:8px 14px;font-size:13px;cursor:pointer}.b:disabled{opacity:.4;cursor:default}
.b.primary{background:#FFF100;color:#121214;border-color:#FFF100;font-weight:700}.b.stop{background:#3a1212;border-color:#7a2020}.b.ghost{background:none;font-size:12px;padding:4px 8px}
.mem{list-style:none;padding:0;margin:0;font-size:12px;color:#bbb;max-height:300px;overflow:auto}.mem li{padding:5px 22px 5px 0;border-bottom:1px solid #222;position:relative}.mem button{position:absolute;right:0;top:3px;background:none;border:0;color:#777;cursor:pointer}
.center{display:flex;flex-direction:column;align-items:center}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}.tabs button{background:#1b1b1f;border:1px solid #333;color:#ccc;border-radius:99px;padding:5px 12px;font-size:12px;cursor:pointer}.tabs .on{background:#FFF100;color:#111;border-color:#FFF100}
.stage{position:relative;height:min(72vh,780px);aspect-ratio:9/16;background:#121214;border-radius:14px;overflow:hidden;box-shadow:0 10px 40px #0008}
.stage canvas{width:100%;height:100%;display:block}.ph{position:absolute;inset:0;display:grid;place-items:center;color:#666;font-size:14px}
.ctrls{display:flex;gap:10px;margin-top:12px}.outs{margin-top:10px;font-size:13px}.outs a{color:#FFF100}.err{color:#f77}
.log{background:#141417;border:1px solid #232328;border-radius:10px;padding:8px;max-height:300px;overflow:auto;font-size:12px;font-family:var(--font-mono),monospace}
.log div{padding:3px 0;border-bottom:1px solid #1d1d21}.log .tag{display:inline-block;min-width:78px;color:#888}.log .ok{color:#cfe8c0}.log .warn{color:#f2d27a}.log .err{color:#ff8f8f}.log .fix{color:#9fd3ff}
.direct textarea{width:100%;min-height:60px;background:#1b1b1f;border:1px solid #333;color:#eee;border-radius:8px;padding:8px;font-size:13px;margin:10px 0 6px;box-sizing:border-box}
.tr{font-size:12px;padding-left:22px;max-height:260px;overflow:auto;color:#ccc}.tr li{margin:3px 0}.tr .cut{text-decoration:line-through;color:#777}.tr em{color:#FFF100;font-style:normal;font-size:11px;margin-left:6px}
`;
