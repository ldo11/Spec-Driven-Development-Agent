import { type Bookmark, normalizeTags, validateHttpsUrl } from "../domain/bookmark.js";
import { InMemoryBookmarkRepo } from "../data/bookmarkRepo.js";

export class BookmarkService {
  constructor(private readonly repo: InMemoryBookmarkRepo) {}
  public create(teamId: string, url: string, title: string, tags: string[]): Bookmark {
    if (!validateHttpsUrl(url)) {
      throw new Error("HTTPS URL required");
    }
    return this.repo.save({
      id: `bm-${this.repo.listByTeam(teamId).length + 1}`,
      teamId,
      url,
      title,
      tags: normalizeTags(tags)
    });
  }
  public search(teamId: string, tag?: string, keyword?: string): Bookmark[] {
    return this.repo.listByTeam(teamId).filter((b) => {
      const tagOk = !tag || b.tags.includes(tag.toLowerCase());
      const kwOk = !keyword || b.title.toLowerCase().includes(keyword.toLowerCase());
      return tagOk && kwOk;
    });
  }
}