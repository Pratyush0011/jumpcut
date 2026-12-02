"use client";
/**
 * Ingest runs entirely in code, in the browser: read the video's metadata, decode its audio,
 * find speech and silence by loudness (20 ms frames), and encode 16 kHz mono WAV for the
 * transcribe task. Nothing here is a model guess.
 */
export type Ingest = { duration: number; w: number; h: number; regions: [number, number][]; silences: [number, number][]; wav: string };

export const MAX_SECONDS = 90;
const SR = 16000;
const HOP = 0.02;

export function videoMeta(url: string): Promise<{ duration: number; w: number; h: number }> {
  return new Promise((res, rej) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => res({ duration: v.duration, w: v.videoWidth, h: v.videoHeight });
    v.onerror = () => rej(new Error("This browser can't read that video. Try an MP4 (H.264) or WebM."));
    v.src = url;
  });
}

export async function ingest(file: File, url: string): Promise<Ingest> {
  const meta = await videoMeta(url);
  if (!isFinite(meta.duration) || meta.duration <= 0) throw new Error("Couldn't read the video's length.");
  if (meta.duration > MAX_SECONDS + 0.5) throw new Error(`The clip is ${meta.duration.toFixed(0)} s. Reels are capped at ${MAX_SECONDS} s: trim your takes first.`);
  const ac = new AudioContext();
  let decoded: AudioBuffer;
  try { decoded = await ac.decodeAudioData(await file.arrayBuffer()); } catch { throw new Error("Couldn't decode the audio track. Does the video have sound?"); } finally { ac.close(); }
  const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * SR), SR);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  const { regions, silences } = speech(pcm, decoded.duration);
  return { ...meta, duration: Math.min(meta.duration, decoded.duration), regions, silences, wav: wavDataUrl(pcm) };
}

/** Adaptive threshold between the noise floor (10th pct) and speech level (95th pct). */
export function speech(pcm: Float32Array, duration: number) {
  const n = Math.floor(pcm.length / (SR * HOP));
  const db = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const a = Math.floor(i * SR * HOP), b = Math.floor((i + 1) * SR * HOP);
    for (let j = a; j < b; j++) s += pcm[j] * pcm[j];
    db[i] = 10 * Math.log10(s / (b - a) + 1e-10);
  }
  const sorted = Array.from(db).sort((x, y) => x - y);
  const floor = sorted[Math.floor(n * 0.1)] ?? -60, peak = sorted[Math.floor(n * 0.95)] ?? -20;
  const thr = floor + 0.3 * (peak - floor);
  let regions: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const on = i < n && db[i] > thr;
    if (on && start < 0) start = i;
    if (!on && start >= 0) { regions.push([start * HOP, i * HOP]); start = -1; }
  }
  // close tiny gaps (inside words) and drop clicks
  const merged: [number, number][] = [];
  for (const r of regions) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] < 0.18) last[1] = r[1]; else merged.push([r[0], r[1]]);
  }
  regions = merged.filter(([a, b]) => b - a >= 0.12).map(([a, b]) => [round(a), round(b)]);
  const silences: [number, number][] = [];
  let t = 0;
  for (const [a, b] of regions) { if (a - t > 0) silences.push([round(t), round(a)]); t = b; }
  if (duration - t > 0) silences.push([round(t), round(duration)]);
  return { regions, silences };
}

const round = (x: number) => Math.round(x * 100) / 100;

function wavDataUrl(pcm: Float32Array): string {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, SR, true);
  v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:audio/wav;base64,${btoa(bin)}`;
}
