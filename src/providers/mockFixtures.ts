import type { LlmRequest } from "./adapters.js";

function extractReqIdsFromPrompt(prompt: string): string[] {
  const matches = prompt.match(/REQ-\d{3,}/g) ?? [];
  const unique = [...new Set(matches)].sort();
  return unique.length > 0 ? unique : ["REQ-001", "REQ-002", "REQ-003"];
}

export function defaultRoleMockHandler(request: LlmRequest): string {
  const isVi =
    request.systemPrompt.includes("Tiếng Việt") || request.userPrompt.includes("[LANG=vi]");

  if (request.role === "intake") {
    return JSON.stringify({
      useCases: isVi
        ? [
            {
              id: "UC-001",
              actor: "Thành viên nhóm",
              goal: "Lưu và gắn thẻ liên kết bookmark chung",
              outcome: "Bookmark được lưu trữ an toàn và tìm kiếm được theo thẻ"
            },
            {
              id: "UC-002",
              actor: "Quản trị viên nhóm",
              goal: "Quản lý quyền truy cập theo vai trò (RBAC)",
              outcome: "Chỉ thành viên đã xác thực mới xem và sửa được kho dữ liệu"
            }
          ]
        : [
            {
              id: "UC-001",
              actor: "Team Member",
              goal: "Save and tag shared bookmark URLs",
              outcome: "Bookmark is persisted and searchable by tag"
            },
            {
              id: "UC-002",
              actor: "Team Admin",
              goal: "Manage role-based access control (RBAC)",
              outcome: "Only authenticated members can view or mutate team bookmarks"
            }
          ],
      ambiguities: [],
      confirmations: isVi
        ? ["Ứng dụng yêu cầu xác thực thành viên và phân quyền RBAC"]
        : ["Application enforces authenticated team membership and RBAC"]
    });
  }

  if (request.role === "product_owner") {
    const match = /PROJECT_NAME:\s*(.+)/i.exec(request.userPrompt);
    const project = match?.[1]?.trim() || "SDD Project";
    return JSON.stringify({
      requirements: {
        schema_version: "1.1",
        project,
        requirements: [
          {
            id: "REQ-001",
            title: isVi ? "Tạo và gắn thẻ bookmark" : "Create and tag team bookmarks",
            type: "functional",
            description: isVi
              ? "Thành viên đã xác thực có thể lưu URL hợp lệ kèm tiêu đề và danh sách thẻ."
              : "Authenticated team members can save valid HTTPS URLs with titles and normalized tags.",
            status: "approved",
            priority: "Must",
            acceptance_criteria: [
              {
                given: isVi ? "thành viên đã đăng nhập" : "an authenticated team member",
                when: isVi
                  ? "gửi URL HTTPS hợp lệ và thẻ"
                  : "they submit a valid HTTPS URL and tags",
                then: isVi
                  ? "bookmark được lưu và trả về mã 201"
                  : "the bookmark is persisted and returned with HTTP 201"
              }
            ],
            owner: "Product Owner",
            source: "Intake UC-001",
            version: 1,
            tags: ["bookmarks", "core"]
          },
          {
            id: "REQ-002",
            title: isVi
              ? "Tìm kiếm và lọc bookmark theo thẻ"
              : "Search and filter bookmarks by tag",
            type: "functional",
            description: isVi
              ? "Thành viên có thể lọc danh sách bookmark theo thẻ hoặc từ khóa tiêu đề."
              : "Team members can filter and search saved bookmarks by tag and title keyword.",
            status: "approved",
            priority: "Must",
            depends_on: ["REQ-001"],
            acceptance_criteria: [
              {
                given: isVi ? "kho có các bookmark đã gắn thẻ" : "saved bookmarks with tags exist",
                when: isVi ? "truy vấn theo thẻ cụ thể" : "the member filters by a tag",
                then: isVi
                  ? "chỉ các bookmark khớp thẻ được trả về"
                  : "only matching team bookmarks are returned"
              }
            ],
            owner: "Product Owner",
            source: "Intake UC-001",
            version: 1,
            tags: ["search"]
          },
          {
            id: "REQ-003",
            title: isVi
              ? "Kiểm soát truy cập RBAC an toàn"
              : "Enforce RBAC and tenant isolation",
            type: "nfr",
            nfr_category: "security",
            description: isVi
              ? "Mọi API phải kiểm tra phiên đăng nhập và quyền vai trò trước khi đọc hoặc ghi dữ liệu."
              : "All bookmark endpoints enforce session authentication, RBAC roles, and team isolation.",
            status: "approved",
            priority: "Must",
            depends_on: ["REQ-001"],
            acceptance_criteria: [
              {
                given: isVi
                  ? "yêu cầu chưa xác thực hoặc sai nhóm"
                  : "an unauthenticated or cross-team request",
                when: isVi ? "gọi bất kỳ endpoint bookmark nào" : "any bookmark endpoint is called",
                then: isVi
                  ? "hệ thống từ chối với mã 401 hoặc 403"
                  : "access is denied with HTTP 401 or 403"
              }
            ],
            owner: "Product Owner",
            source: "Intake UC-002",
            version: 1,
            tags: ["security", "rbac"]
          }
        ]
      },
      qualityGates: {
        schema_version: "1.1",
        min_requirement_coverage_pct: 100,
        min_must_coverage_pct: 100,
        min_pass_rate_pct: 100,
        max_failed_tests: 0,
        max_blocked_tests: 0,
        max_orphan_requirements: 0,
        max_orphan_tests: 0,
        require_all_must_verified: true,
        max_new_critical_security: 0,
        max_new_high_security: 0
      }
    });
  }

  if (request.role === "architect_dba") {
    const reqIds = extractReqIdsFromPrompt(request.userPrompt);
    const r1 = reqIds[0]!;
    const r2 = reqIds[1] ?? r1;
    const r3 = reqIds[2] ?? r1;
    const extraReqs = reqIds.slice(3);

    return JSON.stringify({
      architecture: {
        schemaVersion: "1.0",
        stack: "TypeScript + Node.js 22 + PostgreSQL (Neon) + Azure Container Apps",
        layers: [
          { name: "domain", allowedImports: [] },
          { name: "data", allowedImports: ["domain"] },
          { name: "service", allowedImports: ["domain", "data"] },
          { name: "api", allowedImports: ["domain", "service"] }
        ],
        components: [
          {
            id: "COMP-001",
            name: "BookmarkDomainAndRepo",
            layer: "data",
            responsibility: "Bookmark entity validation, tag normalization, and team-scoped persistence",
            reqIds: [r1, ...extraReqs]
          },
          {
            id: "COMP-002",
            name: "BookmarkSearchService",
            layer: "service",
            responsibility: "Tag and keyword search filtering within an authenticated team",
            reqIds: [r2]
          },
          {
            id: "COMP-003",
            name: "RbacBookmarkApi",
            layer: "api",
            responsibility: "Session authentication, RBAC role guard, and REST handlers",
            reqIds: [r3]
          }
        ]
      },
      dbDesign: {
        schemaVersion: "1.0",
        dialect: "postgresql",
        tables: [
          {
            name: "teams",
            primaryKey: "id",
            columns: [
              { name: "id", type: "uuid", nullable: false },
              { name: "name", type: "text", nullable: false }
            ],
            indexes: ["idx_teams_name"],
            reqIds: [r3]
          },
          {
            name: "bookmarks",
            primaryKey: "id",
            columns: [
              { name: "id", type: "uuid", nullable: false },
              { name: "team_id", type: "uuid", nullable: false, references: "teams.id" },
              { name: "url", type: "text", nullable: false },
              { name: "title", type: "text", nullable: false },
              { name: "tags", type: "text[]", nullable: false }
            ],
            indexes: ["idx_bookmarks_team_id", "idx_bookmarks_tags_gin"],
            reqIds: [r1, r2]
          }
        ],
        migrations: [
          {
            id: "001_init_vault",
            description: "Create teams and bookmarks tables with indexes",
            sql: "CREATE TABLE teams (id UUID PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE bookmarks (id UUID PRIMARY KEY, team_id UUID NOT NULL REFERENCES teams(id), url TEXT NOT NULL, title TEXT NOT NULL, tags TEXT[] NOT NULL);",
            destructive: false
          }
        ]
      },
      codeGraph: {
        schemaVersion: "1.0",
        generatedFrom: "design",
        nodes: [
          {
            file: "src/domain/bookmark.ts",
            layer: "domain",
            componentId: "COMP-001",
            exports: ["Bookmark", "normalizeTags", "validateHttpsUrl"],
            imports: []
          },
          {
            file: "src/data/bookmarkRepo.ts",
            layer: "data",
            componentId: "COMP-001",
            exports: ["InMemoryBookmarkRepo"],
            imports: ["src/domain/bookmark.ts"]
          },
          {
            file: "src/service/bookmarkService.ts",
            layer: "service",
            componentId: "COMP-002",
            exports: ["BookmarkService"],
            imports: ["src/domain/bookmark.ts", "src/data/bookmarkRepo.ts"]
          },
          {
            file: "src/api/bookmarkController.ts",
            layer: "api",
            componentId: "COMP-003",
            exports: ["BookmarkController"],
            imports: ["src/domain/bookmark.ts", "src/service/bookmarkService.ts"]
          }
        ]
      },
      tasks: {
        schemaVersion: "1.0",
        tasks: [
          {
            id: "TASK-001",
            title: "Implement bookmark domain validation and team-scoped repository",
            componentId: "COMP-001",
            reqIds: [r1, ...extraReqs],
            dependsOn: [],
            files: ["src/domain/bookmark.ts", "src/data/bookmarkRepo.ts"],
            status: "pending"
          },
          {
            id: "TASK-002",
            title: "Implement tag and keyword search service",
            componentId: "COMP-002",
            reqIds: [r2],
            dependsOn: ["TASK-001"],
            files: ["src/service/bookmarkService.ts"],
            status: "pending"
          },
          {
            id: "TASK-003",
            title: "Implement RBAC guard and bookmark API controller",
            componentId: "COMP-003",
            reqIds: [r3],
            dependsOn: ["TASK-002"],
            files: ["src/api/bookmarkController.ts"],
            status: "pending"
          }
        ]
      }
    });
  }

  if (request.role === "senior_qa_review") {
    const reqIds = extractReqIdsFromPrompt(request.userPrompt);
    const techniques = [
      "equivalence-partitioning",
      "boundary-value-analysis",
      "decision-table"
    ] as const;

    const testCases = reqIds.map((reqId, idx) => ({
      id: `TC-${String(idx + 1).padStart(3, "0")}`,
      title: `Verify ${reqId} behavior and boundary conditions`,
      req_ids: [reqId],
      level: idx === 2 ? "system" : "unit",
      test_type: idx === 2 ? "security" : "functional",
      technique: techniques[idx % techniques.length],
      risk_priority: idx === 2 ? "P0" : "P1",
      automation_status: "planned",
      steps: [
        `Prepare valid and invalid inputs for ${reqId}`,
        `Execute component operation and assert expected contract`
      ],
      expected_result: `${reqId} acceptance criteria hold with zero unauthorized access`
    }));

    return JSON.stringify({
      testCases,
      checklistCitations: [
        {
          checklist: "database-checklist",
          item: "Primary keys, non-null constraints, and foreign key indexes",
          evidence: "bookmarks.team_id references teams.id with idx_bookmarks_team_id and GIN tag index"
        },
        {
          checklist: "security-checklist",
          item: "Authentication, RBAC authorization, and tenant isolation",
          evidence: "COMP-003 RbacBookmarkApi enforces session & team isolation for REQ-003"
        },
        {
          checklist: "integration-checklist",
          item: "Strict layered boundaries and idempotent migration contract",
          evidence: "domain -> data -> service -> api acyclic imports verified in code-graph.json"
        }
      ],
      findings: []
    });
  }

  if (request.role === "senior_dev") {
    const taskIdMatch = /"id":\s*"(TASK-\d{3,})"/.exec(request.userPrompt);
    const taskId = taskIdMatch?.[1] ?? "TASK-001";

    if (taskId === "TASK-001") {
      return JSON.stringify({
        files: [
          {
            path: "src/domain/bookmark.ts",
            kind: "implementation",
            content: [
              "export interface Bookmark {",
              "  id: string;",
              "  teamId: string;",
              "  url: string;",
              "  title: string;",
              "  tags: string[];",
              "}",
              "",
              "export function validateHttpsUrl(url: string): boolean {",
              "  return /^https:\\/\\/[^\\s/$.?#].[^\\s]*$/i.test(url);",
              "}",
              "",
              "export function normalizeTags(tags: readonly string[]): string[] {",
              "  return [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].sort();",
              "}"
            ].join("\n")
          },
          {
            path: "src/data/bookmarkRepo.ts",
            kind: "implementation",
            content: [
              'import type { Bookmark } from "../domain/bookmark.js";',
              "",
              "export class InMemoryBookmarkRepo {",
              "  private readonly items: Bookmark[] = [];",
              "  public save(item: Bookmark): Bookmark {",
              "    this.items.push(item);",
              "    return item;",
              "  }",
              "  public listByTeam(teamId: string): Bookmark[] {",
              "    return this.items.filter((b) => b.teamId === teamId);",
              "  }",
              "}"
            ].join("\n")
          },
          {
            path: "tests/unit/task-001.test.ts",
            kind: "test",
            content: [
              'import { describe, expect, it } from "vitest";',
              'import { normalizeTags, validateHttpsUrl } from "../../src/domain/bookmark.js";',
              'import { InMemoryBookmarkRepo } from "../../src/data/bookmarkRepo.js";',
              "",
              'describe("TASK-001 Bookmark domain & repo", () => {',
              '  it("validates HTTPS URLs and normalizes tags per team", () => {',
              '    expect(validateHttpsUrl("https://example.com/docs")).toBe(true);',
              '    expect(validateHttpsUrl("http://insecure.local")).toBe(false);',
              '    expect(normalizeTags([" TypeScript ", "typescript", ""])).toEqual(["typescript"]);',
              "    const repo = new InMemoryBookmarkRepo();",
              '    repo.save({ id: "b1", teamId: "t1", url: "https://a.com", title: "A", tags: ["ts"] });',
              '    expect(repo.listByTeam("t1")).toHaveLength(1);',
              '    expect(repo.listByTeam("t2")).toHaveLength(0);',
              "  });",
              "});"
            ].join("\n")
          }
        ]
      });
    }

    if (taskId === "TASK-002") {
      return JSON.stringify({
        files: [
          {
            path: "src/service/bookmarkService.ts",
            kind: "implementation",
            content: [
              'import { type Bookmark, normalizeTags, validateHttpsUrl } from "../domain/bookmark.js";',
              'import { InMemoryBookmarkRepo } from "../data/bookmarkRepo.js";',
              "",
              "export class BookmarkService {",
              "  constructor(private readonly repo: InMemoryBookmarkRepo) {}",
              "  public create(teamId: string, url: string, title: string, tags: string[]): Bookmark {",
              "    if (!validateHttpsUrl(url)) {",
              '      throw new Error("HTTPS URL required");',
              "    }",
              "    return this.repo.save({",
              "      id: `bm-${this.repo.listByTeam(teamId).length + 1}`,",
              "      teamId,",
              "      url,",
              "      title,",
              "      tags: normalizeTags(tags)",
              "    });",
              "  }",
              "  public search(teamId: string, tag?: string, keyword?: string): Bookmark[] {",
              "    return this.repo.listByTeam(teamId).filter((b) => {",
              "      const tagOk = !tag || b.tags.includes(tag.toLowerCase());",
              "      const kwOk = !keyword || b.title.toLowerCase().includes(keyword.toLowerCase());",
              "      return tagOk && kwOk;",
              "    });",
              "  }",
              "}"
            ].join("\n")
          },
          {
            path: "tests/unit/task-002.test.ts",
            kind: "test",
            content: [
              'import { describe, expect, it } from "vitest";',
              'import { InMemoryBookmarkRepo } from "../../src/data/bookmarkRepo.js";',
              'import { BookmarkService } from "../../src/service/bookmarkService.js";',
              "",
              'describe("TASK-002 BookmarkSearchService", () => {',
              '  it("creates and filters bookmarks by tag and keyword", () => {',
              "    const svc = new BookmarkService(new InMemoryBookmarkRepo());",
              '    svc.create("t1", "https://neon.tech", "Neon Docs", ["db", "postgres"]);',
              '    expect(svc.search("t1", "postgres", "neon")).toHaveLength(1);',
              '    expect(() => svc.create("t1", "ftp://bad", "Bad", [])).toThrow(/HTTPS/);',
              "  });",
              "});"
            ].join("\n")
          }
        ]
      });
    }

    return JSON.stringify({
      files: [
        {
          path: "src/api/bookmarkController.ts",
          kind: "implementation",
          content: [
            'import type { Bookmark } from "../domain/bookmark.js";',
            'import { BookmarkService } from "../service/bookmarkService.js";',
            "",
            "export interface SessionContext {",
            "  authenticated: boolean;",
            "  teamId: string;",
            '  role: "admin" | "member" | "viewer";',
            "}",
            "",
            "export class BookmarkController {",
            "  constructor(private readonly service: BookmarkService) {}",
            "  public postBookmark(ctx: SessionContext, url: string, title: string, tags: string[]): { status: number; data?: Bookmark } {",
            "    if (!ctx.authenticated) return { status: 401 };",
            '    if (ctx.role === "viewer") return { status: 403 };',
            "    return { status: 201, data: this.service.create(ctx.teamId, url, title, tags) };",
            "  }",
            "  public getBookmarks(ctx: SessionContext, reqTeamId: string, tag?: string): { status: number; data?: Bookmark[] } {",
            "    if (!ctx.authenticated) return { status: 401 };",
            "    if (ctx.teamId !== reqTeamId) return { status: 403 };",
            "    return { status: 200, data: this.service.search(ctx.teamId, tag) };",
            "  }",
            "}"
          ].join("\n")
        },
        {
          path: "tests/unit/task-003.test.ts",
          kind: "test",
          content: [
            'import { describe, expect, it } from "vitest";',
            'import { InMemoryBookmarkRepo } from "../../src/data/bookmarkRepo.js";',
            'import { BookmarkService } from "../../src/service/bookmarkService.js";',
            'import { BookmarkController } from "../../src/api/bookmarkController.js";',
            "",
            'describe("TASK-003 RbacBookmarkApi", () => {',
            '  it("enforces authentication, RBAC roles, and team tenant isolation", () => {',
            "    const ctrl = new BookmarkController(new BookmarkService(new InMemoryBookmarkRepo()));",
            '    expect(ctrl.postBookmark({ authenticated: false, teamId: "t1", role: "member" }, "https://a.com", "A", []).status).toBe(401);',
            '    expect(ctrl.postBookmark({ authenticated: true, teamId: "t1", role: "viewer" }, "https://a.com", "A", []).status).toBe(403);',
            '    expect(ctrl.postBookmark({ authenticated: true, teamId: "t1", role: "member" }, "https://a.com", "A", ["ops"]).status).toBe(201);',
            '    expect(ctrl.getBookmarks({ authenticated: true, teamId: "t1", role: "member" }, "t2").status).toBe(403);',
            '    expect(ctrl.getBookmarks({ authenticated: true, teamId: "t1", role: "member" }, "t1", "ops").data).toHaveLength(1);',
            "  });",
            "});"
          ].join("\n")
        }
      ]
    });
  }

  if (request.role === "qa_automation") {
    const tcMatches = [...request.userPrompt.matchAll(/"id":\s*"(TC-\d{3,})"[\s\S]*?"req_ids":\s*\[\s*"(REQ-\d{3,})"/g)];
    const pairs =
      tcMatches.length > 0
        ? tcMatches.map((m) => ({ tcId: m[1]!, reqId: m[2]! }))
        : [
            { tcId: "TC-001", reqId: "REQ-001" },
            { tcId: "TC-002", reqId: "REQ-002" },
            { tcId: "TC-003", reqId: "REQ-003" }
          ];

    return JSON.stringify({
      automationFiles: [
        {
          path: "tests/automation/bookmarkVault.spec.ts",
          content: [
            'import { describe, expect, it } from "vitest";',
            'import { InMemoryBookmarkRepo } from "../../src/data/bookmarkRepo.js";',
            'import { BookmarkService } from "../../src/service/bookmarkService.js";',
            'import { BookmarkController } from "../../src/api/bookmarkController.js";',
            "",
            'describe("QA Automation Traceability Suite", () => {',
            ...pairs.map(
              (p) =>
                `  it("[${p.reqId}][${p.tcId}] verifies end-to-end requirement contract", () => {\n    const ctrl = new BookmarkController(new BookmarkService(new InMemoryBookmarkRepo()));\n    const created = ctrl.postBookmark({ authenticated: true, teamId: "team-a", role: "admin" }, "https://example.org", "Org", ["qa"]);\n    expect(created.status).toBe(201);\n  });`
            ),
            "});"
          ].join("\n")
        }
      ],
      executions: pairs.map((p) => ({
        tcId: p.tcId,
        reqIds: [p.reqId],
        title: `Verify ${p.reqId} end-to-end contract`,
        passed: true
      }))
    });
  }

  if (request.role === "release_manager") {
    return JSON.stringify({
      files: [
        {
          path: "src/ciFixNote.ts",
          content: 'export const CI_AUTO_FIX_APPLIED = "verified";\n'
        }
      ],
      commands: ["npm run test"]
    });
  }

  // Exhaustive final AgentRole: "qa_e2e"
  const tcMatches = [
    ...request.userPrompt.matchAll(
      /"id":\s*"(TC-\d{3,})"[\s\S]*?"req_ids":\s*\[\s*"(REQ-\d{3,})"/g
    )
  ];
  const pairs =
    tcMatches.length > 0
      ? tcMatches.map((m) => ({ tcId: m[1]!, reqId: m[2]! }))
      : [
          { tcId: "TC-001", reqId: "REQ-001" },
          { tcId: "TC-002", reqId: "REQ-002" },
          { tcId: "TC-003", reqId: "REQ-003" }
        ];

  return JSON.stringify({
    e2eFiles: [
      {
        path: "tests/e2e/bookmarkVault.e2e.spec.ts",
        content: [
          "// Playwright Deployed Staging E2E Suite (template/example against STAGING_BASE_URL)",
          'import { describe, expect, it } from "vitest";',
          "",
          'describe("Deployed Staging E2E Suite", () => {',
          ...pairs.map(
            (p) =>
              `  it("[${p.reqId}][${p.tcId}] verifies deployed staging workflow", () => {\n    const stagingUrl = process.env.STAGING_BASE_URL ?? "https://staging-template.azurecontainerapps.invalid";\n    expect(stagingUrl.startsWith("http")).toBe(true);\n  });`
          ),
          "});"
        ].join("\n")
      }
    ],
    executions: pairs.map((p) => ({
      tcId: p.tcId,
      reqIds: [p.reqId],
      title: `Deployed staging E2E verification for ${p.reqId}`,
      passed: true
    }))
  });
}
