"use client";
/**
 * Renderer in the creator's approved documentary style: simulated angles (punch-ins), the title in
 * the sky on yellow highlighter boxes (2.5 s), a yellow handle plate with a location line, small
 * word-timed captions with the spoken word boxed in yellow kept clear of Instagram's UI, and a
 * yellow end card. Playback and export share one engine: seek to each clip, play it, draw frames.
 */
import { RULES, type Timeline } from "@/lib/reel/timeline";

export const W = 1080, H = 1920;
export const END_CARD = 1.5;
const YEL = "#FFF100", INK = "#121214";
const HEAD = "900 {s}px Archivo, 'Arial Black', Impact, sans-serif";
const SANS = "700 {s}px Inter, 'Segoe UI', system-ui, sans-serif";
const SERIF = "italic 600 {s}px 'Source Serif 4', Georgia, serif";
const f = (tpl: string, s: number) => tpl.replace("{s}", String(s));
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const eo = (x: number) => 1 - Math.pow(1 - clamp(x), 3);

export type DrawOpts = { handle: string; rotate: boolean };

function clipAt(tl: Timeline, o: number) {
  let c = tl.clips[0];
  for (const k of tl.clips) if (k.o0 <= o) c = k;
  return c;
}

function fitFont(ctx: CanvasRenderingContext2D, tpl: string, text: string, size: number, maxW: number) {
  let s = size;
  ctx.font = f(tpl, s);
  while (ctx.measureText(text).width > maxW && s > 28) { s -= 4; ctx.font = f(tpl, s); }
  return s;
}

function highlighterLines(ctx: CanvasRenderingContext2D, text: string, y: number, p: number) {
  const words = text.toUpperCase().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  const half = Math.ceil(words.length / 2);
  if (words.length > 3) lines.push(words.slice(0, half).join(" "), words.slice(half).join(" ")); else lines.push(words.join(" "));
  let size = 96;
  for (const l of lines) size = Math.min(size, fitFont(ctx, HEAD, l, 96, W - 160));
  ctx.font = f(HEAD, size);
  lines.forEach((l, i) => {
    const k = eo((p - i * 0.12) / 0.5);
    const tw = ctx.measureText(l).width;
    const x = (W - tw) / 2, yy = y + i * (size + 26);
    ctx.fillStyle = YEL;
    ctx.fillRect(x - 22, yy - size * 0.86, (tw + 44) * k, size * 1.12);
    ctx.save();
    ctx.beginPath(); ctx.rect(x - 22, yy - size, (tw + 44) * k, size * 1.4); ctx.clip();
    ctx.fillStyle = INK; ctx.fillText(l, x, yy);
    ctx.restore();
  });
}

export function drawFrame(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, tl: Timeline, o: number, opts: DrawOpts) {
  ctx.save();
  ctx.fillStyle = INK; ctx.fillRect(0, 0, W, H);
  if (o >= tl.dur) { endCard(ctx, opts.handle, o - tl.dur); ctx.restore(); return; }
  const c = clipAt(tl, o);
  // a short ease into each new angle reads as a cut, not a zoom
  const zoom = c.zoom;
  const vw = opts.rotate ? video.videoHeight : video.videoWidth, vh = opts.rotate ? video.videoWidth : video.videoHeight;
  if (vw && vh) {
    const s = Math.max(W / vw, H / vh) * zoom;
    ctx.save();
    ctx.translate(W / 2, H * (0.5 - (zoom - 1) * 0.12));
    if (opts.rotate) ctx.rotate(Math.PI / 2);
    const dw = video.videoWidth * s, dh = video.videoHeight * s;
    ctx.drawImage(video, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }
  // vignette
  const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.25, W / 2, H / 2, H * 0.75);
  g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.45)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  // title in the sky, 0 → 2.5 s
  if (tl.topText && o < RULES.titleSec) {
    ctx.globalAlpha = o > RULES.titleSec - 0.25 ? clamp((RULES.titleSec - o) / 0.25) : 1;
    highlighterLines(ctx, tl.topText, 300, o / 0.6);
    ctx.globalAlpha = 1;
  }
  // lower third: handle plate + location
  const l0 = RULES.titleSec + 0.1, l1 = l0 + 3.4;
  if (o > l0 && o < l1) {
    const k = eo((o - l0) / 0.35) * (o > l1 - 0.3 ? clamp((l1 - o) / 0.3) : 1);
    const name = opts.handle.replace(/^@/, "").toUpperCase();
    ctx.font = f(HEAD, 54);
    const tw = ctx.measureText(name).width;
    ctx.fillStyle = YEL; ctx.fillRect(70, 1180, (tw + 44) * k, 78);
    ctx.save(); ctx.beginPath(); ctx.rect(70, 1180, (tw + 44) * k, 78); ctx.clip();
    ctx.fillStyle = INK; ctx.fillText(name, 92, 1240); ctx.restore();
    if (tl.location) {
      ctx.globalAlpha = k; ctx.font = f(SERIF, 40); ctx.fillStyle = "#fff";
      ctx.shadowColor = "rgba(0,0,0,0.7)"; ctx.shadowBlur = 10;
      ctx.fillText(`in ${tl.location}`, 76, 1312);
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    }
  }
  // captions, current word boxed in yellow, kept around y = 1470 (clear of Instagram's UI)
  const ch = tl.chunks.find((x) => o >= x.o0 - 0.05 && o <= x.o1 + 0.15);
  if (ch) {
    ctx.font = f(SANS, 54);
    const gap = 16;
    const widths = ch.words.map((w) => ctx.measureText(w.w).width);
    const total = widths.reduce((a, b) => a + b, 0) + gap * (widths.length - 1);
    let x = (W - Math.min(total, W - 120)) / 2;
    ch.words.forEach((w, i) => {
      const now = o >= w.o0 && o < w.o1 + 0.05;
      if (now) { ctx.fillStyle = YEL; ctx.fillRect(x - 10, 1470 - 50, widths[i] + 20, 68); }
      ctx.fillStyle = now ? INK : w.hi ? YEL : "#fff";
      ctx.shadowColor = now ? "transparent" : "rgba(0,0,0,0.85)"; ctx.shadowBlur = now ? 0 : 12;
      ctx.fillText(w.w, x, 1470);
      ctx.shadowBlur = 0;
      x += widths[i] + gap;
    });
  }
  ctx.restore();
}

function endCard(ctx: CanvasRenderingContext2D, handle: string, t: number) {
  ctx.fillStyle = YEL; ctx.fillRect(0, 0, W, H);
  const k = eo(t / 0.4);
  ctx.globalAlpha = k;
  ctx.fillStyle = INK; ctx.textAlign = "center";
  ctx.font = f(SERIF, 52); ctx.fillText("For more of the stuff behind it", W / 2, 820);
  ctx.font = f(HEAD, 150); ctx.fillText("FOLLOW", W / 2, 990);
  fitFont(ctx, HEAD, handle.toUpperCase(), 84, W - 140); ctx.fillText(handle.toUpperCase(), W / 2, 1110);
  ctx.textAlign = "left"; ctx.globalAlpha = 1;
}

const once = (el: HTMLElement, ev: string) => new Promise<void>((r) => el.addEventListener(ev, () => r(), { once: true }));

/** Seek to each clip, play it, call onFrame with output time. Optional recorder is paused during seeks. */
export async function playTimeline(video: HTMLVideoElement, tl: Timeline, onFrame: (o: number) => void, signal: AbortSignal, rec?: MediaRecorder) {
  for (const c of tl.clips) {
    if (signal.aborted) break;
    video.currentTime = c.s0;
    await once(video, "seeked");
    if (rec) { if (rec.state === "inactive") rec.start(250); else rec.resume(); }
    await video.play();
    await new Promise<void>((res) => {
      const step = () => {
        const t = video.currentTime;
        onFrame(c.o0 + Math.max(0, t - c.s0));
        if (t >= c.s1 || signal.aborted || video.ended) { video.pause(); res(); } else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    if (rec && rec.state === "recording") rec.pause();
  }
  if (signal.aborted) return;
  if (rec) rec.resume();
  const t0 = performance.now();
  await new Promise<void>((res) => {
    const step = () => { const e = (performance.now() - t0) / 1000; onFrame(tl.dur + e); if (e >= END_CARD || signal.aborted) res(); else requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}

/** Real-time export: canvas + the clip's own audio through WebAudio, recorded by MediaRecorder. */
export async function exportReel(src: string, tl: Timeline, opts: DrawOpts, onProgress: (p: number) => void, signal: AbortSignal): Promise<{ blob: Blob; ext: string }> {
  const video = document.createElement("video");
  video.src = src; video.playsInline = true; video.preload = "auto";
  video.style.cssText = "position:fixed;width:2px;height:2px;opacity:0;pointer-events:none";
  document.body.appendChild(video);
  await once(video, "loadedmetadata");
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  drawFrame(ctx, video, tl, 0, opts);
  const ac = new AudioContext();
  await ac.resume();
  const node = ac.createMediaElementSource(video);
  const dest = ac.createMediaStreamDestination();
  node.connect(dest);
  const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const mime = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
  try {
    await playTimeline(video, tl, (o) => { drawFrame(ctx, video, tl, o, opts); onProgress(Math.min(1, o / (tl.dur + END_CARD))); }, signal, rec);
  } finally {
    if (rec.state !== "inactive") rec.stop();
    await stopped;
    ac.close(); video.remove();
  }
  if (signal.aborted) throw new Error("stopped");
  const type = mime.split(";")[0] || "video/webm";
  return { blob: new Blob(chunks, { type }), ext: type.includes("mp4") ? "mp4" : "webm" };
}
