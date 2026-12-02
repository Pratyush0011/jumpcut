"use client";
import { useEffect, useState } from "react";
import { Lock, Download, X, Plus, Trash2, ShieldAlert } from "lucide-react";
import { errors, validateFilm, type Issue } from "@/lib/validate";
import { FORMATS, filmLength, type Format } from "@/lib/render";
import type { Film, LockedSheet, ProductSheet } from "@/lib/schemas";
import { SourceChip, WhoChip, saysWho } from "@/components/studio";
import type { Photo } from "@/components/start";

function Modal({ children, wide, label }: { children: React.ReactNode; wide?: boolean; label: string }) {
  return <div className="scrim" role="dialog" aria-modal="true" aria-label={label}><div className={`modal ${wide ? "wide" : ""}`}>{children}</div></div>;
}

/* ======================= Gate 1: lock product sheet ======================= */
export function SheetGate({ draft, photos, onLock }: { draft: ProductSheet; photos: Photo[]; onLock: (s: ProductSheet, facts: string[]) => void }) {
  const [s, setS] = useState<ProductSheet>(() => structuredClone(draft));
  const [edited, setEdited] = useState<Set<string>>(new Set());
  const [facts, setFacts] = useState<string[]>([]);
  const touch = (k: string) => setEdited((e) => new Set(e).add(k));
  const unknown = s.metal_colour.value === "unknown" || s.setting.value === "unknown" || !s.metal_colour.value.trim() || !s.setting.value.trim();
  return (
    <Modal wide label="Lock product sheet">
      <div className="modal-head">
        <span className="label">Gate 1 of 3</span>
        <h2>Lock the product sheet</h2>
        <p>This sheet is the source of truth. The film can never mention a stone, colour or claim that isn&apos;t on it.</p>
      </div>
      <div className="modal-body">
        <div className="grid2">
          <div>
            <div className="fact">
              <span className="label" style={{ width: 70 }}>Metal</span>
              <span className="v"><input className="input" value={s.metal_colour.value} onChange={(e) => { setS({ ...s, metal_colour: { value: e.target.value, confidence: 1 } }); touch("metal"); }} aria-label="Metal colour" /></span>
              <WhoChip who={saysWho(s.metal_colour.confidence, edited.has("metal"), s.unsure, "metal")} />
            </div>
            <div className="fact">
              <span className="label" style={{ width: 70 }}>Setting</span>
              <span className="v"><input className="input" value={s.setting.value} onChange={(e) => { setS({ ...s, setting: { value: e.target.value, confidence: 1 } }); touch("setting"); }} aria-label="Setting" /></span>
              <WhoChip who={saysWho(s.setting.confidence, edited.has("setting"), s.unsure, "setting")} />
            </div>
            {s.stones.map((st, i) => (
              <div className="fact" key={i}>
                <span className="label" style={{ width: 70 }}>Stone {i + 1}</span>
                <span className="v row" style={{ flexWrap: "nowrap" }}>
                  <input className="input" value={st.value} placeholder="name" onChange={(e) => { const x = [...s.stones]; x[i] = { ...st, value: e.target.value.slice(0, 40), confidence: 1 }; setS({ ...s, stones: x }); touch(`stone${i}`); }} aria-label={`Stone ${i + 1} name`} />
                  <input className="input" style={{ width: 96 }} value={st.colour} placeholder="colour" onChange={(e) => { const x = [...s.stones]; x[i] = { ...st, colour: e.target.value.slice(0, 30), confidence: 1 }; setS({ ...s, stones: x }); touch(`stone${i}`); }} aria-label={`Stone ${i + 1} colour`} />
                </span>
                <WhoChip who={saysWho(st.confidence, edited.has(`stone${i}`), s.unsure, st.value || "stone")} />
                <button className="btn sm ghost" aria-label={`Remove stone ${i + 1}`} onClick={() => setS({ ...s, stones: s.stones.filter((_, j) => j !== i) })}><Trash2 size={13} /></button>
              </div>
            ))}
            <button className="btn sm" style={{ marginTop: 8 }} disabled={s.stones.length >= 8} onClick={() => { setS({ ...s, stones: [...s.stones, { value: "", colour: "", confidence: 1 }] }); touch(`stone${s.stones.length}`); }}><Plus size={13} /> Add stone</button>
            {s.unsure.length > 0 && <div className="section"><span className="label">The agent is unsure about</span>{s.unsure.map((u, i) => <div key={i} className="muted" style={{ fontSize: 13 }}>· {u}</div>)}</div>}
          </div>
          <div>
            <span className="label">Facts you vouch for</span>
            <p className="muted" style={{ fontSize: 12.5, margin: "4px 0 8px" }}>Without these the film can&apos;t claim purity, karat, hallmark, GI, handmade or price. Example: “22K gold, BIS hallmarked”.</p>
            {facts.map((f, i) => (
              <div className="row" key={i} style={{ marginBottom: 6, flexWrap: "nowrap" }}>
                <input className="input" value={f} maxLength={120} onChange={(e) => setFacts(facts.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Brand fact ${i + 1}`} />
                <span className="tag gold">brand</span>
                <button className="btn sm ghost" aria-label="Remove fact" onClick={() => setFacts(facts.filter((_, j) => j !== i))}><X size={13} /></button>
              </div>
            ))}
            <button className="btn sm" onClick={() => setFacts([...facts, ""])} disabled={facts.length >= 6}><Plus size={13} /> Add a fact</button>
            <div className="thumbs" style={{ justifyContent: "flex-start", marginTop: 16 }}>{photos.map((p, i) => <div className="thumb" key={i}><img src={p.dataUrl} alt={`Photo ${i + 1}`} /><span className="idx">{i}</span></div>)}</div>
          </div>
        </div>
      </div>
      <div className="modal-foot">
        {unknown && <span className="mono" style={{ color: "var(--err-ink)" }}>Fill in metal and setting before locking.</span>}
        <span className="spacer" />
        <button className="btn primary lg" disabled={unknown} onClick={() => onLock({ ...s, stones: s.stones.filter((x) => x.value.trim()) }, facts.map((f) => f.trim()).filter(Boolean))}><Lock size={15} /> Lock sheet</button>
      </div>
    </Modal>
  );
}

/* ======================= Gate 2: approve story + narration ======================= */
export function ApproveGate({ film, sheet, onApprove, onClose }: { film: Film; sheet: LockedSheet; onApprove: (f: Film) => Issue[]; onClose: () => void }) {
  const [draft, setDraft] = useState<Film>(() => structuredClone(film));
  useEffect(() => setDraft(structuredClone(film)), [film]);
  const issues = errors(validateFilm(draft, sheet));
  const set = (i: number, k: "caption" | "narration", v: string) => setDraft({ ...draft, shots: draft.shots.map((s, j) => (j === i ? { ...s, [k]: v } : s)) });
  return (
    <Modal wide label="Approve story and narration">
      <div className="modal-head">
        <span className="label">Gate 2 of 3</span>
        <h2>{draft.title}</h2>
        <p>Read the script. Every line shows where it came from. Edits are re-checked by the same validators.</p>
      </div>
      <div className="modal-body">
        {draft.shots.map((s, i) => {
          const mine = issues.filter((x) => x.shot === s.id);
          return (
            <div className="script-row" key={s.id}>
              <div><div className="label">{s.beat}</div><div className="mono dim">{s.id} · {s.duration}s</div></div>
              <div>
                <input className="input" value={s.caption} maxLength={60} onChange={(e) => set(i, "caption", e.target.value)} placeholder="(no caption)" aria-label={`${s.id} caption`} />
                <textarea className="textarea" style={{ marginTop: 6, minHeight: 52 }} value={s.narration} maxLength={180} onChange={(e) => set(i, "narration", e.target.value)} placeholder="(no narration)" aria-label={`${s.id} narration`} />
                <div className="row" style={{ marginTop: 6 }}><SourceChip source={s.source} /></div>
                {mine.length > 0 && <ul className="reasons" style={{ marginTop: 6 }}>{mine.map((x, k) => <li key={k}>{x.msg}</li>)}</ul>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="modal-foot">
        <button className="btn ghost" onClick={onClose}>Keep directing</button>
        <span className="spacer" />
        {issues.length > 0 && <span className="mono" style={{ color: "var(--err-ink)" }}>Can&apos;t approve: {issues.length} problem{issues.length > 1 ? "s" : ""} in {new Set(issues.map((x) => x.shot)).size} line{new Set(issues.map((x) => x.shot)).size > 1 ? "s" : ""}{issues.some((x) => x.code === "source") ? ", including a line with no valid source" : ""}.</span>}
        <button className="btn primary lg" disabled={issues.length > 0} onClick={() => onApprove(draft)}>Approve story &amp; narration</button>
      </div>
    </Modal>
  );
}

/* ======================= Gate 3: export ======================= */
export type ExportJob = { fmt: Format; progress: number; url?: string; error?: string };
export function ExportGate({ film, defaultFmt, jobs, onExport, onCancel, onClose }: {
  film: Film; defaultFmt: Format; jobs: ExportJob[]; onExport: (fmts: Format[]) => void; onCancel: () => void; onClose: () => void;
}) {
  const [sel, setSel] = useState<Format[]>([defaultFmt]);
  const running = jobs.some((j) => !j.url && !j.error);
  return (
    <Modal label="Export">
      <div className="modal-head">
        <span className="label">Gate 3 of 3</span>
        <h2>Export the film</h2>
        <p>{filmLength(film).toFixed(1)} s · H.264 MP4 · encoded in this browser. Nothing is uploaded.</p>
      </div>
      <div className="modal-body">
        {(Object.keys(FORMATS) as Format[]).map((f) => {
          const job = jobs.find((j) => j.fmt === f);
          return (
            <div className="fact" key={f}>
              <label className="check" style={{ width: 150 }}>
                <input type="checkbox" disabled={running} checked={sel.includes(f)} onChange={(e) => setSel(e.target.checked ? [...sel, f] : sel.filter((x) => x !== f))} />
                <span className="mono" style={{ color: "var(--ink)" }}>{f} · {FORMATS[f][0]}×{FORMATS[f][1]}</span>
              </label>
              <span className="v">
                {job?.url ? <a className="btn sm" href={job.url} download={`virasat-${f.replace(":", "x")}.mp4`}><Download size={13} /> Download</a>
                  : job?.error ? <span className="mono" style={{ color: "var(--err-ink)" }}>{job.error}</span>
                  : job ? <div className="row" style={{ flexWrap: "nowrap" }}><div className="progress" style={{ flex: 1 }}><div style={{ width: `${Math.round(job.progress * 100)}%` }} /></div><span className="mono">{Math.round(job.progress * 100)}%</span></div>
                  : null}
              </span>
            </div>
          );
        })}
        <p className="mono dim" style={{ marginTop: 12 }}>Narration plays as on-screen subtitles. The browser voice is preview-only and isn&apos;t in the MP4.</p>
      </div>
      <div className="modal-foot">
        <button className="btn ghost" onClick={onClose} disabled={running}>Close</button>
        <span className="spacer" />
        {running ? <button className="btn stop" onClick={onCancel}>Stop export</button>
          : <button className="btn primary lg" disabled={!sel.length} onClick={() => onExport(sel)}><Download size={15} /> Export {sel.length > 1 ? `${sel.length} files` : "MP4"}</button>}
      </div>
    </Modal>
  );
}

/* ======================= refusal ======================= */
export function Refused({ onRestart }: { onRestart: () => void }) {
  return (
    <Modal label="Photo refused">
      <div className="modal-head"><span className="label"><ShieldAlert size={11} style={{ verticalAlign: "-1px" }} /> Refused</span><h2>This photo can&apos;t be used</h2><p>A photo appears to include a person, so it can&apos;t be used. Virasat only works from product-only photos, to protect people&apos;s likeness and consent.</p></div>
      <div className="modal-foot"><span className="spacer" /><button className="btn primary" onClick={onRestart}>Choose other photos</button></div>
    </Modal>
  );
}
