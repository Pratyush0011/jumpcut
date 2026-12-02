import { z } from "zod";
import presets from "@/data/presets.json";

export const BEATS = ["origin", "material", "craft", "meaning", "reveal"] as const;
export const CAMERAS = presets.cameras.map((c) => c.id) as [string, ...string[]];
export const GRADES = presets.grades.map((g) => g.id) as [string, ...string[]];

const conf = z.number().min(0).max(1);

export const ProductSheetSchema = z.object({
  metal_colour: z.object({ value: z.string().min(1).max(40), confidence: conf }),
  stones: z
    .array(z.object({ value: z.string().min(1).max(40), colour: z.string().max(30), confidence: conf }))
    .max(8),
  setting: z.object({ value: z.string().min(1).max(60), confidence: conf }),
  unsure: z.array(z.string().max(120)).max(10),
  has_person: z.boolean(),
});
export type ProductSheet = z.infer<typeof ProductSheetSchema>;

/** A sheet after the human has reviewed and locked it. Brand facts are typed by the human. */
export type LockedSheet = ProductSheet & {
  version: number;
  locked_at: string;
  brand_facts: { claim: string; by: "brand" }[];
  photo_count: number;
};

export const ShotSchema = z.object({
  id: z.string().min(1).max(12),
  beat: z.enum(BEATS),
  photo: z.number().int().min(0).max(4),
  camera: z.enum(CAMERAS),
  grade: z.enum(GRADES),
  duration: z.number().min(2).max(8),
  caption: z.string().max(60),
  narration: z.string().max(180),
  source: z.string().min(1).max(40),
});
export type Shot = z.infer<typeof ShotSchema>;

export const FilmSchema = z.object({
  title: z.string().min(1).max(60),
  shots: z.array(ShotSchema).min(5).max(8),
});
export type Film = z.infer<typeof FilmSchema>;

export const RUBRIC = ["product_visible", "setting_not_cropped", "caption_readable", "line_matches_shown", "matches_beat"] as const;

export const CritiqueSchema = z.object({
  shots: z
    .array(
      z.object({
        id: z.string(),
        scores: z.object(Object.fromEntries(RUBRIC.map((k) => [k, z.number().int().min(0).max(2)])) as Record<(typeof RUBRIC)[number], z.ZodNumber>),
        issues: z.array(z.string().max(160)).max(5),
      }),
    )
    .min(1),
});
export type Critique = z.infer<typeof CritiqueSchema>;

export const PairwiseSchema = z.object({
  better: z.enum(["A", "B", "same"]),
  reason: z.string().max(200),
});
export type Pairwise = z.infer<typeof PairwiseSchema>;

export const TASKS = ["read_product", "write_film", "revise_shot", "critique", "pairwise"] as const;
export type TaskName = (typeof TASKS)[number];

/** Per-task output schemas (server parses every model reply with these). */
export const TASK_SCHEMAS: Record<TaskName, z.ZodType> = {
  read_product: ProductSheetSchema,
  write_film: FilmSchema,
  revise_shot: ShotSchema,
  critique: CritiqueSchema,
  pairwise: PairwiseSchema,
};

export type TraceEntry = {
  task: TaskName;
  model: string;
  hop: number;
  ms: number;
  tokens: number;
  est_cost: number;
  outcome: string;
  at: string;
};

export type TaskResponse<T = unknown> =
  | { ok: true; data: T; model: string; hop: number; ms: number; tokens: number; est_cost: number; trace: TraceEntry[]; mode: "model" | "offline" | "free_only" }
  | { ok: false; error: string; trace: TraceEntry[] };
