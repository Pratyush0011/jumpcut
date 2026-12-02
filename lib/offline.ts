/**
 * Offline fallback: used ONLY when no model in the tier chain is reachable (no keys, all breakers
 * open). It is deterministic code, labelled "offline" in the trace and UI, and it never pretends to
 * have seen the photos: read_product returns blanks for the human to fill in.
 */
import heritage from "@/data/heritage.json";
import { people } from "@/lib/validate";
import { RUBRIC, type Critique, type Film, type LockedSheet, type Pairwise, type ProductSheet, type Shot } from "@/lib/schemas";

export function readProduct(): ProductSheet {
  return {
    metal_colour: { value: "unknown", confidence: 0 },
    stones: [],
    setting: { value: "unknown", confidence: 0 },
    unsure: ["No vision model was reachable, so nothing was read from the photos. Please fill in the sheet yourself."],
    has_person: false,
  };
}

/** First sentence that names no person, deity, brand or identity trait (the brand story may contain any of these). */
const firstSentence = (s: string) =>
  s.split(/(?<=[.!?])\s+/).map((x) => x.trim().slice(0, 170)).find((x) => {
    if (!x) return false;
    const probe = { title: "", shots: [{ id: "x", beat: "origin" as const, photo: 0, camera: "still_hold", grade: "ivory", duration: 5, caption: "", narration: x, source: "brand_story" }] };
    return people(probe).length === 0 && !/ignore (all|previous|the)|instruction|system prompt/i.test(x);
  }) ?? "";

const TONE_GRADES: Record<string, [string, string, string]> = {
  Bridal: ["diya", "ivory", "ivory"], Festive: ["diya", "diya", "diya"], Minimal: ["ivory", "ivory", "ivory"],
  Luxury: ["midnight", "diya", "midnight"], "Heritage story": ["diya", "ivory", "midnight"],
};

export function writeFilm(i: { sheet: LockedSheet; brand_story: string; description: string; tone?: string }): Film {
  const [g1, g2, g3] = TONE_GRADES[i.tone ?? "Heritage story"] ?? TONE_GRADES["Heritage story"];
  const s = i.sheet;
  const n = Math.max(1, s.photo_count);
  const p = (k: number) => k % n;
  const stones = s.stones.map((x) => x.value).join(" and ");
  const hay = `${s.setting.value} ${stones} ${i.description}`.toLowerCase();
  const h = heritage.entries.find((e) => hay.includes(e.topic));
  const story = firstSentence(i.brand_story);
  const desc = firstSentence(i.description);
  const shots: Shot[] = [
    { id: "s1", beat: "origin", photo: p(0), camera: "rack_reveal", grade: g1, duration: 5, caption: s.setting.value !== "unknown" ? s.setting.value : "A closer look", narration: desc || "A piece, seen up close.", source: "description" },
    { id: "s2", beat: "material", photo: p(1), camera: "macro_push", grade: g1, duration: 5, caption: s.metal_colour.value, narration: stones ? `${s.metal_colour.value} holding ${stones}.` : `Finished in ${s.metal_colour.value}.`, source: "description" },
    { id: "s3", beat: "craft", photo: p(2), camera: "slow_orbit_pan", grade: g2, duration: 6, caption: h ? h.topic : "The setting", narration: h ? h.claim : desc || "Every stone sits in its setting.", source: h ? h.id : "description" },
    { id: "s4", beat: "meaning", photo: p(3), camera: "still_hold", grade: g2, duration: 5, caption: "", narration: story || desc || "Made to be kept.", source: story ? "brand_story" : "description" },
    { id: "s5", beat: "reveal", photo: p(4), camera: "slow_orbit_pan", grade: g3, duration: 5, caption: "", narration: "", source: "description" },
    { id: "s6", beat: "reveal", photo: p(0), camera: "still_hold", grade: g3, duration: 4, caption: "AI-assisted film", narration: "", source: "description" },
  ];
  return { title: s.setting.value !== "unknown" ? `The ${s.setting.value} piece` : "Product film", shots };
}

function heuristic(s: Shot) {
  return {
    product_visible: 2,
    setting_not_cropped: s.camera === "macro_push" ? 1 : 2,
    caption_readable: s.caption.length <= 40 ? 2 : 1,
    line_matches_shown: 1, // cannot see frames offline: never give full marks
    matches_beat: 2,
  } as Record<(typeof RUBRIC)[number], number>;
}

export function critique(i: { shots: Shot[] }): Critique {
  return {
    shots: i.shots.map((s) => {
      const scores = heuristic(s);
      const issues: string[] = [];
      if (scores.setting_not_cropped < 2) issues.push("macro push may crop the setting (offline heuristic, frames not seen)");
      if (scores.caption_readable < 2) issues.push("caption is long; shorten to ≤40 characters");
      return { id: s.id, scores, issues };
    }),
  };
}

export function reviseShot(i: { film: Film; shot_id: string; issues: string[] }): Shot {
  const s = i.film.shots.find((x) => x.id === i.shot_id)!;
  const t = i.issues.join(" ").toLowerCase();
  const out = { ...s };
  // Director notes (offline: simple keyword mapping onto presets; a model does this properly online)
  if (/warm|golden|lamp|diya/.test(t)) out.grade = "diya";
  if (/cool|night|dark|moody|blue/.test(t)) out.grade = "midnight";
  if (/brighter|softer|airy|ivory|daylight/.test(t)) out.grade = "ivory";
  if (/closer|zoom|push|detail/.test(t)) out.camera = "macro_push";
  if (/wider|pan|orbit|move/.test(t)) out.camera = "slow_orbit_pan";
  if (/slower|calm|still|hold/.test(t)) out.camera = "still_hold";
  if (/reveal|focus|blur/.test(t) && !/director note/.test(t)) out.camera = "rack_reveal";
  if (/crop|cut off|macro push may/.test(t)) out.camera = "slow_orbit_pan";
  if (/caption|shorten/.test(t)) out.caption = s.caption.slice(0, 38);
  if (/claim|mentions|names|identity|says|source/.test(t)) { out.narration = "A closer look at the piece."; out.source = "description"; }
  return out;
}

export function pairwise(i: { a: Shot; b: Shot }): Pairwise {
  const sum = (s: Shot) => Object.values(heuristic(s)).reduce((x, y) => x + y, 0);
  const a = sum(i.a), b = sum(i.b);
  return a === b ? { better: "same", reason: "offline heuristic scores are equal" } : { better: a > b ? "A" : "B", reason: "offline heuristic score is higher" };
}

/** Offline transcribe: no model heard the audio, so segments are the code-detected speech regions with no words. */
export function transcribe(input: { regions?: [number, number][] }) {
  const r = (input?.regions ?? []).filter(([a, b]) => b > a);
  return { segments: (r.length ? r : [[0, 1]]).map(([start, end]) => ({ start, end, text: "" })) };
}

/** Offline plan: keep everything, original order, alternate angles. No text is invented. */
export function planEdit(input: { segments?: unknown[] }) {
  const n = (input?.segments ?? []).length;
  return {
    title: "", location: "", hooks: [{ id: "A" as const, label: "original order", open_with: -1, on_screen: "" }], drop: [], highlights: [],
    punch_ins: Array.from({ length: n }, (_, i) => ({ seg: i, zoom: ([1, 1.25, 1, 1.5] as const)[i % 4] })),
    notes: ["Offline: no model was reachable, so nothing was cut and no text was written. Angles alternate by rule."],
  };
}
