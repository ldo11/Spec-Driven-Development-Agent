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
        require_all_must_verified: false,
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

  return JSON.stringify({
    mockRole: request.role,
    acknowledged: true,
    promptLength: request.userPrompt.length
  });
}
