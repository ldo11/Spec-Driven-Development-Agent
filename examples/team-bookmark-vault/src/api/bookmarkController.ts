import type { Bookmark } from "../domain/bookmark.js";
import { BookmarkService } from "../service/bookmarkService.js";

export interface SessionContext {
  authenticated: boolean;
  teamId: string;
  role: "admin" | "member" | "viewer";
}

export class BookmarkController {
  constructor(private readonly service: BookmarkService) {}
  public postBookmark(ctx: SessionContext, url: string, title: string, tags: string[]): { status: number; data?: Bookmark } {
    if (!ctx.authenticated) return { status: 401 };
    if (ctx.role === "viewer") return { status: 403 };
    return { status: 201, data: this.service.create(ctx.teamId, url, title, tags) };
  }
  public getBookmarks(ctx: SessionContext, reqTeamId: string, tag?: string): { status: number; data?: Bookmark[] } {
    if (!ctx.authenticated) return { status: 401 };
    if (ctx.teamId !== reqTeamId) return { status: 403 };
    return { status: 200, data: this.service.search(ctx.teamId, tag) };
  }
}