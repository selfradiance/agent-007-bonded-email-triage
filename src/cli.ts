import "dotenv/config";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { stdin as input, stdout as output } from "node:process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

import {
  createAgentGateClientFromEnv,
  getBondAmountFromEnv,
  getBondCurrencyFromEnv
} from "./agentgate-client.js";
import { ClaudeEmailClassifier } from "./classifier.js";
import { getDefaultScorecardPath, JsonScorecardStore } from "./scorecard.js";
import {
  TRIAGE_CATEGORIES,
  type PromptIO,
  type RunBondedTriageInput,
  type RunBondedTriageResult,
  type TriageCategory,
  isTriageCategory
} from "./types.js";

const ACTION_TYPE = "email-triage";

export async function runBondedTriage(input: RunBondedTriageInput): Promise<RunBondedTriageResult> {
  const emailText = await readEmailFile(input.emailFilePath);
  const classification = await input.classifier.classifyEmail(emailText);
  const identity = await input.agentGateClient.ensureIdentity();
  const bond = await input.agentGateClient.lockBond({
    identity,
    actionType: ACTION_TYPE,
    amount: input.bondAmount,
    currency: input.bondCurrency,
    metadata: {
      emailFilePath: input.emailFilePath,
      predictedCategory: classification.category
    }
  });
  const action = await input.agentGateClient.createBondedAction({
    identity,
    actionType: ACTION_TYPE,
    bondId: bond.bondId,
    payload: {
      emailFilePath: input.emailFilePath,
      emailText,
      prediction: classification
    }
  });

  printReviewScreen(input.io, emailText, classification.category, classification.confidence, classification.explanation);

  const reviewAnswer = await promptForHumanReview(input.io);
  const finalHumanCategory = reviewAnswer === "correct" ? classification.category : reviewAnswer;
  const verdict = finalHumanCategory === classification.category ? "success" : "failed";
  const bondOutcome = verdict === "success" ? "release" : "slash";
  const resolution = await input.agentGateClient.resolveBondedAction({
    identity,
    actionId: action.actionId,
    predictedCategory: classification.category,
    finalHumanCategory,
    verdict,
    bondOutcome,
    notes:
      reviewAnswer === "correct"
        ? "Human confirmed the exact predicted category."
        : `Human overrode the predicted category with ${finalHumanCategory}.`
  });
  const scorecard = await input.scorecard.record({
    predictedCategory: classification.category,
    finalHumanCategory,
    verdict
  });

  return {
    emailText,
    classification,
    identity,
    bond,
    action,
    resolution,
    finalHumanCategory,
    scorecard
  };
}

async function main(): Promise<void> {
  const emailFilePath = getEmailFilePathFromArgs(process.argv.slice(2));
  const readline = createInterface({ input, output });
  const io: PromptIO = {
    writeLine(message: string) {
      output.write(`${message}\n`);
    },
    prompt(message: string) {
      return readline.question(message);
    }
  };

  try {
    const result = await runBondedTriage({
      emailFilePath,
      classifier: new ClaudeEmailClassifier(),
      agentGateClient: createAgentGateClientFromEnv(),
      scorecard: new JsonScorecardStore(getDefaultScorecardPath()),
      io,
      bondAmount: getBondAmountFromEnv(),
      bondCurrency: getBondCurrencyFromEnv()
    });

    io.writeLine("");
    io.writeLine("Result summary");
    io.writeLine("--------------");
    io.writeLine(`Predicted category: ${result.classification.category}`);
    io.writeLine(`Final human category: ${result.finalHumanCategory}`);
    io.writeLine(`Verdict: ${result.resolution.verdict}`);
    io.writeLine(`Bond outcome: ${result.resolution.bondOutcome}`);
    io.writeLine(`Action ID: ${result.action.actionId}`);
    io.writeLine(`Scorecard total: ${result.scorecard.totalJudgments}`);
    io.writeLine(`Scorecard exact matches: ${result.scorecard.exactMatches}`);
    io.writeLine(`Scorecard mismatches: ${result.scorecard.mismatches}`);
  } finally {
    readline.close();
  }
}

function getEmailFilePathFromArgs(args: string[]): string {
  const firstArg = args[0];

  if (!firstArg || firstArg === "--help" || firstArg === "-h") {
    throw new Error("Usage: npm run triage -- /path/to/email.txt");
  }

  return path.resolve(process.cwd(), firstArg);
}

async function readEmailFile(emailFilePath: string): Promise<string> {
  const emailText = await readFile(emailFilePath, "utf8");

  if (!emailText.trim()) {
    throw new Error(`Email file is empty: ${emailFilePath}`);
  }

  return emailText;
}

function printReviewScreen(
  io: PromptIO,
  emailText: string,
  category: TriageCategory,
  confidence: number,
  explanation: string
): void {
  io.writeLine("");
  io.writeLine("Original email");
  io.writeLine("--------------");
  io.writeLine(emailText.trim());
  io.writeLine("");
  io.writeLine("Predicted category");
  io.writeLine("------------------");
  io.writeLine(category);
  io.writeLine(`Confidence: ${confidence.toFixed(2)}`);
  io.writeLine(`Explanation: ${explanation}`);
  io.writeLine("");
}

async function promptForHumanReview(io: PromptIO): Promise<"correct" | TriageCategory> {
  while (true) {
    const answer = (await io.prompt(
      `Type "correct" or override with one of [${TRIAGE_CATEGORIES.join(", ")}]: `
    ))
      .trim()
      .toLowerCase();

    if (answer === "correct") {
      return "correct";
    }

    if (isTriageCategory(answer)) {
      return answer;
    }

    io.writeLine("Please enter `correct` or one of: ignore, reply, task, human.");
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isEntrypoint) {
  void main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    output.write(`${message}\n`);
    process.exitCode = 1;
  });
}
