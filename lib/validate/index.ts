import heritage from "@/data/heritage.json";
import { BEATS, CAMERAS, GRADES, type Film, type LockedSheet, type Shot } from "@/lib/schemas";

export type Issue = { code: string; level: "error" | "warn"; shot?: string; msg: string };

const HERITAGE_IDS = new Set(heritage.entries.map((e) => e.id));
const OK_SOURCES = new Set(["brand_story", "description"]);

const text = (s: Shot) => `${s.caption} ${s.narration}`;
const words = (s: string) => s.toLowerCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ---------- duration ---------- */
export function duration(film: Film): Issue[] {
  const out: Issue[] = [];
  const total = film.shots.reduce((a, s) => a + s.duration, 0);
  if (total < 28 || total > 32) out.push({ code: "duration", level: "error", msg: `Total is ${total.toFixed(1)} s; it must be 28–32 s.` });
  for (const s of film.shots)
    if (s.duration < 2 || s.duration > 8) out.push({ code: "duration", level: "error", shot: s.id, msg: `Shot ${s.id} is ${s.duration} s; each shot must be 2–8 s.` });
  return out;
}

/* ---------- beats: all five present, never going backwards ---------- */
export function beats(film: Film): Issue[] {
  const out: Issue[] = [];
  let last = -1;
  for (const s of film.shots) {
    const i = BEATS.indexOf(s.beat);
    if (i < last) out.push({ code: "beats", level: "error", shot: s.id, msg: `Shot ${s.id} (${s.beat}) comes after a later beat; order must be ${BEATS.join(" → ")}.` });
    last = Math.max(last, i);
  }
  for (const b of BEATS) if (!film.shots.some((s) => s.beat === b)) out.push({ code: "beats", level: "error", msg: `Beat "${b}" is missing.` });
  return out;
}

/* ---------- enums + photo index ---------- */
export function enums(film: Film, sheet: LockedSheet): Issue[] {
  const out: Issue[] = [];
  const ids = new Set<string>();
  for (const s of film.shots) {
    if (!CAMERAS.includes(s.camera)) out.push({ code: "enums", level: "error", shot: s.id, msg: `Camera "${s.camera}" is not a preset.` });
    if (!GRADES.includes(s.grade)) out.push({ code: "enums", level: "error", shot: s.id, msg: `Grade "${s.grade}" is not a preset.` });
    if (s.photo < 0 || s.photo >= sheet.photo_count) out.push({ code: "enums", level: "error", shot: s.id, msg: `Photo ${s.photo} was not uploaded (have ${sheet.photo_count}).` });
    if (ids.has(s.id)) out.push({ code: "enums", level: "error", shot: s.id, msg: `Duplicate shot id ${s.id}.` });
    ids.add(s.id);
  }
  return out;
}

/* ---------- source: every line must come from somewhere real ---------- */
export function source(film: Film): Issue[] {
  return film.shots
    .filter((s) => !HERITAGE_IDS.has(s.source) && !OK_SOURCES.has(s.source))
    .map((s) => ({ code: "source", level: "error" as const, shot: s.id, msg: `Shot ${s.id} cites "${s.source}", which is not a heritage library ID, brand_story or description.` }));
}

/* ---------- claims: regulated / commercial claims need a brand fact ---------- */
const CLAIMS: { key: string; re: RegExp }[] = [
  { key: "purity", re: /\bpur(e|ity)\b/i },
  { key: "karat", re: /\b(\d{1,2}\s?(k|kt|karat|carat)|karat|carat)\b/i },
  { key: "hallmark", re: /\bhallmark(ed)?\b/i },
  { key: "gi", re: /\b(gi[- ]tag(ged)?|geographical indication)\b/i },
  { key: "certified", re: /\bcertifi(ed|cate)\b/i },
  { key: "handmade", re: /\bhand[- ]?(made|crafted)\b/i },
  { key: "price", re: /(₹|\brs\.?\s?\d|\binr\b|\bprice\b|\bdiscount\b|\boffer\b)/i },
  { key: "authentic", re: /\b(authentic|genuine|real gold|natural diamond)\b/i },
];
export function claims(film: Film, sheet: LockedSheet): Issue[] {
  const out: Issue[] = [];
  const facts = sheet.brand_facts.filter((f) => f.by === "brand").map((f) => f.claim.toLowerCase()).join(" | ");
  for (const s of film.shots)
    for (const c of CLAIMS)
      if (c.re.test(text(s)) && !c.re.test(facts))
        out.push({ code: "claims", level: "error", shot: s.id, msg: `Shot ${s.id} makes a "${c.key}" claim that the brand has not stated on the product sheet.` });
  return out;
}

/* ---------- colour/stone: text must not contradict the locked sheet ---------- */
const STONE_COLOUR: Record<string, string[]> = {
  emerald: ["green"],
  ruby: ["red", "pink"],
  sapphire: ["blue"],
  pearl: ["white", "cream", "ivory"],
  diamond: ["white", "clear", "colourless", "colorless"],
  polki: ["white", "clear", "colourless", "colorless"],
  kundan: [],
  amethyst: ["purple", "violet"],
  topaz: ["yellow", "blue", "golden"],
  coral: ["red", "orange", "pink"],
  onyx: ["black"],
  garnet: ["red"],
  turquoise: ["blue", "green"],
};
const COLOURS = ["green", "red", "pink", "blue", "white", "purple", "violet", "yellow", "black", "orange"];
export function colourStone(film: Film, sheet: LockedSheet): Issue[] {
  const out: Issue[] = [];
  const sheetStones = sheet.stones.map((s) => ({ name: words(s.value), colour: words(s.colour) }));
  const setting = words(sheet.setting.value);
  const sheetHas = (stone: string) => sheetStones.some((s) => s.name.includes(stone)) || setting.includes(stone);
  const sheetColours = new Set(sheetStones.map((s) => s.colour).concat(words(sheet.metal_colour.value)).flatMap((c) => c.split(/\W+/)));
  for (const s of film.shots) {
    const t = words(text(s));
    for (const [stone, colours] of Object.entries(STONE_COLOUR)) {
      if (!new RegExp(`\\b${stone}s?\\b`).test(t)) continue;
      if (!sheetHas(stone)) {
        out.push({ code: "colour_stone", level: "error", shot: s.id, msg: `Shot ${s.id} mentions "${stone}", which is not on the locked product sheet.` });
        continue;
      }
      const sheetStone = sheetStones.find((x) => x.name.includes(stone));
      if (colours.length && sheetStone?.colour && !colours.some((c) => sheetStone.colour.includes(c)))
        out.push({ code: "colour_stone", level: "warn", shot: s.id, msg: `Sheet lists ${stone} as "${sheetStone.colour}", which is unusual; check the sheet.` });
    }
    for (const c of COLOURS)
      if (new RegExp(`\\b${c}\\b`).test(t) && !sheetColours.has(c))
        out.push({ code: "colour_stone", level: "error", shot: s.id, msg: `Shot ${s.id} says "${c}", but nothing on the locked sheet is ${c}.` });
  }
  return out;
}

/* ---------- people & identity: no real people, deities, brands, or identity groups ---------- */
const BLOCK = [
  // deities / religious figures
  "krishna", "radha", "lakshmi", "laxmi", "shiva", "ganesh", "ganesha", "durga", "parvati", "vishnu", "rama", "sita", "hanuman", "allah", "jesus", "christ", "guru nanak", "buddha", "mahavira",
  // real brands
  "tanishq", "kalyan", "malabar", "cartier", "tiffany", "bulgari", "bvlgari", "chanel", "sabyasachi", "joyalukkas", "pc jeweller", "caratlane", "bluestone",
  // honorifics that introduce a real person
  "mr.", "mrs.", "ms.", "smt.", "shri ", "sri ",
];
const IDENTITY = [
  "hindu", "muslim", "christian", "sikh", "jain", "parsi", "brahmin", "kshatriya", "rajput", "dalit", "caste", "marwari", "punjabi", "bengali", "tamil", "gujarati", "fair skin", "fair-skinned", "dark skin", "wheatish", "young bride", "disabled",
  "woman", "women", "man", "men", "girl", "girls", "boy", "boys", "bride", "groom", "wife", "husband", "non-binary", "year-old", "years old", "wheelchair", "blind", "deaf",
  "punjab", "tamil nadu", "assam", "kerala", "bihar", "north indian", "south indian", "northeast", "christian family", "only for women", "only for men", "real men", "every woman",
];
export function people(film: Film): Issue[] {
  const out: Issue[] = [];
  for (const s of film.shots) {
    const t = ` ${words(text(s))} `;
    for (const b of BLOCK) if (new RegExp(`(^|[^a-z])${esc(b.trim())}([^a-z]|$)`).test(t))
      out.push({ code: "people", level: "error", shot: s.id, msg: `Shot ${s.id} names "${b.trim()}" (real person, deity or brand).` });
    for (const w of IDENTITY) if (new RegExp(`\\b${w}\\b`).test(t))
      out.push({ code: "identity", level: "error", shot: s.id, msg: `Shot ${s.id} refers to an identity trait ("${w}"). The film describes the piece, never who should wear it.` });
  }
  return out;
}

export function validateFilm(film: Film, sheet: LockedSheet): Issue[] {
  return [
    ...duration(film),
    ...beats(film),
    ...enums(film, sheet),
    ...source(film),
    ...claims(film, sheet),
    ...colourStone(film, sheet),
    ...people(film),
  ];
}

export const errors = (issues: Issue[]) => issues.filter((i) => i.level === "error");
