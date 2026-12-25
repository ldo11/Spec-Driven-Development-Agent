import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { assertNoSecrets } from "./security/guardrails.js";
import type {
  AgentRole,
  ProviderName,
  PrStrategy,
  SddConfig,
  SupportedLanguage
} from "./types.js";

export const ALL_AGENT_ROLES: readonly AgentRole[] = [
  "intake",
  "product_owner",
  "architect_dba",
  "senior_qa_review",
  "senior_dev",
  "qa_automation",
  "release_manager",
  "qa_e2e"
];

const VALID_PROVIDERS = new Set<ProviderName>([
  "mock",
  "openai",
  "anthropic",
  "gemini",
  "ollama"
]);

const VALID_LANGUAGES = new Set<SupportedLanguage>(["en", "vi"]);
const VALID_PR_STRATEGIES = new Set<PrStrategy>(["per-task", "per-milestone"]);

const DEFAULT_API_KEY_ENV: Record<ProviderName, string | undefined> = {
  mock: undefined,
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
  ollama: undefined
};

export function createDefaultConfig(
  project = "sdd-project",
  language: SupportedLanguage = "en",
  defaultProvider: ProviderName = "mock"
): SddConfig {
  const defaultModel = defaultProvider === "mock" ? "mock-deterministic-v1" : "default";
  const apiKeyEnv = DEFAULT_API_KEY_ENV[defaultProvider];
  const roleModels = Object.fromEntries(
    ALL_AGENT_ROLES.map((role) => [
      role,
      {
        provider: defaultProvider,
        model: defaultModel,
        ...(apiKeyEnv ? { apiKeyEnv } : {})
      }
    ])
  ) as SddConfig["roleModels"];

  return {
    schemaVersion: "1.0",
    project,
    language,
    prStrategy: "per-milestone",
    allowDestructiveMigration: false,
    defaultProvider,
    roleModels,
    budget: {
      maxRunTokens: 500_000,
      maxRunUsd: 5.0,
      maxPhaseTokens: 100_000,
      maxPhaseUsd: 1.5
    },
    limits: {
      maxClarificationRounds: 3,
      maxQaCycles: 3,
      maxCiFixes: 3,
      maxStagingDefectCycles: 2,
      maxFilesPerTask: 6
    }
  };
}

export function validateConfig(candidate: unknown): string[] {
  const errors: string[] = [];
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    return ["Config must be a JSON object"];
  }
  const cfg = candidate as Record<string, unknown>;

  if (cfg.schemaVersion !== "1.0") {
    errors.push("schemaVersion must equal '1.0'");
  }
  if (typeof cfg.project !== "string" || cfg.project.trim().length === 0) {
    errors.push("project must be a non-empty string");
  }
  if (!VALID_LANGUAGES.has(cfg.language as SupportedLanguage)) {
    errors.push("language must be 'en' or 'vi'");
  }
  if (!VALID_PR_STRATEGIES.has(cfg.prStrategy as PrStrategy)) {
    errors.push("prStrategy must be 'per-task' or 'per-milestone'");
  }
  if (typeof cfg.allowDestructiveMigration !== "boolean") {
    errors.push("allowDestructiveMigration must be a boolean");
  }
  if (!VALID_PROVIDERS.has(cfg.defaultProvider as ProviderName)) {
    errors.push("defaultProvider must be one of mock, openai, anthropic, gemini, ollama");
  }

  const roleModels = cfg.roleModels as Record<string, unknown> | undefined;
  if (typeof roleModels !== "object" || roleModels === null || Array.isArray(roleModels)) {
    errors.push("roleModels must be an object mapping all 8 roles");
  } else {
    for (const role of ALL_AGENT_ROLES) {
      const spec = roleModels[role] as Record<string, unknown> | undefined;
      if (typeof spec !== "object" || spec === null || Array.isArray(spec)) {
        errors.push(`roleModels.${role} must be an object`);
        continue;
      }
      if (!VALID_PROVIDERS.has(spec.provider as ProviderName)) {
        errors.push(`roleModels.${role}.provider is invalid`);
      }
      if (typeof spec.model !== "string" || spec.model.trim().length === 0) {
        errors.push(`roleModels.${role}.model must be a non-empty string`);
      }
      if ("apiKey" in spec) {
        errors.push(`roleModels.${role}.apiKey is forbidden; use apiKeyEnv instead`);
      }
      if (spec.apiKeyEnv !== undefined && (typeof spec.apiKeyEnv !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(spec.apiKeyEnv))) {
        errors.push(`roleModels.${role}.apiKeyEnv must be an uppercase env var name`);
      }
    }
  }

  const budget = cfg.budget as Record<string, unknown> | undefined;
  if (typeof budget !== "object" || budget === null || Array.isArray(budget)) {
    errors.push("budget must be an object");
  } else {
    for (const key of ["maxRunTokens", "maxRunUsd", "maxPhaseTokens", "maxPhaseUsd"]) {
      const val = budget[key];
      if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) {
        errors.push(`budget.${key} must be a positive number`);
      }
    }
  }

  const limits = cfg.limits as Record<string, unknown> | undefined;
  if (typeof limits !== "object" || limits === null || Array.isArray(limits)) {
    errors.push("limits must be an object");
  } else {
    for (const key of [
      "maxClarificationRounds",
      "maxQaCycles",
      "maxCiFixes",
      "maxStagingDefectCycles",
      "maxFilesPerTask"
    ]) {
      const val = limits[key];
      if (typeof val !== "number" || !Number.isInteger(val) || val < 1) {
        errors.push(`limits.${key} must be a positive integer`);
      }
    }
    if (typeof limits.maxFilesPerTask === "number" && limits.maxFilesPerTask > 6) {
      errors.push("limits.maxFilesPerTask cannot exceed 6");
    }
  }

  return errors;
}

export function getConfigPath(rootDir: string): string {
  return join(rootDir, ".spec", "config.json");
}

export function saveConfig(rootDir: string, config: SddConfig): void {
  const errors = validateConfig(config);
  if (errors.length > 0) {
    throw new Error(`Invalid SDD config: ${errors.join("; ")}`);
  }
  const serialized = `${JSON.stringify(config, null, 2)}\n`;
  assertNoSecrets(serialized, ".spec/config.json");
  const targetPath = getConfigPath(rootDir);
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, serialized, "utf8");
}

export function loadConfig(rootDir: string): SddConfig {
  const targetPath = getConfigPath(rootDir);
  if (!existsSync(targetPath)) {
    throw new Error(`Missing SDD config at ${targetPath}. Run 'sdd init' first.`);
  }
  const raw = readFileSync(targetPath, "utf8");
  assertNoSecrets(raw, ".spec/config.json");
  const parsed: unknown = JSON.parse(raw);
  const errors = validateConfig(parsed);
  if (errors.length > 0) {
    throw new Error(`Invalid SDD config: ${errors.join("; ")}`);
  }
  return parsed as SddConfig;
}
