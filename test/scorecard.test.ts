import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { JsonScorecardStore } from "../src/scorecard.js";

describe("JsonScorecardStore", () => {
  it("persists local scorecard results", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "agent-007-scorecard-"));
    const scorecardPath = path.join(directory, "scorecard.json");
    const store = new JsonScorecardStore(scorecardPath);

    await store.record({
      predictedCategory: "reply",
      finalHumanCategory: "reply",
      verdict: "success"
    });

    await store.record({
      predictedCategory: "reply",
      finalHumanCategory: "task",
      verdict: "failed"
    });

    const snapshot = await store.load();

    expect(snapshot.totalJudgments).toBe(2);
    expect(snapshot.exactMatches).toBe(1);
    expect(snapshot.mismatches).toBe(1);
    expect(snapshot.perCategory.reply).toBe(1);
    expect(snapshot.perCategory.task).toBe(1);
  });
});
