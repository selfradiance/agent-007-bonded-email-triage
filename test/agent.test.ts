import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runBondedTriage } from "../src/cli.js";
import { JsonScorecardStore } from "../src/scorecard.js";
import type {
  AgentGateClientLike,
  AgentIdentity,
  BondLockResult,
  BondResolutionResult,
  BondedActionResult,
  ClassificationResult,
  PromptIO
} from "../src/types.js";

class StubClassifier {
  constructor(
    private readonly result: ClassificationResult,
    private readonly events: string[]
  ) {}

  async classifyEmail(): Promise<ClassificationResult> {
    this.events.push("classifyEmail");
    return this.result;
  }
}

class StubAgentGateClient implements AgentGateClientLike {
  constructor(private readonly events: string[]) {}

  async ensureIdentity(): Promise<AgentIdentity> {
    this.events.push("ensureIdentity");

    return {
      localAgentId: "local-agent-007",
      agentgateIdentityId: "identity-007",
      publicKeyPem: "public",
      privateKeyPem: "private",
      createdAt: "2026-04-21T00:00:00.000Z"
    };
  }

  async lockBond(): Promise<BondLockResult> {
    this.events.push("lockBond");

    return {
      bondId: "bond-007",
      amount: "0.10",
      currency: "USD"
    };
  }

  async createBondedAction(): Promise<BondedActionResult> {
    this.events.push("createBondedAction");

    return {
      actionId: "action-007",
      actionType: "email-triage",
      status: "pending_review"
    };
  }

  async resolveBondedAction(input: {
    verdict: BondResolutionResult["verdict"];
    bondOutcome: BondResolutionResult["bondOutcome"];
    actionId: string;
  }): Promise<BondResolutionResult> {
    this.events.push(`resolve:${input.verdict}:${input.bondOutcome}`);

    return {
      actionId: input.actionId,
      verdict: input.verdict,
      bondOutcome: input.bondOutcome,
      status: "resolved"
    };
  }
}

function createPromptIO(answer: string): { io: PromptIO; lines: string[] } {
  const lines: string[] = [];

  return {
    lines,
    io: {
      writeLine(message: string) {
        lines.push(message);
      },
      async prompt(message: string): Promise<string> {
        lines.push(message);
        return answer;
      }
    }
  };
}

describe("runBondedTriage", () => {
  it("resolves success and releases the bond on an exact match", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "agent-007-match-"));
    const emailPath = path.join(directory, "email.txt");
    const scorecardPath = path.join(directory, "scorecard.json");
    const events: string[] = [];
    const { io } = createPromptIO("correct");

    await writeFile(emailPath, "Can you send me the latest pricing sheet by tomorrow?\n", "utf8");

    const result = await runBondedTriage({
      emailFilePath: emailPath,
      classifier: new StubClassifier(
        {
          category: "reply",
          confidence: 0.92,
          explanation: "The sender asked for a direct response."
        },
        events
      ),
      agentGateClient: new StubAgentGateClient(events),
      scorecard: new JsonScorecardStore(scorecardPath),
      io,
      bondAmount: "0.10",
      bondCurrency: "USD"
    });

    expect(events).toEqual([
      "classifyEmail",
      "ensureIdentity",
      "lockBond",
      "createBondedAction",
      "resolve:success:release"
    ]);
    expect(result.finalHumanCategory).toBe("reply");
    expect(result.resolution.verdict).toBe("success");
    expect(result.resolution.bondOutcome).toBe("release");
    expect(result.scorecard.totalJudgments).toBe(1);
    expect(result.scorecard.exactMatches).toBe(1);
    expect(result.scorecard.mismatches).toBe(0);
    expect(result.scorecard.perCategory.reply).toBe(1);
  });

  it("resolves failed and slashes the bond on a human override", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "agent-007-mismatch-"));
    const emailPath = path.join(directory, "email.txt");
    const scorecardPath = path.join(directory, "scorecard.json");
    const events: string[] = [];
    const { io } = createPromptIO("task");

    await writeFile(emailPath, "Please book the offsite venue and share the invoice.\n", "utf8");

    const result = await runBondedTriage({
      emailFilePath: emailPath,
      classifier: new StubClassifier(
        {
          category: "reply",
          confidence: 0.54,
          explanation: "There is a request in the message."
        },
        events
      ),
      agentGateClient: new StubAgentGateClient(events),
      scorecard: new JsonScorecardStore(scorecardPath),
      io,
      bondAmount: "0.10",
      bondCurrency: "USD"
    });

    expect(events).toEqual([
      "classifyEmail",
      "ensureIdentity",
      "lockBond",
      "createBondedAction",
      "resolve:failed:slash"
    ]);
    expect(result.finalHumanCategory).toBe("task");
    expect(result.resolution.verdict).toBe("failed");
    expect(result.resolution.bondOutcome).toBe("slash");
    expect(result.scorecard.totalJudgments).toBe(1);
    expect(result.scorecard.exactMatches).toBe(0);
    expect(result.scorecard.mismatches).toBe(1);
    expect(result.scorecard.perCategory.task).toBe(1);
  });
});
