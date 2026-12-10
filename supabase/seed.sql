-- Pulse Social Network — Idempotent Demo Seed Script
-- Run this AFTER signing up alex, maya, liam, and zara (password: demo123) in the app.
-- Safe to re-run multiple times without duplicating rows.

do $$
declare
  alex_id uuid;
  maya_id uuid;
  liam_id uuid;
  zara_id uuid;

  p1 bigint;
  p2 bigint;
  p3 bigint;
  p4 bigint;
  p5 bigint;
begin
  select id into alex_id from public.profiles where lower(username) = 'alex';
  select id into maya_id from public.profiles where lower(username) = 'maya';
  select id into liam_id from public.profiles where lower(username) = 'liam';
  select id into zara_id from public.profiles where lower(username) = 'zara';

  if alex_id is null or maya_id is null or liam_id is null or zara_id is null then
    raise exception 'Missing demo user(s). Please sign up alex, maya, liam, and zara in the app first.';
  end if;

  -- Set helpful demo bios if currently empty
  update public.profiles
    set bio = 'Full-stack hacker building clean web tools. Coffee + JS.'
    where id = alex_id and bio = '';
  update public.profiles
    set bio = 'Product designer & UI nerd. Obsessed with crisp typography.'
    where id = maya_id and bio = '';
  update public.profiles
    set bio = 'CS student exploring AI agents, Postgres RLS, and indie games.'
    where id = liam_id and bio = '';
  update public.profiles
    set bio = 'Startup builder & community host. Always shipping something new.'
    where id = zara_id and bio = '';

  -- Follows (idempotent via primary key)
  insert into public.follows (follower_id, following_id) values
    (alex_id, maya_id),
    (alex_id, liam_id),
    (maya_id, alex_id),
    (maya_id, zara_id),
    (liam_id, alex_id),
    (liam_id, maya_id),
    (zara_id, alex_id),
    (zara_id, maya_id),
    (zara_id, liam_id)
  on conflict (follower_id, following_id) do nothing;

  -- Sample Posts (insert only if identical post does not exist)
  select id into p1 from public.posts
    where user_id = zara_id and content = 'Welcome everyone to Pulse! Drop what you are building this weekend.'
    limit 1;
  if p1 is null then
    insert into public.posts (user_id, content, created_at)
    values (zara_id, 'Welcome everyone to Pulse! Drop what you are building this weekend.', now() - interval '4 hours')
    returning id into p1;
  end if;

  select id into p2 from public.posts
    where user_id = liam_id and content = 'Just configured Supabase Row Level Security so users can only edit their own rows. Super clean.'
    limit 1;
  if p2 is null then
    insert into public.posts (user_id, content, created_at)
    values (liam_id, 'Just configured Supabase Row Level Security so users can only edit their own rows. Super clean.', now() - interval '3 hours')
    returning id into p2;
  end if;

  select id into p3 from public.posts
    where user_id = maya_id and content = 'Pro tip for hackathon demos: bump your font contrast so the back row can read every card on the projector!'
    limit 1;
  if p3 is null then
    insert into public.posts (user_id, content, created_at)
    values (maya_id, 'Pro tip for hackathon demos: bump your font contrast so the back row can read every card on the projector!', now() - interval '2 hours')
    returning id into p3;
  end if;

  select id into p4 from public.posts
    where user_id = alex_id and content = 'Shipping Pulse as a pure static site on Vercel powered by Supabase Auth, Postgres, and Storage!'
    limit 1;
  if p4 is null then
    insert into public.posts (user_id, content, created_at)
    values (alex_id, 'Shipping Pulse as a pure static site on Vercel powered by Supabase Auth, Postgres, and Storage!', now() - interval '45 minutes')
    returning id into p4;
  end if;

  select id into p5 from public.posts
    where user_id = maya_id and content = 'Testing out the new live feed layout—super clean and responsive!'
    limit 1;
  if p5 is null then
    insert into public.posts (user_id, content, created_at)
    values (maya_id, 'Testing out the new live feed layout—super clean and responsive!', now() - interval '15 minutes')
    returning id into p5;
  end if;

  -- Sample Likes (idempotent via primary key)
  insert into public.likes (user_id, post_id) values
    (alex_id, p2),
    (alex_id, p3),
    (maya_id, p4),
    (liam_id, p3),
    (liam_id, p4),
    (zara_id, p4),
    (zara_id, p5)
  on conflict (user_id, post_id) do nothing;

  -- Sample Comments (idempotent check)
  if not exists (select 1 from public.comments where post_id = p3 and user_id = alex_id and content = '100% agree—readable UI makes all the difference.') then
    insert into public.comments (post_id, user_id, content, created_at)
    values (p3, alex_id, '100% agree—readable UI makes all the difference.', now() - interval '90 minutes');
  end if;

  if not exists (select 1 from public.comments where post_id = p4 and user_id = maya_id and content = 'Love how snappy the feed feels as a static site!') then
    insert into public.comments (post_id, user_id, content, created_at)
    values (p4, maya_id, 'Love how snappy the feed feels as a static site!', now() - interval '30 minutes');
  end if;

  if not exists (select 1 from public.comments where post_id = p4 and user_id = liam_id and content = 'Wait until they see direct media uploads to Supabase Storage.') then
    insert into public.comments (post_id, user_id, content, created_at)
    values (p4, liam_id, 'Wait until they see direct media uploads to Supabase Storage.', now() - interval '20 minutes');
  end if;

  if not exists (select 1 from public.comments where post_id = p5 and user_id = zara_id and content = 'Looks awesome on screen!') then
    insert into public.comments (post_id, user_id, content, created_at)
    values (p5, zara_id, 'Looks awesome on screen!', now() - interval '10 minutes');
  end if;

  -- Sample Direct Messages (idempotent check)
  if not exists (select 1 from public.messages where sender_id = maya_id and receiver_id = alex_id and content = 'Hey Alex! Ready for the hackathon pitch?') then
    insert into public.messages (sender_id, receiver_id, content, created_at)
    values (maya_id, alex_id, 'Hey Alex! Ready for the hackathon pitch?', now() - interval '35 minutes');
  end if;

  if not exists (select 1 from public.messages where sender_id = alex_id and receiver_id = maya_id and content = 'Almost! Just ran the Supabase RLS policies and demo seed.') then
    insert into public.messages (sender_id, receiver_id, content, created_at)
    values (alex_id, maya_id, 'Almost! Just ran the Supabase RLS policies and demo seed.', now() - interval '32 minutes');
  end if;

  if not exists (select 1 from public.messages where sender_id = maya_id and receiver_id = alex_id and content = 'Awesome, I will open my browser tab to test the 3-second sync.') then
    insert into public.messages (sender_id, receiver_id, content, created_at)
    values (maya_id, alex_id, 'Awesome, I will open my browser tab to test the 3-second sync.', now() - interval '28 minutes');
  end if;

  if not exists (select 1 from public.messages where sender_id = liam_id and receiver_id = alex_id and content = 'Yo Alex, let me know when you want to test follow/unfollow!') then
    insert into public.messages (sender_id, receiver_id, content, created_at)
    values (liam_id, alex_id, 'Yo Alex, let me know when you want to test follow/unfollow!', now() - interval '18 minutes');
  end if;

  if not exists (select 1 from public.messages where sender_id = zara_id and receiver_id = maya_id and content = 'Love the color palette you picked for Pulse!') then
    insert into public.messages (sender_id, receiver_id, content, created_at)
    values (zara_id, maya_id, 'Love the color palette you picked for Pulse!', now() - interval '12 minutes');
  end if;
end $$;
