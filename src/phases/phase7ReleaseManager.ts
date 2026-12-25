import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  NEXTJS_PRISMA_NEON_AZURE_ADAPTER,
  type StackAdapter
} from "../adapters/referenceAdapter.js";
import type { TasksArtifact } from "../ast/dagValidator.js";
import { loadConfig } from "../config.js";
import { BudgetLedger } from "../providers/budgetLedger.js";
import { defaultRoleMockHandler } from "../providers/mockFixtures.js";
import { RoleModelRouter } from "../providers/roleRouter.js";
import { assertNoSecrets, checkDestructiveCommand } from "../security/guardrails.js";
import { appendAuditEntry } from "../state/auditLog.js";
import { approveHumanGate, loadState, transitionPhase } from "../state/stateStore.js";
import type { PrStrategy } from "../types.js";
import { assertValidSpecArtifact } from "../validation/artifactValidator.js";
import { verifyFreezeIntegrity } from "./changeControl.js";
import { getTasksPath } from "./phase3ArchitectDba.js";
import { assertSafeProjectRelativePath } from "./phase5SeniorDev.js";

export interface PullRequestRecord {
  branch: string;
  title: string;
  url?: string;
  status: "open" | "ci_green" | "merged" | "blocked";
}

export interface ReleaseReportArtifact {
  schemaVersion: "1.0";
  prStrategy: PrStrategy;
  pullRequests: PullRequestRecord[];
  ciFixAttempts: number;
  stagingUrl: string;
  e2ePassed: boolean;
  readyForProd: boolean;
}

export interface CiCheckOutcome {
  passed: boolean;
  failureLog?: string;
}

export interface ReleaseFixAction {
  files?: { path: string; content: string }[];
  commands?: string[];
}

export function getReleaseReportPath(rootDir: string): string {
  return join(rootDir, ".spec", "release-report.json");
}

export function planPullRequests(
  project: string,
  prStrategy: PrStrategy,
  tasksDoc: TasksArtifact
): PullRequestRecord[] {
  if (prStrategy === "per-task") {
    return tasksDoc.tasks.map((task) => ({
      branch: `feat/${task.id.toLowerCase()}`,
      title: `${task.id}: ${task.title}`,
      url: `https://github.example.invalid/pulls/${task.id.toLowerCase()}`,
      status: "open"
    }));
  }
  return [
    {
      branch: "feat/milestone-release",
      title: `Release: ${project} (${tasksDoc.tasks.length} atomic task commits)`,
      url: "https://github.example.invalid/pulls/milestone-1",
      status: "open"
    }
  ];
}

export interface RunPhase7Options {
  router?: RoleModelRouter;
  adapter?: StackAdapter;
  stagingUrl?: string;
  ciRunner?: (attempt: number) => CiCheckOutcome | Promise<CiCheckOutcome>;
}

export interface RunPhase7Result {
  completed: boolean;
  waitingForGateC: boolean;
  waitingForHuman: boolean;
  scaffoldedFiles: string[];
  report: ReleaseReportArtifact;
}

export async function runPhase7ReleaseManager(
  rootDir: string,
  options: RunPhase7Options = {}
): Promise<RunPhase7Result> {
  const config = loadConfig(rootDir);
  const state = loadState(rootDir);

  if (state.phases[6].status !== "COMPLETED") {
    throw new Error(
      "Cannot run Phase 7 (Release Manager) before Phase 6 (QA Automation) is COMPLETED."
    );
  }
  const freeze = verifyFreezeIntegrity(rootDir);
  if (!freeze.frozen || !freeze.ok) {
    throw new Error(`Cannot run Phase 7: requirement freeze check failed (${freeze.detail})`);
  }

  transitionPhase(rootDir, 7, "IN_PROGRESS", { actor: "release_manager" });

  const adapter = options.adapter ?? NEXTJS_PRISMA_NEON_AZURE_ADAPTER;
  const scaffoldedFiles = adapter.scaffold(rootDir);

  const tasksDoc = JSON.parse(readFileSync(getTasksPath(rootDir), "utf8")) as TasksArtifact;
  const prs = planPullRequests(config.project, config.prStrategy, tasksDoc);
  const stagingUrl = options.stagingUrl ?? "https://staging-template.azurecontainerapps.invalid";

  const ciRunner = options.ciRunner ?? (() => ({ passed: true }));
  const maxFixes = Math.min(config.limits.maxCiFixes, 3);
  const ledger = new BudgetLedger(rootDir, config.budget);
  const router =
    options.router ??
    new RoleModelRouter(rootDir, config, ledger, { mockHandler: defaultRoleMockHandler });

  let ciGreen = false;
  let ciFixAttempts = 0;
  let lastCiError = "";

  for (let attempt = 0; attempt <= maxFixes; attempt++) {
    const ciRes = await ciRunner(attempt);
    if (ciRes.passed) {
      ciGreen = true;
      break;
    }

    lastCiError = ciRes.failureLog ?? "CI check failed";
    if (attempt === maxFixes) {
      break;
    }

    ciFixAttempts += 1;
    const systemPrompt =
      config.language === "vi"
        ? "Bạn là Release Manager (Phase 7). Hãy chẩn đoán lỗi CI và đề xuất bản sửa nhỏ gọn, an toàn, không dùng lệnh phá hủy."
        : "You are the Phase 7 Release Manager. Diagnose the CI failure and propose a minimal, safe auto-fix without destructive commands.";

    const userPrompt = [
      `[LANG=${config.language}]`,
      `CI_ATTEMPT: ${ciFixAttempts}/${maxFixes}`,
      `FAILURE_LOG:\n${lastCiError}`
    ].join("\n");

    const llmRes = await router.invoke({
      phase: 7,
      role: "release_manager",
      systemPrompt,
      userPrompt
    });

    const fix = JSON.parse(llmRes.content) as ReleaseFixAction;
    for (const cmd of fix.commands ?? []) {
      const cmdGuard = checkDestructiveCommand(cmd);
      if (!cmdGuard.allowed) {
        transitionPhase(rootDir, 7, "FAILED", {
          actor: "release_manager",
          escalationReason: `Blocked destructive CI auto-fix command: ${cmdGuard.violations.join(", ")}`
        });
        throw new Error(`Blocked destructive CI auto-fix command: ${cmdGuard.violations.join(", ")}`);
      }
    }

    for (const f of fix.files ?? []) {
      const safeRel = assertSafeProjectRelativePath(f.path);
      assertNoSecrets(f.content, safeRel);
      const abs = join(rootDir, safeRel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, f.content, "utf8");
    }

    appendAuditEntry(rootDir, {
      actor: "release_manager",
      phase: 7,
      event: "ci.autofix_applied",
      summary: `Applied CI auto-fix attempt ${ciFixAttempts}/${maxFixes}`
    });
  }

  for (const pr of prs) {
    pr.status = ciGreen ? "ci_green" : "blocked";
  }

  const report: ReleaseReportArtifact = {
    schemaVersion: "1.0",
    prStrategy: config.prStrategy,
    pullRequests: prs,
    ciFixAttempts,
    stagingUrl,
    e2ePassed: false,
    readyForProd: false
  };

  assertValidSpecArtifact("release-report", report);
  const reportRaw = `${JSON.stringify(report, null, 2)}\n`;
  assertNoSecrets(reportRaw, ".spec/release-report.json");
  writeFileSync(getReleaseReportPath(rootDir), reportRaw, "utf8");

  if (!ciGreen) {
    const reason = `Bounded CI auto-fix cap (${maxFixes}) exhausted: ${lastCiError}`;
    transitionPhase(rootDir, 7, "WAITING_FOR_HUMAN", {
      actor: "release_manager",
      escalationReason: reason
    });
    return {
      completed: false,
      waitingForGateC: false,
      waitingForHuman: true,
      scaffoldedFiles,
      report
    };
  }

  appendAuditEntry(rootDir, {
    actor: "release_manager",
    phase: 7,
    event: "release.ci_green",
    summary: `Prepared ${prs.length} PR(s) (${config.prStrategy}, ciFixAttempts=${ciFixAttempts}); awaiting Gate (c) before merge`
  });

  transitionPhase(rootDir, 7, "WAITING_FOR_HUMAN", {
    actor: "release_manager",
    requiredGate: "c",
    escalationReason: "Awaiting Gate (c) human review before merging PR(s) to main"
  });

  return {
    completed: false,
    waitingForGateC: true,
    waitingForHuman: true,
    scaffoldedFiles,
    report
  };
}

export function approveMergeGateC(
  rootDir: string,
  options: { approvedBy?: string; note?: string } = {}
): ReleaseReportArtifact {
  const reportPath = getReleaseReportPath(rootDir);
  if (!existsSync(reportPath)) {
    throw new Error("Cannot approve Gate (c): missing .spec/release-report.json (run Phase 7 first).");
  }
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as ReleaseReportArtifact;
  assertValidSpecArtifact("release-report", report);
  if (report.pullRequests.some((pr) => pr.status === "blocked")) {
    throw new Error("Cannot approve Gate (c): one or more PRs have blocked CI status.");
  }
  for (const pr of report.pullRequests) {
    pr.status = "merged";
  }
  assertValidSpecArtifact("release-report", report);
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  const actor = options.approvedBy ?? "human-reviewer";
  approveHumanGate(rootDir, "c", actor, options.note ?? "PR merge to main approved");
  transitionPhase(rootDir, 7, "COMPLETED", { actor });
  return report;
}
