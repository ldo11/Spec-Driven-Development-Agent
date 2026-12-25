export interface Bookmark {
  id: string;
  teamId: string;
  url: string;
  title: string;
  tags: string[];
}

export function validateHttpsUrl(url: string): boolean {
  return /^https:\/\/[^\s/$.?#].[^\s]*$/i.test(url);
}

export function normalizeTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].sort();
}