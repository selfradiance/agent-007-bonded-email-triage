export function getClassificationSystemPrompt(): string {
  return [
    "You are a narrow email triage classifier.",
    "Classify exactly one email into exactly one category.",
    "Valid categories are: ignore, reply, task, human.",
    "Definitions:",
    "- ignore: no response or follow-up is needed.",
    "- reply: a response should be sent.",
    "- task: non-reply work should be done.",
    "- human: the case should be handled directly by a human because it is sensitive, ambiguous, or high stakes.",
    "Return JSON only.",
    "Do not include markdown fences or extra prose."
  ].join(" ");
}

export function buildClassificationPrompt(emailText: string): string {
  return [
    "Read the email below and classify it into exactly one category.",
    "Return strict JSON with this shape:",
    '{ "category": "ignore|reply|task|human", "confidence": 0.0, "explanation": "short explanation" }',
    "Use a confidence between 0 and 1.",
    "Keep the explanation under 30 words.",
    "If the case is ambiguous or risky, choose human.",
    "",
    "Email:",
    emailText.trim()
  ].join("\n");
}
