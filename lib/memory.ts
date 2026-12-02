"use client";
import Dexie, { type Table } from "dexie";
import type { Critique, Film, LockedSheet, Shot, TraceEntry } from "@/lib/schemas";

export type ProjectRow = { id: string; created: string; brand_story: string; description: string };
export type PhotoRow = { id?: number; project: string; idx: number; blob: Blob; dataUrl: string };
export type SheetRow = { id?: number; project: string; sheet: LockedSheet };
export type FilmRow = { id?: number; project: string; round: number; film: Film; approved?: boolean };
export type TakeRow = { id?: number; project: string; shot: string; round: number; take: Shot; score: number; critique?: Critique["shots"][number]; pairwise?: string; kept: boolean; reason: string };
export type LessonRow = { id?: number; pattern: string; fix: string; seen_count: number };
export type TraceRow = TraceEntry & { id?: number; project: string };

class VirasatDB extends Dexie {
  projects!: Table<ProjectRow, string>;
  photos!: Table<PhotoRow, number>;
  sheets!: Table<SheetRow, number>;
  films!: Table<FilmRow, number>;
  takes!: Table<TakeRow, number>;
  lessons!: Table<LessonRow, number>;
  traces!: Table<TraceRow, number>;
  constructor() {
    super("virasat");
    this.version(1).stores({
      projects: "id, created",
      photos: "++id, project, idx",
      sheets: "++id, project",
      films: "++id, project, round",
      takes: "++id, project, shot, round",
      lessons: "++id, &pattern",
      traces: "++id, project, at",
    });
  }
}

export const db = typeof window !== "undefined" ? new VirasatDB() : (null as unknown as VirasatDB);

/** Record a failure pattern; returns lessons seen 2+ times (these get injected into PLAN). */
export async function learn(pattern: string, fix: string) {
  const row = await db.lessons.where("pattern").equals(pattern).first();
  if (row) await db.lessons.update(row.id!, { seen_count: row.seen_count + 1, fix });
  else await db.lessons.add({ pattern, fix, seen_count: 1 });
}
export async function activeLessons(): Promise<string[]> {
  return (await db.lessons.toArray()).filter((l) => l.seen_count >= 2).map((l) => `${l.pattern}: ${l.fix}`);
}

export async function deleteEverything() {
  await db.delete();
  location.reload();
}
