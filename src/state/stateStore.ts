import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createDefaultConfig, getConfigPath, loadConfig, saveConfig } from "../config.js";
import { PHASE_LABELS } from "../i18n.js";
import { verifyFreezeIntegrity } from "../phases/changeControl.js";
import { resolveQualitySkillLayout, verifyVendorIntegrity } from "../quality/qualityBridge.js";
import { assertNoSecrets } from "../security/guardrails.js";
import type {
  DoctorCheckResult,
  DoctorReport,
  HumanGateId,
  PhaseGatesConfig,
  PhaseNumber,
  PhaseRecord,
  PhaseStatus,
  PrStrategy,
  ProviderName,
  SddConfig,
  SpecState,
  SupportedLanguage
} from "../types.js";
import { appendAuditEntry, getAuditLogPath } from "./auditLog.js";

export const ALL_PHASES: readonly PhaseNumber[] = [1, 2, 3, 4, 5, 6, 7, 8];
export const ALL_GATES: readonly HumanGateId[] = ["a", "b", "c", "d"];

export function getStatePath(rootDir: string): string {
  return join(rootDir, ".spec", "state.json");
}

export function getPhaseGatesPath(rootDir: string): string {
  return join(rootDir, ".spec", "phase-gates.json");
}

export function createDefaultPhaseGates(): PhaseGatesConfig {
  return {
    schemaVersion: "1.0",
    stageProfiles: {
      freeze: {
        requireGateA: true,
        requireZeroAmbiguities: true
      },
      design: {
        requireGateB: true,
        requireFullReqToTaskTcCoverage: true
      },
      implementation: {
        minDiffLineCoveragePct: 100,
        minDiffBranchCoveragePct: 100,
        blockAntiGamingViolations: true
      },
      release: {
        requireGateCBeforeMerge: true,
        requireGateDBeforeProd: true
      }
    }
  };
}

export function createInitialState(
  project: string,
  language: SupportedLanguage = "en",
  nowIso = new Date().toISOString()
): SpecState {
  const phases = Object.fromEntries(
    ALL_PHASES.map((phase) => {
      const record: PhaseRecord = {
        phase,
        name: PHASE_LABELS[language][phase],
        status: "PENDING",
        attempts: 0,
        updatedAt: nowIso
      };
      return [phase, record];
    })
  ) as Record<PhaseNumber, PhaseRecord>;

  return {
    schemaVersion: "1.0",
    project,
    currentPhase: 1,
    runStatus: "IDLE",
    gates: {
      a: { approved: false },
      b: { approved: false },
      c: { approved: false },
      d: { approved: false }
    },
    phases,
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

export function saveState(rootDir: string, state: SpecState): void {
  const serialized = `${JSON.stringify(state, null, 2)}\n`;
  assertNoSecrets(serialized, ".spec/state.json");
  const target = getStatePath(rootDir);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, serialized, "utf8");
}

export function loadState(rootDir: string): SpecState {
  const target = getStatePath(rootDir);
  if (!existsSync(target)) {
    throw new Error(`Missing SDD state at ${target}. Run 'sdd init' first.`);
  }
  const raw = readFileSync(target, "utf8");
  assertNoSecrets(raw, ".spec/state.json");
  const parsed = JSON.parse(raw) as SpecState;
  if (parsed.schemaVersion !== "1.0") {
    throw new Error(`Unsupported state schemaVersion: ${String(parsed.schemaVersion)}`);
  }
  return parsed;
}

export interface InitWorkspaceOptions {
  project?: string;
  language?: SupportedLanguage;
  prStrategy?: PrStrategy;
  defaultProvider?: ProviderName;
}

export interface InitWorkspaceResult {
  created: boolean;
  config: SddConfig;
  state: SpecState;
}

export function initWorkspace(
  rootDir: string,
  options: InitWorkspaceOptions = {}
): InitWorkspaceResult {
  const specDir = join(rootDir, ".spec");
  const qualityDir = join(rootDir, "quality");
  mkdirSync(specDir, { recursive: true });
  mkdirSync(qualityDir, { recursive: true });

  const stateExists = existsSync(getStatePath(rootDir));
  const configExists = existsSync(getConfigPath(rootDir));

  if (stateExists && configExists) {
    const config = loadConfig(rootDir);
    const state = loadState(rootDir);
    return { created: false, config, state };
  }

  const project = options.project ?? "sdd-project";
  const language = options.language ?? "en";
  const config = createDefaultConfig(project, language, options.defaultProvider ?? "mock");
  if (options.prStrategy) {
    config.prStrategy = options.prStrategy;
  }
  saveConfig(rootDir, config);

  const phaseGatesPath = getPhaseGatesPath(rootDir);
  if (!existsSync(phaseGatesPath)) {
    writeFileSync(
      phaseGatesPath,
      `${JSON.stringify(createDefaultPhaseGates(), null, 2)}\n`,
      "utf8"
    );
  }

  const state = createInitialState(project, language);
  saveState(rootDir, state);

  appendAuditEntry(rootDir, {
    actor: "system",
    event: "workspace.initialized",
    summary: `Initialized workspace for project '${project}'`,
    metadata: {
      language,
      prStrategy: config.prStrategy,
      provider: config.defaultProvider
    }
  });

  return { created: true, config, state };
}

export function transitionPhase(
  rootDir: string,
  phase: PhaseNumber,
  status: PhaseStatus,
  options: { actor?: string; escalationReason?: string; requiredGate?: HumanGateId } = {}
): SpecState {
  const state = loadState(rootDir);
  const nowIso = new Date().toISOString();
  const phaseRec = state.phases[phase];

  state.currentPhase = phase;
  phaseRec.status = status;
  if (status === "IN_PROGRESS") {
    phaseRec.attempts += 1;
    state.runStatus = "RUNNING";
    delete state.activeGate;
    delete phaseRec.escalationReason;
  } else if (status === "WAITING_FOR_HUMAN") {
    state.runStatus = "WAITING_FOR_HUMAN";
    if (options.requiredGate) {
      state.activeGate = options.requiredGate;
    }
    if (options.escalationReason) {
      phaseRec.escalationReason = options.escalationReason;
    }
  } else if (status === "FAILED") {
    state.runStatus = "FAILED";
    if (options.escalationReason) {
      phaseRec.escalationReason = options.escalationReason;
    }
  } else if (status === "COMPLETED") {
    delete phaseRec.escalationReason;
    const allCompleted = ALL_PHASES.every((p) => state.phases[p].status === "COMPLETED");
    state.runStatus = allCompleted ? "COMPLETED" : "IDLE";
    if (!allCompleted && phase < 8) {
      state.currentPhase = (phase + 1) as PhaseNumber;
    }
  }
  phaseRec.updatedAt = nowIso;
  state.updatedAt = nowIso;
  saveState(rootDir, state);

  appendAuditEntry(rootDir, {
    actor: options.actor ?? "orchestrator",
    phase,
    event: `phase.${status.toLowerCase()}`,
    summary: options.escalationReason
      ? `Phase ${phase} -> ${status}: ${options.escalationReason}`
      : `Phase ${phase} -> ${status}`
  });

  return state;
}

export function approveHumanGate(
  rootDir: string,
  gate: HumanGateId,
  actor = "human-reviewer",
  note?: string
): SpecState {
  if (!ALL_GATES.includes(gate)) {
    throw new Error(`Invalid gate '${String(gate)}'. Expected one of a, b, c, d.`);
  }
  const state = loadState(rootDir);
  const nowIso = new Date().toISOString();
  state.gates[gate] = {
    approved: true,
    approvedBy: actor,
    approvedAt: nowIso,
    ...(note ? { note } : {})
  };
  if (state.activeGate === gate) {
    delete state.activeGate;
    if (state.runStatus === "WAITING_FOR_HUMAN") {
      state.runStatus = "IDLE";
    }
  }
  state.updatedAt = nowIso;
  saveState(rootDir, state);

  appendAuditEntry(rootDir, {
    actor,
    phase: state.currentPhase,
    event: `gate.${gate}.approved`,
    summary: note ? `Approved gate (${gate}): ${note}` : `Approved gate (${gate})`
  });

  return state;
}

export function runDoctor(rootDir: string): DoctorReport {
  const checks: DoctorCheckResult[] = [];

  const configPath = getConfigPath(rootDir);
  let loadedConfig: SddConfig | undefined;
  try {
    loadedConfig = loadConfig(rootDir);
    checks.push({
      name: "config",
      passed: true,
      detail: `Valid config (${loadedConfig.project}, prStrategy=${loadedConfig.prStrategy})`
    });
  } catch (err) {
    checks.push({
      name: "config",
      passed: false,
      detail: existsSync(configPath) ? (err as Error).message : "Missing .spec/config.json"
    });
  }

  const statePath = getStatePath(rootDir);
  let loadedState: SpecState | undefined;
  try {
    loadedState = loadState(rootDir);
    checks.push({
      name: "state",
      passed: true,
      detail: `Valid state (phase=${loadedState.currentPhase}, status=${loadedState.runStatus})`
    });
  } catch (err) {
    checks.push({
      name: "state",
      passed: false,
      detail: existsSync(statePath) ? (err as Error).message : "Missing .spec/state.json"
    });
  }

  const phaseGatesExists = existsSync(getPhaseGatesPath(rootDir));
  checks.push({
    name: "phase-gates",
    passed: phaseGatesExists,
    detail: phaseGatesExists ? "Found .spec/phase-gates.json" : "Missing .spec/phase-gates.json"
  });

  const auditExists = existsSync(getAuditLogPath(rootDir));
  checks.push({
    name: "audit-log",
    passed: auditExists,
    detail: auditExists ? "Found .spec/audit.jsonl" : "Missing .spec/audit.jsonl"
  });

  const qualityDirExists = existsSync(join(rootDir, "quality"));
  checks.push({
    name: "quality-dir",
    passed: qualityDirExists,
    detail: qualityDirExists ? "Found quality/ directory" : "Missing quality/ directory"
  });

  if (loadedConfig && loadedState) {
    const matchesProject = loadedConfig.project === loadedState.project;
    checks.push({
      name: "project-consistency",
      passed: matchesProject,
      detail: matchesProject
        ? `Project name consistent ('${loadedConfig.project}')`
        : `Drift detected: config.project='${loadedConfig.project}' vs state.project='${loadedState.project}'`
    });
  }

  const vendorReport = verifyVendorIntegrity();
  const layout = resolveQualitySkillLayout(rootDir);
  checks.push({
    name: "quality-skill-bundle",
    passed: vendorReport.ok,
    detail: vendorReport.ok
      ? `Active source=${layout.source} (vendored ${vendorReport.manifest?.ref} @ ${vendorReport.manifest?.commit.slice(0, 7)})`
      : vendorReport.issues.join("; ")
  });

  const freezeCheck = verifyFreezeIntegrity(rootDir);
  if (freezeCheck.frozen) {
    checks.push({
      name: "requirements-freeze",
      passed: freezeCheck.ok,
      detail: freezeCheck.detail
    });
  }

  return {
    ok: checks.every((c) => c.passed),
    checks
  };
}
