-- Pulse Social Network — Complete Supabase Schema, Storage Bucket, Trigger & RLS Policies
-- Paste and run this entire script once in the Supabase SQL Editor.

-- 1. Tables & Indexes
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null,
  bio text not null default '',
  created_at timestamptz not null default now(),
  constraint profiles_username_format check (
    char_length(trim(username)) between 2 and 24
    and position(' ' in username) = 0
  )
);

create unique index if not exists profiles_username_lower_idx
  on public.profiles (lower(username));

create table if not exists public.posts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  content text not null default '',
  media_path text,
  media_type text check (media_type in ('image', 'video') or media_type is null),
  created_at timestamptz not null default now(),
  constraint posts_content_or_media check (
    char_length(trim(content)) > 0 or media_path is not null
  ),
  constraint posts_content_length check (char_length(content) <= 500)
);

create index if not exists posts_user_created_idx
  on public.posts (user_id, created_at desc, id desc);
create index if not exists posts_created_idx
  on public.posts (created_at desc, id desc);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_no_self check (follower_id <> following_id)
);

create index if not exists follows_following_idx
  on public.follows (following_id);

create table if not exists public.likes (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id bigint not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create index if not exists likes_post_idx
  on public.likes (post_id);

create table if not exists public.comments (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (
    char_length(trim(content)) > 0 and char_length(content) <= 300
  ),
  created_at timestamptz not null default now()
);

create index if not exists comments_post_created_idx
  on public.comments (post_id, created_at asc, id asc);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  receiver_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (
    char_length(trim(content)) > 0 and char_length(content) <= 1000
  ),
  created_at timestamptz not null default now(),
  constraint messages_no_self check (sender_id <> receiver_id)
);

create index if not exists messages_pair_idx
  on public.messages (sender_id, receiver_id, id asc);
create index if not exists messages_receiver_sender_idx
  on public.messages (receiver_id, sender_id, id asc);

-- 2. Username Availability RPC (usable pre-signup by anon clients)
create or replace function public.is_username_available(candidate text)
returns boolean
language sql
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.profiles
    where lower(username) = lower(trim(candidate))
  );
$$;

grant execute on function public.is_username_available(text) to anon, authenticated;

-- 3. Trigger: Automatically Create Profile Row at Auth Signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  chosen_username text;
  chosen_bio text;
begin
  chosen_username := nullif(trim(new.raw_user_meta_data ->> 'username'), '');
  if chosen_username is null then
    chosen_username := 'user_' || left(replace(new.id::text, '-', ''), 8);
  end if;
  chosen_bio := coalesce(trim(new.raw_user_meta_data ->> 'bio'), '');

  insert into public.profiles (id, username, bio)
  values (new.id, chosen_username, chosen_bio)
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 4. Row Level Security (RLS) on Every Table
alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.follows enable row level security;
alter table public.likes enable row level security;
alter table public.comments enable row level security;
alter table public.messages enable row level security;

-- Profiles policies
drop policy if exists "Profiles readable by signed-in users" on public.profiles;
create policy "Profiles readable by signed-in users"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "Users insert own profile" on public.profiles;
create policy "Users insert own profile"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Users delete own profile" on public.profiles;
create policy "Users delete own profile"
  on public.profiles for delete
  to authenticated
  using (auth.uid() = id);

-- Posts policies
drop policy if exists "Posts readable by signed-in users" on public.posts;
create policy "Posts readable by signed-in users"
  on public.posts for select
  to authenticated
  using (true);

drop policy if exists "Users insert own posts" on public.posts;
create policy "Users insert own posts"
  on public.posts for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users update own posts" on public.posts;
create policy "Users update own posts"
  on public.posts for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users delete own posts" on public.posts;
create policy "Users delete own posts"
  on public.posts for delete
  to authenticated
  using (auth.uid() = user_id);

-- Follows policies
drop policy if exists "Follows readable by signed-in users" on public.follows;
create policy "Follows readable by signed-in users"
  on public.follows for select
  to authenticated
  using (true);

drop policy if exists "Users follow as themselves" on public.follows;
create policy "Users follow as themselves"
  on public.follows for insert
  to authenticated
  with check (auth.uid() = follower_id and follower_id <> following_id);

drop policy if exists "Users unfollow their own follows" on public.follows;
create policy "Users unfollow their own follows"
  on public.follows for delete
  to authenticated
  using (auth.uid() = follower_id);

-- Likes policies
drop policy if exists "Likes readable by signed-in users" on public.likes;
create policy "Likes readable by signed-in users"
  on public.likes for select
  to authenticated
  using (true);

drop policy if exists "Users insert own likes" on public.likes;
create policy "Users insert own likes"
  on public.likes for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users delete own likes" on public.likes;
create policy "Users delete own likes"
  on public.likes for delete
  to authenticated
  using (auth.uid() = user_id);

-- Comments policies
drop policy if exists "Comments readable by signed-in users" on public.comments;
create policy "Comments readable by signed-in users"
  on public.comments for select
  to authenticated
  using (true);

drop policy if exists "Users insert own comments" on public.comments;
create policy "Users insert own comments"
  on public.comments for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users update own comments" on public.comments;
create policy "Users update own comments"
  on public.comments for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users delete own comments" on public.comments;
create policy "Users delete own comments"
  on public.comments for delete
  to authenticated
  using (auth.uid() = user_id);

-- Messages policies (private to sender and receiver)
drop policy if exists "Users read own conversations" on public.messages;
create policy "Users read own conversations"
  on public.messages for select
  to authenticated
  using (auth.uid() = sender_id or auth.uid() = receiver_id);

drop policy if exists "Users send messages as themselves" on public.messages;
create policy "Users send messages as themselves"
  on public.messages for insert
  to authenticated
  with check (auth.uid() = sender_id and sender_id <> receiver_id);

-- 5. Storage Bucket ("pulse-media", public read, 25 MB ceiling, allowed image & video MIME types)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'pulse-media',
  'pulse-media',
  true,
  26214400, -- 25 MB (videos up to 25 MB; client also caps images at 5 MB)
  array[
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'video/mp4',
    'video/webm'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public read access for pulse-media" on storage.objects;
create policy "Public read access for pulse-media"
  on storage.objects for select
  using (bucket_id = 'pulse-media');

drop policy if exists "Authenticated upload to own folder in pulse-media" on storage.objects;
create policy "Authenticated upload to own folder in pulse-media"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'pulse-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Authenticated update own files in pulse-media" on storage.objects;
create policy "Authenticated update own files in pulse-media"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'pulse-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'pulse-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Authenticated delete own files in pulse-media" on storage.objects;
create policy "Authenticated delete own files in pulse-media"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'pulse-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
