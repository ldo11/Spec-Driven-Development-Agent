import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type DbDesignArtifact,
  type TasksArtifact,
  validateDbDesign,
  validateTasksDag
} from "../ast/dagValidator.js";
import {
  type ArchitectureArtifact,
  type CodeGraphArtifact,
  extractTypeScriptCodeGraph,
  validateLayerRules
} from "../ast/tsExtractor.js";
import { loadConfig } from "../config.js";
import { BudgetLedger } from "../providers/budgetLedger.js";
import { defaultRoleMockHandler } from "../providers/mockFixtures.js";
import { RoleModelRouter } from "../providers/roleRouter.js";
import { assertNoSecrets, checkDestructiveSql } from "../security/guardrails.js";
import { appendAuditEntry } from "../state/auditLog.js";
import { loadState, transitionPhase } from "../state/stateStore.js";
import { assertValidSpecArtifact } from "../validation/artifactValidator.js";
import { getRequirementsPath, verifyFreezeIntegrity } from "./changeControl.js";

export function getArchitecturePath(rootDir: string): string {
  return join(rootDir, ".spec", "architecture.json");
}

export function getDbDesignPath(rootDir: string): string {
  return join(rootDir, ".spec", "db-design.json");
}

export function getCodeGraphPath(rootDir: string): string {
  return join(rootDir, ".spec", "code-graph.json");
}

export function getTasksPath(rootDir: string): string {
  return join(rootDir, ".spec", "tasks.json");
}

export interface RunPhase3Options {
  router?: RoleModelRouter;
  allowDestructiveMigration?: boolean;
  manualBackupConfirmed?: boolean;
  scanSrcDirs?: string[];
}

export interface RunPhase3Result {
  architecture: ArchitectureArtifact;
  dbDesign: DbDesignArtifact;
  codeGraph: CodeGraphArtifact;
  tasks: TasksArtifact;
  topologicalTaskOrder: string[];
}

export async function runPhase3ArchitectDba(
  rootDir: string,
  options: RunPhase3Options = {}
): Promise<RunPhase3Result> {
  const config = loadConfig(rootDir);
  const state = loadState(rootDir);

  if (!state.gates.a.approved) {
    throw new Error("Cannot run Phase 3 (Architect & DBA) before Gate (a) requirement freeze is approved.");
  }
  const freeze = verifyFreezeIntegrity(rootDir);
  if (!freeze.frozen || !freeze.ok) {
    throw new Error(`Cannot run Phase 3: requirement freeze check failed (${freeze.detail})`);
  }

  transitionPhase(rootDir, 3, "IN_PROGRESS", { actor: "architect_dba" });

  const requirementsRaw = readFileSync(getRequirementsPath(rootDir), "utf8");
  const ledger = new BudgetLedger(rootDir, config.budget);
  const router =
    options.router ??
    new RoleModelRouter(rootDir, config, ledger, { mockHandler: defaultRoleMockHandler });

  const systemPrompt =
    config.language === "vi"
      ? "Bạn là Kiến trúc sư hệ thống & DBA (Phase 3) nói Tiếng Việt. Hãy thiết kế architecture, dbDesign, codeGraph và danh sách tasks DAG (tối đa 6 tệp/task), tự rà soát mọi REQ trước khi trả về JSON."
      : "You are the Phase 3 System Architect & DBA. Produce architecture, dbDesign, codeGraph, and a bounded tasks DAG (<=6 files/task) covering 100% of frozen requirements, self-reviewing before returning strict JSON.";

  const userPrompt = [
    `[LANG=${config.language}]`,
    `PROJECT_NAME: ${config.project}`,
    `FROZEN_REQUIREMENTS_JSON:`,
    requirementsRaw
  ].join("\n");

  const llmRes = await router.invoke({
    phase: 3,
    role: "architect_dba",
    systemPrompt,
    userPrompt
  });

  const parsed = JSON.parse(llmRes.content) as {
    architecture: ArchitectureArtifact;
    dbDesign: DbDesignArtifact;
    codeGraph: CodeGraphArtifact;
    tasks: TasksArtifact;
  };

  // Validate against versioned .spec schemas
  assertValidSpecArtifact("architecture", parsed.architecture);
  assertValidSpecArtifact("db-design", parsed.dbDesign);
  assertValidSpecArtifact("tasks", parsed.tasks);

  // If real TypeScript files already exist in scanSrcDirs, extract AST code graph and merge layer mapping
  const layerMap = Object.fromEntries(
    parsed.codeGraph.nodes.map((n) => [
      n.file,
      { layer: n.layer, ...(n.componentId ? { componentId: n.componentId } : {}) }
    ])
  );
  const scanDirs = options.scanSrcDirs ?? ["src"];
  const hasRealTs = scanDirs.some((d) => existsSync(join(rootDir, d)));
  let finalCodeGraph = parsed.codeGraph;
  if (hasRealTs) {
    const astGraph = extractTypeScriptCodeGraph(rootDir, {
      scanDirs,
      knownLayerMap: layerMap
    });
    if (astGraph.nodes.length > 0) {
      finalCodeGraph = astGraph;
    }
  }
  assertValidSpecArtifact("code-graph", finalCodeGraph);

  // Deterministic DB validation & destructive migration guardrails
  const allowDestructive =
    options.allowDestructiveMigration ?? config.allowDestructiveMigration;
  const backupConfirmed = options.manualBackupConfirmed ?? false;

  const dbErrors = validateDbDesign(parsed.dbDesign);
  for (const mig of parsed.dbDesign.migrations) {
    const sqlGuard = checkDestructiveSql(mig.sql, {
      allowDestructiveMigration: allowDestructive,
      manualBackupConfirmed: backupConfirmed
    });
    if (!sqlGuard.allowed) {
      dbErrors.push(
        `Blocked destructive SQL migration '${mig.id}' (${sqlGuard.violations.join(", ")}); requires --allow-destructive-migration and manual backup confirmation`
      );
    }
  }

  const layerErrors = validateLayerRules(finalCodeGraph, parsed.architecture);
  const dagResult = validateTasksDag(parsed.tasks, config.limits.maxFilesPerTask);

  const allErrors = [...dbErrors, ...layerErrors, ...dagResult.errors];
  if (allErrors.length > 0) {
    const reason = allErrors.join("; ");
    transitionPhase(rootDir, 3, "FAILED", {
      actor: "architect_dba",
      escalationReason: reason
    });
    throw new Error(`Phase 3 validation failed: ${reason}`);
  }

  const writeArtifact = (path: string, label: string, value: unknown) => {
    const raw = `${JSON.stringify(value, null, 2)}\n`;
    assertNoSecrets(raw, label);
    writeFileSync(path, raw, "utf8");
  };

  writeArtifact(getArchitecturePath(rootDir), ".spec/architecture.json", parsed.architecture);
  writeArtifact(getDbDesignPath(rootDir), ".spec/db-design.json", parsed.dbDesign);
  writeArtifact(getCodeGraphPath(rootDir), ".spec/code-graph.json", finalCodeGraph);
  writeArtifact(getTasksPath(rootDir), ".spec/tasks.json", parsed.tasks);

  appendAuditEntry(rootDir, {
    actor: "architect_dba",
    phase: 3,
    event: "design.generated",
    summary: `Generated ${parsed.architecture.components.length} component(s), ${parsed.dbDesign.tables.length} table(s), and ${parsed.tasks.tasks.length} task(s)`
  });

  transitionPhase(rootDir, 3, "COMPLETED", { actor: "architect_dba" });

  return {
    architecture: parsed.architecture,
    dbDesign: parsed.dbDesign,
    codeGraph: finalCodeGraph,
    tasks: parsed.tasks,
    topologicalTaskOrder: dagResult.topologicalOrder
  };
}
