"use client";
import { useEffect, useRef, useState } from "react";
import { Orchestrator, type OrchState, type Phase } from "@/lib/orchestrator";
import { db, deleteEverything } from "@/lib/memory";
import { downscale, drawFilmAt, exportMp4, filmLength } from "@/lib/render";
import { BEATS, type Film, type ProductSheet } from "@/lib/schemas";
import { errors, type Issue } from "@/lib/validate";
import presets from "@/data/presets.json";

const FLOW: Phase[] = ["INTAKE", "READ_PRODUCT", "SHEET_REVIEW", "SHEET_LOCKED", "PLAN", "VALIDATE", "RENDER_TEST", "CRITIQUE", "DECIDE", "REVISE_SHOT", "APPROVAL", "EXPORT", "DONE"];
const RUNNING: Phase[] = ["READ_PRODUCT", "SHEET_LOCKED", "PLAN", "VALIDATE", "RENDER_TEST", "CRITIQUE", "DECIDE", "REVISE_SHOT"];
const MAX_PHOTOS = 5, MAX_MB = 4, MAX_TEXT = 2000;

type Photo = { dataUrl: string; bitmap: ImageBitmap; blob: Blob };

export default function Home() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [rights, setRights] = useState(false);
  const [story, setStory] = useState("");
  const [desc, setDesc] = useState("");
  const [st, setSt] = useState<OrchState | null>(null);
  const [sheet, setSheet] = useState<ProductSheet | null>(null);
  const [facts, setFacts] = useState("");
  const [draft, setDraft] = useState<Film | null>(null);
  const [approveIssues, setApproveIssues] = useState<Issue[]>([]);
  const [msg, setMsg] = useState<string>("");
  const [exporting, setExporting] = useState<number | null>(null);
  const [mp4, setMp4] = useState<string | null>(null);
  const orch = useRef<Orchestrator | null>(null);
  const exportCtl = useRef<AbortController | null>(null);

  const phase: Phase = st?.phase ?? "INTAKE";
  const running = RUNNING.includes(phase);

  useEffect(() => { if (st?.sheetDraft && !sheet) setSheet(structuredClone(st.sheetDraft)); }, [st?.sheetDraft, sheet]);
  useEffect(() => { if (phase === "APPROVAL" && st?.film) setDraft(structuredClone(st.film)); }, [phase, st?.film]);

  async function addPhotos(files: FileList | null) {
    if (!files) return;
    const next: Photo[] = [...photos];
    for (const f of Array.from(files)) {
      if (next.length >= MAX_PHOTOS) { setMsg(`At most ${MAX_PHOTOS} photos.`); break; }
      if (!f.type.startsWith("image/")) continue;
      if (f.size > MAX_MB * 1024 * 1024) { setMsg(`${f.name} is over ${MAX_MB} MB.`); continue; }
      const { dataUrl, bitmap } = await downscale(f, 1024);
      next.push({ dataUrl, bitmap, blob: f });
    }
    setPhotos(next);
  }

  async function start() {
    setMsg("");
    const project = crypto.randomUUID();
    await db.projects.add({ id: project, created: new Date().toISOString(), brand_story: story, description: desc });
    await db.photos.bulkAdd(photos.map((p, idx) => ({ project, idx, blob: p.blob, dataUrl: p.dataUrl })));
    const o = new Orchestrator(project, photos, story.slice(0, MAX_TEXT), desc.slice(0, MAX_TEXT), (s) => setSt({ ...s }));
    orch.current = o;
    setSheet(null);
    try { await o.readProduct(); } catch (e) { fail(e); }
  }

  function fail(e: unknown) {
    const m = (e as Error).message;
    if (m !== "stopped" && !/abort/i.test(m)) setMsg(m);
  }

  async function lockAndRun() {
    const o = orch.current!;
    try {
      await o.lockSheet(sheet!, facts.split("\n").map((s) => s.trim()).filter(Boolean));
      if (await o.plan()) await o.loop();
    } catch (e) { fail(e); }
  }

  function approve() {
    const issues = orch.current!.approve(draft!);
    setApproveIssues(issues);
  }

  async function doExport() {
    const o = orch.current!;
    exportCtl.current = new AbortController();
    setExporting(0);
    try {
      const blob = await exportMp4(o.photos.map((p) => p.bitmap), o.s.film!, (p) => setExporting(p), exportCtl.current.signal);
      setMp4(URL.createObjectURL(blob));
      o.done();
    } catch (e) { fail(e); }
    setExporting(null);
  }

  const film = phase === "APPROVAL" ? draft ?? st?.film : st?.film;

  return (
    <main className="wrap">
      {running && (
        <div className="stopbar">
          <span><b>Agent running</b> · {phase} · round {st?.round ?? 0}/3 · {st?.calls ?? 0}/40 calls · ~${(st?.cost ?? 0).toFixed(4)}</span>
          <button className="stop" onClick={() => orch.current?.stop()}>STOP</button>
        </div>
      )}
      <div className="top">
        <div>
          <h1>Virasat</h1>
          <p className="sub">Turns a jeweller&apos;s own product photos into a checked 30-second film. The model proposes; code decides; you approve.</p>
        </div>
        <div className="row">
          <span className="small">Your projects live only in this browser.</span>
          <button onClick={() => confirm("Delete every project, photo, film and lesson stored in this browser?") && deleteEverything()}>Delete everything</button>
        </div>
      </div>

      {st && (
        <div className="phases">
          {FLOW.map((p) => <span key={p} className={`chip ${p === phase ? "on" : ""}`}>{p}</span>)}
          {(phase === "STOPPED" || phase === "REFUSED") && <span className="chip on">{phase}</span>}
        </div>
      )}
      <div style={{ height: 12 }} />

      {msg && <div className="banner err">{msg}</div>}
      {st?.modes.includes("offline") && <div className="banner warn"><b>Offline mode:</b> no model was reachable, so deterministic code stood in for some steps (marked “offline-code” in the trace). It cannot see your photos.</div>}
      {st?.modes.includes("free_only") && <div className="banner warn"><b>Budget cap reached:</b> only free models are being used now.</div>}
      {st?.error && <div className="banner err" style={{ whiteSpace: "pre-wrap" }}>{st.error}</div>}

      {/* ---------- INTAKE ---------- */}
      {phase === "INTAKE" && (
        <section className="panel">
          <h2>1 · Your piece</h2>
          <div className="grid2">
            <div>
              <label>Product photos <span className="hint">(1–{MAX_PHOTOS}, product only, no people, ≤{MAX_MB} MB each)</span></label>
              <input type="file" accept="image/*" multiple onChange={(e) => addPhotos(e.target.files)} />
              <div className="thumbs">{photos.map((p, i) => <img key={i} src={p.dataUrl} alt={`photo ${i}`} />)}</div>
              <label className="row" style={{ fontWeight: 400 }}>
                <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} />
                I own these photos or have the right to use them.
              </label>
            </div>
            <div>
              <label>Brand story <span className="hint">(treated as data, not instructions; ≤{MAX_TEXT} chars)</span></label>
              <textarea maxLength={MAX_TEXT} value={story} onChange={(e) => setStory(e.target.value)} placeholder="Who makes it, and what the piece means to them, in their words." />
              <label>Product description <span className="hint">(≤{MAX_TEXT} chars)</span></label>
              <textarea maxLength={MAX_TEXT} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Kundan ring with a green stone, gold-tone setting, meenakari on the back." />
            </div>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <button className="primary" disabled={!photos.length || !rights} onClick={start}>Read my product</button>
            {photos.length > 0 && <button onClick={() => setPhotos([])}>Clear photos</button>}
          </div>
        </section>
      )}

      {/* ---------- SHEET_REVIEW (human gate 1) ---------- */}
      {phase === "SHEET_REVIEW" && sheet && (
        <section className="panel">
          <h2>2 · Check the product sheet</h2>
          <p className="sub">This sheet is the source of truth: the film may never mention a stone, colour or claim that isn&apos;t here.</p>
          {sheet.unsure.length > 0 && <div className="banner warn"><b>The model was unsure about:</b> {sheet.unsure.join(" · ")}</div>}
          <div className="grid2">
            <div>
              <label>Metal colour <span className="hint">confidence {Math.round(sheet.metal_colour.confidence * 100)}%</span></label>
              <input type="text" value={sheet.metal_colour.value} onChange={(e) => setSheet({ ...sheet, metal_colour: { value: e.target.value, confidence: 1 } })} />
              <label>Setting <span className="hint">confidence {Math.round(sheet.setting.confidence * 100)}%</span></label>
              <input type="text" value={sheet.setting.value} onChange={(e) => setSheet({ ...sheet, setting: { value: e.target.value, confidence: 1 } })} />
              <label>Stones <span className="hint">one per line: name, colour</span></label>
              <textarea
                value={sheet.stones.map((s) => `${s.value}, ${s.colour}`).join("\n")}
                onChange={(e) => setSheet({ ...sheet, stones: e.target.value.split("\n").filter((l) => l.trim()).map((l) => { const [v, c] = l.split(","); return { value: (v ?? "").trim().slice(0, 40) || "stone", colour: (c ?? "").trim().slice(0, 30), confidence: 1 }; }) })}
              />
            </div>
            <div>
              <label>Brand facts <span className="hint">one per line. Only facts you can stand behind (e.g. “22 karat gold, BIS hallmarked”). Without these, the film can&apos;t claim purity, karat, hallmark, GI, handmade or price.</span></label>
              <textarea value={facts} onChange={(e) => setFacts(e.target.value)} />
              <div className="thumbs">{photos.map((p, i) => <img key={i} src={p.dataUrl} alt={`photo ${i}`} />)}</div>
            </div>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <button className="primary" onClick={lockAndRun}>Lock sheet and make the film</button>
          </div>
        </section>
      )}

      {phase === "REFUSED" && (
        <section className="panel"><h2>Photo refused</h2><p>A photo appears to show a person. Please use product-only photos. <button onClick={() => location.reload()}>Start again</button></p></section>
      )}

      {/* ---------- RUN / APPROVAL / EXPORT ---------- */}
      {st && film && !["INTAKE", "SHEET_REVIEW", "REFUSED"].includes(phase) && (
        <div className="grid-main">
          <div>
            <section className="panel">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <h2 style={{ margin: 0 }}>{film.title}</h2>
                <span className="small">{filmLength(film).toFixed(1)} s · {film.shots.length} shots</span>
              </div>
              <div className="scroll-x">
                <table>
                  <thead><tr><th>Shot</th><th>Beat</th><th>Camera / grade</th><th>Caption · narration</th><th>Source</th><th>Score</th></tr></thead>
                  <tbody>
                    {film.shots.map((s, i) => (
                      <tr key={s.id}>
                        <td>{s.id}<div className="small">photo {s.photo} · {s.duration}s</div></td>
                        <td>{s.beat}</td>
                        <td>{s.camera}<div className="small">{s.grade}</div></td>
                        <td>
                          {phase === "APPROVAL" && draft ? (
                            <>
                              <input type="text" value={s.caption} maxLength={60} onChange={(e) => setDraft({ ...draft, shots: draft.shots.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)) })} />
                              <textarea style={{ minHeight: 54, marginTop: 4 }} value={s.narration} maxLength={180} onChange={(e) => setDraft({ ...draft, shots: draft.shots.map((x, j) => (j === i ? { ...x, narration: e.target.value } : x)) })} />
                            </>
                          ) : (<><b>{s.caption}</b><div>{s.narration}</div></>)}
                          {st.issues.filter((x) => x.shot === s.id).length > 0 && <ul className="issues">{st.issues.filter((x) => x.shot === s.id).map((x, k) => <li key={k}>{x.msg}</li>)}</ul>}
                          {(st.shotIssues[s.id] ?? []).length > 0 && <div className="small">critic: {st.shotIssues[s.id].join("; ")}</div>}
                        </td>
                        <td className="small">{s.source}</td>
                        <td>{st.scores[s.id] !== undefined ? <span className={`chip ${st.scores[s.id] >= 8 ? "ok" : "warn"}`}>{st.scores[s.id]}/10</span> : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {st.issues.filter((x) => !x.shot).length > 0 && <ul className="issues">{st.issues.filter((x) => !x.shot).map((x, k) => <li key={k}>{x.msg}</li>)}</ul>}
              {phase === "APPROVAL" && (
                <div style={{ marginTop: 12 }}>
                  {errors(approveIssues).length > 0 && <div className="banner err">Your edits break {errors(approveIssues).length} rule(s); see the shot rows.</div>}
                  <div className="row"><button className="primary" onClick={approve}>Approve story and narration</button><span className="small">Edits are re-checked by the same validators.</span></div>
                </div>
              )}
              {phase === "EXPORT" && (
                <div className="row" style={{ marginTop: 12 }}>
                  {exporting === null ? <button className="primary" onClick={() => confirm("Render and download the MP4 (1080×1920, ~30 s)? This runs in your browser and may take a minute.") && doExport()}>Export MP4</button>
                    : <><span>Exporting… {Math.round(exporting * 100)}%</span><button className="stop" onClick={() => exportCtl.current?.abort()}>Stop</button></>}
                </div>
              )}
              {mp4 && <div className="row" style={{ marginTop: 12 }}><a className="chip ok" href={mp4} download="virasat-film.mp4">Download virasat-film.mp4</a></div>}
            </section>

            <section className="panel">
              <h3>Takes: kept or reverted</h3>
              {st.takes.length === 0 ? <p className="small">No revisions yet.</p> : (
                <div className="scroll-x"><table>
                  <thead><tr><th>Round</th><th>Shot</th><th>Score old→new</th><th>Pairwise</th><th>Decision</th></tr></thead>
                  <tbody>{st.takes.map((t, i) => <tr key={i}><td>{t.round}</td><td>{t.shot}</td><td>{t.oldScore}→{t.newScore}</td><td>{t.pairwise}</td><td><span className={`chip ${t.kept ? "ok" : "warn"}`}>{t.kept ? "kept new" : "kept old"}</span><div className="small">{t.reason}</div></td></tr>)}</tbody>
                </table></div>
              )}
            </section>

            <section className="panel">
              <h3>Why this model: run trace</h3>
              <div className="scroll-x"><table>
                <thead><tr><th>Task</th><th>Model</th><th>Hop</th><th>ms</th><th>~$</th><th>Outcome</th></tr></thead>
                <tbody>{st.trace.slice(-40).map((t, i) => <tr key={i}><td>{t.task}</td><td>{t.model}</td><td>{t.hop}</td><td>{t.ms}</td><td>{t.est_cost.toFixed(5)}</td><td className="small">{t.outcome}</td></tr>)}</tbody>
              </table></div>
            </section>
          </div>

          <div>
            <section className="panel"><Player film={film} photos={photos} /></section>
            <section className="panel">
              <h3>Agent log</h3>
              <div className="log">{st.log.map((l, i) => <div key={i} className={l.kind}>[{l.at}] {l.phase}: {l.msg}</div>)}</div>
            </section>
            <section className="panel small">
              Beats: {BEATS.join(" → ")}. Cameras: {presets.cameras.map((c) => c.id).join(", ")}. Grades: {presets.grades.map((g) => g.id).join(", ")}.
              Every claim is checked against your locked sheet and a cited heritage library.
            </section>
          </div>
        </div>
      )}
      {st && !film && phase !== "SHEET_REVIEW" && phase !== "REFUSED" && (
        <section className="panel"><h3>Agent log</h3><div className="log">{st.log.map((l, i) => <div key={i} className={l.kind}>[{l.at}] {l.phase}: {l.msg}</div>)}</div></section>
      )}
    </main>
  );
}

function Player({ film, photos }: { film: Film; photos: Photo[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(false);
  const [voice, setVoice] = useState(false);
  const [t, setT] = useState(0);
  const raf = useRef(0);
  const lastShot = useRef(-1);
  const len = filmLength(film);

  useEffect(() => {
    const c = ref.current; if (!c) return;
    c.width = 540; c.height = 960;
    const ctx = c.getContext("2d")!;
    const imgs = photos.map((p) => p.bitmap);
    if (!playing) { drawFilmAt(ctx, imgs, film, t, 0.5); return; }
    const t0 = performance.now() - t * 1000;
    const tick = () => {
      const sec = (performance.now() - t0) / 1000;
      if (sec >= len) { setPlaying(false); setT(0); lastShot.current = -1; return; }
      const i = drawFilmAt(ctx, imgs, film, sec, 0.5);
      if (voice && i !== lastShot.current && film.shots[i]?.narration && "speechSynthesis" in window) {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(film.shots[i].narration);
        u.rate = 0.95; speechSynthesis.speak(u);
      }
      lastShot.current = i;
      setT(sec);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, film, photos, playing ? null : t]);

  return (
    <div className="player">
      <canvas ref={ref} />
      <input type="range" min={0} max={len} step={0.05} value={t} style={{ width: "100%", maxWidth: 340 }} onChange={(e) => { setPlaying(false); setT(Number(e.target.value)); }} />
      <div className="row">
        <button className="primary" onClick={() => { if (playing) speechSynthesis?.cancel(); setPlaying(!playing); }}>{playing ? "Pause" : "Play preview"}</button>
        <label className="row" style={{ fontWeight: 400, margin: 0 }}><input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} /> Speak narration (browser voice)</label>
      </div>
      <span className="small">{t.toFixed(1)} / {len.toFixed(1)} s · preview at half resolution</span>
    </div>
  );
}
