"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Play, Pause, Send, RefreshCw, Pencil, Lock, ExternalLink, Volume2, VolumeX, CircleHelp } from "lucide-react";
import heritage from "@/data/heritage.json";
import presets from "@/data/presets.json";
import { hashShot, type LogLine, type OrchState, type TakeLog } from "@/lib/orchestrator";
import { drawFilmAt, filmLength, FORMATS, sampleFrames, type Format } from "@/lib/render";
import { RUBRIC, type Film, type LockedSheet, type ProductSheet, type Shot } from "@/lib/schemas";
import type { Photo } from "@/components/start";

const HERITAGE = new Map(heritage.entries.map((e) => [e.id, e]));
export const fmtTime = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;
export const startOf = (film: Film, id: string) => { let t = 0; for (const s of film.shots) { if (s.id === id) return t; t += s.duration; } return 0; };

/* ======================= source chip ======================= */
export function SourceChip({ source, onOpen }: { source: string; onOpen?: () => void }) {
  if (source === "brand_story") return <span className="tag" title="From your story">designer&apos;s story</span>;
  if (source === "description") return <span className="tag" title="From your product description">description</span>;
  const h = HERITAGE.get(source);
  if (!h) return <span className="tag err" title="Not a valid source">no source</span>;
  return <button className="tag gold" onClick={onOpen} title={h.claim}>{h.id} · cited</button>;
}

/* ======================= agent pane ======================= */
export function AgentPane({ log, canDirect, busy, onDirect }: { log: LogLine[]; canDirect: boolean; busy: boolean; onDirect: (note: string) => void }) {
  const end = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState("");
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [log.length]);
  const send = (n: string) => { if (!n.trim()) return; onDirect(n.trim()); setNote(""); };
  return (
    <aside className="pane agent" aria-label="Agent">
      <div className="pane-head"><span className="label">Agent</span><span className="spacer" /><span className="mono dim">{log.length} events</span></div>
      <div className="log" role="log" aria-live="polite">
        {log.length === 0 && <div className="log-empty">waiting for photos…</div>}
        {log.map((l, i) => (
          <div key={i} className={`line ${l.kind ?? ""} ${l.tag === "you" ? "you" : ""} ${l.tag === "agent" ? "agent-reply" : ""}`}>
            <span className="t">{l.at.slice(0, 8)}</span>
            {l.detail?.length ? (
              <details>
                <summary><span className="tg">{l.tag}</span> <span className="msg">· {l.msg}</span><span className="more">+</span></summary>
                <div className="detail">{l.detail.map((d, j) => <div key={j}>{d}</div>)}</div>
              </details>
            ) : (
              <span><span className="tg">{l.tag}</span> <span className="msg">· {l.msg}</span></span>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="direct">
        {canDirect && (
          <div className="suggest">
            {["warmer light on the reveal", "closer on the craft shot", "make the intro calmer"].map((s) => <button key={s} className="chip" disabled={busy} onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        <form onSubmit={(e) => { e.preventDefault(); send(note); }}>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} disabled={!canDirect || busy} maxLength={300}
            placeholder={canDirect ? "Direct a shot, e.g. “softer light on material”" : "You can direct once the first cut is ready"} aria-label="Direct the agent" />
          <button className="btn primary" disabled={!canDirect || busy || !note.trim()} aria-label="Send direction"><Send size={14} /></button>
        </form>
        <div className="hint">Each direction edits one shot. Validators and the locality check still apply.</div>
      </div>
    </aside>
  );
}

/* ======================= preview ======================= */
export function Preview({ film, photos, fmt, t, setT, playing, setPlaying, placeholder }: {
  film?: Film; photos: Photo[]; fmt: Format; t: number; setT: (n: number) => void; playing: boolean; setPlaying: (b: boolean) => void; placeholder: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [voice, setVoice] = useState(false);
  const last = useRef(-1);
  const [fw, fh] = FORMATS[fmt];
  const len = film ? filmLength(film) : 30;
  const cur = film ? (() => { let a = 0; for (const s of film.shots) { if (t < a + s.duration) return s; a += s.duration; } return film.shots.at(-1); })() : undefined;

  useEffect(() => {
    const c = ref.current; if (!c || !film) return;
    const scale = 0.5;
    c.width = fw * scale; c.height = fh * scale;
    const ctx = c.getContext("2d")!;
    const imgs = photos.map((p) => p.bitmap);
    if (!playing) { drawFilmAt(ctx, imgs, film, t, scale, fmt); return; }
    let raf = 0;
    const t0 = performance.now() - t * 1000;
    const tick = () => {
      const s = (performance.now() - t0) / 1000;
      if (s >= len) { setPlaying(false); setT(0); last.current = -1; speechSynthesis?.cancel(); return; }
      const i = drawFilmAt(ctx, imgs, film, s, scale, fmt);
      if (voice && i !== last.current && film.shots[i]?.narration && "speechSynthesis" in window) {
        speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(film.shots[i].narration); u.rate = 0.95; speechSynthesis.speak(u);
      }
      last.current = i; setT(s); raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, film, photos, fmt, playing ? null : t]);

  return (
    <section className="pane preview" aria-label="Preview">
      <div className="stage">
        <div className="frame" style={{ aspectRatio: `${fw}/${fh}`, ...(fw > fh ? { width: "100%", height: "auto" } : {}) }}>
          {film ? <canvas ref={ref} aria-label="Film preview" /> : <div className="placeholder" style={{ whiteSpace: "pre-line" }}>{placeholder}</div>}
          {film && cur && <div className="badge"><span className="tag">{cur.beat}</span><span className="tag">AI-assisted</span></div>}
        </div>
      </div>
      <div className="controls">
        <button className="btn sm" disabled={!film} onClick={() => { if (playing) speechSynthesis?.cancel(); setPlaying(!playing); }} aria-label={playing ? "Pause" : "Play"}>
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <input className="scrub" type="range" min={0} max={len} step={0.05} value={t} disabled={!film} onChange={(e) => { setPlaying(false); setT(Number(e.target.value)); }} aria-label="Scrub" />
        <button className="btn sm ghost" onClick={() => setVoice(!voice)} title="Speak narration with the browser voice (preview only)" aria-pressed={voice}>{voice ? <Volume2 size={14} /> : <VolumeX size={14} />}</button>
        <span className="tc">{fmtTime(t)} / {fmtTime(len)}</span>
      </div>
    </section>
  );
}

/* ======================= timeline ======================= */
export function Timeline({ film, photos, t, setT, selected, setSelected, revising, scores, canEdit, onRegenerate, onCamera, onEditLine }: {
  film?: Film; photos: Photo[]; t: number; setT: (n: number) => void; selected?: string; setSelected: (id: string) => void; revising?: string;
  scores: Record<string, number>; canEdit: boolean; onRegenerate: (id: string) => void; onCamera: (id: string, cam: string) => void; onEditLine: (id: string) => void;
}) {
  const thumbs = useRef(new Map<string, string>());
  const thumb = (s: Shot) => {
    const key = `${hashShot(s)}`;
    if (!thumbs.current.has(key) && photos.length) thumbs.current.set(key, sampleFrames(photos.map((p) => p.bitmap), s)[1]);
    return thumbs.current.get(key);
  };
  if (!film) return (
    <section className="pane timeline" aria-label="Timeline">
      <div className="tl"><div className="row"><span className="label">Timeline</span><span className="mono dim">Origin · Material · Craft · Meaning · Reveal will appear here once the plan passes validation.</span></div></div>
    </section>
  );
  const len = filmLength(film);
  const sel = film.shots.find((s) => s.id === selected);
  return (
    <section className="pane timeline" aria-label="Timeline">
      <div className={`tl ${revising ? "revising-any" : ""}`}>
        <div className="tl-inner">
          <div className="ruler">{[0, 0.25, 0.5, 0.75, 1].map((f) => <span key={f}>{fmtTime(len * f)}</span>)}</div>
          <div style={{ position: "relative" }}>
            <div className="playhead" style={{ left: `calc(78px + (100% - 78px) * ${t / len})` }} />
            <div className="tl-lane">
              <div className="tl-lane-label"><span className="label">Shots</span></div>
              {film.shots.map((s) => (
                <button key={s.id} className={`clip ${selected === s.id ? "sel" : ""} ${revising === s.id ? "revising" : ""}`} style={{ flexBasis: 0, flexGrow: s.duration }}
                  onClick={() => { setSelected(s.id); setT(startOf(film, s.id) + 0.01); }} aria-pressed={selected === s.id} aria-label={`${s.id} ${s.beat}, ${s.duration} seconds, ${s.camera}`}>
                  {thumb(s) && <img src={thumb(s)} alt="" />}
                  {scores[s.id] !== undefined && <span className={`tag score ${scores[s.id] >= 8 ? "ok" : "warn"}`} style={{ background: "rgba(8,7,6,.7)" }}>{scores[s.id]}/10</span>}
                  <span className="meta"><span><span className="beat">{s.beat}</span><br /><span className="sub">{s.camera.replace(/_/g, " ")}</span></span><span className="sub">{s.duration}s</span></span>
                </button>
              ))}
            </div>
            <div className="tl-lane">
              <div className="tl-lane-label"><span className="label">Voice</span></div>
              {film.shots.map((s) => <div key={s.id} className={`lane-cell ${s.narration ? "" : "empty"}`} style={{ flexBasis: 0, flexGrow: s.duration }} title={s.narration}>{s.narration || "—"}</div>)}
            </div>
            <div className="tl-lane">
              <div className="tl-lane-label"><span className="label">Caption</span></div>
              {film.shots.map((s) => <div key={s.id} className={`lane-cell ${s.caption ? "" : "empty"}`} style={{ flexBasis: 0, flexGrow: s.duration }} title={s.caption}>{s.caption || "—"}</div>)}
            </div>
          </div>
        </div>
        {sel && (
          <div className="clip-menu">
            <span className="mono">{sel.id} · {sel.beat}</span>
            <button className="btn sm" disabled={!canEdit} onClick={() => onRegenerate(sel.id)}><RefreshCw size={13} /> Regenerate this shot only</button>
            <select className="select" style={{ width: "auto", height: 28, padding: "0 8px" }} disabled={!canEdit} value={sel.camera} onChange={(e) => onCamera(sel.id, e.target.value)} aria-label="Change camera">
              {presets.cameras.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
            <button className="btn sm" disabled={!canEdit} onClick={() => onEditLine(sel.id)}><Pencil size={13} /> Edit line</button>
            {!canEdit && <span className="mono dim">editing opens when the agent is waiting for your approval</span>}
          </div>
        )}
      </div>
    </section>
  );
}

/* ======================= inspector ======================= */
type Tab = "sheet" | "shot" | "takes" | "trace";
export function Inspector({ st, film, selected, tab, setTab, canEdit, onEdit, sheetDraft, onReviewSheet }: {
  st: OrchState; film?: Film; selected?: string; tab: Tab; setTab: (t: Tab) => void; canEdit: boolean;
  onEdit: (id: string, patch: Partial<Shot>) => void; sheetDraft?: ProductSheet; onReviewSheet: () => void;
}) {
  const shot = film?.shots.find((s) => s.id === selected);
  const [open, setOpen] = useState<string | null>(null);
  const takes = useMemo(() => st.takes.filter((x) => x.shot === selected).sort((a, b) => Number(b.kept) - Number(a.kept) || b.round - a.round), [st.takes, selected]);
  const totalCost = st.trace.reduce((a, x) => a + x.est_cost, 0);
  return (
    <aside className="pane inspector" aria-label="Inspector">
      <div className="tabs" role="tablist">
        {([["sheet", "Product sheet"], ["shot", "Shot"], ["takes", "Takes"], ["trace", "Run trace"]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}{k === "takes" && st.takes.length ? ` · ${st.takes.length}` : ""}</button>
        ))}
      </div>
      <div className="tab-body">
        {tab === "sheet" && <SheetView sheet={st.sheet} draft={sheetDraft} onReview={onReviewSheet} />}

        {tab === "shot" && (!shot ? <p className="empty">Select a clip on the timeline to inspect it.</p> : (
          <div>
            <div className="row" style={{ marginBottom: 12 }}><span className="serif" style={{ fontSize: 20 }}>{shot.id} · {shot.beat}</span><span className="spacer" />{st.scores[shot.id] !== undefined && <span className={`tag ${st.scores[shot.id] >= 8 ? "ok" : "warn"}`}>critic {st.scores[shot.id]}/10</span>}</div>
            <div className="kv">
              <span className="k label">Seconds</span><span className="mono">{shot.duration}s · starts {fmtTime(startOf(film!, shot.id))}</span>
              <span className="k label">Photo</span><span className="mono">#{shot.photo}</span>
              <span className="k label">Camera</span>
              <select className="select" disabled={!canEdit} value={shot.camera} onChange={(e) => onEdit(shot.id, { camera: e.target.value })}>{presets.cameras.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
              <span className="k label">Grade</span>
              <select className="select" disabled={!canEdit} value={shot.grade} onChange={(e) => onEdit(shot.id, { grade: e.target.value })}>{presets.grades.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</select>
              <span className="k label">Caption</span>
              <LineEdit id={`cap-${shot.id}`} value={shot.caption} max={60} disabled={!canEdit} onSave={(v) => onEdit(shot.id, { caption: v })} />
              <span className="k label">Line</span>
              <LineEdit id={`line-${shot.id}`} value={shot.narration} max={180} multiline disabled={!canEdit} onSave={(v) => onEdit(shot.id, { narration: v })} />
              <span className="k label">Source</span>
              <span><SourceChip source={shot.source} onOpen={() => setOpen(open === shot.source ? null : shot.source)} /></span>
            </div>
            {open && HERITAGE.get(open) && (() => { const h = HERITAGE.get(open)!; return (
              <div className="cite"><div>{h.claim}</div><div className="row mono dim" style={{ marginTop: 6 }}><a href={h.source_url} target="_blank" rel="noreferrer">{h.source_url.replace("https://", "")} <ExternalLink size={11} /></a><span>· read {h.read_on ?? "not yet"}</span></div></div>
            ); })()}
            {st.issues.filter((i) => i.shot === shot.id).length > 0 && <ul className="reasons" style={{ marginTop: 12 }}>{st.issues.filter((i) => i.shot === shot.id).map((i, k) => <li key={k}>{i.msg}</li>)}</ul>}
            {(st.shotIssues[shot.id] ?? []).length > 0 && <div className="section"><span className="label">Critic notes</span>{st.shotIssues[shot.id].map((x, k) => <div key={k} className="mono muted">· {x}</div>)}</div>}
          </div>
        ))}

        {tab === "takes" && (!selected ? <p className="empty">Select a clip to see its takes.</p> : takes.length === 0 ? <p className="empty">No revisions for {selected} yet. The critic keeps shots that score 8/10 or more; use “Regenerate this shot only” to try another take.</p> : (
          <div>{takes.map((tk, i) => <TakeCard key={i} tk={tk} />)}</div>
        ))}

        {tab === "trace" && (st.trace.length === 0 ? <p className="empty">No model calls yet.</p> : (
          <div>
            <div className="row" style={{ marginBottom: 10 }}><span className="label">Estimated cost</span><span className="spacer" /><span className="mono">~${totalCost.toFixed(4)} · {st.calls}/40 calls</span></div>
            <table className="trace">
              <thead><tr><th>task</th><th>model</th><th>hop</th><th>ms</th><th>~$</th></tr></thead>
              <tbody>{st.trace.map((x, i) => (
                <tr key={i} title={x.outcome}><td>{x.task}</td><td>{x.model}<div className="o dim">{x.outcome}</div></td><td>{x.hop}</td><td>{x.ms}</td><td>{x.est_cost.toFixed(5)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        ))}
      </div>
    </aside>
  );
}

function LineEdit({ id, value, max, multiline, disabled, onSave }: { id: string; value: string; max: number; multiline?: boolean; disabled: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const props = { id, className: multiline ? "textarea" : "input", value: v, maxLength: max, disabled, onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setV(e.target.value), onBlur: () => v !== value && onSave(v) };
  return multiline ? <textarea {...props} style={{ minHeight: 64 }} /> : <input {...props} />;
}

export function saysWho(conf: number, edited: boolean, unsureText: string[], key: string): "photo" | "brand" | "unsure" {
  if (edited) return "brand";
  if (conf < 0.6 || unsureText.some((u) => u.toLowerCase().includes(key.toLowerCase()))) return "unsure";
  return "photo";
}
export function WhoChip({ who }: { who: "photo" | "brand" | "unsure" }) {
  return <span className={`tag ${who === "unsure" ? "warn" : who === "brand" ? "gold" : ""}`} title={who === "photo" ? "Read from your photos" : who === "brand" ? "Stated by you" : "The agent is not sure. Please confirm."}>{who === "unsure" && <CircleHelp size={10} />}{who}</span>;
}

function SheetView({ sheet, draft, onReview }: { sheet?: LockedSheet; draft?: ProductSheet; onReview: () => void }) {
  const s = sheet ?? draft;
  if (!s) return <p className="empty">The product sheet appears after the agent reads your photos.</p>;
  const locked = !!sheet;
  const rows: [string, string, number][] = [["Metal", s.metal_colour.value, s.metal_colour.confidence], ["Setting", s.setting.value, s.setting.confidence], ...s.stones.map((x, i): [string, string, number] => [`Stone ${i + 1}`, `${x.value}${x.colour ? ` · ${x.colour}` : ""}`, x.confidence])];
  return (
    <div>
      <div className="row" style={{ marginBottom: 8 }}>
        <span className="label">{locked ? `Locked · v${sheet!.version}` : "Draft · not locked"}</span><span className="spacer" />
        {!locked && <button className="btn sm primary" onClick={onReview}>Review &amp; lock</button>}
      </div>
      {rows.map(([k, v, c]) => (
        <div className="fact" key={k}>
          <span className="label" style={{ width: 70 }}>{k}</span>
          <span className="v">{v}</span>
          {locked ? <span className="tag" title="Locked"><Lock size={10} /> {c >= 1 ? "brand" : "photo"}</span> : <WhoChip who={saysWho(c, false, s.unsure, k)} />}
        </div>
      ))}
      {locked && sheet!.brand_facts.map((f, i) => <div className="fact" key={i}><span className="label" style={{ width: 70 }}>Fact</span><span className="v">{f.claim}</span><span className="tag gold"><Lock size={10} /> brand</span></div>)}
      {s.unsure.length > 0 && !locked && <div className="section"><span className="label">The agent is unsure about</span>{s.unsure.map((u, i) => <div key={i} className="muted" style={{ fontSize: 13 }}>· {u}</div>)}</div>}
    </div>
  );
}

function TakeCard({ tk }: { tk: TakeLog }) {
  return (
    <div className={`take ${tk.kept ? "kept" : "rejected"}`}>
      <div className="row">
        <span className={`tag ${tk.kept ? "gold" : ""}`}>{tk.kept ? "kept" : "reverted"}</span>
        <span className="mono dim">round {tk.round} · {tk.origin}</span><span className="spacer" />
        <span className="mono">{tk.oldScore} → {tk.newScore}/10</span>
      </div>
      <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{tk.reason}</div>
      {tk.oldThumb && tk.newThumb && (
        <div className="ab">
          <figure><img src={tk.oldThumb} alt="Previous take" /><figcaption>prev // {tk.oldShot.camera} · {tk.oldShot.grade}</figcaption></figure>
          <figure style={tk.kept ? { borderColor: "rgba(201,162,75,.6)" } : {}}><img src={tk.newThumb} alt="New take" /><figcaption>new // {tk.newShot.camera} · {tk.newShot.grade} · pairwise: {tk.pairwise}</figcaption></figure>
        </div>
      )}
      {tk.oldRubric && tk.newRubric && (
        <div className="rub">
          {RUBRIC.map((k) => {
            const a = tk.oldRubric![k], b = tk.newRubric![k];
            return [<span key={k}>{k.replace(/_/g, " ")}</span>, <span key={k + "a"}>{a}</span>, <span key={k + "b"} className={b > a ? "up" : b < a ? "down" : ""}>{b}</span>];
          })}
        </div>
      )}
    </div>
  );
}
