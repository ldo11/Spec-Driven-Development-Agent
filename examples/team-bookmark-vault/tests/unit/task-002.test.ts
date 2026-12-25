import { describe, expect, it } from "vitest";
import { InMemoryBookmarkRepo } from "../../src/data/bookmarkRepo.js";
import { BookmarkService } from "../../src/service/bookmarkService.js";

describe("TASK-002 BookmarkSearchService", () => {
  it("creates and filters bookmarks by tag and keyword", () => {
    const svc = new BookmarkService(new InMemoryBookmarkRepo());
    svc.create("t1", "https://neon.tech", "Neon Docs", ["db", "postgres"]);
    expect(svc.search("t1", "postgres", "neon")).toHaveLength(1);
    expect(() => svc.create("t1", "ftp://bad", "Bad", [])).toThrow(/HTTPS/);
  });
});