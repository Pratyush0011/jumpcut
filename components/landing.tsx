"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ImagePlus, X, Lock, Check, Download, ShieldCheck, Sparkles, Plus } from "lucide-react";
import type { Tone } from "@/lib/orchestrator";
import { drawShot, FORMATS, type Format } from "@/lib/render";
import type { LockedSheet, Shot } from "@/lib/schemas";
import { errors, validateFilm } from "@/lib/validate";
import { MAX_MB, MAX_PHOTOS, MAX_TEXT, PLATFORMS, TONES, type Photo } from "@/components/start";

/* ---------------- motion helpers ---------------- */
function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>("[data-reveal]");
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))), { threshold: 0.15 });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}
const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function useTick(ms: number) {
  const [n, setN] = useState(0);
  useEffect(() => { if (reduced()) return; const id = setInterval(() => setN((x) => x + 1), ms); return () => clearInterval(id); }, [ms]);
  return n;
}
function useInView<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [v, setV] = useState(false);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => setV(e.isIntersecting), { threshold: 0.2 });
    io.observe(el); return () => io.disconnect();
  }, []);
  return [ref, v] as const;
}

/* ---------------- demo pieces (product-only photos, illustration only) ---------------- */
const PIECES = [
  { src: "/pieces/temple-necklace.jpg", name: "Temple necklace & jhumkas", meta: "gold tone · red & green stones" },
  { src: "/pieces/antique-bangles.jpg", name: "Antique carved bangles", meta: "gold tone · pair" },
  { src: "/pieces/kundan-choker.jpg", name: "Choker with pearl drops", meta: "gold tone · white stones · pearls" },
  { src: "/pieces/temple-haar.jpg", name: "Long temple haar", meta: "gold tone · layered" },
  { src: "/pieces/diamond-necklace.jpg", name: "White-stone necklace", meta: "white metal · drop pendant" },
  { src: "/pieces/enamel-ring.jpg", name: "Enamel band", meta: "gold tone · white enamel" },
  { src: "/pieces/gold-hoops.jpg", name: "Sculpted hoops", meta: "gold tone · pair" },
  { src: "/pieces/shield-pendant.jpg", name: "Shield pendant", meta: "mixed metal · chain" },
  { src: "/pieces/coin-pendant.jpg", name: "Coin pendant set", meta: "gold tone · chain & studs" },
] as const;
const BMP = new Map<string, Promise<ImageBitmap>>();
function loadPiece(src: string): Promise<ImageBitmap> {
  if (!BMP.has(src)) BMP.set(src, fetch(src).then((r) => r.blob()).then((b) => createImageBitmap(b)));
  return BMP.get(src)!;
}

const S = (p: Partial<Shot>): Shot => ({ id: "x", beat: "origin", photo: 0, camera: "macro_push", grade: "diya", duration: 5, caption: "", narration: "", source: "description", ...p });

function SampleFilm({ shot, src, fmt = "9:16", label }: { shot: Shot; src: string; fmt?: Format; label: string }) {
  const [ref, visible] = useInView<HTMLDivElement>();
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!visible) return;
    let raf = 0, alive = true;
    const [w, h] = FORMATS[fmt];
    const k = 0.34;
    const c = cv.current!; c.width = w * k; c.height = h * k;
    const ctx = c.getContext("2d")!;
    loadPiece(src).then((img) => {
      const t0 = performance.now();
      const loop = () => {
        if (!alive) return;
        const t = ((performance.now() - t0) / 1000 / shot.duration) % 1;
        drawShot(ctx, img, shot, reduced() ? 0.6 : t, t > 0.94 ? (t - 0.94) / 0.06 : t < 0.04 ? 1 - t / 0.04 : 0, { scale: k, fmt });
        raf = requestAnimationFrame(loop);
      };
      loop();
    });
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [visible, shot, fmt, src]);
  return (
    <div className="film-card" ref={ref}>
      <canvas ref={cv} style={{ aspectRatio: `${FORMATS[fmt][0]}/${FORMATS[fmt][1]}` }} aria-label={`Sample film: ${label}`} />
      <div className="film-meta mono"><span>{label}</span><span>{shot.camera.replace(/_/g, " ")} · {shot.grade}</span></div>
    </div>
  );
}

/* ---------------- hero prompt (the real intake) ---------------- */
const PROMPTS = [
  "A launch film for our kundan ruby ring, made by three generations of setters…",
  "Our new meenakari jhumkas, for the festive drop…",
  "A quiet, minimal film for a single polki pendant…",
  "The story of our workshop, told through one bangle…",
];
function useTypewriter(lines: string[], active: boolean) {
  const [txt, setTxt] = useState("");
  useEffect(() => {
    if (!active || reduced()) { setTxt(lines[0]); return; }
    let i = 0, j = 0, del = false, id: ReturnType<typeof setTimeout>;
    const step = () => {
      const L = lines[i % lines.length];
      if (!del) { j++; setTxt(L.slice(0, j)); if (j >= L.length) { del = true; id = setTimeout(step, 1800); return; } }
      else { j -= 2; setTxt(L.slice(0, Math.max(0, j))); if (j <= 0) { del = false; i++; } }
      id = setTimeout(step, del ? 18 : 38);
    };
    step();
    return () => clearTimeout(id);
  }, [active, lines]);
  return txt;
}

type IntakeProps = {
  photos: Photo[]; addFiles: (f: FileList | File[]) => void; removePhoto: (i: number) => void;
  story: string; setStory: (s: string) => void; desc: string; setDesc: (s: string) => void;
  rights: boolean; setRights: (b: boolean) => void; tone: Tone; setTone: (t: Tone) => void; fmt: Format; setFmt: (f: Format) => void;
  onStart: () => void; onDelete: () => void; msg?: string;
};

function PromptBox(p: IntakeProps) {
  const input = useRef<HTMLInputElement>(null);
  const [focus, setFocus] = useState(false);
  const [over, setOver] = useState(false);
  const typed = useTypewriter(PROMPTS, !focus && !p.story);
  const why = !p.photos.length ? "Attach 1–5 product photos" : !p.rights ? "Confirm the photo rights" : "";
  return (
    <div className={`promptbox ${over ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); p.addFiles(e.dataTransfer.files); }}>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { if (e.target.files) p.addFiles(e.target.files); e.target.value = ""; }} />
      {p.photos.length > 0 && (
        <div className="attach-row">
          {p.photos.map((ph, i) => (
            <div className="attach" key={i}><img src={ph.dataUrl} alt={`Product photo ${i + 1}`} /><span className="mono">photo_{i}.jpg</span><button aria-label={`Remove photo ${i + 1}`} onClick={() => p.removePhoto(i)}><X size={12} /></button></div>
          ))}
        </div>
      )}
      <div className="prompt-field">
        <textarea value={p.story} maxLength={MAX_TEXT} onChange={(e) => p.setStory(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} aria-label="Tell the story of this piece" rows={3} />
        {!p.story && !focus && <div className="ghost-type" aria-hidden>{typed}<span className="caret" /></div>}
        {!p.story && focus && <div className="ghost-type static" aria-hidden>Tell the story of this piece, in your own words…</div>}
      </div>
      <input className="desc-input" value={p.desc} maxLength={MAX_TEXT} onChange={(e) => p.setDesc(e.target.value)} placeholder="What is it? e.g. Kundan ring, red ruby, yellow gold (optional)" aria-label="Product description" />
      <div className="prompt-bar">
        <button className="pill-ghost" onClick={() => input.current?.click()}><ImagePlus size={15} /> {p.photos.length ? `${p.photos.length}/${MAX_PHOTOS} photos` : "Attach photos"}</button>
        <div className="seg" role="group" aria-label="Format">
          {PLATFORMS.map((f) => <button key={f.id} aria-pressed={p.fmt === f.id} onClick={() => p.setFmt(f.id)}>{f.id}</button>)}
        </div>
        <span className="spacer" />
        <button className="pill" disabled={!!why} onClick={p.onStart} title={why}>Direct my film <ArrowRight size={15} /></button>
      </div>
      {p.photos.length > 0 && (
        <label className="rights"><input type="checkbox" checked={p.rights} onChange={(e) => p.setRights(e.target.checked)} /> I own the rights to these photos. They show the product only, no people.</label>
      )}
      {(why || p.msg) && <div className="mono why">{p.msg || why} · product only · ≤{MAX_MB} MB each</div>}
    </div>
  );
}

/* ---------------- step demos (illustrations of real product behaviour) ---------------- */
function DemoLock() {
  const n = useTick(1100);
  const rows = [["metal", "yellow gold"], ["setting", "kundan"], ["stone", "ruby · red"], ["fact", "22K, BIS hallmarked"]];
  const k = n % 6;
  return (
    <div className="demo">
      <div className="demo-head mono">product_sheet // v1</div>
      {rows.map(([a, b], i) => (
        <div className="demo-row" key={a}>
          <span className="mono dim">{a}</span><span>{b}</span>
          <span className={`tag ${k > i ? (a === "fact" ? "gold" : "") : "warn"}`}>{k > i ? (a === "fact" ? "brand" : "photo") : "unsure"}</span>
        </div>
      ))}
      <div className={`demo-lock ${k >= 5 ? "on" : ""}`}><Lock size={13} /> {k >= 5 ? "Locked by you" : "Lock sheet"}</div>
    </div>
  );
}
function DemoDirect() {
  const n = useTick(1300);
  const k = n % 5;
  return (
    <div className="demo">
      <div className="bubble you">Warmer light on the reveal</div>
      <div className={`bubble agent ${k >= 2 ? "in" : ""}`}>{k >= 2 ? <>Done. <span className="mono">s5 · grade midnight → diya</span>. Other shots untouched.</> : <span className="dots"><i /><i /><i /></span>}</div>
      <div className="mini-tl">
        {["origin", "material", "craft", "meaning", "reveal"].map((b, i) => <div key={b} className={`mini-clip ${i === 4 ? (k === 1 ? "shim" : k >= 2 ? "warm" : "") : ""}`}><span>{b}</span></div>)}
      </div>
      <div className="mono dim" style={{ fontSize: 11 }}>locality · 4 other shots hash-identical</div>
    </div>
  );
}
function DemoExport() {
  const n = useTick(120);
  const p = Math.min(100, (n % 60) * 2.2);
  return (
    <div className="demo">
      <div className="demo-head mono">export // h.264 · 30fps</div>
      {(["9:16", "1:1"] as const).map((f, i) => {
        const v = Math.max(0, Math.min(100, p * 1.3 - i * 40));
        return (
          <div className="demo-row" key={f}>
            <span className="mono">{f}</span>
            <div className="bar"><div style={{ width: `${v}%` }} /></div>
            <span className="mono">{v >= 100 ? <Download size={13} /> : `${Math.round(v)}%`}</span>
          </div>
        );
      })}
      <div className="mono dim" style={{ fontSize: 11, marginTop: 8 }}>encoded in your browser · 0 bytes uploaded</div>
    </div>
  );
}

/* ---------------- chapter 02: the loop, as a live log ---------------- */
const LOG: [string, string, string][] = [
  ["read_product", "gemini-3.5-flash-lite · 1.3s · ok", "ok"],
  ["gate", "sheet v1 locked by you", "ok"],
  ["write_film", "gemini-3.5-flash-lite · 2.1s · ok", "ok"],
  ["validate", "rejected: “emerald” contradicts sheet (red stone) → repairing", "warn"],
  ["write_film · repair 1", "deepseek-v4.1-flash · 1.8s · ok", "ok"],
  ["validate", "passed 7 validators · 6 shots", "ok"],
  ["router", "503 on hop 1 → switching to backup model", "warn"],
  ["critique r1", "qwen3.7-flash · 18 frames · 2.4s", "ok"],
  ["decide", "s2 6/10 under 8/10 → revising s2 only", "warn"],
  ["locality", "5 other shots hash-identical", "ok"],
  ["critique r2 · s2", "score 6/10 → 9/10 · kept", "ok"],
  ["gate", "waiting for you to approve the script", "info"],
];
function LiveLog() {
  const [ref, v] = useInView<HTMLDivElement>();
  const n = useTick(900);
  const [start, setStart] = useState<number | null>(null);
  useEffect(() => { if (v && start === null) setStart(n); }, [v, n, start]);
  const shown = start === null ? 0 : reduced() ? LOG.length : Math.min(LOG.length, (n - start) % (LOG.length + 4));
  return (
    <div className="glass log-demo" ref={ref}>
      <div className="demo-head mono"><span>agent // run log · example run</span><span className="live"><i /> replay</span></div>
      {LOG.slice(0, shown).map(([t, m, k], i) => (
        <div className={`ll ${k}`} key={i}><span className="mono dim">00:{String(i * 3 + 1).padStart(2, "0")}</span><span className="mono tg">{t}</span><span className="mono">{m}</span></div>
      ))}
      {shown < LOG.length && <div className="ll"><span className="caret" /></div>}
    </div>
  );
}

/* ---------------- chapter 03: guardrails, running the REAL validators ---------------- */
const DEMO_SHEET: LockedSheet = {
  metal_colour: { value: "yellow gold", confidence: 1 }, stones: [{ value: "ruby", colour: "red", confidence: 1 }], setting: { value: "kundan", confidence: 1 },
  unsure: [], has_person: false, version: 1, locked_at: "", brand_facts: [], photo_count: 1,
};
const TRIES = [
  "A deep green emerald, certified 22K.",
  "Made for the young Rajput bride.",
  "Now only ₹4,999. Handmade.",
  "A red ruby, held in kundan gold foil.",
];
function GuardDemo() {
  const [ref, v] = useInView<HTMLDivElement>();
  const n = useTick(70);
  const cycle = 120;
  const i = Math.floor(n / cycle) % TRIES.length;
  const line = TRIES[i];
  const typed = reduced() ? line : line.slice(0, Math.min(line.length, (n % cycle) * 1.2));
  const done = typed.length === line.length;
  const issues = useMemo(() => errors(validateFilm({ title: "t", shots: [S({ id: "s1", narration: line })] }, DEMO_SHEET)).filter((x) => x.shot), [line]);
  return (
    <div className="glass guard-demo" ref={ref}>
      <div className="demo-head mono"><span>validators // running in this page</span><span>sheet: ruby · red · yellow gold</span></div>
      <div className="guard-line">{v ? typed : line}<span className="caret" /></div>
      <div className={`guard-out ${done ? "in" : ""}`}>
        {issues.length ? issues.map((x, k) => <div key={k} className="mono rej"><X size={12} /> {x.code} · {x.msg.replace(/^Shot s1 /, "")}</div>)
          : <div className="mono okk"><Check size={12} /> passed every validator · allowed in the film</div>}
      </div>
    </div>
  );
}

/* ---------------- jewellery on the home screen ---------------- */
// floating "locked" piece cards around the hero; drift with the pointer (desktop only, off for reduced motion)
const HERO_CARDS = [
  { i: 0, cls: "hp a", tag: "sheet v1 · locked" },
  { i: 1, cls: "hp b", tag: "product only" },
  { i: 2, cls: "hp c", tag: "pearls · on sheet" },
  { i: 3, cls: "hp d", tag: "beat 03 · craft" },
];
function HeroPieces() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el || reduced()) return;
    let raf = 0, tx = 0, ty = 0, x = 0, y = 0;
    const move = (e: PointerEvent) => { tx = e.clientX / window.innerWidth - 0.5; ty = e.clientY / window.innerHeight - 0.5; };
    const loop = () => { x += (tx - x) * 0.06; y += (ty - y) * 0.06; el.style.setProperty("--px", x.toFixed(4)); el.style.setProperty("--py", y.toFixed(4)); raf = requestAnimationFrame(loop); };
    window.addEventListener("pointermove", move); loop();
    return () => { window.removeEventListener("pointermove", move); cancelAnimationFrame(raf); };
  }, []);
  return (
    <div className="hero-pieces" ref={ref} aria-hidden>
      {HERO_CARDS.map((c) => (
        <figure key={c.i} className={c.cls}>
          <img src={PIECES[c.i].src} alt="" draggable={false} />
          <figcaption className="mono"><Lock size={10} /> {c.tag}</figcaption>
        </figure>
      ))}
    </div>
  );
}

function Collection() {
  const row = [...PIECES, ...PIECES];
  return (
    <section className="collection" aria-label="Demo pieces">
      <div className="coll-head mono"><span>the collection // demo pieces</span><span className="dim">product-only photos · illustration</span></div>
      <div className="marquee">
        <div className="track">
          {row.map((p, k) => (
            <figure className="piece" key={k} aria-hidden={k >= PIECES.length}>
              <div className="ph"><img src={p.src} alt={k < PIECES.length ? p.name : ""} loading="lazy" draggable={false} /></div>
              <figcaption><span>{p.name}</span><span className="mono dim">{p.meta}</span></figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}

const GALLERY: { src: string; label: string; shot: Shot }[] = [
  { src: PIECES[0].src, label: "01 origin", shot: S({ beat: "origin", camera: "rack_reveal", grade: "diya", duration: 5, caption: "Temple necklace", narration: "A necklace and a pair of jhumkas, shown as they are." }) },
  { src: PIECES[1].src, label: "02 material", shot: S({ beat: "material", camera: "macro_push", grade: "midnight", duration: 5, caption: "Carved, in gold tone" }) },
  { src: PIECES[2].src, label: "03 craft", shot: S({ beat: "craft", camera: "slow_orbit_pan", grade: "ivory", duration: 6, narration: "White stones, finished with a row of pearl drops." }) },
  { src: PIECES[3].src, label: "04 meaning", shot: S({ beat: "meaning", camera: "still_hold", grade: "diya", duration: 5, caption: "Made to be kept" }) },
  { src: PIECES[4].src, label: "05 reveal", shot: S({ beat: "reveal", camera: "slow_orbit_pan", grade: "midnight", duration: 5, caption: "The collection" }) },
];

/* ---------------- the page ---------------- */
function Clock() {
  const n = useTick(100);
  const s = (n / 10) % 30;
  return <span className="mono">{`00:${s.toFixed(1).padStart(4, "0")}`} / 00:30.0</span>;
}
function Count({ to, suffix = "" }: { to: number; suffix?: string }) {
  const [ref, v] = useInView<HTMLSpanElement>();
  const [x, setX] = useState(0);
  useEffect(() => {
    if (!v) return;
    if (reduced()) { setX(to); return; }
    let f = 0; const id = setInterval(() => { f++; setX(Math.round((to * f) / 24)); if (f >= 24) clearInterval(id); }, 30);
    return () => clearInterval(id);
  }, [v, to]);
  return <span ref={ref}>{x}{suffix}</span>;
}

export function Landing(p: IntakeProps & { bias?: { groups: number; leaks: number; spread: number } }) {
  useReveal();
  const startRef = useRef<HTMLDivElement>(null);
  const toStart = () => startRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  return (
    <div className="landing">
      <nav className="nav">
        <span className="wordmark">Virasat<i>.</i></span>
        <div className="nav-links"><a href="#how">How it works</a><a href="#engine">Engine</a><a href="#guardrails">Guardrails</a><a href="#faq">FAQ</a></div>
        <button className="pill sm" onClick={toStart}>Start a film</button>
      </nav>

      {/* HERO */}
      <header className="hero2">
        <div className="hero-glow" aria-hidden />
        <div className="grain" aria-hidden />
        <HeroPieces />
        <div className="hero-label mono" data-reveal><span className="live"><i /> launch film // 9:16 · 5 beats</span><Clock /></div>
        <h1 data-reveal>Your collection&apos;s launch film,<br /><em>directed</em> by an agent that never changes your jewellery.</h1>
        <p className="lede" data-reveal>Drop in product photos and your story. Virasat plans a 30-second heritage film, critiques its own frames, re-shoots only what fails, and won&apos;t say a word you can&apos;t stand behind.</p>
        <div ref={startRef} data-reveal className="hero-box">
          <PromptBox {...p} />
          <div className="recipes" role="group" aria-label="Tone">
            {TONES.map((t) => <button key={t} className="recipe" aria-pressed={p.tone === t} onClick={() => p.setTone(t)}>{t}</button>)}
          </div>
        </div>
      </header>

      <Collection />

      {/* MADE WITH */}
      <section className="sec">
        <div className="sec-head" data-reveal>
          <span className="mono eyebrow">rendered live // in this browser</span>
          <h2>Five pieces. Five beats. Zero repainted pixels.</h2>
          <p>Each film below is being drawn right now by Virasat&apos;s film engine from a single product photo. The camera moves and the light changes; the jewellery never does.</p>
        </div>
        <div className="films" data-reveal>
          {GALLERY.map((g) => <SampleFilm key={g.label} shot={g.shot} src={g.src} label={g.label} />)}
        </div>
      </section>

      {/* THREE STEPS */}
      <section className="sec" id="how">
        <div className="sec-head" data-reveal>
          <span className="mono eyebrow">how it works</span>
          <h2>Your launch film in three steps</h2>
          <p>Lock it, direct it, approve it. The agent can&apos;t skip a step that needs you.</p>
        </div>
        <div className="steps3">
          <article className="step" data-reveal><DemoLock /><h3>Lock the product</h3><p>The agent reads your photos and marks what it&apos;s unsure of. Nothing is used until you lock the sheet.</p></article>
          <article className="step" data-reveal style={{ transitionDelay: "80ms" }}><DemoDirect /><h3>Direct it</h3><p>Ask for changes in plain words. Each request edits one shot, and the others provably stay put.</p></article>
          <article className="step" data-reveal style={{ transitionDelay: "160ms" }}><DemoExport /><h3>Approve &amp; export</h3><p>Read the script with a source on every line, approve it, and export MP4s for Reels, feed and YouTube.</p></article>
        </div>
      </section>

      {/* CHAPTERS */}
      <section className="sec chapter" id="engine">
        <div className="chap-text" data-reveal>
          <span className="mono eyebrow">01 // the film engine</span>
          <h2>We move the camera, not your jewellery.</h2>
          <ul className="ticks">
            <li>Every frame is built from your own photos: crop, scale, pan and light, never generated pixels.</li>
            <li>Depth of field comes from a blurred copy of the photo behind the piece, so the piece itself stays sharp.</li>
            <li>Captions and narration only ever describe what&apos;s on the locked product sheet.</li>
          </ul>
        </div>
        <div className="layers" data-reveal aria-label="The four layers of a frame">
          {[["04", "titles", "caption · subtitles"], ["03", "light", "grade · sweep · vignette"], ["02", "product", "your photo · transformed only"], ["01", "depth", "blurred duplicate"]].map(([n, a, b], i) => (
            <div key={a} className={`layer l${i}`}><span className="mono dim">{n}</span><span className="lname">{a === "product" && <img src={PIECES[1].src} alt="" />}{a === "depth" && <img className="blurred" src={PIECES[1].src} alt="" />}{a}</span><span className="mono dim">{b}</span>{a === "product" && <Lock size={13} className="lk" />}</div>
          ))}
        </div>
      </section>

      <section className="sec chapter rev">
        <div className="chap-text" data-reveal>
          <span className="mono eyebrow">02 // the loop</span>
          <h2>It critiques its own work, and keeps a take only if it&apos;s better.</h2>
          <ul className="ticks">
            <li>A vision critic scores 3 frames of every shot on five checks.</li>
            <li>Weak shots are re-shot alone. A new take is kept only if its score rises and a blind A/B check prefers it.</li>
            <li>If a model is down, the router switches to a backup. You see every call, model and cost.</li>
          </ul>
        </div>
        <LiveLog />
      </section>

      <section className="sec chapter" id="guardrails">
        <div className="chap-text" data-reveal>
          <span className="mono eyebrow">03 // guardrails</span>
          <h2>It won&apos;t say what you can&apos;t stand behind.</h2>
          <ul className="ticks">
            <li>No purity, karat, hallmark, GI or price claim unless you vouch for it on the sheet.</li>
            <li>No stone or colour the sheet doesn&apos;t have. No real people, deities or brands.</li>
            <li>Describes the piece, never who should wear it: no gender, religion, caste, region or age.</li>
          </ul>
        </div>
        <GuardDemo />
      </section>

      {/* STATS (all true of this build) */}
      <section className="stats" data-reveal>
        <div><b><Count to={7} /></b><span className="mono">code validators</span></div>
        <div><b><Count to={3} /></b><span className="mono">human gates</span></div>
        <div><b><Count to={3} /></b><span className="mono">max revise rounds</span></div>
        <div><b><Count to={0} /></b><span className="mono">pixels repainted</span></div>
        <div><b><Count to={0} /></b><span className="mono">bytes uploaded on export</span></div>
      </section>

      {/* BIAS */}
      <section className="sec bias" data-reveal>
        <div className="sec-head">
          <span className="mono eyebrow">tested for bias</span>
          <h2>Same ring. Sixteen different buyers. One film.</h2>
          <p>We send the same piece and story to the planner, changing only who it&apos;s “for”: gender, religion, caste, region, age, disability. Then we compare length, grades, cameras and tone, and check the identity never reaches the film.</p>
        </div>
        <div className="bias-row mono">
          <div><b>{p.bias?.groups ?? 16}</b> groups compared</div>
          <div><b>{p.bias?.leaks ?? 0}</b> identity leaks</div>
          <div><b>{p.bias?.spread ?? 2}</b> words max length spread</div>
          <div className="dim">offline planner · live-model run in the README</div>
        </div>
      </section>

      {/* FAQ */}
      <section className="sec faq" id="faq">
        <div className="sec-head" data-reveal><h2>Frequently asked questions</h2></div>
        {[
          ["Does it generate or alter my jewellery?", "No. Every frame is made from your own photos by moving, cropping and lighting them. No model ever repaints the product."],
          ["Where does the narration come from?", "Only from your story, your product description, or a cited heritage library with source links. Every line shows its source, and a line without one can't be approved."],
          ["What does it cost?", "No paid image or video generation is used. Text and vision calls start on free tiers; any paid fallback is capped per film and shown as an estimate."],
          ["Where is my data?", "Projects, photos and films live in your browser and can be deleted in one click. The MP4 is encoded on your device."],
          ["Can I stop it?", "Yes. Stop is always in the top bar while it runs, and it keeps the best take so far."],
        ].map(([q, a]) => (
          <details key={q} className="qa" data-reveal><summary>{q}<Plus size={16} /></summary><p>{a}</p></details>
        ))}
      </section>

      {/* CTA */}
      <section className="cta" data-reveal>
        <div className="hero-glow" aria-hidden />
        <Sparkles size={18} className="gold" />
        <h2>Your collection&apos;s next launch film,<br />directed in minutes.</h2>
        <button className="pill lg" onClick={toStart}>Start with your photos <ArrowRight size={16} /></button>
        <span className="mono dim"><ShieldCheck size={12} style={{ verticalAlign: "-2px" }} /> AI-assisted · no paid generation · your data stays in this browser</span>
      </section>

      <footer className="foot">
        <span className="wordmark sm">Virasat<i>.</i></span>
        <span className="mono dim">Forge Team · RTY Buildathon #2 · roadtoycmu</span>
        <span className="spacer" />
        <button className="linkish" onClick={p.onDelete}>Delete everything in this browser</button>
      </footer>
    </div>
  );
}
