import { describe, expect, it } from "vitest";
import { buildTimeline, cleanSegments, ungrounded, validatePlan, validateTimeline, type Seg } from "@/lib/reel/timeline";
import type { EditPlan } from "@/lib/schemas";

const segs: Seg[] = [
  { start: 0.2, end: 3.0, text: "So right now I'm in a tiny village called Pulga." },
  { start: 3.1, end: 5.0, text: "It's about 2,200 metres up." },
  { start: 6.5, end: 9.0, text: "In 2016, Valtteri Bottas hit 372.5 kmph." },
  { start: 9.1, end: 11.0, text: "In 2016, Bottas hit... sorry." },
];
const silences: [number, number][] = [[0, 0.2], [5.0, 6.5], [11, 12]];
const base: EditPlan = {
  title: "What thin air does", location: "Pulga",
  hooks: [{ id: "A", label: "title", open_with: -1, on_screen: "" }, { id: "C", label: "record first", open_with: 2, on_screen: "372.5 kmph in 2016" }],
  drop: [3], highlights: ["Bottas"], punch_ins: [], notes: [],
};

describe("reel rules", () => {
  it("rejects numbers and names not in the transcript", () => {
    const t = segs.map((s) => s.text).join(" ");
    expect(ungrounded("372.5 kmph", t)).toEqual([]);
    expect(ungrounded("378 kmph at Baku", t)).toEqual(["378", "Baku"]);
    const bad = validatePlan({ ...base, title: "Fastest ever at 378", location: "Mexico City" }, segs);
    expect(bad.filter((i) => i.level === "error").length).toBe(2);
  });
  it("rejects text about the speaker's looks or identity (bias guardrail)", () => {
    for (const w of ["handsome", "young", "Muslim", "accent", "woman"]) {
      const e = validatePlan({ ...base, hooks: [{ id: "A", label: "", open_with: -1, on_screen: `A ${w} creator explains` }] }, segs);
      expect(e.some((i) => i.msg.includes("identity")), w).toBe(true);
    }
  });
  it("accepts a grounded plan", () => {
    expect(validatePlan(base, segs).filter((i) => i.level === "error")).toEqual([]);
  });
  it("caps drops at 40% and forbids opening on a dropped line", () => {
    const e = validatePlan({ ...base, drop: [0, 1, 3], hooks: [{ id: "B", label: "", open_with: 3, on_screen: "" }] }, segs);
    expect(e.some((i) => i.msg.includes("40%"))).toBe(true);
    expect(e.some((i) => i.msg.includes("dropped"))).toBe(true);
  });
  it("cuts long pauses, moves the hook first, keeps the body identical", () => {
    const a = buildTimeline(base, "A", segs, silences, 12).tl;
    const c = buildTimeline(base, "C", segs, silences, 12).tl;
    expect(c.clips[0].seg).toBe(2);
    expect(a.clips.map((x) => x.seg)).not.toContain(3);
    expect(validateTimeline(a, silences).filter((i) => i.level === "error")).toEqual([]);
    expect(validateTimeline(c, silences).filter((i) => i.level === "error")).toEqual([]);
    expect(a.dur).toBeLessThan(9.2); // the 1.5 s pause between 5.0 and 6.5 is gone
    expect(new Set(a.clips.map((x) => x.seg))).toEqual(new Set(c.clips.map((x) => x.seg)));
  });
  it("captions are at most 4 words", () => {
    const a = buildTimeline(base, "A", segs, silences, 12).tl;
    expect(Math.max(...a.chunks.map((c) => c.words.length))).toBeLessThanOrEqual(4);
  });
  it("cleans overlapping model timestamps", () => {
    const { segs: s } = cleanSegments([{ start: 0, end: 2, text: "a" }, { start: 1.5, end: 3, text: "b" }, { start: 5, end: 99, text: "c" }], 10);
    expect(s[1].start).toBe(2);
    expect(s[2].end).toBe(10);
  });
});
