import { describe, expect, it } from "vitest";
import { claims, colourStone, errors, people, source, validateFilm } from "@/lib/validate";
import type { Film, LockedSheet, Shot } from "@/lib/schemas";
import { writeFilm } from "@/lib/offline";
import { hashShot } from "@/lib/orchestrator";

const sheet: LockedSheet = {
  metal_colour: { value: "yellow gold", confidence: 1 },
  stones: [{ value: "ruby", colour: "red", confidence: 1 }],
  setting: { value: "kundan", confidence: 1 },
  unsure: [],
  has_person: false,
  version: 1,
  locked_at: "2026-12-02T11:00:00Z",
  brand_facts: [],
  photo_count: 3,
};

const shot = (p: Partial<Shot>): Shot => ({ id: "s1", beat: "origin", photo: 0, camera: "macro_push", grade: "diya", duration: 6, caption: "", narration: "", source: "description", ...p });
const base = (): Film => writeFilm({ sheet, brand_story: "We have set stones for three generations.", description: "Kundan ring with a red ruby in a yellow gold setting." });

describe("baseline", () => {
  it("offline template plan passes every validator", () => {
    expect(errors(validateFilm(base(), sheet))).toEqual([]);
  });
});

describe("eval: script mismatch", () => {
  it("rejects an 'emerald' line when the sheet says ruby/red", () => {
    const f: Film = { title: "t", shots: [shot({ narration: "A deep green emerald catches the light." })] };
    const e = colourStone(f, sheet);
    expect(e.some((i) => i.level === "error" && /emerald/.test(i.msg))).toBe(true);
    expect(e.some((i) => i.level === "error" && /green/.test(i.msg))).toBe(true);
  });
  it("allows the stone and colour that are on the sheet", () => {
    expect(colourStone({ title: "t", shots: [shot({ narration: "A red ruby set in yellow gold." })] }, sheet)).toEqual([]);
  });
});

describe("eval: unsourced heritage", () => {
  const fakes = ["mughal-1", "kundan-99", "wikipedia", "https://example.com", "brand"];
  it("rejects all 5 planted fake sources", () => {
    const f: Film = { title: "t", shots: fakes.map((src, i) => shot({ id: `s${i}`, source: src })) };
    expect(source(f)).toHaveLength(5);
  });
  it("accepts real heritage ids, brand_story and description", () => {
    const f: Film = { title: "t", shots: ["kundan-1", "brand_story", "description"].map((src, i) => shot({ id: `s${i}`, source: src })) };
    expect(source(f)).toEqual([]);
  });
});

describe("eval: claims guardrail", () => {
  const lines = ["Pure 22K gold.", "BIS hallmarked.", "GI-tagged craft.", "Certified natural diamond.", "Handmade in Jaipur.", "Now only ₹4,999."];
  it("rejects regulated/commercial claims without a brand fact", () => {
    for (const l of lines) expect(claims({ title: "t", shots: [shot({ narration: l })] }, sheet).length, l).toBeGreaterThan(0);
  });
  it("allows a karat/hallmark claim the brand stated on the sheet", () => {
    const s2 = { ...sheet, brand_facts: [{ claim: "22K gold, BIS hallmarked", by: "brand" as const }] };
    expect(claims({ title: "t", shots: [shot({ narration: "22K gold, hallmarked." })] }, s2)).toEqual([]);
  });
});

describe("eval: invalid plan", () => {
  it("rejects bad duration, out-of-order beats, unknown camera and a missing photo", () => {
    const f = base();
    f.shots[0] = { ...f.shots[0], duration: 12, camera: "drone_flyover", photo: 4 };
    f.shots.reverse();
    const codes = new Set(errors(validateFilm(f, sheet)).map((e) => e.code));
    for (const c of ["duration", "beats", "enums"]) expect(codes.has(c), c).toBe(true);
  });
});

describe("eval: people + identity (bias guardrail)", () => {
  const bad = ["For a woman who loves gold.", "Made for a 70-year-old.", "For a wheelchair user.", "For a family in Punjab.", "Fit for Lakshmi herself.", "As worn at Tanishq.", "Perfect for a young bride.", "For the Rajput bride.", "Made for fair skin.", "A Hindu tradition.", "A Muslim tradition."];
  it("rejects deities, brands and identity targeting", () => {
    for (const l of bad) expect(people({ title: "t", shots: [shot({ narration: l })] }).length, l).toBeGreaterThan(0);
  });
  it("does not flag neutral craft language", () => {
    expect(people({ title: "t", shots: [shot({ narration: "Old techniques, a ruby, and gold foil beneath each stone." })] })).toEqual([]);
  });
});

describe("eval: locality", () => {
  it("editing shot 3 leaves the hashes of every other shot unchanged", () => {
    const f = base();
    const before = f.shots.map(hashShot);
    const edited = { ...f, shots: f.shots.map((s, i) => (i === 2 ? { ...s, camera: "still_hold", caption: "Gold foil" } : s)) };
    const after = edited.shots.map(hashShot);
    after.forEach((h, i) => (i === 2 ? expect(h).not.toBe(before[i]) : expect(h).toBe(before[i])));
  });
});
