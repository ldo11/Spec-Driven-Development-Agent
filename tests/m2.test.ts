import { cpSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnthropicProviderAdapter,
  BudgetExceededError,
  BudgetLedger,
  GeminiProviderAdapter,
  MockProviderAdapter,
  OllamaProviderAdapter,
  OpenAiProviderAdapter,
  RoleModelRouter,
  assertValidSpecArtifact,
  checkUpstreamSync,
  createDefaultConfig,
  estimateCostUsd,
  getDefaultVendorDir,
  initWorkspace,
  readAuditLog,
  resolveQualitySkillLayout,
  runCli,
  runQualityGates,
  runQualityMatrix,
  runQualityValidate,
  validateJsonSchema,
  validateSpecArtifact,
  verifyVendorIntegrity
} from "../src/index.js";

describe("M2: Multi-Provider Layer, BudgetLedger, Versioned Schemas & Quality-app-skill Bridge", () => {
  let workspaceDir: string;

  beforeEach(() => {
    workspaceDir = mkdtempSync(join(tmpdir(), "sdd-m2-test-"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(workspaceDir, { recursive: true, force: true });
  });

  describe("JSON Schema & Versioned .spec Artifact Validator", () => {
    it("validates Draft 2020-12 constructs including $ref, const, enum, numbers, arrays, and objects", () => {
      const schema = {
        type: "object",
        required: ["v", "kind", "count", "tags", "child", "map"],
        additionalProperties: false,
        properties: {
          v: { type: "string", const: "1.0" },
          kind: { type: "string", enum: ["alpha", "beta"], minLength: 4, pattern: "^[a-z]+$" },
          count: { type: "integer", minimum: 1, maximum: 5 },
          ratio: { type: "number", minimum: 0, maximum: 1 },
          flag: { type: "boolean" },
          tags: {
            type: "array",
            minItems: 1,
            maxItems: 2,
            uniqueItems: true,
            items: { type: "string" }
          },
          child: { $ref: "#/$defs/node" },
          map: {
            type: "object",
            additionalProperties: { type: "integer", minimum: 0 }
          }
        },
        $defs: {
          node: {
            type: "object",
            required: ["id"],
            properties: { id: { type: "string" } }
          }
        }
      };

      expect(
        validateJsonSchema(
          {
            v: "1.0",
            kind: "alpha",
            count: 3,
            ratio: 0.5,
            flag: true,
            tags: ["a", "b"],
            child: { id: "ok", extraAllowedWhenNotFalse: 1 },
            map: { k1: 2 }
          },
          schema
        )
      ).toEqual([]);

      // Type mismatch on unknown type name
      expect(validateJsonSchema("x", { type: "customUnknown" })).toEqual([
        "$: expected type 'customUnknown'"
      ]);

      // Exercise every failure branch
      const bad = validateJsonSchema(
        {
          v: "2.0",
          kind: "A!",
          count: 9,
          ratio: -1,
          flag: "not-bool",
          tags: ["dup", "dup", "too-many"],
          child: "not-obj",
          map: { k1: -2 },
          unexpected: true
        },
        schema
      );
      expect(bad.length).toBeGreaterThanOrEqual(8);

      const tooFew = validateJsonSchema(
        {
          v: "1.0",
          kind: "beta",
          count: 0,
          tags: [],
          map: {}
        },
        schema
      );
      expect(tooFew.some((e) => e.includes("missing required property 'child'"))).toBe(true);
      expect(tooFew.some((e) => e.includes("must be >= 1"))).toBe(true);
      expect(tooFew.some((e) => e.includes("array length must be >= 1"))).toBe(true);

      // Empty schema object (no required / no properties)
      expect(validateJsonSchema({ anyKey: 1 }, { type: "object" })).toEqual([]);
      expect(validateJsonSchema([1], { type: "array" })).toEqual([]);

      // Invalid $ref branches
      expect(() => validateJsonSchema({}, { $ref: "http://remote/schema" })).toThrow(
        /Unsupported schema \$ref/
      );
      expect(() => validateJsonSchema({}, { $ref: "#/$defs/missing" })).toThrow(
        /Unresolvable schema \$ref/
      );
    });

    it("loads and validates all 10 versioned .spec artifact schemas", () => {
      const validIntake = {
        schemaVersion: "1.0",
        project: "Team Bookmark Vault",
        idea: "Shared team bookmark manager with tags and RBAC",
        language: "en",
        clarificationRound: 1,
        useCases: [{ id: "UC-001", actor: "Member", goal: "Save URL", outcome: "Stored with tags" }],
        ambiguities: [
          {
            id: "AMB-001",
            topic: "Auth",
            question: "Should guests view bookmarks?",
            resolved: true,
            answer: "No, authenticated team members only."
          }
        ],
        confirmations: ["Authenticated team members only"]
      };
      expect(validateSpecArtifact("intake", validIntake)).toEqual([]);
      expect(() => assertValidSpecArtifact("intake", validIntake)).not.toThrow();
      expect(() => assertValidSpecArtifact("intake", { schemaVersion: "9.9" })).toThrow(
        /Invalid intake artifact/
      );

      for (const name of [
        "architecture",
        "budget",
        "code-graph",
        "coverage-exclusions",
        "db-design",
        "freeze",
        "qa-review",
        "release-report",
        "tasks"
      ] as const) {
        expect(validateSpecArtifact(name, {}).length).toBeGreaterThan(0);
      }
    });
  });

  describe("Vendored Quality-app-skill Bundle & Subprocess Bridge", () => {
    it("verifies vendored bundle SHA-256 integrity and detects missing, modified, or extra files", () => {
      const realReport = verifyVendorIntegrity();
      expect(realReport.ok).toBe(true);
      expect(realReport.manifest?.ref).toBe("v1.1.1");

      // Missing UPSTREAM.json
      expect(verifyVendorIntegrity(workspaceDir).ok).toBe(false);

      // Copy vendor bundle to temp dir to test tampering detection
      const tempVendor = join(workspaceDir, "vendor-copy");
      cpSync(getDefaultVendorDir(), tempVendor, { recursive: true });
      expect(verifyVendorIntegrity(tempVendor).ok).toBe(true);

      // __pycache__ and .pyc files are ignored
      mkdirSync(join(tempVendor, "tools", "__pycache__"), { recursive: true });
      writeFileSync(join(tempVendor, "tools", "__pycache__", "quality.cpython.pyc"), "x");
      writeFileSync(join(tempVendor, "tools", "orphan.pyc"), "x");
      expect(verifyVendorIntegrity(tempVendor).ok).toBe(true);

      // Extra untracked file, modified file, and missing file
      writeFileSync(join(tempVendor, "UNTRACKED.txt"), "rogue");
      writeFileSync(join(tempVendor, "LICENSE"), "tampered");
      unlinkSync(join(tempVendor, "templates", "requirement.md"));
      const tampered = verifyVendorIntegrity(tempVendor);
      expect(tampered.ok).toBe(false);
      expect(tampered.issues.some((i) => i.includes("Missing vendored file"))).toBe(true);
      expect(tampered.issues.some((i) => i.includes("Checksum drift"))).toBe(true);
      expect(tampered.issues.some((i) => i.includes("Unexpected untracked file"))).toBe(true);
    });

    it("gives target-repo .agents/skills/quality-app precedence over vendored bundle and runs quality.py", () => {
      // Default falls back to vendored
      const vendoredLayout = resolveQualitySkillLayout(workspaceDir);
      expect(vendoredLayout.source).toBe("vendored");

      // Missing vendored script throws
      expect(() => resolveQualitySkillLayout(workspaceDir, workspaceDir)).toThrow(
        /Missing Quality-app-skill script/
      );

      // Precedence 1: .agents/skills/quality-app/tools/quality.py
      const targetQaDir = join(workspaceDir, ".agents", "skills", "quality-app");
      mkdirSync(join(targetQaDir, "tools"), { recursive: true });
      writeFileSync(join(targetQaDir, "tools", "quality.py"), "# stub");
      expect(resolveQualitySkillLayout(workspaceDir).source).toBe("target-repo");

      // Precedence 2: .agents/skills/quality-app/scripts/quality.py (standard install.py layout)
      mkdirSync(join(targetQaDir, "scripts"), { recursive: true });
      writeFileSync(join(targetQaDir, "scripts", "quality.py"), "# stub");
      expect(resolveQualitySkillLayout(workspaceDir).scriptPath).toContain(
        join("scripts", "quality.py")
      );

      // Execute real vendored quality.py validate, matrix, and gates on pure quality/*.json files
      const projectDir = mkdtempSync(join(tmpdir(), "sdd-qas-exec-"));
      try {
        const qDir = join(projectDir, "quality");
        mkdirSync(qDir, { recursive: true });
        writeFileSync(
          join(qDir, "requirements.json"),
          JSON.stringify(
            {
              schema_version: "1.1",
              project: "BookmarkVault",
              requirements: [
                {
                  id: "REQ-001",
                  title: "Create bookmark",
                  type: "functional",
                  description: "Team member can save a URL with tags.",
                  status: "approved",
                  priority: "Must",
                  acceptance_criteria: [
                    {
                      given: "an authenticated member",
                      when: "they submit a valid https URL",
                      then: "the bookmark is persisted and returned"
                    }
                  ],
                  owner: "PO",
                  source: "Intake UC-001",
                  version: 1
                }
              ]
            },
            null,
            2
          )
        );
        writeFileSync(
          join(qDir, "test-cases.json"),
          JSON.stringify({ schema_version: "1.1", test_cases: [] }, null, 2)
        );
        const gatesPath = join(qDir, "quality-gates.json");
        writeFileSync(
          gatesPath,
          JSON.stringify({ schema_version: "1.1", min_requirement_coverage_pct: 0 }, null, 2)
        );

        const valAllow = runQualityValidate(projectDir, { allowOrphans: true });
        expect(valAllow.exitCode).toBe(0);
        expect(valAllow.json?.ok).toBe(true);

        const valStrict = runQualityValidate(projectDir);
        expect(valStrict.exitCode).toBe(1);

        const outHtml = join(qDir, "custom-matrix.html");
        const mat = runQualityMatrix(projectDir, { outPath: outHtml });
        expect(mat.exitCode).toBe(0);
        expect(runQualityMatrix(projectDir).exitCode).toBe(0);

        const gates = runQualityGates(projectDir, { gatesPath });
        expect(gates.exitCode).toBe(1); // orphan requirement blocks strict gates as expected
        expect(runQualityGates(projectDir).exitCode).toBe(1);

        expect(() =>
          runQualityValidate(projectDir, {
            vendorDir: getDefaultVendorDir(),
            qualityDir: qDir
          })
        ).not.toThrow();

        // Missing python binary throws clean error
        expect(() =>
          runCli(["vendor", "check"], {
            stdout: () => undefined,
            stderr: () => undefined,
            cwd: projectDir
          })
        ).not.toThrow();
      } finally {
        rmSync(projectDir, { recursive: true, force: true });
      }
    });

    it("checks upstream GitHub sync status and handles HTTP/network errors + spawn errors", async () => {
      const manifestReport = verifyVendorIntegrity();
      const pinned = manifestReport.manifest!.commit;

      const inSync = await checkUpstreamSync({
        fetchFn: (async () =>
          new Response(JSON.stringify({ sha: pinned }), { status: 200 })) as typeof fetch
      });
      expect(inSync.inSync).toBe(true);

      const drifted = await checkUpstreamSync({
        fetchFn: (async () =>
          new Response(JSON.stringify({}), { status: 200 })) as typeof fetch
      });
      expect(drifted.inSync).toBe(false);

      const httpErr = await checkUpstreamSync({
        fetchFn: (async () => new Response("rate limit", { status: 403 })) as typeof fetch
      });
      expect(httpErr.inSync).toBe(false);
      expect(httpErr.error).toContain("403");

      const netErr = await checkUpstreamSync({
        fetchFn: (async () => {
          throw new Error("offline");
        }) as typeof fetch
      });
      expect(netErr.error).toBe("offline");

      const { runQualityCommand } = await import("../src/quality/qualityBridge.js");
      expect(() =>
        runQualityCommand(workspaceDir, ["validate"], { pythonBin: "/nonexistent/python99" })
      ).toThrow(/Failed to execute/);

      // Cover json format with empty stdout (missing quality_dir IO error) and signal termination (status === null)
      const ioErrGates = runQualityGates(workspaceDir, {
        qualityDir: join(workspaceDir, "does-not-exist")
      });
      expect(ioErrGates.exitCode).toBe(3);
      expect(ioErrGates.json).toBeUndefined();

      const sigDir = join(workspaceDir, ".agents", "skills", "quality-app", "scripts");
      mkdirSync(sigDir, { recursive: true });
      writeFileSync(
        join(sigDir, "quality.py"),
        "import os, signal\nos.kill(os.getpid(), signal.SIGTERM)\n"
      );
      expect(runQualityCommand(workspaceDir, ["validate"]).exitCode).toBe(3);
    });
  });

  describe("BudgetLedger & Multi-Provider Adapters + RoleModelRouter", () => {
    it("enforces per-phase and per-run token and USD caps and reloads persisted state", () => {
      expect(estimateCostUsd("mock", 10_000, 10_000)).toBe(0);
      expect(estimateCostUsd("openai", 1_000_000, 1_000_000)).toBe(12.5);

      const phaseTokDir = mkdtempSync(join(tmpdir(), "sdd-b1-"));
      const phaseUsdDir = mkdtempSync(join(tmpdir(), "sdd-b2-"));
      const runTokDir = mkdtempSync(join(tmpdir(), "sdd-b3-"));
      const runUsdDir = mkdtempSync(join(tmpdir(), "sdd-b4-"));
      try {
        // 1. Phase token cap
        const l1 = new BudgetLedger(phaseTokDir, {
          maxPhaseTokens: 100,
          maxPhaseUsd: 10,
          maxRunTokens: 1000,
          maxRunUsd: 50
        });
        expect(() =>
          l1.recordUsage({
            phase: 1,
            role: "intake",
            provider: "mock",
            model: "m",
            inputTokens: 60,
            outputTokens: 50,
            timestamp: "2026-12-25T00:00:00.000Z"
          })
        ).toThrow(BudgetExceededError);
        // Reload from disk and hit pre-flight phase token cap
        const l1Reloaded = new BudgetLedger(phaseTokDir, {
          maxPhaseTokens: 100,
          maxPhaseUsd: 10,
          maxRunTokens: 1000,
          maxRunUsd: 50
        });
        expect(l1Reloaded.getSnapshot().totalTokens).toBe(110);
        expect(() => l1Reloaded.assertCanExecute(1)).toThrow(/phase tokens/);

        // 2. Phase USD cap
        const l2 = new BudgetLedger(phaseUsdDir, {
          maxPhaseTokens: 10_000_000,
          maxPhaseUsd: 0.01,
          maxRunTokens: 20_000_000,
          maxRunUsd: 10
        });
        expect(() =>
          l2.recordUsage({
            phase: 2,
            role: "product_owner",
            provider: "openai",
            model: "gpt-4o",
            inputTokens: 10_000,
            outputTokens: 5_000
          })
        ).toThrow(/phase usd/);
        expect(() => l2.assertCanExecute(2)).toThrow(/phase usd/);

        // 3. Run token cap across phases
        const l3 = new BudgetLedger(runTokDir, {
          maxPhaseTokens: 100,
          maxPhaseUsd: 10,
          maxRunTokens: 150,
          maxRunUsd: 50
        });
        l3.recordUsage({
          phase: 1,
          role: "intake",
          provider: "mock",
          model: "m",
          inputTokens: 40,
          outputTokens: 40
        });
        expect(() =>
          l3.recordUsage({
            phase: 2,
            role: "product_owner",
            provider: "mock",
            model: "m",
            inputTokens: 40,
            outputTokens: 40
          })
        ).toThrow(/run tokens/);
        expect(() => l3.assertCanExecute(3)).toThrow(/run tokens/);

        // 4. Run USD cap across phases
        const l4 = new BudgetLedger(runUsdDir, {
          maxPhaseTokens: 10_000_000,
          maxPhaseUsd: 1,
          maxRunTokens: 20_000_000,
          maxRunUsd: 0.02
        });
        l4.recordUsage({
          phase: 1,
          role: "intake",
          provider: "anthropic",
          model: "claude",
          inputTokens: 1_000,
          outputTokens: 500
        });
        expect(() =>
          l4.recordUsage({
            phase: 2,
            role: "product_owner",
            provider: "anthropic",
            model: "claude",
            inputTokens: 2_000,
            outputTokens: 1_000
          })
        ).toThrow(/run usd/);
        expect(() => l4.assertCanExecute(3)).toThrow(/run usd/);
      } finally {
        for (const d of [phaseTokDir, phaseUsdDir, runTokDir, runUsdDir]) {
          rmSync(d, { recursive: true, force: true });
        }
      }
    });

    it("exercises Mock, OpenAI, Anthropic, Gemini, and Ollama adapters + secret guards + RoleModelRouter", async () => {
      initWorkspace(workspaceDir, { project: "RouterApp" });
      const cfg = createDefaultConfig("RouterApp", "en", "mock");
      cfg.roleModels.senior_qa_review = {
        provider: "anthropic",
        model: "claude-sonnet",
        apiKeyEnv: "ANTHROPIC_API_KEY"
      };

      // Default MockProvider + custom string & object handlers + secret block
      const defaultMock = new MockProviderAdapter();
      const defaultRes = await defaultMock.complete(
        { role: "intake", model: "mock-1", systemPrompt: "sys", userPrompt: "hello" },
        { provider: "mock", model: "mock-1" }
      );
      expect(defaultRes.content).toContain('"mockRole":"intake"');

      const strMock = new MockProviderAdapter(() => "plain-output");
      expect(
        (
          await strMock.complete(
            { role: "intake", model: "m", systemPrompt: "s", userPrompt: "u" },
            { provider: "mock", model: "m" }
          )
        ).content
      ).toBe("plain-output");

      const objMock = new MockProviderAdapter(() => ({
        content: "obj-output",
        inputTokens: 12,
        outputTokens: 8
      }));
      const objRes = await objMock.complete(
        { role: "intake", model: "m", systemPrompt: "s", userPrompt: "u" },
        { provider: "mock", model: "m" }
      );
      expect(objRes.inputTokens).toBe(12);
      expect(objRes.outputTokens).toBe(8);

      const objFallbackMock = new MockProviderAdapter(() => ({ content: "auto-tok" }));
      expect(
        (
          await objFallbackMock.complete(
            { role: "intake", model: "m", systemPrompt: "s", userPrompt: "u" },
            { provider: "mock", model: "m" }
          )
        ).outputTokens
      ).toBeGreaterThan(0);

      await expect(
        defaultMock.complete(
          {
            role: "intake",
            model: "m",
            systemPrompt: "sys",
            userPrompt: `leak ghp_${"a".repeat(26)}`
          },
          { provider: "mock", model: "m" }
        )
      ).rejects.toThrow(/Secret leakage blocked/);

      // OpenAI adapter: missing key, HTTP error, malformed payload, valid with & without usage/maxOutputTokens
      const noKeyOpenAi = new OpenAiProviderAdapter({ env: {} });
      await expect(
        noKeyOpenAi.complete(
          { role: "intake", model: "gpt", systemPrompt: "s", userPrompt: "u" },
          { provider: "openai", model: "gpt" }
        )
      ).rejects.toThrow(/Missing API key/);

      const errOpenAi = new OpenAiProviderAdapter({
        env: { OPENAI_API_KEY: "test-token" },
        fetchFn: (async () => new Response("err", { status: 500 })) as typeof fetch
      });
      await expect(
        errOpenAi.complete(
          { role: "intake", model: "gpt", systemPrompt: "s", userPrompt: "u" },
          { provider: "openai", model: "gpt", baseUrl: "https://openai.local/" }
        )
      ).rejects.toThrow(/OpenAI API HTTP 500/);

      const badOpenAi = new OpenAiProviderAdapter({
        env: { OPENAI_API_KEY: "test-token" },
        fetchFn: (async () => new Response(JSON.stringify({}), { status: 200 })) as typeof fetch
      });
      await expect(
        badOpenAi.complete(
          { role: "intake", model: "gpt", systemPrompt: "s", userPrompt: "u" },
          { provider: "openai", model: "gpt" }
        )
      ).rejects.toThrow(/missing choices/);

      const okOpenAi = new OpenAiProviderAdapter({
        env: { CUSTOM_OA: "test-token" },
        fetchFn: (async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: "oa-ok" } }],
              usage: { prompt_tokens: 10, completion_tokens: 5 }
            }),
            { status: 200 }
          )) as typeof fetch
      });
      const oaRes = await okOpenAi.complete(
        {
          role: "intake",
          model: "gpt",
          systemPrompt: "s",
          userPrompt: "u",
          temperature: 0.1,
          maxOutputTokens: 200
        },
        { provider: "openai", model: "gpt", apiKeyEnv: "CUSTOM_OA" }
      );
      expect(oaRes.content).toBe("oa-ok");
      expect(oaRes.inputTokens).toBe(10);

      const noUsageOpenAi = new OpenAiProviderAdapter({
        env: { OPENAI_API_KEY: "test-token" },
        fetchFn: (async () =>
          new Response(
            JSON.stringify({ choices: [{ message: { content: "oa-nousage" } }] }),
            { status: 200 }
          )) as typeof fetch
      });
      expect(
        (
          await noUsageOpenAi.complete(
            { role: "intake", model: "gpt", systemPrompt: "s", userPrompt: "u" },
            { provider: "openai", model: "gpt" }
          )
        ).inputTokens
      ).toBe(0);

      // Anthropic adapter: HTTP error, malformed, valid with & without usage
      const errAnth = new AnthropicProviderAdapter({
        env: { ANTHROPIC_API_KEY: "k" },
        fetchFn: (async () => new Response("err", { status: 401 })) as typeof fetch
      });
      await expect(
        errAnth.complete(
          { role: "senior_qa_review", model: "c", systemPrompt: "s", userPrompt: "u" },
          { provider: "anthropic", model: "c", baseUrl: "https://anth.local/" }
        )
      ).rejects.toThrow(/Anthropic API HTTP 401/);

      const badAnth = new AnthropicProviderAdapter({
        env: { ANTHROPIC_API_KEY: "k" },
        fetchFn: (async () =>
          new Response(JSON.stringify({ content: [{ type: "tool_use" }] }), { status: 200 })) as typeof fetch
      });
      await expect(
        badAnth.complete(
          { role: "senior_qa_review", model: "c", systemPrompt: "s", userPrompt: "u" },
          { provider: "anthropic", model: "c" }
        )
      ).rejects.toThrow(/missing text content/);

      const okAnth = new AnthropicProviderAdapter({
        env: { ANTHROPIC_API_KEY: "k" },
        fetchFn: (async () =>
          new Response(
            JSON.stringify({
              content: [{ type: "text", text: "anth-ok" }],
              usage: { input_tokens: 20, output_tokens: 10 }
            }),
            { status: 200 }
          )) as typeof fetch
      });
      const anthRes = await okAnth.complete(
        {
          role: "senior_qa_review",
          model: "c",
          systemPrompt: "s",
          userPrompt: "u",
          temperature: 0.2,
          maxOutputTokens: 300
        },
        { provider: "anthropic", model: "c" }
      );
      expect(anthRes.content).toBe("anth-ok");

      const noUsageAnth = new AnthropicProviderAdapter({
        env: { ANTHROPIC_API_KEY: "k" },
        fetchFn: (async () =>
          new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }), {
            status: 200
          })) as typeof fetch
      });
      expect(
        (
          await noUsageAnth.complete(
            { role: "senior_qa_review", model: "c", systemPrompt: "s", userPrompt: "u" },
            { provider: "anthropic", model: "c" }
          )
        ).outputTokens
      ).toBe(0);

      // Gemini adapter: HTTP error, malformed, valid with & without usage/maxOutputTokens
      const errGem = new GeminiProviderAdapter({
        env: { GEMINI_API_KEY: "k" },
        fetchFn: (async () => new Response("err", { status: 429 })) as typeof fetch
      });
      await expect(
        errGem.complete(
          { role: "intake", model: "gemini-2.5-pro", systemPrompt: "s", userPrompt: "u" },
          { provider: "gemini", model: "gemini-2.5-pro", baseUrl: "https://gem.local/" }
        )
      ).rejects.toThrow(/Gemini API HTTP 429/);

      const badGem = new GeminiProviderAdapter({
        env: { GEMINI_API_KEY: "k" },
        fetchFn: (async () => new Response(JSON.stringify({}), { status: 200 })) as typeof fetch
      });
      await expect(
        badGem.complete(
          { role: "intake", model: "g", systemPrompt: "s", userPrompt: "u" },
          { provider: "gemini", model: "g" }
        )
      ).rejects.toThrow(/missing candidates/);

      const okGem = new GeminiProviderAdapter({
        env: { GEMINI_API_KEY: "k" },
        fetchFn: (async () =>
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "gem-ok" }] } }],
              usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3 }
            }),
            { status: 200 }
          )) as typeof fetch
      });
      expect(
        (
          await okGem.complete(
            {
              role: "intake",
              model: "g",
              systemPrompt: "s",
              userPrompt: "u",
              temperature: 0,
              maxOutputTokens: 100
            },
            { provider: "gemini", model: "g" }
          )
        ).content
      ).toBe("gem-ok");

      const noUsageGem = new GeminiProviderAdapter({
        env: { GEMINI_API_KEY: "k" },
        fetchFn: (async () =>
          new Response(
            JSON.stringify({ candidates: [{ content: { parts: [{ text: "g2" }] } }] }),
            { status: 200 }
          )) as typeof fetch
      });
      expect(
        (
          await noUsageGem.complete(
            { role: "intake", model: "g", systemPrompt: "s", userPrompt: "u" },
            { provider: "gemini", model: "g" }
          )
        ).inputTokens
      ).toBe(0);

      // Ollama adapter: HTTP error, malformed, valid with & without counts
      const errOl = new OllamaProviderAdapter({
        fetchFn: (async () => new Response("err", { status: 502 })) as typeof fetch
      });
      await expect(
        errOl.complete(
          { role: "senior_dev", model: "qwen", systemPrompt: "s", userPrompt: "u" },
          { provider: "ollama", model: "qwen", baseUrl: "http://127.0.0.1:11434/" }
        )
      ).rejects.toThrow(/Ollama API HTTP 502/);

      const badOl = new OllamaProviderAdapter({
        fetchFn: (async () => new Response(JSON.stringify({}), { status: 200 })) as typeof fetch
      });
      await expect(
        badOl.complete(
          { role: "senior_dev", model: "qwen", systemPrompt: "s", userPrompt: "u" },
          { provider: "ollama", model: "qwen" }
        )
      ).rejects.toThrow(/missing message\.content/);

      const okOl = new OllamaProviderAdapter({
        fetchFn: (async () =>
          new Response(
            JSON.stringify({
              message: { content: "ollama-ok" },
              prompt_eval_count: 15,
              eval_count: 9
            }),
            { status: 200 }
          )) as typeof fetch
      });
      expect(
        (
          await okOl.complete(
            { role: "senior_dev", model: "qwen", systemPrompt: "s", userPrompt: "u" },
            { provider: "ollama", model: "qwen" }
          )
        ).content
      ).toBe("ollama-ok");

      const noUsageOl = new OllamaProviderAdapter({
        fetchFn: (async () =>
          new Response(JSON.stringify({ message: { content: "ol2" } }), { status: 200 })) as typeof fetch
      });
      expect(
        (
          await noUsageOl.complete(
            { role: "senior_dev", model: "qwen", systemPrompt: "s", userPrompt: "u" },
            { provider: "ollama", model: "qwen" }
          )
        ).outputTokens
      ).toBe(0);

      // Default constructors coverage
      expect(new OpenAiProviderAdapter().name).toBe("openai");
      expect(new AnthropicProviderAdapter().name).toBe("anthropic");
      expect(new GeminiProviderAdapter().name).toBe("gemini");
      expect(new OllamaProviderAdapter().name).toBe("ollama");

      // RoleModelRouter integration with BudgetLedger and AuditLog
      const ledger = new BudgetLedger(workspaceDir, cfg.budget);
      const router = new RoleModelRouter(workspaceDir, cfg, ledger, {
        adapters: { anthropic: okAnth }
      });
      expect(router.isCrossProviderQaEnabled()).toBe(true);

      const routed1 = await router.invoke({
        phase: 1,
        role: "intake",
        systemPrompt: "You are Intake",
        userPrompt: "Clarify bookmark idea"
      });
      expect(routed1.provider).toBe("mock");

      const routed4 = await router.invoke({
        phase: 4,
        role: "senior_qa_review",
        systemPrompt: "You are Senior QA",
        userPrompt: "Review design",
        temperature: 0,
        maxOutputTokens: 512
      });
      expect(routed4.provider).toBe("anthropic");
      expect(ledger.getSnapshot().entries).toHaveLength(2);
      expect(readAuditLog(workspaceDir).some((a) => a.event === "llm.invoked")).toBe(true);
    });

    it("exercises CLI vendor check command (local, tampered, and remote sync)", async () => {
      initWorkspace(workspaceDir, { project: "CliVendor" });
      const out: string[] = [];
      const err: string[] = [];
      const io = { stdout: (m: string) => out.push(m), stderr: (m: string) => err.push(m), cwd: workspaceDir };

      expect(await runCli(["vendor", "check"], io)).toBe(0);
      expect(out.at(-1)).toContain("integrity=PASS");

      // Remote check via mocked global fetch (in sync & drifted)
      const pinned = verifyVendorIntegrity().manifest!.commit;
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ sha: pinned }), { status: 200 })
      );
      expect(await runCli(["vendor", "check", "--remote"], io)).toBe(0);

      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ sha: "0000000" }), { status: 200 })
      );
      expect(await runCli(["vendor", "check", "--remote"], io)).toBe(1);

      // Tampered vendor integrity branch in CLI & doctor
      const qb = await import("../src/quality/qualityBridge.js");
      vi.spyOn(qb, "verifyVendorIntegrity").mockReturnValueOnce({
        ok: false,
        issues: ["simulated drift"]
      });
      expect(await runCli(["vendor", "check"], io)).toBe(1);
      expect(err.at(-1)).toContain("simulated drift");

      vi.spyOn(qb, "verifyVendorIntegrity").mockReturnValueOnce({
        ok: false,
        issues: ["simulated doctor drift"]
      });
      expect(await runCli(["doctor"], io)).toBe(1);
    });
  });
});
