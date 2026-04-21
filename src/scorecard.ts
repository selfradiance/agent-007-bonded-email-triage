import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  createEmptyPerCategoryCounts,
  type ScorecardRecordInput,
  type ScorecardSnapshot
} from "./types.js";

export class JsonScorecardStore {
  constructor(private readonly filePath: string) {}

  async load(): Promise<ScorecardSnapshot> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      return normalizeScorecard(JSON.parse(raw) as Partial<ScorecardSnapshot>);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }

      return createEmptyScorecard();
    }
  }

  async record(input: ScorecardRecordInput): Promise<ScorecardSnapshot> {
    const snapshot = await this.load();

    snapshot.totalJudgments += 1;
    snapshot.perCategory[input.finalHumanCategory] += 1;

    if (input.verdict === "success") {
      snapshot.exactMatches += 1;
    } else {
      snapshot.mismatches += 1;
    }

    snapshot.updatedAt = new Date().toISOString();

    await mkdir(path.dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");

    return snapshot;
  }
}

export function getDefaultScorecardPath(): string {
  return path.resolve(process.cwd(), process.env.SCORECARD_PATH ?? ".local/scorecard.json");
}

export function createEmptyScorecard(): ScorecardSnapshot {
  return {
    totalJudgments: 0,
    exactMatches: 0,
    mismatches: 0,
    perCategory: createEmptyPerCategoryCounts()
  };
}

function normalizeScorecard(snapshot: Partial<ScorecardSnapshot>): ScorecardSnapshot {
  return {
    totalJudgments: snapshot.totalJudgments ?? 0,
    exactMatches: snapshot.exactMatches ?? 0,
    mismatches: snapshot.mismatches ?? 0,
    perCategory: {
      ...createEmptyPerCategoryCounts(),
      ...(snapshot.perCategory ?? {})
    },
    updatedAt: snapshot.updatedAt
  };
}
