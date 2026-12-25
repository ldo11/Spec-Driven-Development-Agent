import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadConfig } from "../config.js";
import { BudgetLedger } from "../providers/budgetLedger.js";
import { defaultRoleMockHandler } from "../providers/mockFixtures.js";
import { RoleModelRouter } from "../providers/roleRouter.js";
import { runQualityGates, runQualityMatrix, runQualityValidate } from "../quality/qualityBridge.js";
import { assertNoSecrets } from "../security/guardrails.js";
import { appendAuditEntry } from "../state/auditLog.js";
import { approveHumanGate, loadState, transitionPhase } from "../state/stateStore.js";
import { assertValidSpecArtifact } from "../validation/artifactValidator.js";
import { loadCoverageExclusions } from "../verification/diffCoverage.js";
import { lintTestSource } from "../verification/testLinter.js";
import { verifyFreezeIntegrity } from "./changeControl.js";
import { assertSafeProjectRelativePath } from "./phase5SeniorDev.js";
import { type JunitCaseExecution, renderJunitXml } from "./phase6QaAutomation.js";
import { type ReleaseReportArtifact, getReleaseReportPath } from "./phase7ReleaseManager.js";

export interface StagingE2ePayload {
  e2eFiles: { path: string; content: string }[];
  executions: JunitCaseExecution[];
}

export interface StagingHealthResult {
  passed: boolean;
  defectSummary?: string;
}

export interface RunPhase8Options {
  router?: RoleModelRouter;
  stagingVerifier?: (
    stagingUrl: string,
    cycle: number
  ) => StagingHealthResult | Promise<StagingHealthResult>;
}

export interface RunPhase8Result {
  e2ePassed: boolean;
  waitingForGateD: boolean;
  waitingForHuman: boolean;
  cyclesUsed: number;
  report: ReleaseReportArtifact;
  failureReason?: string;
}

export async function runPhase8QaE2e(
  rootDir: string,
  options: RunPhase8Options = {}
): Promise<RunPhase8Result> {
  const config = loadConfig(rootDir);
  const state = loadState(rootDir);

  if (!state.gates.c.approved || state.phases[7].status !== "COMPLETED") {
    throw new Error(
      "Cannot run Phase 8 (QA Deployed E2E) before Gate (c) merge approval and Phase 7 completion."
    );
  }
  const freeze = verifyFreezeIntegrity(rootDir);
  if (!freeze.frozen || !freeze.ok) {
    throw new Error(`Cannot run Phase 8: requirement freeze check failed (${freeze.detail})`);
  }

  transitionPhase(rootDir, 8, "IN_PROGRESS", { actor: "qa_e2e" });

  const reportPath = getReleaseReportPath(rootDir);
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as ReleaseReportArtifact;
  assertValidSpecArtifact("release-report", report);

  const tcPath = join(rootDir, "quality", "test-cases.json");
  const tcRaw = readFileSync(tcPath, "utf8");
  const excludedSet = new Set(loadCoverageExclusions(rootDir).exclusions.map((e) => e.file));

  const ledger = new BudgetLedger(rootDir, config.budget);
  const router =
    options.router ??
    new RoleModelRouter(rootDir, config, ledger, { mockHandler: defaultRoleMockHandler });

  const stagingVerifier = options.stagingVerifier ?? (() => ({ passed: true }));
  const maxCycles = config.limits.maxStagingDefectCycles;
  let lastDefect = "";

  for (let cycle = 1; cycle <= maxCycles; cycle++) {
    const systemPrompt =
      config.language === "vi"
        ? "Bạn là QA E2E Engineer (Phase 8). Hãy tạo và chạy kiểm thử Playwright E2E trên môi trường staging đã triển khai, đảm bảo tuân thủ anti-gaming và mọi cổng chất lượng."
        : "You are the Phase 8 Deployed QA E2E Engineer. Generate and verify Playwright E2E tests against the deployed staging environment with zero anti-gaming violations.";

    const userPrompt = [
      `[LANG=${config.language}]`,
      `STAGING_URL: ${report.stagingUrl}`,
      `CYCLE: ${cycle}/${maxCycles}`,
      ...(lastDefect ? [`PREVIOUS_STAGING_DEFECT:\n${lastDefect}`] : []),
      `TEST_CASES:\n${tcRaw}`
    ].join("\n");

    const llmRes = await router.invoke({
      phase: 8,
      role: "qa_e2e",
      systemPrompt,
      userPrompt
    });

    const payload = JSON.parse(llmRes.content) as StagingE2ePayload;
    const lintIssues: string[] = [];

    for (const f of payload.e2eFiles) {
      const safeRel = assertSafeProjectRelativePath(f.path);
      assertNoSecrets(f.content, safeRel);
      const violations = lintTestSource(safeRel, f.content, excludedSet);
      if (violations.length > 0) {
        lintIssues.push(...violations.map((v) => `${safeRel}:${v.line} ${v.message}`));
        continue;
      }
      const abs = join(rootDir, safeRel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, f.content, "utf8");
    }

    if (lintIssues.length > 0) {
      lastDefect = `E2E anti-gaming violations: ${lintIssues.join("; ")}`;
      continue;
    }

    const stagingHealth = await stagingVerifier(report.stagingUrl, cycle);
    if (!stagingHealth.passed) {
      lastDefect = stagingHealth.defectSummary ?? "Staging endpoint verification failed";
      appendAuditEntry(rootDir, {
        actor: "qa_e2e",
        phase: 8,
        event: "staging_e2e.defect",
        summary: `Staging cycle ${cycle}/${maxCycles} failed: ${lastDefect}`
      });
      continue;
    }

    const resultsDir = join(rootDir, "quality", "results");
    mkdirSync(resultsDir, { recursive: true });
    writeFileSync(
      join(resultsDir, "e2e-junit.xml"),
      renderJunitXml(payload.executions),
      "utf8"
    );

    const valRes = runQualityValidate(rootDir, { allowOrphans: false });
    runQualityMatrix(rootDir);
    const gateRes = runQualityGates(rootDir);

    if (valRes.exitCode === 0 && gateRes.exitCode === 0) {
      report.e2ePassed = true;
      report.readyForProd = true;
      assertValidSpecArtifact("release-report", report);
      writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

      appendAuditEntry(rootDir, {
        actor: "qa_e2e",
        phase: 8,
        event: "staging_e2e.passed",
        summary: `Staging E2E passed against ${report.stagingUrl} on cycle ${cycle}/${maxCycles}; awaiting Gate (d) for production`
      });

      transitionPhase(rootDir, 8, "WAITING_FOR_HUMAN", {
        actor: "qa_e2e",
        requiredGate: "d",
        escalationReason:
          "Awaiting Gate (d) GitHub Environment Required Reviewer approval before production deploy"
      });

      return {
        e2ePassed: true,
        waitingForGateD: true,
        waitingForHuman: true,
        cyclesUsed: cycle,
        report
      };
    }

    lastDefect = `Quality gates failed on E2E results: ${gateRes.stdout}`;
  }

  report.e2ePassed = false;
  report.readyForProd = false;
  assertValidSpecArtifact("release-report", report);
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  const reason = `Max staging defect cycles (${maxCycles}) exhausted: ${lastDefect}`;
  transitionPhase(rootDir, 8, "WAITING_FOR_HUMAN", {
    actor: "qa_e2e",
    escalationReason: reason
  });

  return {
    e2ePassed: false,
    waitingForGateD: false,
    waitingForHuman: true,
    cyclesUsed: maxCycles,
    report,
    failureReason: reason
  };
}

export function approveProdGateD(
  rootDir: string,
  options: { approvedBy?: string; note?: string } = {}
): ReleaseReportArtifact {
  const reportPath = getReleaseReportPath(rootDir);
  if (!existsSync(reportPath)) {
    throw new Error("Cannot approve Gate (d): missing .spec/release-report.json.");
  }
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as ReleaseReportArtifact;
  assertValidSpecArtifact("release-report", report);
  if (!report.e2ePassed || !report.readyForProd) {
    throw new Error(
      "Cannot approve Gate (d): Phase 8 staging E2E has not passed or release is not ready for production."
    );
  }

  const actor = options.approvedBy ?? "human-reviewer";
  approveHumanGate(rootDir, "d", actor, options.note ?? "Production deployment approved");
  transitionPhase(rootDir, 8, "COMPLETED", { actor });
  return report;
}
