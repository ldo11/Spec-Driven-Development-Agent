import { describe, expect, it } from "vitest";
import { InMemoryBookmarkRepo } from "../../src/data/bookmarkRepo.js";
import { BookmarkService } from "../../src/service/bookmarkService.js";
import { BookmarkController } from "../../src/api/bookmarkController.js";

describe("TASK-003 RbacBookmarkApi", () => {
  it("enforces authentication, RBAC roles, and team tenant isolation", () => {
    const ctrl = new BookmarkController(new BookmarkService(new InMemoryBookmarkRepo()));
    expect(ctrl.postBookmark({ authenticated: false, teamId: "t1", role: "member" }, "https://a.com", "A", []).status).toBe(401);
    expect(ctrl.postBookmark({ authenticated: true, teamId: "t1", role: "viewer" }, "https://a.com", "A", []).status).toBe(403);
    expect(ctrl.postBookmark({ authenticated: true, teamId: "t1", role: "member" }, "https://a.com", "A", ["ops"]).status).toBe(201);
    expect(ctrl.getBookmarks({ authenticated: true, teamId: "t1", role: "member" }, "t2").status).toBe(403);
    expect(ctrl.getBookmarks({ authenticated: true, teamId: "t1", role: "member" }, "t1", "ops").data).toHaveLength(1);
  });
});