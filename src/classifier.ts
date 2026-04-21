import Anthropic from "@anthropic-ai/sdk";

import { buildClassificationPrompt, getClassificationSystemPrompt } from "./prompt.js";
import { type ClassificationResult, type Classifier, isTriageCategory } from "./types.js";

const DEFAULT_MODEL = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514";

export class ClaudeEmailClassifier implements Classifier {
  private readonly client: Anthropic;
  private readonly model: string;

  constructor(apiKey = process.env.ANTHROPIC_API_KEY, model = DEFAULT_MODEL) {
    if (!apiKey) {
      throw new Error("Missing ANTHROPIC_API_KEY.");
    }

    this.client = new Anthropic({ apiKey });
    this.model = model;
  }

  async classifyEmail(emailText: string): Promise<ClassificationResult> {
    const message = await this.client.messages.create({
      model: this.model,
      temperature: 0,
      max_tokens: 200,
      system: getClassificationSystemPrompt(),
      messages: [
        {
          role: "user",
          content: buildClassificationPrompt(emailText)
        }
      ]
    });

    const rawText = message.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();

    return parseClassificationResponse(rawText);
  }
}

export function parseClassificationResponse(rawText: string): ClassificationResult {
  const jsonText = extractFirstJsonObject(rawText);
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  const category = String(parsed.category ?? "").trim().toLowerCase();

  if (!isTriageCategory(category)) {
    throw new Error(`Invalid triage category returned by model: ${parsed.category ?? "undefined"}`);
  }

  const explanation = String(parsed.explanation ?? "").trim();

  if (!explanation) {
    throw new Error("Model response did not include a usable explanation.");
  }

  return {
    category,
    confidence: parseConfidence(parsed.confidence),
    explanation
  };
}

function extractFirstJsonObject(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");

  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`Could not find JSON object in model response: ${rawText}`);
  }

  return candidate.slice(start, end + 1);
}

function parseConfidence(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return clampConfidence(value);
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();

    if (normalized === "low") {
      return 0.25;
    }

    if (normalized === "medium") {
      return 0.6;
    }

    if (normalized === "high") {
      return 0.85;
    }

    const parsed = Number(normalized);

    if (Number.isFinite(parsed)) {
      return clampConfidence(parsed);
    }
  }

  throw new Error(`Invalid confidence returned by model: ${String(value)}`);
}

function clampConfidence(value: number): number {
  return Math.max(0, Math.min(1, Number(value.toFixed(2))));
}
