import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AgentRole, BudgetCaps, PhaseNumber, ProviderName } from "../types.js";
import { assertValidSpecArtifact } from "../validation/artifactValidator.js";

export interface PhaseUsageSummary {
  tokens: number;
  usd: number;
  calls: number;
}

export interface BudgetUsageEntry {
  timestamp: string;
  phase: PhaseNumber;
  role: AgentRole;
  provider: ProviderName;
  model: string;
  inputTokens: number;
  outputTokens: number;
  usd: number;
}

export interface BudgetState {
  schemaVersion: "1.0";
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalUsd: number;
  phases: Record<string, PhaseUsageSummary>;
  entries: BudgetUsageEntry[];
}

export interface PricingRate {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

const DEFAULT_PROVIDER_RATES: Record<ProviderName, PricingRate> = {
  mock: { inputPerMillionUsd: 0, outputPerMillionUsd: 0 },
  ollama: { inputPerMillionUsd: 0, outputPerMillionUsd: 0 },
  openai: { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0 },
  anthropic: { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 },
  gemini: { inputPerMillionUsd: 1.25, outputPerMillionUsd: 5.0 }
};

export class BudgetExceededError extends Error {
  public readonly scope: "phase" | "run";
  public readonly metric: "tokens" | "usd";

  constructor(scope: "phase" | "run", metric: "tokens" | "usd", detail: string) {
    super(`Budget cap exceeded (${scope} ${metric}): ${detail}`);
    this.name = "BudgetExceededError";
    this.scope = scope;
    this.metric = metric;
  }
}

export function estimateCostUsd(
  provider: ProviderName,
  inputTokens: number,
  outputTokens: number,
  rateOverride?: PricingRate
): number {
  const rate = rateOverride ?? DEFAULT_PROVIDER_RATES[provider];
  const raw =
    (inputTokens / 1_000_000) * rate.inputPerMillionUsd +
    (outputTokens / 1_000_000) * rate.outputPerMillionUsd;
  return Number(raw.toFixed(6));
}

export function getBudgetPath(rootDir: string): string {
  return join(rootDir, ".spec", "budget.json");
}

export function createEmptyBudgetState(): BudgetState {
  return {
    schemaVersion: "1.0",
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalTokens: 0,
    totalUsd: 0,
    phases: {},
    entries: []
  };
}

export class BudgetLedger {
  private readonly rootDir: string;
  private readonly caps: BudgetCaps;
  private state: BudgetState;

  constructor(rootDir: string, caps: BudgetCaps) {
    this.rootDir = rootDir;
    this.caps = caps;
    const path = getBudgetPath(rootDir);
    if (existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as BudgetState;
      assertValidSpecArtifact("budget", parsed);
      this.state = parsed;
    } else {
      this.state = createEmptyBudgetState();
    }
  }

  public getSnapshot(): BudgetState {
    return structuredClone(this.state);
  }

  public getPhaseUsage(phase: PhaseNumber): PhaseUsageSummary {
    return this.state.phases[String(phase)] ?? { tokens: 0, usd: 0, calls: 0 };
  }

  public assertCanExecute(phase: PhaseNumber): void {
    const pUsage = this.getPhaseUsage(phase);
    if (pUsage.tokens >= this.caps.maxPhaseTokens) {
      throw new BudgetExceededError(
        "phase",
        "tokens",
        `phase ${phase} used ${pUsage.tokens}/${this.caps.maxPhaseTokens} tokens`
      );
    }
    if (pUsage.usd >= this.caps.maxPhaseUsd) {
      throw new BudgetExceededError(
        "phase",
        "usd",
        `phase ${phase} spent $${pUsage.usd}/$${this.caps.maxPhaseUsd}`
      );
    }
    if (this.state.totalTokens >= this.caps.maxRunTokens) {
      throw new BudgetExceededError(
        "run",
        "tokens",
        `run used ${this.state.totalTokens}/${this.caps.maxRunTokens} tokens`
      );
    }
    if (this.state.totalUsd >= this.caps.maxRunUsd) {
      throw new BudgetExceededError(
        "run",
        "usd",
        `run spent $${this.state.totalUsd}/$${this.caps.maxRunUsd}`
      );
    }
  }

  public recordUsage(params: {
    phase: PhaseNumber;
    role: AgentRole;
    provider: ProviderName;
    model: string;
    inputTokens: number;
    outputTokens: number;
    rateOverride?: PricingRate;
    timestamp?: string;
  }): BudgetUsageEntry {
    const callTokens = params.inputTokens + params.outputTokens;
    const callUsd = estimateCostUsd(
      params.provider,
      params.inputTokens,
      params.outputTokens,
      params.rateOverride
    );

    const prevPhase = this.getPhaseUsage(params.phase);
    const nextPhaseTokens = prevPhase.tokens + callTokens;
    const nextPhaseUsd = Number((prevPhase.usd + callUsd).toFixed(6));
    const nextRunTokens = this.state.totalTokens + callTokens;
    const nextRunUsd = Number((this.state.totalUsd + callUsd).toFixed(6));

    const entry: BudgetUsageEntry = {
      timestamp: params.timestamp ?? new Date().toISOString(),
      phase: params.phase,
      role: params.role,
      provider: params.provider,
      model: params.model,
      inputTokens: params.inputTokens,
      outputTokens: params.outputTokens,
      usd: callUsd
    };

    this.state.totalInputTokens += params.inputTokens;
    this.state.totalOutputTokens += params.outputTokens;
    this.state.totalTokens = nextRunTokens;
    this.state.totalUsd = nextRunUsd;
    this.state.phases[String(params.phase)] = {
      tokens: nextPhaseTokens,
      usd: nextPhaseUsd,
      calls: prevPhase.calls + 1
    };
    this.state.entries.push(entry);
    this.persist();

    if (nextPhaseTokens > this.caps.maxPhaseTokens) {
      throw new BudgetExceededError(
        "phase",
        "tokens",
        `phase ${params.phase} exceeded ${this.caps.maxPhaseTokens} tokens (${nextPhaseTokens})`
      );
    }
    if (nextPhaseUsd > this.caps.maxPhaseUsd) {
      throw new BudgetExceededError(
        "phase",
        "usd",
        `phase ${params.phase} exceeded $${this.caps.maxPhaseUsd} ($${nextPhaseUsd})`
      );
    }
    if (nextRunTokens > this.caps.maxRunTokens) {
      throw new BudgetExceededError(
        "run",
        "tokens",
        `run exceeded ${this.caps.maxRunTokens} tokens (${nextRunTokens})`
      );
    }
    if (nextRunUsd > this.caps.maxRunUsd) {
      throw new BudgetExceededError(
        "run",
        "usd",
        `run exceeded $${this.caps.maxRunUsd} ($${nextRunUsd})`
      );
    }

    return entry;
  }

  private persist(): void {
    assertValidSpecArtifact("budget", this.state);
    const target = getBudgetPath(this.rootDir);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(this.state, null, 2)}\n`, "utf8");
  }
}
