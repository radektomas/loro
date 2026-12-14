/**
 * Reddit radar (getloro.app/reddit): the shape the page reads. Shared by the
 * /api/reddit route and the page; the parsing and drafting live server-side in
 * app/api/_lib/redditRadar.ts.
 */
export type RedditStatus = 'new' | 'posted' | 'skipped' | 'filtered';

export type RedditThread = {
  id: string;
  url: string;
  subreddit: string;
  kind: 'post' | 'comment';
  title: string | null;
  snippet: string | null;
  keyword: string | null;
  fit: number | null;
  why: string | null;
  mention: boolean;
  draft: string | null;
  status: RedditStatus;
  foundAt: string;
  postedAt: string | null;
};

export type RedditData = {
  threads: RedditThread[];
  /** replies marked posted since midnight UTC, by subreddit */
  postedToday: Record<string, number>;
};

/** How many replies a day before the page starts warning. More reads as a campaign. */
export const DAILY_CAP = 3;

/** A reply with fit below this never reaches the page (kept as 'filtered' so it isn't drafted twice). */
export const MIN_FIT = 6;

export function threadFromRow(r: Record<string, unknown>): RedditThread {
  return {
    id: String(r.id),
    url: String(r.url),
    subreddit: String(r.subreddit),
    kind: r.kind === 'comment' ? 'comment' : 'post',
    title: (r.title as string) ?? null,
    snippet: (r.snippet as string) ?? null,
    keyword: (r.keyword as string) ?? null,
    fit: r.fit == null ? null : Number(r.fit),
    why: (r.why as string) ?? null,
    mention: Boolean(r.mention),
    draft: (r.draft as string) ?? null,
    status: (r.status as RedditStatus) ?? 'new',
    foundAt: String(r.found_at),
    postedAt: (r.posted_at as string) ?? null,
  };
}
