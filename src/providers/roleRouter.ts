import { appendAuditEntry } from "../state/auditLog.js";
import type { AgentRole, PhaseNumber, ProviderName, SddConfig } from "../types.js";
import {
  type HttpProviderDeps,
  type LlmProviderAdapter,
  type LlmResponse,
  type MockHandler,
  createDefaultAdapterRegistry
} from "./adapters.js";
import { BudgetLedger } from "./budgetLedger.js";

export interface RoleCompletionParams {
  phase: PhaseNumber;
  role: AgentRole;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export class RoleModelRouter {
  private readonly rootDir: string;
  private readonly config: SddConfig;
  private readonly ledger: BudgetLedger;
  private readonly adapters: Record<ProviderName, LlmProviderAdapter>;

  constructor(
    rootDir: string,
    config: SddConfig,
    ledger: BudgetLedger,
    deps: HttpProviderDeps & {
      mockHandler?: MockHandler;
      adapters?: Partial<Record<ProviderName, LlmProviderAdapter>>;
    } = {}
  ) {
    this.rootDir = rootDir;
    this.config = config;
    this.ledger = ledger;
    this.adapters = {
      ...createDefaultAdapterRegistry(deps),
      ...deps.adapters
    };
  }

  public isCrossProviderQaEnabled(): boolean {
    return (
      this.config.roleModels.senior_qa_review.provider !==
      this.config.roleModels.architect_dba.provider
    );
  }

  public async invoke(params: RoleCompletionParams): Promise<LlmResponse> {
    this.ledger.assertCanExecute(params.phase);
    const roleSpec = this.config.roleModels[params.role];
    const adapter = this.adapters[roleSpec.provider];

    const response = await adapter.complete(
      {
        role: params.role,
        model: roleSpec.model,
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
        ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
        ...(params.maxOutputTokens !== undefined
          ? { maxOutputTokens: params.maxOutputTokens }
          : {})
      },
      roleSpec
    );

    const entry = this.ledger.recordUsage({
      phase: params.phase,
      role: params.role,
      provider: response.provider,
      model: response.model,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens
    });

    appendAuditEntry(this.rootDir, {
      actor: params.role,
      phase: params.phase,
      event: "llm.invoked",
      summary: `Invoked ${response.provider}/${response.model} (${entry.inputTokens}+${entry.outputTokens} tokens, $${entry.usd})`,
      metadata: {
        provider: response.provider,
        model: response.model,
        tokens: entry.inputTokens + entry.outputTokens,
        usd: entry.usd
      }
    });

    return response;
  }
}
