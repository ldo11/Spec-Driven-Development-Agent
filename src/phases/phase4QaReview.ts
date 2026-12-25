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
  validateLayerRules
} from "../ast/tsExtractor.js";
import { loadConfig } from "../config.js";
import { BudgetLedger } from "../providers/budgetLedger.js";
import { defaultRoleMockHandler } from "../providers/mockFixtures.js";
import { RoleModelRouter } from "../providers/roleRouter.js";
import { resolveQualitySkillLayout, runQualityValidate } from "../quality/qualityBridge.js";
import { assertNoSecrets, checkDestructiveSql } from "../security/guardrails.js";
import { appendAuditEntry } from "../state/auditLog.js";
import { approveHumanGate, loadState, transitionPhase } from "../state/stateStore.js";
import { assertValidSpecArtifact } from "../validation/artifactValidator.js";
import { getRequirementsPath, verifyFreezeIntegrity } from "./changeControl.js";
import {
  getArchitecturePath,
  getCodeGraphPath,
  getDbDesignPath,
  getTasksPath
} from "./phase3ArchitectDba.js";

export interface QaChecklistCitation {
  checklist: string;
  item: string;
  evidence: string;
}

export interface QaReviewFinding {
  severity: "blocker" | "warning" | "info";
  category: string;
  message: string;
}

export interface QaReviewArtifact {
  schemaVersion: "1.0";
  verdict: "APPROVED" | "REJECTED";
  reviewerProvider: string;
  traceabilityComplete: boolean;
  checklistCitations: QaChecklistCitation[];
  findings: QaReviewFinding[];
}

export interface QualityTestCase {
  id: string;
  title: string;
  req_ids: string[];
  req_versions?: Record<string, number>;
  level: "unit" | "integration" | "system" | "acceptance";
  test_type:
    | "functional"
    | "security"
    | "performance"
    | "accessibility"
    | "visual"
    | "contract"
    | "usability"
    | "exploratory";
  technique:
    | "equivalence-partitioning"
    | "boundary-value-analysis"
    | "decision-table"
    | "state-transition"
    | "use-case"
    | "pairwise"
    | "error-guessing"
    | "exploratory-charter";
  risk_priority: "P0" | "P1" | "P2" | "P3";
  automation_status: "automated" | "manual" | "planned" | "quarantined" | "deprecated";
  steps: string[];
  expected_result: string;
}

const REQUIRED_CHECKLISTS = [
  "database-checklist",
  "security-checklist",
  "integration-checklist"
] as const;

export function getQaReviewPath(rootDir: string): string {
  return join(rootDir, ".spec", "qa-review.json");
}

export function runDeterministicDesignAudit(params: {
  activeReqIds: string[];
  architecture: ArchitectureArtifact;
  dbDesign: DbDesignArtifact;
  codeGraph: CodeGraphArtifact;
  tasks: TasksArtifact;
  testCases: QualityTestCase[];
  checklistCitations: QaChecklistCitation[];
  maxFilesPerTask: number;
  allowDestructiveMigration: boolean;
}): { findings: QaReviewFinding[]; traceabilityComplete: boolean } {
  const findings: QaReviewFinding[] = [];
  const reqSet = new Set(params.activeReqIds);
  const compIds = new Set(params.architecture.components.map((c) => c.id));

  const reqToComps = new Map<string, string[]>(params.activeReqIds.map((r) => [r, []]));
  const reqToTasks = new Map<string, string[]>(params.activeReqIds.map((r) => [r, []]));
  const reqToTcs = new Map<string, string[]>(params.activeReqIds.map((r) => [r, []]));

  for (const comp of params.architecture.components) {
    for (const rId of comp.reqIds) {
      if (!reqSet.has(rId)) {
        findings.push({
          severity: "blocker",
          category: "traceability",
          message: `Component '${comp.id}' references unknown requirement '${rId}'`
        });
      } else {
        reqToComps.get(rId)!.push(comp.id);
      }
    }
  }

  for (const task of params.tasks.tasks) {
    if (!compIds.has(task.componentId)) {
      findings.push({
        severity: "blocker",
        category: "traceability",
        message: `Task '${task.id}' references unknown component '${task.componentId}'`
      });
    }
    for (const rId of task.reqIds) {
      if (!reqSet.has(rId)) {
        findings.push({
          severity: "blocker",
          category: "traceability",
          message: `Task '${task.id}' references unknown requirement '${rId}'`
        });
      } else {
        reqToTasks.get(rId)!.push(task.id);
      }
    }
  }

  for (const tc of params.testCases) {
    for (const rId of tc.req_ids) {
      if (!reqSet.has(rId)) {
        findings.push({
          severity: "blocker",
          category: "traceability",
          message: `Test case '${tc.id}' references unknown requirement '${rId}'`
        });
      } else {
        reqToTcs.get(rId)!.push(tc.id);
      }
    }
  }

  let traceabilityComplete = true;
  for (const rId of params.activeReqIds) {
    if (reqToComps.get(rId)!.length === 0) {
      traceabilityComplete = false;
      findings.push({
        severity: "blocker",
        category: "traceability",
        message: `Requirement '${rId}' is not mapped to any architecture component`
      });
    }
    if (reqToTasks.get(rId)!.length === 0) {
      traceabilityComplete = false;
      findings.push({
        severity: "blocker",
        category: "traceability",
        message: `Requirement '${rId}' is not covered by any implementation task`
      });
    }
    if (reqToTcs.get(rId)!.length === 0) {
      traceabilityComplete = false;
      findings.push({
        severity: "blocker",
        category: "traceability",
        message: `Requirement '${rId}' has no pre-code ISTQB test case`
      });
    }
  }

  for (const layerErr of validateLayerRules(params.codeGraph, params.architecture)) {
    findings.push({ severity: "blocker", category: "layer-rule", message: layerErr });
  }

  const dagCheck = validateTasksDag(params.tasks, params.maxFilesPerTask);
  for (const dagErr of dagCheck.errors) {
    findings.push({ severity: "blocker", category: "tasks-dag", message: dagErr });
  }

  for (const dbErr of validateDbDesign(params.dbDesign)) {
    findings.push({ severity: "blocker", category: "db-design", message: dbErr });
  }

  for (const mig of params.dbDesign.migrations) {
    const sqlGuard = checkDestructiveSql(mig.sql, {
      allowDestructiveMigration: params.allowDestructiveMigration,
      manualBackupConfirmed: false
    });
    if (!sqlGuard.allowed) {
      findings.push({
        severity: "blocker",
        category: "destructive-migration",
        message: `Migration '${mig.id}' contains destructive SQL (${sqlGuard.violations.join(", ")})`
      });
    }
  }

  const citedNames = new Set(params.checklistCitations.map((c) => c.checklist));
  for (const reqChecklist of REQUIRED_CHECKLISTS) {
    if (!citedNames.has(reqChecklist)) {
      findings.push({
        severity: "blocker",
        category: "checklist-evidence",
        message: `Missing evidence citation from Quality-app-skill '${reqChecklist}'`
      });
    }
  }

  return { findings, traceabilityComplete };
}

function loadDesignChecklistDigest(rootDir: string): string {
  const layout = resolveQualitySkillLayout(rootDir);
  const refsDir = join(layout.skillsDir, "software-design-review", "references");
  const lines: string[] = [];
  for (const name of REQUIRED_CHECKLISTS) {
    const path = join(refsDir, `${name}.md`);
    if (existsSync(path)) {
      const headings = readFileSync(path, "utf8")
        .split("\n")
        .filter((l) => l.startsWith("#"))
        .slice(0, 5)
        .join(" | ");
      lines.push(`${name}: ${headings}`);
    }
  }
  return lines.join("\n");
}

export interface RunPhase4Options {
  router?: RoleModelRouter;
}

export interface RunPhase4Result {
  approved: boolean;
  waitingForGateB: boolean;
  review: QaReviewArtifact;
  testCaseCount: number;
}

export async function runPhase4QaReview(
  rootDir: string,
  options: RunPhase4Options = {}
): Promise<RunPhase4Result> {
  const config = loadConfig(rootDir);
  const state = loadState(rootDir);

  if (state.phases[3].status !== "COMPLETED") {
    throw new Error("Cannot run Phase 4 (Senior QA Review) before Phase 3 (Architect & DBA) is COMPLETED.");
  }
  const freeze = verifyFreezeIntegrity(rootDir);
  if (!freeze.frozen || !freeze.ok) {
    throw new Error(`Cannot run Phase 4: requirement freeze check failed (${freeze.detail})`);
  }

  transitionPhase(rootDir, 4, "IN_PROGRESS", { actor: "senior_qa_review" });

  const reqDoc = JSON.parse(readFileSync(getRequirementsPath(rootDir), "utf8")) as {
    requirements: { id: string; status: string; version: number }[];
  };
  const activeReqs = reqDoc.requirements.filter((r) => r.status !== "deprecated");
  const activeReqIds = activeReqs.map((r) => r.id);

  const architecture = JSON.parse(
    readFileSync(getArchitecturePath(rootDir), "utf8")
  ) as ArchitectureArtifact;
  const dbDesign = JSON.parse(readFileSync(getDbDesignPath(rootDir), "utf8")) as DbDesignArtifact;
  const codeGraph = JSON.parse(
    readFileSync(getCodeGraphPath(rootDir), "utf8")
  ) as CodeGraphArtifact;
  const tasks = JSON.parse(readFileSync(getTasksPath(rootDir), "utf8")) as TasksArtifact;

  const ledger = new BudgetLedger(rootDir, config.budget);
  const router =
    options.router ??
    new RoleModelRouter(rootDir, config, ledger, { mockHandler: defaultRoleMockHandler });

  // Isolated reviewer context: pass ONLY canonical frozen requirements, Phase 3 JSON artifacts, and Quality-app-skill checklist references
  const checklistDigest = loadDesignChecklistDigest(rootDir);
  const systemPrompt =
    config.language === "vi"
      ? "Bạn là Senior QA Reviewer độc lập (Phase 4). Hãy kiểm tra 100% REQ -> component -> task -> TC, thiết kế testCases theo chuẩn ISTQB trước khi code, và trích dẫn bằng chứng từ checklist Quality-app-skill."
      : "You are an isolated Phase 4 Senior QA Reviewer. Verify 100% REQ -> component -> task -> TC traceability, author pre-code ISTQB testCases for quality/test-cases.json, and cite concrete evidence against Quality-app-skill design checklists.";

  const userPrompt = [
    `[LANG=${config.language}]`,
    `CHECKLISTS:\n${checklistDigest}`,
    `ACTIVE_REQUIREMENTS:\n${JSON.stringify(activeReqs)}`,
    `ARCHITECTURE:\n${JSON.stringify(architecture)}`,
    `DB_DESIGN:\n${JSON.stringify(dbDesign)}`,
    `TASKS:\n${JSON.stringify(tasks)}`
  ].join("\n");

  const llmRes = await router.invoke({
    phase: 4,
    role: "senior_qa_review",
    systemPrompt,
    userPrompt
  });

  const parsed = JSON.parse(llmRes.content) as {
    testCases: QualityTestCase[];
    checklistCitations: QaChecklistCitation[];
    findings?: QaReviewFinding[];
  };

  // Pin req_versions to active requirement versions for Quality-app-skill staleness tracking
  const versionByReq = new Map(activeReqs.map((r) => [r.id, r.version]));
  const enrichedTcs: QualityTestCase[] = parsed.testCases.map((tc) => ({
    ...tc,
    req_versions:
      tc.req_versions ??
      Object.fromEntries(
        tc.req_ids.filter((id) => versionByReq.has(id)).map((id) => [id, versionByReq.get(id)!])
      )
  }));

  // Write pure Quality-app-skill quality/test-cases.json
  const tcDoc = {
    schema_version: "1.1",
    test_cases: enrichedTcs
  };
  const tcRaw = `${JSON.stringify(tcDoc, null, 2)}\n`;
  assertNoSecrets(tcRaw, "quality/test-cases.json");
  writeFileSync(join(rootDir, "quality", "test-cases.json"), tcRaw, "utf8");

  // Link testCaseIds back onto tasks.json by matching reqIds
  for (const task of tasks.tasks) {
    const linked = enrichedTcs
      .filter((tc) => tc.req_ids.some((r) => task.reqIds.includes(r)))
      .map((tc) => tc.id);
    task.testCaseIds = [...new Set(linked)].sort();
  }
  assertValidSpecArtifact("tasks", tasks);
  writeFileSync(getTasksPath(rootDir), `${JSON.stringify(tasks, null, 2)}\n`, "utf8");

  // Run deterministic structural audit + Quality-app-skill strict zero-orphan validation
  const audit = runDeterministicDesignAudit({
    activeReqIds,
    architecture,
    dbDesign,
    codeGraph,
    tasks,
    testCases: enrichedTcs,
    checklistCitations: parsed.checklistCitations,
    maxFilesPerTask: config.limits.maxFilesPerTask,
    allowDestructiveMigration: config.allowDestructiveMigration
  });

  const qVal = runQualityValidate(rootDir, { allowOrphans: false });
  const qFindings: QaReviewFinding[] = [];
  if (qVal.exitCode !== 0) {
    qFindings.push({
      severity: "blocker",
      category: "quality-app-skill",
      message: `quality.py validate failed: ${qVal.stdout}`
    });
  }

  const allFindings = [...(parsed.findings ?? []), ...audit.findings, ...qFindings];
  const hasBlocker = allFindings.some((f) => f.severity === "blocker");

  const review: QaReviewArtifact = {
    schemaVersion: "1.0",
    verdict: hasBlocker ? "REJECTED" : "APPROVED",
    reviewerProvider: `${llmRes.provider}/${llmRes.model}`,
    traceabilityComplete: audit.traceabilityComplete && qVal.exitCode === 0,
    checklistCitations: parsed.checklistCitations,
    findings: allFindings
  };

  assertValidSpecArtifact("qa-review", review);
  const reviewRaw = `${JSON.stringify(review, null, 2)}\n`;
  assertNoSecrets(reviewRaw, ".spec/qa-review.json");
  writeFileSync(getQaReviewPath(rootDir), reviewRaw, "utf8");

  appendAuditEntry(rootDir, {
    actor: "senior_qa_review",
    phase: 4,
    event: `qa_review.${review.verdict.toLowerCase()}`,
    summary: `Phase 4 verdict=${review.verdict} (TCs=${enrichedTcs.length}, findings=${allFindings.length}, crossProvider=${router.isCrossProviderQaEnabled()})`
  });

  if (hasBlocker) {
    const blockerSummary = allFindings
      .filter((f) => f.severity === "blocker")
      .map((f) => f.message)
      .join("; ");
    transitionPhase(rootDir, 4, "WAITING_FOR_HUMAN", {
      actor: "senior_qa_review",
      escalationReason: `Phase 4 QA rejected design: ${blockerSummary}`
    });
    return {
      approved: false,
      waitingForGateB: false,
      review,
      testCaseCount: enrichedTcs.length
    };
  }

  transitionPhase(rootDir, 4, "WAITING_FOR_HUMAN", {
    actor: "senior_qa_review",
    requiredGate: "b",
    escalationReason: "Awaiting Gate (b) human approval after Senior QA APPROVED design"
  });

  return {
    approved: true,
    waitingForGateB: true,
    review,
    testCaseCount: enrichedTcs.length
  };
}

export function approveDesignGateB(
  rootDir: string,
  options: { approvedBy?: string; note?: string } = {}
): QaReviewArtifact {
  const reviewPath = getQaReviewPath(rootDir);
  if (!existsSync(reviewPath)) {
    throw new Error("Cannot approve Gate (b): missing .spec/qa-review.json (run Phase 4 first).");
  }
  const review = JSON.parse(readFileSync(reviewPath, "utf8")) as QaReviewArtifact;
  assertValidSpecArtifact("qa-review", review);
  if (review.verdict !== "APPROVED" || !review.traceabilityComplete) {
    throw new Error(
      "Cannot approve Gate (b): Senior QA review verdict is REJECTED or traceability is incomplete."
    );
  }
  const actor = options.approvedBy ?? "human-reviewer";
  approveHumanGate(rootDir, "b", actor, options.note ?? "Design & QA review approved");
  transitionPhase(rootDir, 4, "COMPLETED", { actor });
  return review;
}
