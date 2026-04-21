export const TRIAGE_CATEGORIES = ["ignore", "reply", "task", "human"] as const;

export type TriageCategory = (typeof TRIAGE_CATEGORIES)[number];
export type Verdict = "success" | "failed";
export type BondOutcome = "release" | "slash";

export interface ClassificationResult {
  category: TriageCategory;
  confidence: number;
  explanation: string;
}

export interface StoredIdentity {
  localAgentId: string;
  agentgateIdentityId?: string;
  publicKeyPem: string;
  privateKeyPem: string;
  createdAt: string;
  lastRegisteredAt?: string;
}

export interface AgentIdentity {
  localAgentId: string;
  agentgateIdentityId: string;
  publicKeyPem: string;
  privateKeyPem: string;
  createdAt: string;
  lastRegisteredAt?: string;
}

export interface LockBondInput {
  identity: AgentIdentity;
  actionType: string;
  amount: string;
  currency: string;
  metadata: Record<string, unknown>;
}

export interface BondLockResult {
  bondId: string;
  amount: string;
  currency: string;
}

export interface CreateBondedActionInput {
  identity: AgentIdentity;
  actionType: string;
  bondId: string;
  payload: Record<string, unknown>;
}

export interface BondedActionResult {
  actionId: string;
  actionType: string;
  status: string;
}

export interface ResolveBondedActionInput {
  identity: AgentIdentity;
  actionId: string;
  predictedCategory: TriageCategory;
  finalHumanCategory: TriageCategory;
  verdict: Verdict;
  bondOutcome: BondOutcome;
  notes?: string;
}

export interface BondResolutionResult {
  actionId: string;
  verdict: Verdict;
  bondOutcome: BondOutcome;
  status: string;
}

export interface ScorecardSnapshot {
  totalJudgments: number;
  exactMatches: number;
  mismatches: number;
  perCategory: Record<TriageCategory, number>;
  updatedAt?: string;
}

export interface ScorecardRecordInput {
  predictedCategory: TriageCategory;
  finalHumanCategory: TriageCategory;
  verdict: Verdict;
}

export interface Classifier {
  classifyEmail(emailText: string): Promise<ClassificationResult>;
}

export interface AgentGateClientLike {
  ensureIdentity(): Promise<AgentIdentity>;
  lockBond(input: LockBondInput): Promise<BondLockResult>;
  createBondedAction(input: CreateBondedActionInput): Promise<BondedActionResult>;
  resolveBondedAction(input: ResolveBondedActionInput): Promise<BondResolutionResult>;
}

export interface ScorecardStoreLike {
  load(): Promise<ScorecardSnapshot>;
  record(input: ScorecardRecordInput): Promise<ScorecardSnapshot>;
}

export interface PromptIO {
  writeLine(message: string): void;
  prompt(message: string): Promise<string>;
}

export interface RunBondedTriageInput {
  emailFilePath: string;
  classifier: Classifier;
  agentGateClient: AgentGateClientLike;
  scorecard: ScorecardStoreLike;
  io: PromptIO;
  bondAmount: string;
  bondCurrency: string;
}

export interface RunBondedTriageResult {
  emailText: string;
  classification: ClassificationResult;
  identity: AgentIdentity;
  bond: BondLockResult;
  action: BondedActionResult;
  resolution: BondResolutionResult;
  finalHumanCategory: TriageCategory;
  scorecard: ScorecardSnapshot;
}

export function isTriageCategory(value: string): value is TriageCategory {
  return TRIAGE_CATEGORIES.includes(value as TriageCategory);
}

export function createEmptyPerCategoryCounts(): Record<TriageCategory, number> {
  return {
    ignore: 0,
    reply: 0,
    task: 0,
    human: 0
  };
}
