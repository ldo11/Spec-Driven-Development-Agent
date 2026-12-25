import { mkdirSync } from "node:fs";
import { freezeRequirements } from "../phases/changeControl.js";
import { runPhase1Intake } from "../phases/phase1Intake.js";
import { runPhase2ProductOwner } from "../phases/phase2Po.js";
import { runPhase3ArchitectDba } from "../phases/phase3ArchitectDba.js";
import { approveDesignGateB, runPhase4QaReview } from "../phases/phase4QaReview.js";
import { runPhase5SeniorDev } from "../phases/phase5SeniorDev.js";
import { runPhase6QaAutomation } from "../phases/phase6QaAutomation.js";
import {
  approveMergeGateC,
  runPhase7ReleaseManager
} from "../phases/phase7ReleaseManager.js";
import { approveProdGateD, runPhase8QaE2e } from "../phases/phase8QaE2e.js";
import { initWorkspace, loadState, runDoctor } from "../state/stateStore.js";
import type { PrStrategy, SpecState, SupportedLanguage } from "../types.js";

export interface DogfoodDemoOptions {
  language?: SupportedLanguage;
  prStrategy?: PrStrategy;
}

export interface DogfoodDemoResult {
  rootDir: string;
  project: string;
  language: SupportedLanguage;
  completedTasks: string[];
  requirementCount: number;
  testCaseCount: number;
  matrixPath: string;
  scaffoldedFiles: string[];
  doctorOk: boolean;
  finalState: SpecState;
}

const TEAM_BOOKMARK_VAULT_BRIEF: Record<SupportedLanguage, string> = {
  en: "Build Team Bookmark Vault: an authenticated RBAC web service where team members and admins save, tag, and search shared HTTPS bookmarks with tenant isolation.",
  vi: "Xây dựng Team Bookmark Vault: dịch vụ quản lý bookmark chung cho thành viên nhóm và quản trị viên có đăng nhập xác thực, phân quyền RBAC và tìm kiếm liên kết HTTPS theo thẻ."
};

export async function runTeamBookmarkVaultDemo(
  targetDir: string,
  options: DogfoodDemoOptions = {}
): Promise<DogfoodDemoResult> {
  const language = options.language ?? "en";
  const prStrategy = options.prStrategy ?? "per-milestone";
  mkdirSync(targetDir, { recursive: true });

  const init = initWorkspace(targetDir, {
    project: "Team Bookmark Vault",
    language,
    prStrategy,
    defaultProvider: "mock"
  });

  // Phase 1: Intake & Clarification
  await runPhase1Intake(targetDir, {
    idea: TEAM_BOOKMARK_VAULT_BRIEF[language]
  });

  // Phase 2: Product Owner + Gate (a) Requirement Freeze
  const po = await runPhase2ProductOwner(targetDir);
  freezeRequirements(targetDir, {
    approvedBy: "demo-product-owner",
    note: "Team Bookmark Vault v1 requirements frozen"
  });

  // Phase 3: Architect & DBA + Phase 4: Senior QA Review + Gate (b)
  await runPhase3ArchitectDba(targetDir);
  const qaRev = await runPhase4QaReview(targetDir);
  approveDesignGateB(targetDir, {
    approvedBy: "demo-qa-architect",
    note: "100% REQ->COMP->TASK->TC mapping verified"
  });

  // Phase 5: Senior Dev + Phase 6: QA Automation & Traceability Matrix
  const dev = await runPhase5SeniorDev(targetDir);
  const qaAuto = await runPhase6QaAutomation(targetDir);

  // Phase 7: Release Manager + Gate (c) + Phase 8: QA Deployed E2E + Gate (d)
  const rel = await runPhase7ReleaseManager(targetDir);
  approveMergeGateC(targetDir, {
    approvedBy: "demo-release-reviewer",
    note: "CI green, merge to main approved"
  });
  await runPhase8QaE2e(targetDir);
  approveProdGateD(targetDir, {
    approvedBy: "demo-prod-approver",
    note: "Staging E2E passed, production release approved"
  });

  const doctor = runDoctor(targetDir);
  const finalState = loadState(targetDir);

  return {
    rootDir: targetDir,
    project: init.config.project,
    language,
    completedTasks: dev.completedTasks,
    requirementCount: po.requirementCount,
    testCaseCount: qaRev.testCaseCount,
    matrixPath: qaAuto.matrixPath!,
    scaffoldedFiles: rel.scaffoldedFiles,
    doctorOk: doctor.ok,
    finalState
  };
}
