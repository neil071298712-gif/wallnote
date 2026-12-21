-- 牆語 WallNote — Supabase / PostgreSQL schema
-- 使用方式：Supabase Dashboard → SQL Editor → 貼上全部執行
-- 之後在 Authentication 啟用 Anonymous Sign-in，並在 Storage 建立 bucket「attachments」

create extension if not exists pgcrypto;

create table if not exists public.users(
  id uuid primary key default gen_random_uuid(),
  email text unique, display_name text, created_at timestamptz not null default now());
create table if not exists public.anonymous_profiles(
  id uuid primary key, -- 對應 auth.users.id（匿名登入）
  nickname text not null default '匿名', avatar_emoji text not null default '🙂',
  color text not null default '#6c5ce7', is_anonymous boolean not null default false,
  banned_until timestamptz, created_at timestamptz not null default now(), last_seen_at timestamptz);
create table if not exists public.boards(
  id uuid primary key default gen_random_uuid(), slug text unique not null,
  title text not null, description text default '', icon text default '🧱', cover_url text default '',
  theme text default 'minimal', layout text default 'masonry',
  privacy text not null default 'public' check (privacy in ('public','unlisted','password','invite','private')),
  password_hash text, admin_password_hash text, -- 密碼一律以 bcrypt/scrypt 雜湊後存入，禁止明文
  owner_id uuid references public.anonymous_profiles(id),
  announcement text default '', is_locked boolean not null default false,
  is_archived boolean not null default false, open_at timestamptz, close_at timestamptz,
  views bigint not null default 0, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), deleted_at timestamptz);
create table if not exists public.board_members(
  board_id uuid not null references public.boards(id) on delete cascade,
  profile_id uuid not null references public.anonymous_profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','member')),
  created_at timestamptz not null default now(), primary key(board_id, profile_id));
create table if not exists public.board_settings(
  board_id uuid primary key references public.boards(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb);
create table if not exists public.board_invites(
  id uuid primary key default gen_random_uuid(), board_id uuid not null references public.boards(id) on delete cascade,
  token_hash text not null, expires_at timestamptz, revoked boolean not null default false,
  created_at timestamptz not null default now());
create table if not exists public.categories(
  id uuid primary key default gen_random_uuid(), board_id uuid not null references public.boards(id) on delete cascade,
  name text not null, color text default '#6c5ce7', sort_order int not null default 0, created_at timestamptz not null default now());
create table if not exists public.posts(
  id uuid primary key default gen_random_uuid(), board_id uuid not null references public.boards(id) on delete cascade,
  author_id uuid not null references public.anonymous_profiles(id),
  title text default '', body_html text default '', body_text text default '',
  color text default '#ffffff', category_id uuid references public.categories(id),
  tags jsonb not null default '[]'::jsonb, show_nickname boolean not null default true,
  is_pinned boolean not null default false, is_hidden boolean not null default false,
  is_locked boolean not null default false, comments_locked boolean not null default false,
  status text not null default 'approved' check (status in ('approved','pending','rejected')),
  layout jsonb not null default '{}'::jsonb, event_date date, lat double precision, lng double precision,
  place_name text default '', link_url text default '', sort_order double precision not null default 0,
  rating_sum int not null default 0, rating_count int not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table if not exists public.post_attachments(
  id uuid primary key default gen_random_uuid(), post_id uuid references public.posts(id) on delete cascade,
  board_id uuid not null references public.boards(id) on delete cascade,
  filename text not null, mime text not null, size bigint not null default 0,
  storage_path text not null, kind text not null default 'file', created_at timestamptz not null default now());
create table if not exists public.post_history(
  id uuid primary key default gen_random_uuid(), post_id uuid not null references public.posts(id) on delete cascade,
  editor_id uuid, snapshot jsonb not null, created_at timestamptz not null default now());
create table if not exists public.comments(
  id uuid primary key default gen_random_uuid(), post_id uuid not null references public.posts(id) on delete cascade,
  board_id uuid not null references public.boards(id) on delete cascade,
  author_id uuid not null references public.anonymous_profiles(id),
  parent_id uuid references public.comments(id), body text not null, image_url text default '',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table if not exists public.comment_likes(
  comment_id uuid not null references public.comments(id) on delete cascade,
  profile_id uuid not null references public.anonymous_profiles(id), primary key(comment_id, profile_id));
create table if not exists public.reactions(
  id uuid primary key default gen_random_uuid(), post_id uuid not null references public.posts(id) on delete cascade,
  profile_id uuid not null references public.anonymous_profiles(id),
  kind text not null default 'emoji', value text not null, created_at timestamptz not null default now(),
  unique(post_id, profile_id, kind));
create table if not exists public.polls(
  id uuid primary key default gen_random_uuid(), post_id uuid not null references public.posts(id) on delete cascade,
  question text not null, allow_multi boolean not null default false, ends_at timestamptz, created_at timestamptz not null default now());
create table if not exists public.poll_options(
  id uuid primary key default gen_random_uuid(), poll_id uuid not null references public.polls(id) on delete cascade,
  text text not null, sort_order int not null default 0);
create table if not exists public.poll_votes(
  id uuid primary key default gen_random_uuid(), poll_id uuid not null references public.polls(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  profile_id uuid not null references public.anonymous_profiles(id), created_at timestamptz not null default now(),
  unique(poll_id, profile_id, option_id));
create table if not exists public.tags(
  id uuid primary key default gen_random_uuid(), board_id uuid not null references public.boards(id) on delete cascade,
  name text not null, unique(board_id, name));
create table if not exists public.notifications(
  id uuid primary key default gen_random_uuid(), profile_id uuid not null references public.anonymous_profiles(id),
  board_id uuid references public.boards(id), type text not null, text text not null,
  post_id uuid references public.posts(id), is_read boolean not null default false, created_at timestamptz not null default now());
create table if not exists public.reports(
  id uuid primary key default gen_random_uuid(), board_id uuid not null references public.boards(id) on delete cascade,
  target_type text not null, target_id uuid not null, reporter_id uuid, reason text default '',
  status text not null default 'open', created_at timestamptz not null default now());
create table if not exists public.bookmarks(
  profile_id uuid not null references public.anonymous_profiles(id),
  post_id uuid not null references public.posts(id) on delete cascade, created_at timestamptz not null default now(),
  primary key(profile_id, post_id));
create table if not exists public.drafts(
  id uuid primary key default gen_random_uuid(), profile_id uuid not null references public.anonymous_profiles(id),
  board_id uuid not null references public.boards(id) on delete cascade, data jsonb not null,
  updated_at timestamptz not null default now(), unique(profile_id, board_id));
create table if not exists public.moderation_logs(
  id uuid primary key default gen_random_uuid(), board_id uuid not null references public.boards(id) on delete cascade,
  actor text not null, action text not null, detail text default '', created_at timestamptz not null default now());
create table if not exists public.board_backups(
  id uuid primary key default gen_random_uuid(), board_id uuid not null references public.boards(id) on delete cascade,
  filename text not null, created_at timestamptz not null default now());

create index if not exists idx_posts_board on public.posts(board_id, deleted_at, status, created_at desc);
create index if not exists idx_comments_post on public.comments(post_id, deleted_at);
create index if not exists idx_reactions_post on public.reactions(post_id);
create index if not exists idx_notifications_profile on public.notifications(profile_id, is_read);

-- 輔助函式：是否為該牆管理員
create or replace function public.is_board_admin(bid uuid) returns boolean
language sql stable security definer as $$
  select exists(select 1 from public.board_members where board_id = bid and profile_id = auth.uid() and role in ('owner','admin'));
$$;
create or replace function public.can_read_board(bid uuid) returns boolean
language sql stable security definer as $$
  select exists(select 1 from public.boards where id = bid and deleted_at is null
    and (privacy in ('public','unlisted') or public.is_board_admin(bid)
         or exists(select 1 from public.board_members where board_id = bid and profile_id = auth.uid())));
$$;

-- Row Level Security
alter table public.boards enable row level security;
alter table public.posts enable row level security;
alter table public.comments enable row level security;
alter table public.reactions enable row level security;
alter table public.poll_votes enable row level security;
alter table public.notifications enable row level security;
alter table public.bookmarks enable row level security;
alter table public.drafts enable row level security;
alter table public.anonymous_profiles enable row level security;
alter table public.board_settings enable row level security;
alter table public.categories enable row level security;
alter table public.post_attachments enable row level security;
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;

create policy "read public boards" on public.boards for select using (public.can_read_board(id));
create policy "owner updates board" on public.boards for update using (public.is_board_admin(id));
create policy "profiles read" on public.anonymous_profiles for select using (true);
create policy "profiles self write" on public.anonymous_profiles for all using (id = auth.uid()) with check (id = auth.uid());
create policy "read posts" on public.posts for select using (public.can_read_board(board_id) and deleted_at is null and (status = 'approved' or author_id = auth.uid() or public.is_board_admin(board_id)));
create policy "insert own posts" on public.posts for insert with check (author_id = auth.uid() and public.can_read_board(board_id));
create policy "update own posts" on public.posts for update using (author_id = auth.uid() or public.is_board_admin(board_id));
create policy "delete own posts" on public.posts for delete using (author_id = auth.uid() or public.is_board_admin(board_id));
create policy "read comments" on public.comments for select using (public.can_read_board(board_id) and deleted_at is null);
create policy "insert own comments" on public.comments for insert with check (author_id = auth.uid());
create policy "update own comments" on public.comments for update using (author_id = auth.uid() or public.is_board_admin(board_id));
create policy "reactions read" on public.reactions for select using (true);
create policy "reactions own" on public.reactions for all using (profile_id = auth.uid()) with check (profile_id = auth.uid());
create policy "votes own" on public.poll_votes for all using (profile_id = auth.uid()) with check (profile_id = auth.uid());
create policy "notifications own" on public.notifications for all using (profile_id = auth.uid()) with check (profile_id = auth.uid());
create policy "bookmarks own" on public.bookmarks for all using (profile_id = auth.uid()) with check (profile_id = auth.uid());
create policy "drafts own" on public.drafts for all using (profile_id = auth.uid()) with check (profile_id = auth.uid());
create policy "settings read" on public.board_settings for select using (public.can_read_board(board_id));
create policy "settings admin" on public.board_settings for all using (public.is_board_admin(board_id));
create policy "categories read" on public.categories for select using (public.can_read_board(board_id));
create policy "categories admin" on public.categories for all using (public.is_board_admin(board_id));
create policy "attachments read" on public.post_attachments for select using (public.can_read_board(board_id));
create policy "attachments insert" on public.post_attachments for insert with check (public.can_read_board(board_id));
create policy "polls read" on public.polls for select using (true);
create policy "poll options read" on public.poll_options for select using (true);

-- Realtime：把主要資料表加入即時廣播
alter publication supabase_realtime add table public.posts;
alter publication supabase_realtime add table public.comments;
alter publication supabase_realtime add table public.reactions;
alter publication supabase_realtime add table public.poll_votes;
alter publication supabase_realtime add table public.boards;
alter publication supabase_realtime add table public.categories;
alter publication supabase_realtime add table public.notifications;

-- Storage bucket（也可在 Dashboard → Storage 手動建立，名稱 attachments，Private）
insert into storage.buckets (id, name, public) values ('attachments','attachments', false)
on conflict (id) do nothing;
