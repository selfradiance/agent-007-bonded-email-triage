import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  randomUUID,
  sign
} from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  type AgentGateClientLike,
  type AgentIdentity,
  type BondLockResult,
  type BondResolutionResult,
  type BondedActionResult,
  type CreateBondedActionInput,
  type LockBondInput,
  type ResolveBondedActionInput,
  type StoredIdentity
} from "./types.js";

export interface AgentGateClientOptions {
  baseUrl: string;
  apiKey: string;
  agentName: string;
  identityFilePath: string;
  identityPath: string;
  bondLockPath: string;
  actionPath: string;
  settlementPathTemplate: string;
  fetchImpl?: typeof fetch;
}

export class AgentGateClient implements AgentGateClientLike {
  private readonly fetchImpl: typeof fetch;
  private identityPromise?: Promise<AgentIdentity>;

  constructor(private readonly options: AgentGateClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async ensureIdentity(): Promise<AgentIdentity> {
    this.identityPromise ??= this.ensureIdentityInternal();
    return this.identityPromise;
  }

  async lockBond(input: LockBondInput): Promise<BondLockResult> {
    const response = await this.requestJson(this.options.bondLockPath, "POST", {
      identityId: input.identity.agentgateIdentityId,
      actionType: input.actionType,
      amount: input.amount,
      currency: input.currency,
      metadata: input.metadata
    }, input.identity);

    return {
      bondId: String(response.bondId ?? response.id ?? ""),
      amount: String(response.amount ?? input.amount),
      currency: String(response.currency ?? input.currency)
    };
  }

  async createBondedAction(input: CreateBondedActionInput): Promise<BondedActionResult> {
    const response = await this.requestJson(this.options.actionPath, "POST", {
      identityId: input.identity.agentgateIdentityId,
      bondId: input.bondId,
      actionType: input.actionType,
      payload: input.payload
    }, input.identity);

    return {
      actionId: String(response.actionId ?? response.id ?? ""),
      actionType: String(response.actionType ?? input.actionType),
      status: String(response.status ?? "pending")
    };
  }

  async resolveBondedAction(input: ResolveBondedActionInput): Promise<BondResolutionResult> {
    const requestPath = this.options.settlementPathTemplate.replace(
      "{actionId}",
      encodeURIComponent(input.actionId)
    );

    const response = await this.requestJson(requestPath, "POST", {
      identityId: input.identity.agentgateIdentityId,
      predictedCategory: input.predictedCategory,
      finalHumanCategory: input.finalHumanCategory,
      verdict: input.verdict,
      bondOutcome: input.bondOutcome,
      notes: input.notes ?? null
    }, input.identity);

    return {
      actionId: input.actionId,
      verdict: (response.verdict as BondResolutionResult["verdict"]) ?? input.verdict,
      bondOutcome: (response.bondOutcome as BondResolutionResult["bondOutcome"]) ?? input.bondOutcome,
      status: String(response.status ?? "resolved")
    };
  }

  private async ensureIdentityInternal(): Promise<AgentIdentity> {
    const stored = await loadOrCreateIdentity(this.options.identityFilePath);
    const response = await this.requestJson(this.options.identityPath, "POST", {
      localAgentId: stored.localAgentId,
      agentName: this.options.agentName,
      publicKeyPem: stored.publicKeyPem
    });
    const agentgateIdentityId = String(
      response.identityId ?? response.agentId ?? stored.agentgateIdentityId ?? stored.localAgentId
    );

    const nextIdentity: StoredIdentity = {
      ...stored,
      agentgateIdentityId,
      lastRegisteredAt: new Date().toISOString()
    };

    await persistIdentity(this.options.identityFilePath, nextIdentity);

    return {
      localAgentId: nextIdentity.localAgentId,
      agentgateIdentityId,
      publicKeyPem: nextIdentity.publicKeyPem,
      privateKeyPem: nextIdentity.privateKeyPem,
      createdAt: nextIdentity.createdAt,
      lastRegisteredAt: nextIdentity.lastRegisteredAt
    };
  }

  private async requestJson(
    requestPath: string,
    method: string,
    body: Record<string, unknown>,
    identity?: AgentIdentity
  ): Promise<Record<string, unknown>> {
    const url = new URL(requestPath, this.options.baseUrl);
    const bodyText = JSON.stringify(body);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.options.apiKey}`,
      "Content-Type": "application/json"
    };

    if (identity) {
      Object.assign(headers, createSignedHeaders(identity, method, url.pathname, bodyText));
    }

    const response = await this.fetchImpl(url.toString(), {
      method,
      headers,
      body: bodyText
    });

    const responseText = await response.text();

    if (!response.ok) {
      throw new Error(
        `AgentGate request failed (${response.status} ${response.statusText}): ${responseText}`
      );
    }

    if (!responseText.trim()) {
      return {};
    }

    return JSON.parse(responseText) as Record<string, unknown>;
  }
}

export function createAgentGateClientFromEnv(): AgentGateClient {
  const baseUrl = process.env.AGENTGATE_BASE_URL;
  const apiKey = process.env.AGENTGATE_API_KEY;

  if (!baseUrl) {
    throw new Error("Missing AGENTGATE_BASE_URL.");
  }

  if (!apiKey) {
    throw new Error("Missing AGENTGATE_API_KEY.");
  }

  return new AgentGateClient({
    baseUrl,
    apiKey,
    agentName: process.env.AGENTGATE_AGENT_NAME ?? "agent-007-bonded-email-triage",
    identityFilePath: resolveFromCwd(
      process.env.AGENT_IDENTITY_PATH ?? ".local/agent-identity.json"
    ),
    identityPath: process.env.AGENTGATE_IDENTITY_PATH ?? "/api/bonded/identities",
    bondLockPath: process.env.AGENTGATE_BOND_LOCK_PATH ?? "/api/bonded/bonds/lock",
    actionPath: process.env.AGENTGATE_ACTION_PATH ?? "/api/bonded/actions",
    settlementPathTemplate:
      process.env.AGENTGATE_SETTLEMENT_PATH_TEMPLATE ?? "/api/bonded/actions/{actionId}/resolve"
  });
}

export function getBondAmountFromEnv(): string {
  return process.env.AGENTGATE_BOND_AMOUNT ?? "0.10";
}

export function getBondCurrencyFromEnv(): string {
  return process.env.AGENTGATE_BOND_CURRENCY ?? "USD";
}

async function loadOrCreateIdentity(identityFilePath: string): Promise<StoredIdentity> {
  try {
    const existing = await readFile(identityFilePath, "utf8");
    const parsed = JSON.parse(existing) as StoredIdentity;

    if (!parsed.localAgentId || !parsed.publicKeyPem || !parsed.privateKeyPem) {
      throw new Error(`Identity file is missing required fields: ${identityFilePath}`);
    }

    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const identity: StoredIdentity = {
    localAgentId: randomUUID(),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    createdAt: new Date().toISOString()
  };

  await persistIdentity(identityFilePath, identity);
  return identity;
}

async function persistIdentity(identityFilePath: string, identity: StoredIdentity): Promise<void> {
  await mkdir(path.dirname(identityFilePath), { recursive: true });
  await writeFile(identityFilePath, `${JSON.stringify(identity, null, 2)}\n`, "utf8");
}

function createSignedHeaders(
  identity: AgentIdentity,
  method: string,
  pathname: string,
  bodyText: string
): Record<string, string> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID().replaceAll("-", "");
  const bodySha256 = createHash("sha256").update(bodyText).digest("hex");
  const signingPayload = [method.toUpperCase(), pathname, timestamp, nonce, bodySha256].join("\n");
  const signature = sign(null, Buffer.from(signingPayload), createPrivateKey(identity.privateKeyPem))
    .toString("base64url");

  return {
    "X-Agent-Local-Id": identity.localAgentId,
    "X-Agent-Identity": identity.agentgateIdentityId,
    "X-Agent-Timestamp": timestamp,
    "X-Agent-Nonce": nonce,
    "X-Agent-Body-Sha256": bodySha256,
    "X-Agent-Signature": signature,
    "X-Agent-Public-Key": Buffer.from(identity.publicKeyPem).toString("base64url")
  };
}

function resolveFromCwd(value: string): string {
  return path.resolve(process.cwd(), value);
}
