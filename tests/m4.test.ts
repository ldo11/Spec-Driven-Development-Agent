import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BudgetLedger,
  RoleModelRouter,
  approveDesignGateB,
  approveHumanGate,
  defaultRoleMockHandler,
  extractTypeScriptCodeGraph,
  freezeRequirements,
  getOneHopContextFiles,
  getQaReviewPath,
  getRequirementsPath,
  initWorkspace,
  loadConfig,
  loadState,
  parseTsSourceNode,
  runCli,
  runDeterministicDesignAudit,
  runPhase1Intake,
  runPhase2ProductOwner,
  runPhase3ArchitectDba,
  runPhase4QaReview,
  validateDbDesign,
  validateLayerRules,
  validateTasksDag
} from "../src/index.js";

describe("M4: Phases 3-4, TypeScript AST Code Graph, DAG Validator & Senior QA Review", () => {
  let workspaceDir: string;

  beforeEach(() => {
    workspaceDir = mkdtempSync(join(tmpdir(), "sdd-m4-test-"));
  });

  afterEach(() => {
    rmSync(workspaceDir, { recursive: true, force: true });
  });

  describe("TypeScript Compiler API Code Graph Extractor & Layer Rules", () => {
    it("extracts TS/TSX exports & imports, resolves relative specifiers, validates layer rules, and slices 1-hop context", () => {
      // Missing scan directory returns empty nodes cleanly
      expect(extractTypeScriptCodeGraph(workspaceDir).nodes).toEqual([]);

      mkdirSync(join(workspaceDir, "src", "domain"), { recursive: true });
      mkdirSync(join(workspaceDir, "src", "db"), { recursive: true });
      mkdirSync(join(workspaceDir, "src", "service", "nested"), { recursive: true });
      mkdirSync(join(workspaceDir, "src", "ui"), { recursive: true });
      mkdirSync(join(workspaceDir, "src", "misc"), { recursive: true });
      mkdirSync(join(workspaceDir, "src", "node_modules"), { recursive: true });

      // Ignored files: node_modules and .d.ts
      writeFileSync(join(workspaceDir, "src", "node_modules", "ignored.ts"), "export const x = 1;");
      writeFileSync(join(workspaceDir, "src", "domain", "types.d.ts"), "export type Ignored = 1;");

      writeFileSync(
        join(workspaceDir, "src", "domain", "bookmark.ts"),
        [
          "export interface Bookmark { id: string; url: string; }",
          "export type TagList = string[];",
          "export enum Role { Admin = 'admin' }",
          "export const MAX_TAGS = 10, MIN_TAGS = 0;",
          "export function normalizeTag(t: string) { return t.trim().toLowerCase(); }",
          "export class BookmarkEntity {}",
          "function internalHelper() { return 1; }",
          "const [destructuredNotIdentifier] = [1];",
          "export const [exportedDestructured] = [2];"
        ].join("\n")
      );

      writeFileSync(
        join(workspaceDir, "src", "db", "repo.ts"),
        [
          'import { Bookmark } from "../domain/bookmark.js";',
          'import fs from "node:fs";',
          'export { Bookmark } from "../domain/bookmark.js";',
          'export * from "./missingSub.js";',
          "export default class Repo {}"
        ].join("\n")
      );

      writeFileSync(
        join(workspaceDir, "src", "service", "nested", "index.ts"),
        'import Repo from "../../db/repo.js";\nexport const svc = new Repo();\n'
      );

      writeFileSync(
        join(workspaceDir, "src", "ui", "View.tsx"),
        'import { svc } from "../service/nested";\nimport { Bookmark } from "../domain/bookmark";\nexport const View = () => null;\n'
      );

      writeFileSync(
        join(workspaceDir, "src", "misc", "util.ts"),
        "const localOnly = 42;\nexport { localOnly };\nexport default localOnly;\n"
      );

      const graph = extractTypeScriptCodeGraph(workspaceDir, {
        knownLayerMap: {
          "src/domain/bookmark.ts": { layer: "domain", componentId: "COMP-001" }
        }
      });

      expect(graph.generatedFrom).toBe("typescript-ast");
      expect(graph.nodes).toHaveLength(5);

      const domainNode = graph.nodes.find((n) => n.file === "src/domain/bookmark.ts")!;
      expect(domainNode.componentId).toBe("COMP-001");
      expect(domainNode.exports).toEqual([
        "Bookmark",
        "BookmarkEntity",
        "MAX_TAGS",
        "MIN_TAGS",
        "Role",
        "TagList",
        "normalizeTag"
      ]);

      const dbNode = graph.nodes.find((n) => n.file === "src/db/repo.ts")!;
      expect(dbNode.layer).toBe("data");
      expect(dbNode.exports).toEqual(["*", "Bookmark", "Repo"]);
      expect(dbNode.imports).toContain("src/domain/bookmark.ts");
      expect(dbNode.imports).toContain("node:fs");
      expect(dbNode.imports).toContain("src/db/missingSub.ts");

      const uiNode = graph.nodes.find((n) => n.file === "src/ui/View.tsx")!;
      expect(uiNode.imports).toContain("src/service/nested/index.ts");

      const miscNode = graph.nodes.find((n) => n.file === "src/misc/util.ts")!;
      expect(miscNode.layer).toBe("app");
      expect(miscNode.exports).toEqual(["default", "localOnly"]);

      // Cover anonymous default export function and exported namespace declaration
      const edgeNode = parseTsSourceNode(
        "src/api/edge.ts",
        "export default function() {}\nexport namespace InternalNs { export const v = 1; }\n",
        new Set(["src/api/edge.ts"]),
        { layer: "api" }
      );
      expect(edgeNode.exports).toEqual(["default"]);

      // Validate layer rules: undeclared 'app' layer + forbidden ui -> data if added
      const violations = validateLayerRules(graph, {
        layers: [
          { name: "domain", allowedImports: [] },
          { name: "data", allowedImports: ["domain"] },
          { name: "service", allowedImports: [] }, // service importing data will violate!
          { name: "ui", allowedImports: ["domain", "service"] }
        ]
      });
      expect(violations.some((v) => v.includes("undeclared layer 'app'"))).toBe(true);
      expect(violations.some((v) => v.includes("Layer violation"))).toBe(true);

      // 1-hop context slice around src/db/repo.ts includes its outgoing import (domain) and incoming importer (service)
      const slice = getOneHopContextFiles(graph, ["src/db/repo.ts"]);
      expect(slice).toEqual([
        "src/db/repo.ts",
        "src/domain/bookmark.ts",
        "src/service/nested/index.ts"
      ]);
    });
  });

  describe("Tasks DAG & Database Schema Validators", () => {
    it("detects duplicate IDs, >6 files/task, self/unknown dependencies, and cycles, and computes topological order", () => {
      const valid = validateTasksDag({
        schemaVersion: "1.0",
        tasks: [
          {
            id: "TASK-002",
            title: "Service",
            componentId: "COMP-001",
            reqIds: ["REQ-001"],
            dependsOn: ["TASK-001"],
            files: ["src/b.ts"],
            status: "pending"
          },
          {
            id: "TASK-001",
            title: "Domain",
            componentId: "COMP-001",
            reqIds: ["REQ-001"],
            dependsOn: [],
            files: ["src/a.ts"],
            status: "pending"
          },
          {
            id: "TASK-003",
            title: "API",
            componentId: "COMP-001",
            reqIds: ["REQ-001"],
            dependsOn: ["TASK-001", "TASK-002"],
            files: ["src/c.ts"],
            status: "pending"
          }
        ]
      });
      expect(valid.valid).toBe(true);
      expect(valid.topologicalOrder).toEqual(["TASK-001", "TASK-002", "TASK-003"]);

      const structuralErrs = validateTasksDag(
        {
          schemaVersion: "1.0",
          tasks: [
            {
              id: "TASK-001",
              title: "Too big",
              componentId: "COMP-001",
              reqIds: ["REQ-001"],
              dependsOn: ["TASK-001", "TASK-999"],
              files: ["1.ts", "2.ts", "3.ts", "4.ts", "5.ts", "6.ts", "7.ts"],
              status: "pending"
            },
            {
              id: "TASK-001",
              title: "Dup",
              componentId: "COMP-001",
              reqIds: ["REQ-001"],
              dependsOn: [],
              files: ["1.ts"],
              status: "pending"
            }
          ]
        },
        6
      );
      expect(structuralErrs.valid).toBe(false);
      expect(structuralErrs.errors).toHaveLength(4);

      const cycle = validateTasksDag({
        schemaVersion: "1.0",
        tasks: [
          {
            id: "TASK-001",
            title: "A",
            componentId: "COMP-001",
            reqIds: ["REQ-001"],
            dependsOn: ["TASK-003"],
            files: ["a.ts"],
            status: "pending"
          },
          {
            id: "TASK-002",
            title: "B",
            componentId: "COMP-001",
            reqIds: ["REQ-001"],
            dependsOn: ["TASK-001"],
            files: ["b.ts"],
            status: "pending"
          },
          {
            id: "TASK-003",
            title: "C",
            componentId: "COMP-001",
            reqIds: ["REQ-001"],
            dependsOn: ["TASK-002"],
            files: ["c.ts"],
            status: "pending"
          }
        ]
      });
      expect(cycle.valid).toBe(false);
      expect(cycle.errors[0]).toContain("Cycle detected");
    });

    it("validates DB primary keys, duplicate tables/columns, and foreign key references", () => {
      const dbErrors = validateDbDesign({
        schemaVersion: "1.0",
        dialect: "postgresql",
        tables: [
          {
            name: "users",
            primaryKey: "id",
            columns: [
              { name: "id", type: "uuid", nullable: true },
              { name: "id", type: "uuid", nullable: false }
            ],
            indexes: [],
            reqIds: ["REQ-001"]
          },
          {
            name: "users",
            primaryKey: "id",
            columns: [{ name: "id", type: "uuid", nullable: false }],
            indexes: [],
            reqIds: ["REQ-001"]
          },
          {
            name: "items",
            primaryKey: "missing_pk",
            columns: [
              { name: "user_id", type: "uuid", nullable: false, references: "badformat" },
              { name: "other_id", type: "uuid", nullable: false, references: "ghost.id" }
            ],
            indexes: [],
            reqIds: ["REQ-001"]
          }
        ],
        migrations: []
      });
      expect(dbErrors).toHaveLength(6);
    });
  });

  describe("Phases 3 & 4 End-to-End Flow, Deterministic QA Audit & Gate (b)", () => {
    async function bootstrapFrozenWorkspace(dir: string, lang: "en" | "vi" = "en") {
      initWorkspace(dir, { project: "BookmarkVault", language: lang });
      await runPhase1Intake(dir, {
        idea:
          lang === "vi"
            ? "Ứng dụng quản lý bookmark cho thành viên nhóm có đăng nhập và phân quyền RBAC để lưu URL HTTPS."
            : "Build a shared team bookmark vault where authenticated members with RBAC roles save and search HTTPS links by tag."
      });
      await runPhase2ProductOwner(dir);
      freezeRequirements(dir, { approvedBy: "po" });
    }

    it("enforces Gate (a) & freeze preconditions, blocks destructive migrations unless overridden, and upgrades code-graph from real TS AST", async () => {
      initWorkspace(workspaceDir, { project: "GuardTest" });
      await expect(runPhase3ArchitectDba(workspaceDir)).rejects.toThrow(/before Gate \(a\)/);

      approveHumanGate(workspaceDir, "a");
      await expect(runPhase3ArchitectDba(workspaceDir)).rejects.toThrow(
        /requirement freeze check failed/
      );

      const cleanDir = mkdtempSync(join(tmpdir(), "sdd-m4-p3-"));
      try {
        await bootstrapFrozenWorkspace(cleanDir, "vi");

        // Destructive SQL migration blocked by default
        const cfg = loadConfig(cleanDir);
        const destructivePayload = JSON.parse(
          defaultRoleMockHandler({
            role: "architect_dba",
            model: "m",
            systemPrompt: "Tiếng Việt",
            userPrompt: "REQ-001 REQ-002 REQ-003 REQ-004"
          })
        );
        destructivePayload.dbDesign.migrations.push({
          id: "002_drop",
          description: "Drop legacy column",
          sql: "ALTER TABLE bookmarks DROP COLUMN legacy;",
          destructive: true
        });
        delete destructivePayload.codeGraph.nodes[0].componentId;
        // Fix REQ-004 to only REQ-001..003 for subsequent QA test, while testing >3 reqIds branch in defaultRoleMockHandler above!
        const destructiveRouter = new RoleModelRouter(
          cleanDir,
          cfg,
          new BudgetLedger(cleanDir, cfg.budget),
          { mockHandler: () => JSON.stringify(destructivePayload) }
        );

        await expect(
          runPhase3ArchitectDba(cleanDir, { router: destructiveRouter })
        ).rejects.toThrow(/Blocked destructive SQL migration/);
        expect(loadState(cleanDir).phases[3].status).toBe("FAILED");

        // Allowed only when BOTH allowDestructiveMigration AND manualBackupConfirmed are true
        const allowedRes = await runPhase3ArchitectDba(cleanDir, {
          router: destructiveRouter,
          allowDestructiveMigration: true,
          manualBackupConfirmed: true
        });
        expect(allowedRes.topologicalTaskOrder).toEqual(["TASK-001", "TASK-002", "TASK-003"]);

        // Pre-existing TS files under src/ trigger real AST extraction in Phase 3 (and empty src/ keeps design graph)
        mkdirSync(join(cleanDir, "src", "domain"), { recursive: true });
        const emptySrcRes = await runPhase3ArchitectDba(cleanDir);
        expect(emptySrcRes.codeGraph.generatedFrom).toBe("design");

        writeFileSync(
          join(cleanDir, "src", "domain", "bookmark.ts"),
          "export const BOOKMARK_VERSION = 1;\n"
        );
        const astSrcRes = await runPhase3ArchitectDba(cleanDir, { scanSrcDirs: ["src"] });
        expect(astSrcRes.codeGraph.generatedFrom).toBe("typescript-ast");
        expect(astSrcRes.codeGraph.nodes[0]?.exports).toEqual(["BOOKMARK_VERSION"]);
      } finally {
        rmSync(cleanDir, { recursive: true, force: true });
      }
    });

    it("catches orphan REQs, unknown references, missing checklist citations, and destructive SQL in Phase 4 QA Review", async () => {
      await bootstrapFrozenWorkspace(workspaceDir, "en");

      // Phase 4 fails before Phase 3 completes
      await expect(runPhase4QaReview(workspaceDir)).rejects.toThrow(/before Phase 3/);
      expect(() => approveDesignGateB(workspaceDir)).toThrow(/missing \.spec\/qa-review\.json/);

      await runPhase3ArchitectDba(workspaceDir);

      // Tamper requirements.json to test Phase 4 freeze drift guard
      const origReq = readFileSync(getRequirementsPath(workspaceDir), "utf8");
      writeFileSync(getRequirementsPath(workspaceDir), `${origReq}\n`);
      await expect(runPhase4QaReview(workspaceDir)).rejects.toThrow(
        /requirement freeze check failed/
      );
      writeFileSync(getRequirementsPath(workspaceDir), origReq);

      // Direct unit coverage of runDeterministicDesignAudit blocker branches
      const auditRes = runDeterministicDesignAudit({
        activeReqIds: ["REQ-001", "REQ-002"],
        architecture: {
          schemaVersion: "1.0",
          stack: "TS",
          layers: [{ name: "domain", allowedImports: [] }],
          components: [
            {
              id: "COMP-001",
              name: "OnlyReq1AndGhost",
              layer: "domain",
              responsibility: "Handles REQ-001",
              reqIds: ["REQ-001", "REQ-999"]
            }
          ]
        },
        dbDesign: {
          schemaVersion: "1.0",
          dialect: "postgresql",
          tables: [
            {
              name: "bad_pk",
              primaryKey: "missing",
              columns: [{ name: "x", type: "int", nullable: false }],
              indexes: [],
              reqIds: ["REQ-001"]
            }
          ],
          migrations: [
            { id: "m1", description: "drop", sql: "DROP TABLE old;", destructive: true }
          ]
        },
        codeGraph: {
          schemaVersion: "1.0",
          generatedFrom: "design",
          nodes: [{ file: "src/x.ts", layer: "undeclared", exports: [], imports: [] }]
        },
        tasks: {
          schemaVersion: "1.0",
          tasks: [
            {
              id: "TASK-001",
              title: "Ghost refs",
              componentId: "COMP-999",
              reqIds: ["REQ-001", "REQ-888"],
              dependsOn: ["TASK-001"],
              files: ["src/x.ts"],
              status: "pending"
            }
          ]
        },
        testCases: [
          {
            id: "TC-001",
            title: "Ghost TC",
            req_ids: ["REQ-001", "REQ-777"],
            level: "unit",
            test_type: "functional",
            technique: "use-case",
            risk_priority: "P1",
            automation_status: "planned",
            steps: ["run"],
            expected_result: "pass"
          }
        ],
        checklistCitations: [
          { checklist: "database-checklist", item: "PK", evidence: "checked" }
        ],
        maxFilesPerTask: 6,
        allowDestructiveMigration: false
      });
      expect(auditRes.traceabilityComplete).toBe(false);
      expect(auditRes.findings.length).toBeGreaterThanOrEqual(11);

      // Simulate rubber-stamped / incomplete Phase 4 LLM response (missing REQ-003 TC & missing checklist citation)
      const cfg = loadConfig(workspaceDir);
      const incompleteQaRouter = new RoleModelRouter(
        workspaceDir,
        cfg,
        new BudgetLedger(workspaceDir, cfg.budget),
        {
          mockHandler: () =>
            JSON.stringify({
              testCases: [
                {
                  id: "TC-001",
                  title: "Only REQ-001",
                  req_ids: ["REQ-001"],
                  req_versions: { "REQ-001": 1 },
                  level: "unit",
                  test_type: "functional",
                  technique: "equivalence-partitioning",
                  risk_priority: "P1",
                  automation_status: "planned",
                  steps: ["Step 1"],
                  expected_result: "Pass"
                }
              ],
              checklistCitations: [
                { checklist: "database-checklist", item: "Primary keys", evidence: "verified PKs" }
              ]
            })
        }
      );

      const rejected = await runPhase4QaReview(workspaceDir, { router: incompleteQaRouter });
      expect(rejected.approved).toBe(false);
      expect(rejected.review.verdict).toBe("REJECTED");
      expect(() => approveDesignGateB(workspaceDir)).toThrow(/verdict is REJECTED/);

      // Full valid Phase 4 run (also cover Vietnamese prompt branch & empty REQ prompt fallback)
      expect(
        defaultRoleMockHandler({
          role: "architect_dba",
          model: "m",
          systemPrompt: "sys",
          userPrompt: "no-reqs-listed"
        })
      ).toContain("REQ-001");
      expect(
        defaultRoleMockHandler({
          role: "architect_dba",
          model: "m",
          systemPrompt: "sys",
          userPrompt: "only REQ-010"
        })
      ).toContain("REQ-010");

      const approved = await runPhase4QaReview(workspaceDir);
      expect(approved.approved).toBe(true);
      expect(approved.waitingForGateB).toBe(true);
      expect(approved.review.verdict).toBe("APPROVED");
      expect(approved.review.traceabilityComplete).toBe(true);

      // Approve Gate (b) transitions Phase 4 to COMPLETED and advances currentPhase to 5
      approveDesignGateB(workspaceDir);
      expect(loadState(workspaceDir).gates.b.approved).toBe(true);
      expect(loadState(workspaceDir).currentPhase).toBe(5);

      // Also cover Vietnamese Phase 4 prompt branch & missing checklist refs dir fallback
      const viDir = mkdtempSync(join(tmpdir(), "sdd-m4-vi-"));
      try {
        await bootstrapFrozenWorkspace(viDir, "vi");
        await runPhase3ArchitectDba(viDir);
        // Add target-repo quality.py without software-design-review/references to cover existsSync(path) === false
        mkdirSync(join(viDir, ".agents", "skills", "quality-app", "scripts"), { recursive: true });
        writeFileSync(
          join(viDir, ".agents", "skills", "quality-app", "scripts", "quality.py"),
          readFileSync(
            join(process.cwd(), "vendor", "quality-app-skill", "tools", "quality.py"),
            "utf8"
          )
        );
        mkdirSync(join(viDir, ".agents", "skills", "quality-app", "schemas"), { recursive: true });
        for (const s of [
          "requirements",
          "test-cases",
          "quality-gates",
          "security-findings",
          "perf-results",
          "flaky-report"
        ]) {
          writeFileSync(
            join(viDir, ".agents", "skills", "quality-app", "schemas", `${s}.schema.json`),
            readFileSync(
              join(process.cwd(), "vendor", "quality-app-skill", "schemas", `${s}.schema.json`),
              "utf8"
            )
          );
        }
        const viQa = await runPhase4QaReview(viDir);
        expect(viQa.approved).toBe(true);
      } finally {
        rmSync(viDir, { recursive: true, force: true });
      }
    });

    it("exercises CLI commands for design, qa-review (rejected & approved), and gate approve b", async () => {
      const out: string[] = [];
      const err: string[] = [];
      const io = {
        stdout: (m: string) => out.push(m),
        stderr: (m: string) => err.push(m),
        cwd: workspaceDir
      };

      await bootstrapFrozenWorkspace(workspaceDir, "en");
      expect(
        await runCli(
          ["design", "--allow-destructive-migration", "--confirm-backup"],
          io
        )
      ).toBe(0);
      expect(out.at(-1)).toContain("Phase 3 (Architect & DBA) COMPLETED");

      expect(await runCli(["design"], io)).toBe(0);
      expect(await runCli(["qa-review"], io)).toBe(0);
      expect(out.at(-1)).toContain("verdict=APPROVED");

      // Simulate rejected review exit code 1 via CLI when qa-review returns approved=false
      const origReq = readFileSync(getRequirementsPath(workspaceDir), "utf8");
      const reqObj = JSON.parse(origReq) as {
        requirements: { id: string; status: string }[];
      };
      reqObj.requirements[0]!.status = "deprecated";
      // Keep original frozen file for CLI approve gate b first
      expect(
        await runCli(["gate", "approve", "b", "--by", "qa-lead", "--note", "Ship design"], io)
      ).toBe(0);
      expect(loadState(workspaceDir).phases[4].status).toBe("COMPLETED");
      expect(existsSync(getQaReviewPath(workspaceDir))).toBe(true);
      expect(await runCli(["gate", "approve", "b"], io)).toBe(0);

      // Cover CLI qa-review returning exit code 1 when rejected (e.g., component removed from architecture.json)
      const archPath = join(workspaceDir, ".spec", "architecture.json");
      const archDoc = JSON.parse(readFileSync(archPath, "utf8")) as {
        components: { reqIds: string[] }[];
      };
      archDoc.components = archDoc.components.slice(0, 1);
      writeFileSync(archPath, JSON.stringify(archDoc, null, 2));
      expect(await runCli(["qa-review"], io)).toBe(1);
      expect(out.at(-1)).toContain("verdict=REJECTED");
    });
  });
});
