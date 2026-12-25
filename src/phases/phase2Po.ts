import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../config.js";
import { BudgetLedger } from "../providers/budgetLedger.js";
import { defaultRoleMockHandler } from "../providers/mockFixtures.js";
import { RoleModelRouter } from "../providers/roleRouter.js";
import { runQualityValidate } from "../quality/qualityBridge.js";
import { assertNoSecrets } from "../security/guardrails.js";
import { appendAuditEntry } from "../state/auditLog.js";
import { loadState, transitionPhase } from "../state/stateStore.js";
import { loadIntakeArtifact } from "./phase1Intake.js";

export interface RunPhase2Options {
  router?: RoleModelRouter;
}

export interface RunPhase2Result {
  requirementsPath: string;
  qualityGatesPath: string;
  requirementCount: number;
  waitingForGateA: boolean;
}

export async function runPhase2ProductOwner(
  rootDir: string,
  options: RunPhase2Options = {}
): Promise<RunPhase2Result> {
  const config = loadConfig(rootDir);
  const state = loadState(rootDir);
  if (state.phases[1].status !== "COMPLETED") {
    throw new Error("Cannot run Phase 2 (Product Owner) before Phase 1 (Intake) is COMPLETED.");
  }

  const intake = loadIntakeArtifact(rootDir);
  const unresolved = intake.ambiguities.filter((a) => !a.resolved);
  if (unresolved.length > 0) {
    throw new Error(
      `Cannot run Phase 2 with unresolved ambiguities: ${unresolved.map((u) => u.id).join(", ")}`
    );
  }

  transitionPhase(rootDir, 2, "IN_PROGRESS", { actor: "product_owner" });

  const ledger = new BudgetLedger(rootDir, config.budget);
  const router =
    options.router ??
    new RoleModelRouter(rootDir, config, ledger, { mockHandler: defaultRoleMockHandler });

  const systemPrompt =
    config.language === "vi"
      ? "Bạn là Product Owner (Phase 2) nói Tiếng Việt. Hãy chuyển hóa các ca sử dụng và xác nhận thành danh sách yêu cầu chuẩn hóa theo schema Quality-app-skill v1.1 (REQ-001...) và tự rà soát tính đầy đủ."
      : "You are the Phase 2 Product Owner. Transform approved intake use cases and confirmations into a pure Quality-app-skill v1.1 requirements catalog (REQ-001...) and quality-gates policy, self-reviewing for completeness.";

  const userPrompt = [
    `[LANG=${config.language}]`,
    `PROJECT_NAME: ${config.project}`,
    `INTAKE_JSON:`,
    JSON.stringify(intake)
  ].join("\n");

  const response = await router.invoke({
    phase: 2,
    role: "product_owner",
    systemPrompt,
    userPrompt
  });

  const payload = JSON.parse(response.content) as {
    requirements: {
      schema_version: string;
      project: string;
      requirements: { id: string }[];
    };
    qualityGates: Record<string, unknown>;
  };

  const qualityDir = join(rootDir, "quality");
  mkdirSync(qualityDir, { recursive: true });

  const requirementsPath = join(qualityDir, "requirements.json");
  const qualityGatesPath = join(qualityDir, "quality-gates.json");
  const testCasesPath = join(qualityDir, "test-cases.json");

  const reqJson = `${JSON.stringify(payload.requirements, null, 2)}\n`;
  const gatesJson = `${JSON.stringify(payload.qualityGates, null, 2)}\n`;
  assertNoSecrets(reqJson, "quality/requirements.json");
  assertNoSecrets(gatesJson, "quality/quality-gates.json");

  writeFileSync(requirementsPath, reqJson, "utf8");
  writeFileSync(qualityGatesPath, gatesJson, "utf8");
  if (!existsSync(testCasesPath)) {
    writeFileSync(
      testCasesPath,
      `${JSON.stringify({ schema_version: "1.1", test_cases: [] }, null, 2)}\n`,
      "utf8"
    );
  }

  const validation = runQualityValidate(rootDir, { allowOrphans: true });
  if (validation.exitCode !== 0) {
    transitionPhase(rootDir, 2, "FAILED", {
      actor: "product_owner",
      escalationReason: "Generated quality/*.json failed Quality-app-skill schema validation"
    });
    throw new Error(
      `Quality-app-skill validation failed for Phase 2 outputs: ${`${validation.stdout}\n${validation.stderr}`.trim()}`
    );
  }

  appendAuditEntry(rootDir, {
    actor: "product_owner",
    phase: 2,
    event: "requirements.generated",
    summary: `Generated ${payload.requirements.requirements.length} requirement(s) in quality/requirements.json`
  });

  transitionPhase(rootDir, 2, "WAITING_FOR_HUMAN", {
    actor: "product_owner",
    requiredGate: "a",
    escalationReason: "Awaiting Gate (a) approval to freeze requirements"
  });

  return {
    requirementsPath,
    qualityGatesPath,
    requirementCount: payload.requirements.requirements.length,
    waitingForGateA: true
  };
}
