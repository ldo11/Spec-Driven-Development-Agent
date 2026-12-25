import { describe, expect, it } from "vitest";
import { normalizeTags, validateHttpsUrl } from "../../src/domain/bookmark.js";
import { InMemoryBookmarkRepo } from "../../src/data/bookmarkRepo.js";

describe("TASK-001 Bookmark domain & repo", () => {
  it("validates HTTPS URLs and normalizes tags per team", () => {
    expect(validateHttpsUrl("https://example.com/docs")).toBe(true);
    expect(validateHttpsUrl("http://insecure.local")).toBe(false);
    expect(normalizeTags([" TypeScript ", "typescript", ""])).toEqual(["typescript"]);
    const repo = new InMemoryBookmarkRepo();
    repo.save({ id: "b1", teamId: "t1", url: "https://a.com", title: "A", tags: ["ts"] });
    expect(repo.listByTeam("t1")).toHaveLength(1);
    expect(repo.listByTeam("t2")).toHaveLength(0);
  });
});