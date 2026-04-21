import { describe, expect, it } from "vitest";

import { parseClassificationResponse } from "../src/classifier.js";

describe("parseClassificationResponse", () => {
  it("parses fenced JSON with string confidence labels", () => {
    const parsed = parseClassificationResponse(`
      \`\`\`json
      {
        "category": "human",
        "confidence": "high",
        "explanation": "Sensitive legal and financial issue."
      }
      \`\`\`
    `);

    expect(parsed).toEqual({
      category: "human",
      confidence: 0.85,
      explanation: "Sensitive legal and financial issue."
    });
  });
});
