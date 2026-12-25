import type { LlmRequest } from "./adapters.js";

export function defaultRoleMockHandler(request: LlmRequest): string {
  const isVi = request.systemPrompt.includes("Tiếng Việt") || request.userPrompt.includes("[LANG=vi]");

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
                when: isVi ? "gửi URL HTTPS hợp lệ và thẻ" : "they submit a valid HTTPS URL and tags",
                then: isVi ? "bookmark được lưu và trả về mã 201" : "the bookmark is persisted and returned with HTTP 201"
              }
            ],
            owner: "Product Owner",
            source: "Intake UC-001",
            version: 1,
            tags: ["bookmarks", "core"]
          },
          {
            id: "REQ-002",
            title: isVi ? "Tìm kiếm và lọc bookmark theo thẻ" : "Search and filter bookmarks by tag",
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
                then: isVi ? "chỉ các bookmark khớp thẻ được trả về" : "only matching team bookmarks are returned"
              }
            ],
            owner: "Product Owner",
            source: "Intake UC-001",
            version: 1,
            tags: ["search"]
          },
          {
            id: "REQ-003",
            title: isVi ? "Kiểm soát truy cập RBAC an toàn" : "Enforce RBAC and tenant isolation",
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
                given: isVi ? "yêu cầu chưa xác thực hoặc sai nhóm" : "an unauthenticated or cross-team request",
                when: isVi ? "gọi bất kỳ endpoint bookmark nào" : "any bookmark endpoint is called",
                then: isVi ? "hệ thống từ chối với mã 401 hoặc 403" : "access is denied with HTTP 401 or 403"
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

  return JSON.stringify({
    mockRole: request.role,
    acknowledged: true,
    promptLength: request.userPrompt.length
  });
}
