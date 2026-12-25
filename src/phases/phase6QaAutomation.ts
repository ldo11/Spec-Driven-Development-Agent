import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TasksArtifact } from "../ast/dagValidator.js";
import { loadConfig } from "../config.js";
import { BudgetLedger } from "../providers/budgetLedger.js";
import { defaultRoleMockHandler } from "../providers/mockFixtures.js";
import { RoleModelRouter } from "../providers/roleRouter.js";
import { runQualityGates, runQualityMatrix, runQualityValidate } from "../quality/qualityBridge.js";
import { assertNoSecrets } from "../security/guardrails.js";
import { appendAuditEntry } from "../state/auditLog.js";
import { loadState, transitionPhase } from "../state/stateStore.js";
import { loadCoverageExclusions } from "../verification/diffCoverage.js";
import { lintTestSource } from "../verification/testLinter.js";
import { verifyFreezeIntegrity } from "./changeControl.js";
import { getTasksPath } from "./phase3ArchitectDba.js";
import type { QualityTestCase } from "./phase4QaReview.js";
import { assertSafeProjectRelativePath } from "./phase5SeniorDev.js";

export interface JunitCaseExecution {
  tcId: string;
  reqIds: string[];
  title: string;
  passed: boolean;
  failureMessage?: string;
}

export interface QaAutomationPayload {
  automationFiles: { path: string; content: string }[];
  executions: JunitCaseExecution[];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderJunitXml(executions: readonly JunitCaseExecution[]): string {
  const failures = executions.filter((e) => !e.passed).length;
  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<testsuite name="sdd-phase6-automation" tests="${executions.length}" failures="${failures}" errors="0" skipped="0" time="0.10">`
  ];
  for (const ex of executions) {
    const reqTags = ex.reqIds.map((r) => `[${r}]`).join("");
    const nameAttr = escapeXml(`${reqTags}[${ex.tcId}] ${ex.title}`);
    if (ex.passed) {
      lines.push(`  <testcase classname="sdd.automation" name="${nameAttr}" time="0.01" />`);
    } else {
      const msg = escapeXml(ex.failureMessage ?? "Assertion failed");
      lines.push(`  <testcase classname="sdd.automation" name="${nameAttr}" time="0.01">`);
      lines.push(`    <failure message="${msg}">${msg}</failure>`);
      lines.push(`  </testcase>`);
    }
  }
  lines.push("</testsuite>");
  return `${lines.join("\n")}\n`;
}

export interface RunPhase6Options {
  router?: RoleModelRouter;
}

export interface RunPhase6Result {
  completed: boolean;
  waitingForHuman: boolean;
  cyclesUsed: number;
  matrixPath?: string;
  failureReason?: string;
}

export async function runPhase6QaAutomation(
  rootDir: string,
  options: RunPhase6Options = {}
): Promise<RunPhase6Result> {
  const config = loadConfig(rootDir);
  const state = loadState(rootDir);

  if (state.phases[5].status !== "COMPLETED") {
    throw new Error(
      "Cannot run Phase 6 (QA Automation) before Phase 5 (Senior Dev) is COMPLETED."
    );
  }
  const freeze = verifyFreezeIntegrity(rootDir);
  if (!freeze.frozen || !freeze.ok) {
    throw new Error(`Cannot run Phase 6: requirement freeze check failed (${freeze.detail})`);
  }

  transitionPhase(rootDir, 6, "IN_PROGRESS", { actor: "qa_automation" });

  const tasksDoc = JSON.parse(readFileSync(getTasksPath(rootDir), "utf8")) as TasksArtifact;
  const tcPath = join(rootDir, "quality", "test-cases.json");
  const tcDoc = JSON.parse(readFileSync(tcPath, "utf8")) as {
    schema_version: string;
    test_cases: (QualityTestCase & { automation_ref?: string })[];
  };

  const exclusions = loadCoverageExclusions(rootDir);
  const excludedSet = new Set(exclusions.exclusions.map((e) => e.file));

  const ledger = new BudgetLedger(rootDir, config.budget);
  const router =
    options.router ??
    new RoleModelRouter(rootDir, config, ledger, { mockHandler: defaultRoleMockHandler });

  const maxCycles = config.limits.maxQaCycles;
  let previousFailure = "";

  for (let cycle = 1; cycle <= maxCycles; cycle++) {
    const systemPrompt =
      config.language === "vi"
        ? "Bạn là QA Automation Engineer (Phase 6). Hãy tạo kiểm thử tự động cho từng TC/REQ, đảm bảo không vi phạm anti-gaming và vượt qua toàn bộ ngưỡng quality-gates."
        : "You are the Phase 6 QA Automation Engineer. Implement automated tests mapped to canonical [REQ-xxx][TC-xxx] IDs with zero anti-gaming violations and full quality-gate compliance.";

    const userPrompt = [
      `[LANG=${config.language}]`,
      `CYCLE: ${cycle}/${maxCycles}`,
      ...(previousFailure ? [`PREVIOUS_FAILURE:\n${previousFailure}`] : []),
      `TASKS:\n${JSON.stringify(tasksDoc.tasks)}`,
      `TEST_CASES:\n${JSON.stringify(tcDoc.test_cases)}`
    ].join("\n");

    const llmRes = await router.invoke({
      phase: 6,
      role: "qa_automation",
      systemPrompt,
      userPrompt
    });

    const payload = JSON.parse(llmRes.content) as QaAutomationPayload;

    // 1. Anti-gaming AST check on every generated automation test file
    const lintErrors: string[] = [];
    let primaryRef = "tests/automation/suite.spec.ts";
    for (const fileSpec of payload.automationFiles) {
      const safeRel = assertSafeProjectRelativePath(fileSpec.path);
      assertNoSecrets(fileSpec.content, safeRel);
      primaryRef = safeRel;

      const violations = lintTestSource(safeRel, fileSpec.content, excludedSet);
      if (violations.length > 0) {
        lintErrors.push(...violations.map((v) => `${safeRel}:${v.line} ${v.message}`));
        continue;
      }

      const absTarget = join(rootDir, safeRel);
      mkdirSync(dirname(absTarget), { recursive: true });
      writeFileSync(absTarget, fileSpec.content, "utf8");
    }

    if (lintErrors.length > 0) {
      previousFailure = `Anti-gaming violations: ${lintErrors.join("; ")}`;
      appendAuditEntry(rootDir, {
        actor: "qa_automation",
        phase: 6,
        event: "qa_cycle.failed",
        summary: `Cycle ${cycle}/${maxCycles} failed: ${previousFailure}`
      });
      continue;
    }

    // 2. Update quality/test-cases.json automation_status & automation_ref (pure Quality-app-skill schema)
    const executedIds = new Set(payload.executions.map((e) => e.tcId));
    for (const tc of tcDoc.test_cases) {
      if (executedIds.has(tc.id)) {
        tc.automation_status = "automated";
        tc.automation_ref = primaryRef;
      }
    }
    const updatedTcRaw = `${JSON.stringify(tcDoc, null, 2)}\n`;
    assertNoSecrets(updatedTcRaw, "quality/test-cases.json");
    writeFileSync(tcPath, updatedTcRaw, "utf8");

    // 3. Emit JUnit XML results & run Quality-app-skill validate + matrix + gates
    const resultsDir = join(rootDir, "quality", "results");
    mkdirSync(resultsDir, { recursive: true });
    const junitPath = join(resultsDir, "junit.xml");
    writeFileSync(junitPath, renderJunitXml(payload.executions), "utf8");

    const valRes = runQualityValidate(rootDir, { allowOrphans: false });
    const matrixPath = join(rootDir, "quality", "traceability-matrix.html");
    runQualityMatrix(rootDir, { outPath: matrixPath });
    const gateRes = runQualityGates(rootDir);

    if (valRes.exitCode === 0 && gateRes.exitCode === 0) {
      appendAuditEntry(rootDir, {
        actor: "qa_automation",
        phase: 6,
        event: "qa_automation.completed",
        summary: `Phase 6 passed on cycle ${cycle}/${maxCycles} (${payload.executions.length} automated TCs, matrix updated)`
      });
      transitionPhase(rootDir, 6, "COMPLETED", { actor: "qa_automation" });
      return {
        completed: true,
        waitingForHuman: false,
        cyclesUsed: cycle,
        matrixPath
      };
    }

    previousFailure = `Quality gates failed (validate=${valRes.exitCode}, gates=${gateRes.exitCode}): ${gateRes.stdout}`;
    appendAuditEntry(rootDir, {
      actor: "qa_automation",
      phase: 6,
      event: "qa_cycle.failed",
      summary: `Cycle ${cycle}/${maxCycles} failed: ${previousFailure}`
    });
  }

  const escalation = `Max QA cycles (${maxCycles}) exhausted; last error: ${previousFailure}`;
  transitionPhase(rootDir, 6, "WAITING_FOR_HUMAN", {
    actor: "qa_automation",
    escalationReason: escalation
  });

  return {
    completed: false,
    waitingForHuman: true,
    cyclesUsed: maxCycles,
    failureReason: escalation
  };
}
