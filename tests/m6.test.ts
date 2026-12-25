import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BudgetLedger,
  NEXTJS_PRISMA_NEON_AZURE_ADAPTER,
  RoleModelRouter,
  approveDesignGateB,
  approveHumanGate,
  approveMergeGateC,
  approveProdGateD,
  defaultRoleMockHandler,
  freezeRequirements,
  getReleaseReportPath,
  getRequirementsPath,
  initWorkspace,
  loadConfig,
  loadState,
  planPullRequests,
  renderPrismaSchemaFromDbDesign,
  runCli,
  runPhase1Intake,
  runPhase2ProductOwner,
  runPhase3ArchitectDba,
  runPhase4QaReview,
  runPhase5SeniorDev,
  runPhase6QaAutomation,
  runPhase7ReleaseManager,
  runPhase8QaE2e,
  saveConfig,
  saveCoverageExclusions,
  transitionPhase
} from "../src/index.js";

describe("M6: Phases 7-8, GitHub Actions Neon/Azure OIDC Templates & Reference Adapter", () => {
  let workspaceDir: string;

  beforeEach(() => {
    workspaceDir = mkdtempSync(join(tmpdir(), "sdd-m6-test-"));
  });

  afterEach(() => {
    rmSync(workspaceDir, { recursive: true, force: true });
  });

  async function bootstrapThroughPhase6(
    dir: string,
    lang: "en" | "vi" = "en",
    prStrategy: "per-milestone" | "per-task" = "per-milestone"
  ) {
    initWorkspace(dir, { project: "Team Bookmark Vault", language: lang, prStrategy });
    saveCoverageExclusions(dir, {
      schemaVersion: "1.0",
      exclusions: [
        {
          file: "src/generated/prisma.ts",
          category: "generated",
          reason: "Prisma client stub",
          approvedBy: "qa-lead"
        }
      ]
    });
    await runPhase1Intake(dir, {
      idea:
        lang === "vi"
          ? "Ứng dụng quản lý bookmark cho thành viên nhóm có đăng nhập và phân quyền RBAC để lưu URL HTTPS."
          : "Build a shared team bookmark vault where authenticated members with RBAC roles save and search HTTPS links by tag."
    });
    await runPhase2ProductOwner(dir);
    freezeRequirements(dir, { approvedBy: "po" });
    await runPhase3ArchitectDba(dir);
    await runPhase4QaReview(dir);
    approveDesignGateB(dir, { approvedBy: "qa-lead" });
    await runPhase5SeniorDev(dir);
    await runPhase6QaAutomation(dir);
  }

  describe("Reference Adapter & Prisma/Neon/Azure/Playwright Template Generation", () => {
    it("scaffolds Neon branch-per-PR, Azure OIDC deploy, Gates c/d governance, Prisma schema, Dockerfile, and Playwright config with zero secrets", () => {
      // Fallback Prisma schema when no db-design.json exists yet
      expect(renderPrismaSchemaFromDbDesign()).toContain("model HealthCheck");
      expect(
        renderPrismaSchemaFromDbDesign({
          schemaVersion: "1.0",
          dialect: "postgresql",
          tables: [],
          migrations: []
        })
      ).toContain("model HealthCheck");

      // Map int, bool, array, nullable, and non-nullable SQL columns
      const customPrisma = renderPrismaSchemaFromDbDesign({
        schemaVersion: "1.0",
        dialect: "postgresql",
        tables: [
          {
            name: "audit_events",
            primaryKey: "id",
            columns: [
              { name: "id", type: "uuid", nullable: false },
              { name: "attempt_count", type: "integer", nullable: false },
              { name: "is_active", type: "boolean", nullable: true },
              { name: "labels", type: "text[]", nullable: true }
            ],
            indexes: [],
            reqIds: ["REQ-001"]
          }
        ],
        migrations: []
      });
      expect(customPrisma).toContain("model AuditEvents");
      expect(customPrisma).toContain("attempt_count Int");
      expect(customPrisma).toContain("is_active Boolean?");
      expect(customPrisma).toContain("labels String[]");

      // Scaffold before db-design.json exists
      const written = NEXTJS_PRISMA_NEON_AZURE_ADAPTER.scaffold(workspaceDir);
      expect(written).toHaveLength(6);
      const neonYml = readFileSync(
        join(workspaceDir, ".github/workflows/sdd-pr-ci-neon.yml"),
        "utf8"
      );
      expect(neonYml).toContain("neondatabase/create-branch-action");
      const azureYml = readFileSync(
        join(workspaceDir, ".github/workflows/sdd-deploy-azure-oidc.yml"),
        "utf8"
      );
      expect(azureYml).toContain("id-token: write");
      expect(azureYml).toContain("azure/login@v2");
      expect(azureYml).toContain("environment:\n      name: production");
      const gov = readFileSync(join(workspaceDir, ".spec/github-governance.json"), "utf8");
      expect(gov).toContain('"gate": "c"');
      expect(gov).toContain('"gate": "d"');
    });
  });

  describe("Phase 7 Release Manager, PR Strategies & Bounded CI Auto-Fix", () => {
    it("enforces preconditions, plans per-task & per-milestone PRs, bounds CI auto-fixes to <=3, and blocks destructive commands", async () => {
      initWorkspace(workspaceDir, { project: "P7Guard" });
      await expect(runPhase7ReleaseManager(workspaceDir)).rejects.toThrow(/before Phase 6/);
      expect(() => approveMergeGateC(workspaceDir)).toThrow(/missing \.spec\/release-report\.json/);
      expect(() => approveProdGateD(workspaceDir)).toThrow(/missing \.spec\/release-report\.json/);

      transitionPhase(workspaceDir, 6, "COMPLETED");
      await expect(runPhase7ReleaseManager(workspaceDir)).rejects.toThrow(
        /requirement freeze check failed/
      );

      // Test per-task PR planning + bounded CI auto-fix succeeding on retry, failing after max 3, and destructive command block
      const taskWs = mkdtempSync(join(tmpdir(), "sdd-m6-pertask-"));
      try {
        await bootstrapThroughPhase6(taskWs, "vi", "per-task");
        const cfg = loadConfig(taskWs);

        // Destructive CI auto-fix command is blocked immediately
        const badCmdRouter = new RoleModelRouter(
          taskWs,
          cfg,
          new BudgetLedger(taskWs, cfg.budget),
          {
            mockHandler: () =>
              JSON.stringify({ commands: ["git push origin main --force"] })
          }
        );
        await expect(
          runPhase7ReleaseManager(taskWs, {
            router: badCmdRouter,
            ciRunner: () => ({ passed: false, failureLog: "lint fail" })
          })
        ).rejects.toThrow(/Blocked destructive CI auto-fix command/);

        // Minimal empty fix payload (no files / no commands) + exhaustion of max 3 CI fixes -> WAITING_FOR_HUMAN & blocked PRs
        const emptyFixRouter = new RoleModelRouter(
          taskWs,
          cfg,
          new BudgetLedger(taskWs, cfg.budget),
          { mockHandler: () => JSON.stringify({}) }
        );
        const exhausted = await runPhase7ReleaseManager(taskWs, {
          router: emptyFixRouter,
          ciRunner: () => ({ passed: false })
        });
        expect(exhausted.waitingForGateC).toBe(false);
        expect(exhausted.waitingForHuman).toBe(true);
        expect(exhausted.report.ciFixAttempts).toBe(3);
        expect(exhausted.report.pullRequests).toHaveLength(3);
        expect(exhausted.report.pullRequests[0]?.status).toBe("blocked");
        expect(() => approveMergeGateC(taskWs)).toThrow(/blocked CI status/);

        // CI fails once, Release Manager auto-fixes on attempt 1, CI passes -> waitingForGateC!
        let runs = 0;
        const recovered = await runPhase7ReleaseManager(taskWs, {
          ciRunner: () => {
            runs += 1;
            return runs === 1 ? { passed: false, failureLog: "missing note" } : { passed: true };
          }
        });
        expect(recovered.waitingForGateC).toBe(true);
        expect(recovered.report.ciFixAttempts).toBe(1);
        expect(existsSync(join(taskWs, "src/ciFixNote.ts"))).toBe(true);
        expect(
          planPullRequests("Demo", "per-milestone", { schemaVersion: "1.0", tasks: [] })
        ).toHaveLength(1);
      } finally {
        rmSync(taskWs, { recursive: true, force: true });
      }
    });
  });

  describe("Phase 8 Deployed QA E2E, Bounded Staging Defect Cycles & Gate (d)", () => {
    it("enforces Gate (c) precondition, bounds staging defect retries to <=2, and completes all 8 phases through Gate (d)", async () => {
      await bootstrapThroughPhase6(workspaceDir, "en", "per-milestone");

      // Phase 8 blocked before Gate (c) & Phase 7 completion
      await expect(runPhase8QaE2e(workspaceDir)).rejects.toThrow(/before Gate \(c\)/);

      let enCiRuns = 0;
      await runPhase7ReleaseManager(workspaceDir, {
        ciRunner: () => {
          enCiRuns += 1;
          return enCiRuns === 1 ? { passed: false, failureLog: "en retry" } : { passed: true };
        }
      });
      // Gate (d) cannot be approved before Phase 8 passes
      expect(() => approveProdGateD(workspaceDir)).toThrow(/staging E2E has not passed/);

      approveMergeGateC(workspaceDir, { approvedBy: "release-lead" });
      expect(loadState(workspaceDir).phases[7].status).toBe("COMPLETED");

      // Freeze drift guard on Phase 8
      const origReq = readFileSync(getRequirementsPath(workspaceDir), "utf8");
      writeFileSync(getRequirementsPath(workspaceDir), `${origReq}\n`);
      await expect(runPhase8QaE2e(workspaceDir)).rejects.toThrow(
        /requirement freeze check failed/
      );
      writeFileSync(getRequirementsPath(workspaceDir), origReq);

      // Cover mockFixtures fallback when no TC IDs appear in qa_e2e prompt
      expect(
        defaultRoleMockHandler({
          role: "qa_e2e",
          model: "m",
          systemPrompt: "sys",
          userPrompt: "no-tcs"
        })
      ).toContain("TC-001");

      // Staging defect exhaustion (2 cycles: cycle 1 anti-gaming lint failure, cycle 2 staging health failure)
      const cfg = loadConfig(workspaceDir);
      let e2eCall = 0;
      const flakyE2eRouter = new RoleModelRouter(
        workspaceDir,
        cfg,
        new BudgetLedger(workspaceDir, cfg.budget),
        {
          mockHandler: (req) => {
            e2eCall += 1;
            if (e2eCall === 1) {
              return JSON.stringify({
                e2eFiles: [
                  {
                    path: "tests/e2e/bad.spec.ts",
                    content: 'it("empty", () => { const a = 1; });'
                  }
                ],
                executions: []
              });
            }
            return defaultRoleMockHandler(req);
          }
        }
      );

      const failedStaging = await runPhase8QaE2e(workspaceDir, {
        router: flakyE2eRouter,
        stagingVerifier: () => ({ passed: false })
      });
      expect(failedStaging.e2ePassed).toBe(false);
      expect(failedStaging.cyclesUsed).toBe(2);
      expect(loadState(workspaceDir).runStatus).toBe("WAITING_FOR_HUMAN");

      // Also cover quality-gate failure inside Phase 8 when an E2E execution reports passed: false
      const failingExecRouter = new RoleModelRouter(
        workspaceDir,
        cfg,
        new BudgetLedger(workspaceDir, cfg.budget),
        {
          mockHandler: () =>
            JSON.stringify({
              e2eFiles: [
                {
                  path: "tests/e2e/fail.spec.ts",
                  content: 'it("checks status", () => { expect(status).toBe(200); });'
                }
              ],
              executions: [
                {
                  tcId: "TC-001",
                  reqIds: ["REQ-001"],
                  title: "Staging check",
                  passed: false,
                  failureMessage: "HTTP 503"
                }
              ]
            })
        }
      );
      cfg.limits.maxStagingDefectCycles = 1;
      saveConfig(workspaceDir, cfg);
      const gateFailedE2e = await runPhase8QaE2e(workspaceDir, {
        router: failingExecRouter,
        stagingVerifier: () => ({ passed: true })
      });
      expect(gateFailedE2e.e2ePassed).toBe(false);
      expect(gateFailedE2e.failureReason).toContain("Quality gates failed");

      // Remove failing e2e-junit.xml and run clean Phase 8 in Vietnamese prompt mode -> passes & awaits Gate (d)!
      rmSync(join(workspaceDir, "quality", "results", "e2e-junit.xml"), { force: true });
      cfg.language = "vi";
      cfg.limits.maxStagingDefectCycles = 2;
      saveConfig(workspaceDir, cfg);

      let sChecks = 0;
      const passedE2e = await runPhase8QaE2e(workspaceDir, {
        stagingVerifier: () => {
          sChecks += 1;
          return sChecks === 1
            ? { passed: false, defectSummary: "Cold start warmup 502" }
            : { passed: true };
        }
      });
      expect(passedE2e.e2ePassed).toBe(true);
      expect(passedE2e.waitingForGateD).toBe(true);
      expect(passedE2e.cyclesUsed).toBe(2);

      // Approve Gate (d) -> all 8 phases COMPLETED and overall runStatus === COMPLETED!
      approveProdGateD(workspaceDir);
      expect(loadState(workspaceDir).gates.d.approved).toBe(true);
      expect(loadState(workspaceDir).runStatus).toBe("COMPLETED");
      expect(existsSync(getReleaseReportPath(workspaceDir))).toBe(true);
    });

    it("exercises CLI commands for release, gate approve c, e2e, and gate approve d (both pass and fail paths)", async () => {
      await bootstrapThroughPhase6(workspaceDir, "en", "per-milestone");
      const out: string[] = [];
      const err: string[] = [];
      const io = {
        stdout: (m: string) => out.push(m),
        stderr: (m: string) => err.push(m),
        cwd: workspaceDir
      };

      expect(
        await runCli(["release", "--staging-url", "https://staging.example.invalid"], io)
      ).toBe(0);
      expect(out.at(-1)).toContain("awaiting Gate (c)");

      expect(await runCli(["gate", "approve", "c", "--by", "luat", "--note", "Merge OK"], io)).toBe(
        0
      );
      expect(await runCli(["gate", "approve", "c"], io)).toBe(0);

      expect(await runCli(["e2e"], io)).toBe(0);
      expect(out.at(-1)).toContain("awaiting Gate (d)");

      expect(await runCli(["gate", "approve", "d", "--by", "luat", "--note", "Ship v1"], io)).toBe(
        0
      );
      expect(await runCli(["gate", "approve", "d"], io)).toBe(0);
      expect(loadState(workspaceDir).runStatus).toBe("COMPLETED");

      // Also cover CLI non-zero exit branches when release or e2e ends in WAITING_FOR_HUMAN without gate readiness
      const p7Mod = await import("../src/phases/phase7ReleaseManager.js");
      const p8Mod = await import("../src/phases/phase8QaE2e.js");
      const { vi } = await import("vitest");

      vi.spyOn(p7Mod, "runPhase7ReleaseManager").mockResolvedValueOnce({
        completed: false,
        waitingForGateC: false,
        waitingForHuman: true,
        scaffoldedFiles: [],
        report: {
          schemaVersion: "1.0",
          prStrategy: "per-milestone",
          pullRequests: [],
          ciFixAttempts: 3,
          stagingUrl: "https://staging.example.invalid",
          e2ePassed: false,
          readyForProd: false
        }
      });
      expect(await runCli(["release"], io)).toBe(1);

      vi.spyOn(p8Mod, "runPhase8QaE2e").mockResolvedValueOnce({
        e2ePassed: false,
        waitingForGateD: false,
        waitingForHuman: true,
        cyclesUsed: 2,
        failureReason: "503 timeout",
        report: {
          schemaVersion: "1.0",
          prStrategy: "per-milestone",
          pullRequests: [],
          ciFixAttempts: 0,
          stagingUrl: "https://staging.example.invalid",
          e2ePassed: false,
          readyForProd: false
        }
      });
      expect(await runCli(["e2e"], io)).toBe(1);
      vi.restoreAllMocks();
    });
  });
});
