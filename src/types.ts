export type SupportedLanguage = "en" | "vi";

export type PhaseNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type PhaseStatus =
  | "PENDING"
  | "IN_PROGRESS"
  | "WAITING_FOR_HUMAN"
  | "COMPLETED"
  | "FAILED";

export type RunStatus =
  | "IDLE"
  | "RUNNING"
  | "WAITING_FOR_HUMAN"
  | "COMPLETED"
  | "FAILED";

export type HumanGateId = "a" | "b" | "c" | "d";

export type PrStrategy = "per-task" | "per-milestone";

export type ProviderName = "mock" | "openai" | "anthropic" | "gemini" | "ollama";

export type AgentRole =
  | "intake"
  | "product_owner"
  | "architect_dba"
  | "senior_qa_review"
  | "senior_dev"
  | "qa_automation"
  | "release_manager"
  | "qa_e2e";

export interface RoleModelSpec {
  provider: ProviderName;
  model: string;
  apiKeyEnv?: string;
  baseUrl?: string;
}

export interface BudgetCaps {
  maxRunTokens: number;
  maxRunUsd: number;
  maxPhaseTokens: number;
  maxPhaseUsd: number;
}

export interface RetryCaps {
  maxClarificationRounds: number;
  maxQaCycles: number;
  maxCiFixes: number;
  maxStagingDefectCycles: number;
  maxFilesPerTask: number;
}

export interface SddConfig {
  schemaVersion: "1.0";
  project: string;
  language: SupportedLanguage;
  prStrategy: PrStrategy;
  allowDestructiveMigration: boolean;
  defaultProvider: ProviderName;
  roleModels: Record<AgentRole, RoleModelSpec>;
  budget: BudgetCaps;
  limits: RetryCaps;
}

export interface GateApprovalRecord {
  approved: boolean;
  approvedBy?: string;
  approvedAt?: string;
  note?: string;
}

export interface PhaseRecord {
  phase: PhaseNumber;
  name: string;
  status: PhaseStatus;
  attempts: number;
  updatedAt: string;
  escalationReason?: string;
}

export interface SpecState {
  schemaVersion: "1.0";
  project: string;
  currentPhase: PhaseNumber;
  runStatus: RunStatus;
  activeGate?: HumanGateId;
  gates: Record<HumanGateId, GateApprovalRecord>;
  phases: Record<PhaseNumber, PhaseRecord>;
  createdAt: string;
  updatedAt: string;
}

export interface PhaseGatesConfig {
  schemaVersion: "1.0";
  stageProfiles: {
    freeze: {
      requireGateA: boolean;
      requireZeroAmbiguities: boolean;
    };
    design: {
      requireGateB: boolean;
      requireFullReqToTaskTcCoverage: boolean;
    };
    implementation: {
      minDiffLineCoveragePct: number;
      minDiffBranchCoveragePct: number;
      blockAntiGamingViolations: boolean;
    };
    release: {
      requireGateCBeforeMerge: boolean;
      requireGateDBeforeProd: boolean;
    };
  };
}

export interface AuditEntry {
  timestamp: string;
  actor: string;
  phase?: PhaseNumber;
  event: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface DoctorCheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheckResult[];
}
