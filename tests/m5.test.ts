import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BudgetLedger,
  RoleModelRouter,
  approveDesignGateB,
  approveHumanGate,
  assertSafeProjectRelativePath,
  defaultRoleMockHandler,
  freezeRequirements,
  getCodeGraphPath,
  getRequirementsPath,
  getTasksPath,
  initWorkspace,
  lintCoverageIgnoreComments,
  lintTestFile,
  lintTestSource,
  loadConfig,
  loadCoverageExclusions,
  loadState,
  renderJunitXml,
  runCli,
  runPhase1Intake,
  runPhase2ProductOwner,
  runPhase3ArchitectDba,
  runPhase4QaReview,
  runPhase5SeniorDev,
  runPhase6QaAutomation,
  saveConfig,
  saveCoverageExclusions,
  verifyDiffCoverage
} from "../src/index.js";

describe("M5: Phases 5-6, V8 Diff Coverage, Reviewed Exclusions & AST Anti-Gaming Test Linter", () => {
  let workspaceDir: string;

  beforeEach(() => {
    workspaceDir = mkdtempSync(join(tmpdir(), "sdd-m5-test-"));
  });

  afterEach(() => {
    rmSync(workspaceDir, { recursive: true, force: true });
  });

  describe("AST Anti-Gaming Test Linter", () => {
    it("catches .only/.skip/.todo, assertion-free tests, tautological assertions, and unreviewed coverage ignores", () => {
      const cleanTest = [
        'import assert from "node:assert/strict";',
        'describe("Bookmark suite", () => {',
        '  it("checks dynamic result with expect chain", () => {',
        "    const val = computeValue();",
        "    expect(val).not.toBe(0);",
        "  });",
        '  test("checks dynamic result with assert()", function() {',
        "    const ok = checkFlag();",
        "    assert(ok);",
        "    assert.equal(ok, expectedFlag);",
        "  });",
        "});"
      ].join("\n");

      const cleanPath = join(workspaceDir, "clean.test.ts");
      writeFileSync(cleanPath, cleanTest, "utf8");
      expect(lintTestFile(cleanPath, "clean.test.ts")).toEqual([]);
      expect(
        lintCoverageIgnoreComments(
          "src/generated.ts",
          "/* v8 ignore next */",
          new Set(["src/generated.ts"])
        )
      ).toEqual([]);

      const gamedTest = [
        "/* v8 ignore start */",
        'describe.skip("skipped suite", () => {',
        '  it.only("focused test", () => {',
        "    expect(1 + 1).toBe(2);",
        "  });",
        '  it("empty test without assertions", () => {',
        "    const x = 1 + 2;",
        "    console.log(x);",
        "  });",
        '  it("tautologies", () => {',
        "    (() => {})();",
        "    helperFn().chainedCall();",
        "    expect().toBe(1);",
        "    expect(compute()).toBe(1);",
        "    expect(1).toBe();",
        "    expect(true).toBeTruthy();",
        "    expect(false).toBeFalsy();",
        "    expect(42).toBe(42);",
        '    expect(`abc`).toEqual("abc");',
        "    expect(null).toStrictEqual(null);",
        "    expect(1).toBe(2);",
        "    assert.ok(true);",
        "    assert.equal(5, 5);",
        "    assert.strictEqual('a', 'b');",
        "  });",
        '  it("non-callback second arg", someReference);',
        "});"
      ].join("\n");

      const violations = lintTestSource("tests/gamed.test.ts", gamedTest);
      const rules = violations.map((v) => v.rule);
      expect(rules).toContain("coverage-ignore-comment");
      expect(rules).toContain("focused-or-skipped-test");
      expect(rules).toContain("assertion-free-test");
      expect(violations.filter((v) => v.rule === "tautological-assertion")).toHaveLength(7);
    });
  });

  describe("V8 / Istanbul Diff-Coverage Verifier & Reviewed Exclusions", () => {
    it("enforces 100% diff line+branch coverage, line-level diff filters, reviewed exclusions, and ignore comment blocks", () => {
      expect(loadCoverageExclusions(workspaceDir).exclusions).toEqual([]);

      saveCoverageExclusions(workspaceDir, {
        schemaVersion: "1.0",
        exclusions: [
          {
            file: "src/cliEntry.ts",
            category: "entrypoint",
            reason: "Thin Node CLI process wrapper",
            approvedBy: "senior-qa"
          }
        ]
      });
      expect(loadCoverageExclusions(workspaceDir).exclusions).toHaveLength(1);

      const srcDir = join(workspaceDir, "src");
      writeFileSync(join(workspaceDir, "a.ts"), "export const a = 1;\n", "utf8");
      writeFileSync(
        join(workspaceDir, "ignored.ts"),
        "/* c8 ignore next */\nexport const b = 2;\n",
        "utf8"
      );
      expect(srcDir).toContain("src");

      const fullCovMap = {
        [join(workspaceDir, "a.ts")]: {
          path: join(workspaceDir, "a.ts"),
          statementMap: {
            "0": { start: { line: 1, column: 0 }, end: { line: 1, column: 19 } },
            "1": { start: { line: 10, column: 0 }, end: { line: 10, column: 10 } }
          },
          s: { "0": 3, "1": 0 }, // line 10 uncovered, but outside diff line filter!
          branchMap: {
            "0": { loc: { start: { line: 1, column: 0 }, end: { line: 1, column: 19 } } },
            "1": { loc: { start: { line: 10, column: 0 }, end: { line: 10, column: 10 } } }
          },
          b: { "0": [2, 1], "1": [0, 0] }
        }
      };

      // Line-filtered diff where line 1 is 100% covered and cliEntry.ts is excluded -> PASS
      const passFiltered = verifyDiffCoverage({
        rootDir: workspaceDir,
        coverageMap: fullCovMap,
        changedFiles: {
          "a.ts": new Set([1]),
          "src/cliEntry.ts": new Set([1])
        }
      });
      expect(passFiltered.passed).toBe(true);
      expect(passFiltered.lineCoveragePct).toBe(100);
      expect(passFiltered.branchCoveragePct).toBe(100);

      // Empty changedFiles -> 100% / 100%
      const emptyRes = verifyDiffCoverage({
        rootDir: workspaceDir,
        coverageMap: {},
        changedFiles: []
      });
      expect(emptyRes.passed).toBe(true);

      // File-level diff hits uncovered line 10, uncovered branches, missing coverage file, relative key fallback, and c8 ignore violation
      const failRes = verifyDiffCoverage({
        rootDir: workspaceDir,
        coverageMap: {
          ...fullCovMap,
          "./ignored.ts": {
            path: "",
            statementMap: {},
            s: {},
            branchMap: {},
            b: {}
          },
          "./sparse.ts": {
            path: "./sparse.ts",
            statementMap: {
              "9": { start: { line: 2, column: 0 }, end: { line: 2, column: 5 } }
            },
            s: {},
            branchMap: {
              "9": { loc: { start: { line: 2, column: 0 }, end: { line: 2, column: 5 } } }
            },
            b: {}
          }
        },
        changedFiles: ["a.ts", "missing.ts", "ignored.ts", "sparse.ts"]
      });
      expect(failRes.passed).toBe(false);
      expect(failRes.uncoveredLines).toContain("a.ts:10");
      expect(failRes.uncoveredLines).toContain("missing.ts:1 (missing from coverage report)");
      expect(failRes.uncoveredLines).toContain("sparse.ts:2");
      expect(failRes.uncoveredBranches).toContain("a.ts:10#branch1[0]");
      expect(failRes.ignoreViolations).toHaveLength(1);
    });
  });

  describe("Phase 5 Senior Dev & Phase 6 QA Automation End-to-End", () => {
    async function bootstrapThroughGateB(dir: string, lang: "en" | "vi" = "en") {
      initWorkspace(dir, { project: "Team Bookmark Vault", language: lang });
      saveCoverageExclusions(dir, {
        schemaVersion: "1.0",
        exclusions: [
          {
            file: "src/generated/client.ts",
            category: "generated",
            reason: "Generated ORM client stub",
            approvedBy: "senior-qa"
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
    }

    it("guards unsafe paths, preconditions, anti-gaming, layer rules, diff coverage, and supports per-task git commits", async () => {
      expect(() => assertSafeProjectRelativePath("")).toThrow(/project-relative/);
      expect(() => assertSafeProjectRelativePath("/etc/passwd")).toThrow(/project-relative/);
      expect(() => assertSafeProjectRelativePath("../outside.ts")).toThrow(/path traversal/);
      expect(() => assertSafeProjectRelativePath(".spec/state.json")).toThrow(/protected directory/);
      expect(() => assertSafeProjectRelativePath("quality/requirements.json")).toThrow(
        /protected directory/
      );

      initWorkspace(workspaceDir, { project: "P5Guards" });
      await expect(runPhase5SeniorDev(workspaceDir)).rejects.toThrow(/before Gate \(b\)/);
      approveHumanGate(workspaceDir, "b");
      await expect(runPhase5SeniorDev(workspaceDir)).rejects.toThrow(/requirement freeze check/);

      await bootstrapThroughGateB(workspaceDir, "en");

      // Phase 6 fails before Phase 5 completes
      await expect(runPhase6QaAutomation(workspaceDir)).rejects.toThrow(/before Phase 5/);

      // Corrupt tasks DAG check in Phase 5
      const origTasks = readFileSync(getTasksPath(workspaceDir), "utf8");
      const cyclicTasks = JSON.parse(origTasks) as { tasks: { dependsOn: string[] }[] };
      cyclicTasks.tasks[0]!.dependsOn = ["TASK-003"];
      writeFileSync(getTasksPath(workspaceDir), JSON.stringify(cyclicTasks, null, 2));
      await expect(runPhase5SeniorDev(workspaceDir)).rejects.toThrow(/invalid tasks DAG/);
      writeFileSync(getTasksPath(workspaceDir), origTasks);

      const cfg = loadConfig(workspaceDir);

      // Failure case 1: 0 implementation files
      const zeroImplRouter = new RoleModelRouter(
        workspaceDir,
        cfg,
        new BudgetLedger(workspaceDir, cfg.budget),
        { mockHandler: () => JSON.stringify({ files: [] }) }
      );
      await expect(runPhase5SeniorDev(workspaceDir, { router: zeroImplRouter })).rejects.toThrow(
        /implementation file bounds/
      );
      writeFileSync(getTasksPath(workspaceDir), origTasks);

      // Failure case 2: missing unit test files
      const zeroTestRouter = new RoleModelRouter(
        workspaceDir,
        cfg,
        new BudgetLedger(workspaceDir, cfg.budget),
        {
          mockHandler: () =>
            JSON.stringify({
              files: [{ path: "src/domain/bookmark.ts", kind: "implementation", content: "// comment\nexport const x = 1;" }]
            })
        }
      );
      await expect(runPhase5SeniorDev(workspaceDir, { router: zeroTestRouter })).rejects.toThrow(
        /missing unit test files/
      );
      writeFileSync(getTasksPath(workspaceDir), origTasks);

      // Failure case 3: unreviewed coverage-ignore comment in implementation file
      const ignoreImplRouter = new RoleModelRouter(
        workspaceDir,
        cfg,
        new BudgetLedger(workspaceDir, cfg.budget),
        {
          mockHandler: () =>
            JSON.stringify({
              files: [
                {
                  path: "src/domain/bookmark.ts",
                  kind: "implementation",
                  content: "/* v8 ignore next */\nexport const x = 1;"
                },
                {
                  path: "tests/t.test.ts",
                  kind: "test",
                  content: 'it("ok", () => { expect(x).toBe(1); });'
                }
              ]
            })
        }
      );
      await expect(runPhase5SeniorDev(workspaceDir, { router: ignoreImplRouter })).rejects.toThrow(
        /Anti-gaming violation/
      );
      writeFileSync(getTasksPath(workspaceDir), origTasks);

      // Failure case 4: anti-gaming violation in unit test file (tautology)
      const gamedTestRouter = new RoleModelRouter(
        workspaceDir,
        cfg,
        new BudgetLedger(workspaceDir, cfg.budget),
        {
          mockHandler: () =>
            JSON.stringify({
              files: [
                {
                  path: "src/domain/bookmark.ts",
                  kind: "implementation",
                  content: "export const x = 1;"
                },
                {
                  path: "tests/t.test.ts",
                  kind: "test",
                  content: 'it("gamed", () => { expect(true).toBe(true); });'
                }
              ]
            })
        }
      );
      await expect(runPhase5SeniorDev(workspaceDir, { router: gamedTestRouter })).rejects.toThrow(
        /Anti-gaming test linter failed/
      );
      writeFileSync(getTasksPath(workspaceDir), origTasks);

      // Failure case 5: architectural layer rule violation caught by regenerated real TS AST code-graph
      const layerBreakRouter = new RoleModelRouter(
        workspaceDir,
        cfg,
        new BudgetLedger(workspaceDir, cfg.budget),
        {
          mockHandler: () =>
            JSON.stringify({
              files: [
                {
                  path: "src/api/rogue.ts",
                  kind: "implementation",
                  content: "export const apiSecret = 1;"
                },
                {
                  path: "src/domain/bookmark.ts",
                  kind: "implementation",
                  content: 'import { apiSecret } from "../api/rogue.js";\nexport const x = apiSecret;'
                },
                {
                  path: "tests/t.test.ts",
                  kind: "test",
                  content: 'it("ok", () => { expect(x).toBe(1); });'
                }
              ]
            })
        }
      );
      await expect(runPhase5SeniorDev(workspaceDir, { router: layerBreakRouter })).rejects.toThrow(
        /Layer rule violation/
      );
      rmSync(join(workspaceDir, "src"), { recursive: true, force: true });
      writeFileSync(getTasksPath(workspaceDir), origTasks);

      // Failure case 6: diff coverage below 100%
      await expect(
        runPhase5SeniorDev(workspaceDir, {
          coverageProvider: () => ({})
        })
      ).rejects.toThrow(/Diff coverage verification failed/);
      rmSync(join(workspaceDir, "src"), { recursive: true, force: true });
      writeFileSync(getTasksPath(workspaceDir), origTasks);
      // Restore design codeGraph (including a node without componentId to cover that branch too)
      const cg = JSON.parse(readFileSync(getCodeGraphPath(workspaceDir), "utf8")) as {
        nodes: { componentId?: string }[];
      };
      delete cg.nodes[0]!.componentId;
      writeFileSync(getCodeGraphPath(workspaceDir), JSON.stringify(cg, null, 2));

      // Initialize git repo in workspaceDir to test per-task atomic commits!
      spawnSync("git", ["init", "-b", "main"], { cwd: workspaceDir });
      spawnSync("git", ["config", "user.email", "ci@example.com"], { cwd: workspaceDir });
      spawnSync("git", ["config", "user.name", "CI Bot"], { cwd: workspaceDir });
      spawnSync("git", ["add", "-A"], { cwd: workspaceDir });
      spawnSync("git", ["commit", "-m", "chore: baseline"], { cwd: workspaceDir });

      const p5Res = await runPhase5SeniorDev(workspaceDir, { autoCommitTasks: true });
      expect(p5Res.completedTasks).toEqual(["TASK-001", "TASK-002", "TASK-003"]);
      expect(p5Res.commitsCreated).toBe(3);
      expect(p5Res.codeGraph.generatedFrom).toBe("typescript-ast");
      expect(loadState(workspaceDir).phases[5].status).toBe("COMPLETED");

      // Re-running Phase 5 when all tasks are already completed is idempotent (0 new commits)
      // Also test when git commit returns non-zero (nothing new staged) if re-triggered on a reset task with identical files
      const idempotentP5 = await runPhase5SeniorDev(workspaceDir, { autoCommitTasks: true });
      expect(idempotentP5.commitsCreated).toBe(0);

      const tasksAfter = JSON.parse(readFileSync(getTasksPath(workspaceDir), "utf8")) as {
        tasks: { status: string }[];
      };
      tasksAfter.tasks[2]!.status = "pending";
      writeFileSync(getTasksPath(workspaceDir), JSON.stringify(tasksAfter, null, 2));
      const noChangeCommitP5 = await runPhase5SeniorDev(workspaceDir, { autoCommitTasks: true });
      expect(noChangeCommitP5.commitsCreated).toBe(0);
    });

    it("runs Phase 6 bounded QA retry loops (failing closed on anti-gaming / gate failures) and generates HTML traceability matrix", async () => {
      await bootstrapThroughGateB(workspaceDir, "vi");
      await runPhase5SeniorDev(workspaceDir);

      // Freeze drift guard on Phase 6
      const origReq = readFileSync(getRequirementsPath(workspaceDir), "utf8");
      writeFileSync(getRequirementsPath(workspaceDir), `${origReq}\n`);
      await expect(runPhase6QaAutomation(workspaceDir)).rejects.toThrow(
        /requirement freeze check failed/
      );
      writeFileSync(getRequirementsPath(workspaceDir), origReq);

      // Cover JUnit XML escaping and default failure message
      const xml = renderJunitXml([
        {
          tcId: "TC-001",
          reqIds: ["REQ-001"],
          title: 'Handles <tag> & "quotes"',
          passed: false
        },
        {
          tcId: "TC-002",
          reqIds: ["REQ-002"],
          title: "Explicit failure msg",
          passed: false,
          failureMessage: "Expected 200 > 401"
        }
      ]);
      expect(xml).toContain("&lt;tag&gt; &amp; &quot;quotes&quot;");
      expect(xml).toContain("Assertion failed");

      // Bounded QA retry cap (maxQaCycles = 2): Cycle 1 fails anti-gaming, Cycle 2 fails quality gate -> escalates to WAITING_FOR_HUMAN!
      const cfg = loadConfig(workspaceDir);
      cfg.limits.maxQaCycles = 2;
      saveConfig(workspaceDir, cfg);

      let callNum = 0;
      const failingQaRouter = new RoleModelRouter(
        workspaceDir,
        cfg,
        new BudgetLedger(workspaceDir, cfg.budget),
        {
          mockHandler: () => {
            callNum += 1;
            if (callNum === 1) {
              return JSON.stringify({
                automationFiles: [
                  {
                    path: "tests/automation/bad.spec.ts",
                    content: 'it("no assertions", () => { const a = 1; });'
                  }
                ],
                executions: []
              });
            }
            return JSON.stringify({
              automationFiles: [
                {
                  path: "tests/automation/fail.spec.ts",
                  content: 'it("asserts", () => { expect(actual).toBe(1); });'
                }
              ],
              executions: [
                {
                  tcId: "TC-001",
                  reqIds: ["REQ-001"],
                  title: "Failing test",
                  passed: false,
                  failureMessage: "500 error"
                }
              ]
            });
          }
        }
      );

      const escalated = await runPhase6QaAutomation(workspaceDir, { router: failingQaRouter });
      expect(escalated.completed).toBe(false);
      expect(escalated.waitingForHuman).toBe(true);
      expect(escalated.cyclesUsed).toBe(2);
      expect(loadState(workspaceDir).runStatus).toBe("WAITING_FOR_HUMAN");

      // Also cover mockFixtures fallback branches for senior_dev and qa_automation
      expect(
        defaultRoleMockHandler({
          role: "senior_dev",
          model: "m",
          systemPrompt: "sys",
          userPrompt: "no task id"
        })
      ).toContain("src/domain/bookmark.ts");
      expect(
        defaultRoleMockHandler({
          role: "qa_automation",
          model: "m",
          systemPrompt: "sys",
          userPrompt: "no tc ids"
        })
      ).toContain("TC-001");

      // Now run Phase 6 with default deterministic QA automation -> PASSES quality.py validate + matrix + gates!
      const passedQa = await runPhase6QaAutomation(workspaceDir);
      expect(passedQa.completed).toBe(true);
      expect(passedQa.cyclesUsed).toBe(1);
      expect(existsSync(passedQa.matrixPath!)).toBe(true);
      expect(loadState(workspaceDir).phases[6].status).toBe("COMPLETED");
      expect(loadState(workspaceDir).currentPhase).toBe(7);

      // CLI E2E coverage for `sdd implement` and `sdd qa-auto` (both passing and failing)
      const cliDir = mkdtempSync(join(tmpdir(), "sdd-m5-cli-"));
      try {
        await bootstrapThroughGateB(cliDir, "en");
        const out: string[] = [];
        const err: string[] = [];
        const io = {
          stdout: (m: string) => out.push(m),
          stderr: (m: string) => err.push(m),
          cwd: cliDir
        };
        expect(await runCli(["implement"], io)).toBe(0);
        expect(out.at(-1)).toContain("Phase 5 (Senior Dev) COMPLETED");

        expect(await runCli(["qa-auto"], io)).toBe(0);
        expect(out.at(-1)).toContain("Phase 6 (QA Automation) COMPLETED");

        // Trigger failing qa-auto via strict unachievable gate in quality-gates.json (e.g. min_perf_rps without perf runs? No, add unmapped TC-999 to test-cases.json? Wait: Phase 6 reads test-cases.json; adding TC-099 that isn't executed leaves not_run_tests=1 -> pass rate < 100%!)
        const tcPath = join(cliDir, "quality", "test-cases.json");
        const tcDoc = JSON.parse(readFileSync(tcPath, "utf8")) as {
          test_cases: unknown[];
        };
        tcDoc.test_cases.push({
          id: "TC-099",
          title: "Manual unexecuted case",
          req_ids: ["REQ-001"],
          level: "system",
          test_type: "exploratory",
          technique: "exploratory-charter",
          risk_priority: "P2",
          automation_status: "manual",
          steps: ["Explore edge behavior"],
          expected_result: "No crash"
        });
        // Wait: mockFixtures matches all TCs in TEST_CASES prompt! To force gate failure, set max_quarantined_tests: 0 and mark TC-099 automation_status: "quarantined" with quarantine_reason! Since TC-099 won't be in executions if req_ids comes BEFORE id in JSON key order!
        tcDoc.test_cases[tcDoc.test_cases.length - 1] = {
          req_ids: ["REQ-001"],
          id: "TC-099",
          title: "Quarantined case",
          level: "system",
          test_type: "functional",
          technique: "error-guessing",
          risk_priority: "P2",
          automation_status: "quarantined",
          quarantine_reason: "Flaky external clock dependency",
          steps: ["Trigger timeout"],
          expected_result: "Graceful retry"
        };
        writeFileSync(tcPath, JSON.stringify(tcDoc, null, 2));
        const gPath = join(cliDir, "quality", "quality-gates.json");
        const gDoc = JSON.parse(readFileSync(gPath, "utf8")) as Record<string, unknown>;
        gDoc.max_quarantined_tests = 0;
        writeFileSync(gPath, JSON.stringify(gDoc, null, 2));

        const cliCfg = loadConfig(cliDir);
        cliCfg.limits.maxQaCycles = 1;
        saveConfig(cliDir, cliCfg);

        expect(await runCli(["qa-auto"], io)).toBe(1);
        expect(out.at(-1)).toContain("WAITING_FOR_HUMAN");
      } finally {
        rmSync(cliDir, { recursive: true, force: true });
      }
    });
  });
});
