# Pulse — Social Networking Website (Supabase + Vercel)

A clean, projector-ready social networking app built as a **static frontend** (`index.html` + `style.css` + vanilla `app.js` + `config.js`) talking directly to **Supabase** (Auth, Postgres, Storage, and Row Level Security) via `@supabase/supabase-js` v2 — deployable on **Vercel** with zero backend servers.

*(The earlier local Flask + SQLite prototype is preserved untouched in [`legacy-flask/`](legacy-flask/).)*

---

## Architecture Overview

- **Static Frontend (`index.html`, `style.css`, `app.js`, `config.js`):** Hash-routed SPA (`#/login`, `#/signup`, `#/feed`, `#/people`, `#/chat`, `#/u/<username>`) using `@supabase/supabase-js@2.120.0` from jsDelivr CDN.
- **Supabase Auth:** Email + password authentication with unique, case-insensitive usernames (`lower(username)` index) and automatic profile creation via a Postgres `AFTER INSERT` trigger on `auth.users`.
- **Supabase Postgres + RLS:** `profiles`, `posts`, `follows`, `likes`, `comments`, and `messages` tables protected by Row Level Security policies.
- **Supabase Storage (`pulse-media`):** Direct browser uploads into user-scoped folders (`<auth.uid()>/<uuid>.<ext>`) for images (`jpg/jpeg/png/gif/webp`, up to 5 MB) and videos (`mp4/webm`, up to 25 MB).
- **Direct Messaging:** Conversation inbox with 3-second incremental polling (`id > lastId`) and `IST (Asia/Kolkata)` timestamps everywhere.

---

## Quick Local Run & Demo Logins

1. Run [supabase/schema.sql](supabase/schema.sql) in your Supabase SQL Editor and add your URL & anon key to [config.js](config.js) (full steps in [DEPLOY_SUPABASE.md](DEPLOY_SUPABASE.md)).
2. Serve locally:
   ```powershell
   python -m http.server 8000
   ```
3. Open **http://127.0.0.1:8000**.
4. After signing up the 4 demo users (`alex@pulse.demo`, `maya@pulse.demo`, `liam@pulse.demo`, `zara@pulse.demo`, password `demo123`) and running [supabase/seed.sql](supabase/seed.sql), you can click any `@username` chip on `#/login` to pre-fill credentials.

---

## 2-Minute Demo Script

1. **0:00 – 0:20 (Login & Feed):** Open the live Vercel URL. Click `@alex` on `#/login` and click **Log In**. Show the home feed displaying posts from Alex and followed users newest first, with `IST` timestamps.
2. **0:20 – 0:45 (Media Upload, Likes & Comments):** Type an update, click **Add Photo / Video** to attach an image or short clip (showing the live preview), and click **Post Update**. Toggle **Like** and post a **Reply** comment without reloading.
3. **0:45 – 1:10 (Find People & Profiles):** Open **Find People**, filter by username in the search box, toggle **Follow/Following**, and click a user to open `#/u/<username>` showing their bio, joined date (`IST`), follower/following counts, and media posts.
4. **1:10 – 1:30 (Edit Bio):** Open **My Profile**, click **Edit Bio**, update the bio, and save.
5. **1:30 – 2:00 (3-Second Chat Sync):** Open **Chat** in two browser windows (`@alex` and incognito `@maya`). Send a message from `@alex` and watch it appear automatically in `@maya`'s window within ~3 seconds.

---

## 5 Likely Judge Questions & Short Answers

1. **Why is it secure without a backend server?**  
   Every table (`profiles`, `posts`, `follows`, `likes`, `comments`, `messages`) and the `pulse-media` storage bucket enforce **Postgres Row Level Security (RLS)** keyed to `auth.uid()`. Even though the public `anon` key is in the browser, Supabase rejects any attempt to read private messages or insert/update/delete another user's rows or storage folder at the database level.

2. **How do you prevent XSS when rendering user posts, bios, and messages in a static SPA?**  
   `app.js` builds all DOM nodes with `document.createElement` and `.textContent` — it never passes user-supplied data to `innerHTML` — and validates media extensions/sizes on both the client and the Supabase Storage bucket.

3. **How are usernames kept unique and case-insensitive with Supabase Auth?**  
   `public.profiles` enforces a `UNIQUE` index on `lower(username)`, `is_username_available()` checks availability before signup, and an `AFTER INSERT` trigger on `auth.users` creates the profile row automatically.

4. **Why use hash routing (`#/feed`, `#/u/alex`) for Vercel?**  
   Hash URLs are handled purely in the browser via `hashchange`, so refreshing any route on Vercel's static CDN always loads `index.html` cleanly without needing custom server rewrite rules.

5. **How do timestamps and real-time chat stay consistent across users?**  
   Postgres stores timestamps as `timestamptz` (UTC) and `app.js` formats every post, comment, joined date, and message in `Asia/Kolkata (IST)` via `Intl.DateTimeFormat`, while chat polls `id > lastId` every 3 seconds with a `Set` to prevent duplicates.
