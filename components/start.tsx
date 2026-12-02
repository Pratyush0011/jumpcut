"use client";
import { useRef, useState } from "react";
import { ImagePlus, X, ArrowRight, Lock, Clapperboard, CheckCheck } from "lucide-react";
import type { Tone } from "@/lib/orchestrator";
import type { Format } from "@/lib/render";

export type Photo = { dataUrl: string; bitmap: ImageBitmap; blob: Blob };
export const TONES: Tone[] = ["Bridal", "Festive", "Minimal", "Luxury", "Heritage story"];
export const PLATFORMS: { id: Format; label: string }[] = [
  { id: "9:16", label: "Reels 9:16" },
  { id: "1:1", label: "Feed 1:1" },
  { id: "16:9", label: "YouTube 16:9" },
];
export const MAX_PHOTOS = 5, MAX_MB = 4, MAX_TEXT = 2000;

type Props = {
  photos: Photo[];
  addFiles: (f: FileList | File[]) => void;
  removePhoto: (i: number) => void;
  story: string; setStory: (s: string) => void;
  desc: string; setDesc: (s: string) => void;
  rights: boolean; setRights: (b: boolean) => void;
  tone: Tone; setTone: (t: Tone) => void;
  fmt: Format; setFmt: (f: Format) => void;
  onStart: () => void;
  onDelete: () => void;
  msg?: string;
};

export function Start(p: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const why = !p.photos.length ? "Add at least one product photo" : !p.rights ? "Confirm you own the photo rights" : "";
  return (
    <div className="start">
      <section className="hero">
        <div className="grain" />
        <h1>Virasat</h1>
        <p>Your collection&apos;s launch film, directed by an agent that never changes your jewellery.</p>
      </section>

      <section className="start-card" aria-label="Start a film">
        <div
          className={`drop ${over ? "over" : ""}`}
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); p.addFiles(e.dataTransfer.files); }}
        >
          <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { if (e.target.files) p.addFiles(e.target.files); e.target.value = ""; }} />
          {p.photos.length === 0 ? (
            <div className="row" style={{ justifyContent: "center", color: "var(--muted)" }}>
              <ImagePlus size={18} /> <span>Drop 1–{MAX_PHOTOS} product photos, or click to choose</span>
              <span className="mono dim">· product only · ≤{MAX_MB} MB each</span>
            </div>
          ) : (
            <div className="thumbs" onClick={(e) => e.stopPropagation()}>
              {p.photos.map((ph, i) => (
                <div className="thumb" key={i}>
                  <img src={ph.dataUrl} alt={`Product photo ${i + 1}`} />
                  <span className="idx">{i}</span>
                  <button aria-label={`Remove photo ${i + 1}`} onClick={() => p.removePhoto(i)}><X size={12} /></button>
                </div>
              ))}
              {p.photos.length < MAX_PHOTOS && (
                <button className="thumb" style={{ display: "grid", placeItems: "center", background: "none", color: "var(--muted)", cursor: "pointer" }} onClick={() => input.current?.click()} aria-label="Add more photos"><ImagePlus size={18} /></button>
              )}
            </div>
          )}
        </div>

        <div className="prompt">
          <textarea
            className="textarea"
            maxLength={MAX_TEXT}
            value={p.story}
            onChange={(e) => p.setStory(e.target.value)}
            placeholder="Tell the story of this piece, in your own words: who makes it, how, and what it means."
            aria-label="Brand story"
          />
          <input className="input" style={{ marginTop: 8 }} maxLength={MAX_TEXT} value={p.desc} onChange={(e) => p.setDesc(e.target.value)} placeholder="What is it? e.g. Kundan ring, red ruby, yellow gold setting (optional)" aria-label="Product description" />
        </div>

        <div className="chips-row">
          <div className="group" role="group" aria-label="Tone">
            <span className="label" style={{ marginRight: 4 }}>Tone</span>
            {TONES.map((t) => <button key={t} className="chip" aria-pressed={p.tone === t} onClick={() => p.setTone(t)}>{t}</button>)}
          </div>
          <div className="group" role="group" aria-label="Platform">
            <span className="label" style={{ marginRight: 4 }}>Format</span>
            {PLATFORMS.map((f) => <button key={f.id} className="chip" aria-pressed={p.fmt === f.id} onClick={() => p.setFmt(f.id)}>{f.label}</button>)}
          </div>
        </div>

        <div className="start-actions">
          <label className="check">
            <input type="checkbox" checked={p.rights} onChange={(e) => p.setRights(e.target.checked)} />
            <span>I own the rights to these photos.</span>
          </label>
          <div className="row">
            {why && <span className="mono dim">{why}</span>}
            <button className="btn primary lg" disabled={!!why} onClick={p.onStart}>Direct my film <ArrowRight size={16} /></button>
          </div>
        </div>
        {p.msg && <p className="mono" style={{ color: "var(--err-ink)", margin: "10px 0 0" }}>{p.msg}</p>}
      </section>

      <section className="steps" aria-label="How it works">
        <div><span className="label"><Lock size={11} style={{ verticalAlign: "-1px" }} /> 01</span><h3>Lock the product</h3><p>The agent reads your photos. You confirm every fact before it&apos;s used.</p></div>
        <div><span className="label"><Clapperboard size={11} style={{ verticalAlign: "-1px" }} /> 02</span><h3>Direct the film</h3><p>It plans five beats, critiques its own frames and re-shoots only what fails.</p></div>
        <div><span className="label"><CheckCheck size={11} style={{ verticalAlign: "-1px" }} /> 03</span><h3>Approve &amp; export</h3><p>You approve the script. The MP4 is encoded in your browser.</p></div>
      </section>

      <footer className="footer">
        <span>AI-assisted</span><span>·</span><span>No paid generation</span><span>·</span><span>Your data stays in this browser</span><span>·</span>
        <button onClick={p.onDelete}>Delete everything</button>
        <span>·</span><span className="mono">roadtoycmu</span>
      </footer>
    </div>
  );
}
