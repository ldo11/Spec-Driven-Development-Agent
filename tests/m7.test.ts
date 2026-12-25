import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  runCli,
  runLiveProviderSmokeEval,
  runOfflineEvalSuite,
  runTeamBookmarkVaultDemo
} from "../src/index.js";

describe("M7: 7-Scenario Eval Harness, Opt-In Live Smoke Eval & 8-Phase Dogfooding Demo", () => {
  let workspaceDir: string;

  beforeEach(() => {
    workspaceDir = mkdtempSync(join(tmpdir(), "sdd-m7-test-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(workspaceDir, { recursive: true, force: true });
  });

  it("runs the full 8-phase Team Bookmark Vault dogfooding demo in English and Vietnamese", async () => {
    const enDir = join(workspaceDir, "demo-en");
    const enDemo = await runTeamBookmarkVaultDemo(enDir);
    expect(enDemo.doctorOk).toBe(true);
    expect(enDemo.finalState.runStatus).toBe("COMPLETED");
    expect(enDemo.completedTasks).toEqual(["TASK-001", "TASK-002", "TASK-003"]);
    expect(existsSync(enDemo.matrixPath)).toBe(true);
    expect(enDemo.scaffoldedFiles).toHaveLength(6);

    const viDir = join(workspaceDir, "demo-vi");
    const viDemo = await runTeamBookmarkVaultDemo(viDir, {
      language: "vi",
      prStrategy: "per-task"
    });
    expect(viDemo.doctorOk).toBe(true);
    expect(viDemo.language).toBe("vi");
  });

  it("passes all 7 offline evaluation harness scenarios", async () => {
    const report = await runOfflineEvalSuite();
    expect(report.total).toBe(7);
    expect(report.passedCount).toBe(7);
    expect(report.ok).toBe(true);
  });

  it("skips opt-in live smoke eval safely when unconfigured and executes bounded call when opted in", async () => {
    const skippedNoProvider = await runLiveProviderSmokeEval({ env: {} });
    expect(skippedNoProvider.skipped).toBe(true);
    expect(skippedNoProvider.passed).toBe(true);

    const skippedNoKey = await runLiveProviderSmokeEval({
      provider: "openai",
      env: {}
    });
    expect(skippedNoKey.skipped).toBe(true);
    expect(skippedNoKey.detail).toContain("OPENAI_API_KEY is not set");

    const liveOpenAi = await runLiveProviderSmokeEval({
      env: {
        SDD_SMOKE_PROVIDER: "openai",
        OPENAI_API_KEY: "test-smoke-key"
      },
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"ping":"ok"}' } }],
            usage: { prompt_tokens: 12, completion_tokens: 6 }
          }),
          { status: 200 }
        )) as typeof fetch
    });
    expect(liveOpenAi.skipped).toBe(false);
    expect(liveOpenAi.passed).toBe(true);

    const liveOllama = await runLiveProviderSmokeEval({
      provider: "ollama",
      model: "qwen2.5-coder:7b",
      env: {},
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            message: { content: '{"ping":"ok"}' },
            prompt_eval_count: 8,
            eval_count: 5
          }),
          { status: 200 }
        )) as typeof fetch
    });
    expect(liveOllama.skipped).toBe(false);
    expect(liveOllama.passed).toBe(true);
  });

  it("exercises CLI demo and eval (offline + --smoke + failure exit code branches)", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (m: string) => out.push(m),
      stderr: (m: string) => err.push(m),
      cwd: workspaceDir
    };

    expect(
      await runCli(["demo", "--out", "vault-out", "--pr-strategy", "per-milestone"], io)
    ).toBe(0);
    expect(out.at(-1)).toContain("Doctor=PASS");

    // Default --out branch for demo
    expect(await runCli(["demo"], io)).toBe(0);

    // Demo doctor=FAIL branch
    const dogfoodMod = await import("../src/demo/dogfood.js");
    vi.spyOn(dogfoodMod, "runTeamBookmarkVaultDemo").mockResolvedValueOnce({
      rootDir: workspaceDir,
      project: "Team Bookmark Vault",
      language: "en",
      completedTasks: [],
      requirementCount: 3,
      testCaseCount: 3,
      matrixPath: "quality/traceability-matrix.html",
      scaffoldedFiles: [],
      doctorOk: false,
      finalState: (await dogfoodMod.runTeamBookmarkVaultDemo(join(workspaceDir, "tmp-st")))
        .finalState
    });
    expect(await runCli(["demo", "--out", "fail-demo"], io)).toBe(1);

    // CLI eval offline pass & mocked failure branch
    expect(await runCli(["eval"], io)).toBe(0);
    expect(out.some((l) => l.includes("Offline Eval Suite: 7/7 passed"))).toBe(true);

    const harnessMod = await import("../src/eval/harness.js");
    vi.spyOn(harnessMod, "runOfflineEvalSuite").mockResolvedValueOnce({
      ok: false,
      total: 1,
      passedCount: 0,
      scenarios: [{ id: "S-fail", title: "Fail", passed: false, detail: "boom" }]
    });
    expect(await runCli(["eval"], io)).toBe(1);

    // CLI eval --smoke (default skip + explicit provider/model flags + failure branch)
    const savedProvider = process.env.SDD_SMOKE_PROVIDER;
    delete process.env.SDD_SMOKE_PROVIDER;
    try {
      expect(await runCli(["eval", "--smoke"], io)).toBe(0);
      vi.spyOn(harnessMod, "runLiveProviderSmokeEval").mockResolvedValueOnce({
        skipped: false,
        passed: false,
        provider: "ollama",
        detail: "empty response"
      });
      expect(
        await runCli(["eval", "--smoke", "--provider", "ollama", "--model", "qwen"], io)
      ).toBe(1);
    } finally {
      if (savedProvider !== undefined) {
        process.env.SDD_SMOKE_PROVIDER = savedProvider;
      }
    }
  });
});
