"use client";
import type { Film, Shot } from "@/lib/schemas";

/**
 * Canvas 2D renderer. Presets are pure functions of (t, photo, shot) → draw ops.
 * The product layer is only ever transformed (scale/translate/rotate) — its pixels are never
 * repainted. Blur lives on a DUPLICATED background layer; grades/sweeps are light overlays on top.
 */
export const W = 1080, H = 1920;
export const FORMATS = { "9:16": [1080, 1920], "1:1": [1080, 1080], "16:9": [1920, 1080] } as const;
export type Format = keyof typeof FORMATS;
const ease = (x: number) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
const FADE = 0.35; // seconds of dip between shots

type Cam = { zoom: number; dx: number; rot: number; rackBlur: number; sweep: number };

export function camera(shot: Shot, t: number): Cam {
  const e = ease(t);
  switch (shot.camera) {
    case "macro_push": return { zoom: 1 + 0.35 * e, dx: 0, rot: 0, rackBlur: 0, sweep: -1 };
    case "slow_orbit_pan": return { zoom: 1.1, dx: -0.04 + 0.08 * e, rot: (-1 + 2 * e) * (Math.PI / 180), rackBlur: 0, sweep: -1 };
    case "rack_reveal": return { zoom: 1.05 + 0.05 * e, dx: 0, rot: 0, rackBlur: Math.max(0, 1 - t / 0.6), sweep: -1 };
    case "still_hold":
    default: return { zoom: 1.04, dx: 0, rot: 0, rackBlur: 0, sweep: t };
  }
}

const GRADE: Record<string, { tint: string; op: GlobalCompositeOperation; vignette: number; bg: string }> = {
  diya: { tint: "rgba(255,150,50,0.14)", op: "soft-light", vignette: 0.55, bg: "#1a0f06" },
  ivory: { tint: "rgba(255,248,235,0.12)", op: "screen", vignette: 0.25, bg: "#efe7da" },
  midnight: { tint: "rgba(20,35,90,0.22)", op: "multiply", vignette: 0.75, bg: "#05070f" },
};

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

/** Draw one frame of one shot. t ∈ [0,1] is local progress; fade ∈ [0,1] is black-dip opacity. */
export function drawShot(ctx: CanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, shot: Shot, t: number, fade = 0, opts: { endCard?: boolean; scale?: number; fmt?: Format } = {}) {
  const k = opts.scale ?? 1;
  const [fw, fh] = FORMATS[opts.fmt ?? "9:16"];
  const w = fw * k, h = fh * k;
  const s = (Math.min(fw, fh) / 1080) * k; // type + blur scale
  const g = GRADE[shot.grade] ?? GRADE.diya;
  const cam = camera(shot, t);
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = g.bg;
  ctx.fillRect(0, 0, w, h);

  // 1) duplicated background layer: cover-fit, blurred, dimmed (depth of field)
  const cover = Math.max(w / img.width, h / img.height) * 1.1;
  ctx.save();
  ctx.filter = `blur(${Math.round(40 * s)}px) brightness(0.55)`;
  ctx.drawImage(img, (w - img.width * cover) / 2, (h - img.height * cover) / 2, img.width * cover, img.height * cover);
  ctx.restore();

  // 2) product layer: contain-fit to 92% width, transformed only
  const fit = Math.min((w * 0.92) / img.width, (h * 0.62) / img.height) * cam.zoom;
  const pw = img.width * fit, ph = img.height * fit;
  ctx.save();
  ctx.translate(w / 2 + cam.dx * w, h * 0.48);
  ctx.rotate(cam.rot);
  ctx.drawImage(img, -pw / 2, -ph / 2, pw, ph);
  // rack reveal: a blurred DUPLICATE on top that fades out, uncovering the untouched product
  if (cam.rackBlur > 0) {
    ctx.globalAlpha = cam.rackBlur;
    ctx.filter = `blur(${Math.round(18 * s)}px) brightness(0.7)`;
    ctx.drawImage(img, -pw / 2, -ph / 2, pw, ph);
  }
  ctx.restore();

  // 3) light grade overlay + vignette
  ctx.save();
  ctx.globalCompositeOperation = g.op;
  ctx.fillStyle = g.tint;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
  const vg = ctx.createRadialGradient(w / 2, h * 0.48, h * 0.25, w / 2, h / 2, h * 0.75);
  vg.addColorStop(0, "rgba(0,0,0,0)");
  vg.addColorStop(1, `rgba(0,0,0,${g.vignette})`);
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);

  // 4) light sweep (additive gradient passing over)
  if (cam.sweep >= 0) {
    const x = -w * 0.5 + cam.sweep * w * 2;
    const sg = ctx.createLinearGradient(x - w * 0.25, 0, x + w * 0.25, h * 0.3);
    sg.addColorStop(0, "rgba(255,240,210,0)");
    sg.addColorStop(0.5, "rgba(255,240,210,0.16)");
    sg.addColorStop(1, "rgba(255,240,210,0)");
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // 5) titles: caption top, narration as subtitle bottom (always on: captions are the accessible track)
  const textIn = Math.min(1, t * 4);
  ctx.save();
  ctx.globalAlpha = textIn;
  ctx.textAlign = "center";
  ctx.shadowColor = "rgba(0,0,0,0.75)";
  ctx.shadowBlur = 18 * s;
  if (shot.caption) {
    ctx.fillStyle = "#f6e7c8";
    ctx.font = `600 ${Math.round(68 * s)}px Georgia, "Palatino Linotype", serif`;
    wrap(ctx, shot.caption, w * 0.84).slice(0, 2).forEach((l, i) => ctx.fillText(l, w / 2, h * 0.12 + i * 80 * s));
  }
  if (shot.narration) {
    ctx.fillStyle = "#ffffff";
    ctx.font = `400 ${Math.round(42 * s)}px system-ui, sans-serif`;
    const lines = wrap(ctx, shot.narration, w * 0.84).slice(0, 4);
    lines.forEach((l, i) => ctx.fillText(l, w / 2, h * 0.84 + i * 54 * s - (lines.length - 1) * 27 * s));
  }
  ctx.restore();

  if (opts.endCard) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, (t - 0.35) * 3));
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = `500 ${Math.round(30 * s)}px system-ui, sans-serif`;
    ctx.fillText("AI-assisted film · made from the brand's own photos", w / 2, h * 0.965);
    ctx.restore();
  }

  if (fade > 0) { ctx.fillStyle = `rgba(0,0,0,${fade})`; ctx.fillRect(0, 0, w, h); }
  ctx.restore();
}

export const filmLength = (film: Film) => film.shots.reduce((a, s) => a + s.duration, 0);

/** Draw the whole film at time `sec`. */
export function drawFilmAt(ctx: CanvasRenderingContext2D, imgs: ImageBitmap[], film: Film, sec: number, scale = 1, fmt: Format = "9:16") {
  let start = 0;
  for (let i = 0; i < film.shots.length; i++) {
    const s = film.shots[i];
    if (sec < start + s.duration || i === film.shots.length - 1) {
      const local = Math.min(1, Math.max(0, (sec - start) / s.duration));
      const into = sec - start, left = start + s.duration - sec;
      const fade = i > 0 && into < FADE ? 1 - into / FADE : i < film.shots.length - 1 && left < FADE ? 1 - left / FADE : 0;
      drawShot(ctx, imgs[s.photo] ?? imgs[0], s, local, fade * 0.9, { endCard: i === film.shots.length - 1, scale, fmt });
      return i;
    }
    start += s.duration;
  }
  return -1;
}

/** 3 sampled frames (start, mid, end) per shot, small JPEGs for the critic. */
export function sampleFrames(imgs: ImageBitmap[], shot: Shot): string[] {
  const c = document.createElement("canvas");
  c.width = W / 3; c.height = H / 3;
  const ctx = c.getContext("2d")!;
  return [0.12, 0.5, 0.92].map((t) => {
    drawShot(ctx, imgs[shot.photo] ?? imgs[0], shot, t, 0, { scale: 1 / 3 });
    return c.toDataURL("image/jpeg", 0.72);
  });
}

/** Export MP4 (H.264, 9:16 / 1:1 / 16:9 @30fps) entirely in the browser via mediabunny/WebCodecs. */
export async function exportMp4(imgs: ImageBitmap[], film: Film, onProgress: (p: number) => void, signal?: AbortSignal, fmt: Format = "9:16"): Promise<Blob> {
  const [EW, EH] = FORMATS[fmt];
  const { Output, Mp4OutputFormat, BufferTarget, CanvasSource, QUALITY_HIGH, canEncodeVideo } = await import("mediabunny");
  if (!(await canEncodeVideo("avc", { width: EW, height: EH }))) throw new Error("This browser cannot encode H.264 (WebCodecs). Try Chrome or Edge.");
  const canvas = document.createElement("canvas");
  canvas.width = EW; canvas.height = EH;
  const ctx = canvas.getContext("2d")!;
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec: "avc", bitrate: QUALITY_HIGH });
  output.addVideoTrack(source, { frameRate: 30 });
  await output.start();
  const total = filmLength(film);
  const frames = Math.round(total * 30);
  for (let f = 0; f < frames; f++) {
    if (signal?.aborted) { await output.cancel(); throw new Error("stopped"); }
    drawFilmAt(ctx, imgs, film, f / 30, 1, fmt);
    await source.add(f / 30, 1 / 30);
    if (f % 15 === 0) onProgress(f / frames);
  }
  source.close();
  await output.finalize();
  onProgress(1);
  return new Blob([output.target.buffer!], { type: "video/mp4" });
}

/** Downscale a photo to ≤maxPx on its long side → data URL (models never see more than 1024px). */
export async function downscale(file: Blob, maxPx = 1024): Promise<{ dataUrl: string; bitmap: ImageBitmap }> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const dataUrl = c.toDataURL("image/jpeg", 0.85);
  const big = await createImageBitmap(file, { resizeWidth: Math.round(bmp.width * Math.min(1, 1600 / Math.max(bmp.width, bmp.height))), resizeQuality: "high" });
  return { dataUrl, bitmap: big };
}
