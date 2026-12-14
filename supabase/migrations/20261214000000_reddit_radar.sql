-- Reddit radar (getloro.app/reddit): Reddit threads where someone is stuck on
-- something Loro helps with, each with a reply drafted for Radek to post by hand.
--
-- How rows get here: F5Bot emails keyword matches to Radek's Gmail, a Google
-- Apps Script (scripts/reddit/f5bot-to-loro.gs) forwards each email to
-- /api/reddit/ingest, which drafts the replies and upserts them here. Nothing
-- reads or writes Reddit itself; Radek opens the thread and posts.
--
-- SERVER-ONLY TABLE. RLS on, NO policies: only the service role (the
-- secret-checked ingest route and the admin-checked /api/reddit route).

create table if not exists public.loro_reddit_threads (
  id          text primary key,            -- reddit post id, or <post id>_<comment id> for a comment
  url         text not null,               -- the post or the exact comment
  subreddit   text not null,               -- lower case, no r/
  kind        text not null check (kind in ('post', 'comment')),
  title       text,
  snippet     text,                        -- what the person wrote, as far as the email showed it
  keyword     text,                        -- the F5Bot keyword that matched, when the email says
  fit         int,                         -- 0–10: how well a reply from Radek fits the thread
  why         text,                        -- one line on why it fits (or doesn't)
  mention     boolean not null default false, -- does the draft name Loro
  draft       text,
  status      text not null default 'new'
              check (status in ('new', 'posted', 'skipped', 'filtered')),
  email_id    text,                        -- the Gmail message it came from
  found_at    timestamptz not null default now(),
  posted_at   timestamptz,
  updated_at  timestamptz not null default now()
);
create index if not exists loro_reddit_threads_status_found on public.loro_reddit_threads (status, found_at desc);
alter table public.loro_reddit_threads enable row level security;
