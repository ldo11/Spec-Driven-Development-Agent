import type { Bookmark } from "../domain/bookmark.js";

export class InMemoryBookmarkRepo {
  private readonly items: Bookmark[] = [];
  public save(item: Bookmark): Bookmark {
    this.items.push(item);
    return item;
  }
  public listByTeam(teamId: string): Bookmark[] {
    return this.items.filter((b) => b.teamId === teamId);
  }
}