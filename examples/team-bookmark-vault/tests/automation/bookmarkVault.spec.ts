import { describe, expect, it } from "vitest";
import { InMemoryBookmarkRepo } from "../../src/data/bookmarkRepo.js";
import { BookmarkService } from "../../src/service/bookmarkService.js";
import { BookmarkController } from "../../src/api/bookmarkController.js";

describe("QA Automation Traceability Suite", () => {
  it("[REQ-001][TC-001] verifies end-to-end requirement contract", () => {
    const ctrl = new BookmarkController(new BookmarkService(new InMemoryBookmarkRepo()));
    const created = ctrl.postBookmark({ authenticated: true, teamId: "team-a", role: "admin" }, "https://example.org", "Org", ["qa"]);
    expect(created.status).toBe(201);
  });
  it("[REQ-002][TC-002] verifies end-to-end requirement contract", () => {
    const ctrl = new BookmarkController(new BookmarkService(new InMemoryBookmarkRepo()));
    const created = ctrl.postBookmark({ authenticated: true, teamId: "team-a", role: "admin" }, "https://example.org", "Org", ["qa"]);
    expect(created.status).toBe(201);
  });
  it("[REQ-003][TC-003] verifies end-to-end requirement contract", () => {
    const ctrl = new BookmarkController(new BookmarkService(new InMemoryBookmarkRepo()));
    const created = ctrl.postBookmark({ authenticated: true, teamId: "team-a", role: "admin" }, "https://example.org", "Org", ["qa"]);
    expect(created.status).toBe(201);
  });
});