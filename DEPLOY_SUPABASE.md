# Deploying Pulse on Supabase + Vercel (Static Site)

Follow these exact beginner steps to run **Pulse** with **Supabase** (Auth, Postgres, Storage, RLS) and host the static frontend on **Vercel** — no Python/Flask server required.

*(Because Pulse uses hash routing like `#/feed` and `#/chat`, Vercel needs no rewrite rules. `vercel.json` and `.vercelignore` are included so Vercel serves the static frontend cleanly and ignores `legacy-flask/`.)*

---

## Step 1: Create Your Supabase Project
1. Go to [https://supabase.com](https://supabase.com) and sign in (free tier).
2. Click **New project**, pick an organization, enter a name (e.g. `pulse-hackathon`), choose a strong database password, and select a nearby region (e.g. **Mumbai / ap-south-1**).
3. Wait 1–2 minutes until the project status turns **Active**.

---

## Step 2: Turn Off Email Confirmation (For Instant Hackathon Demo)
1. In the left sidebar, open **Authentication** -> **Sign In / Providers** (or **Authentication** -> **Providers** -> **Email**).
2. Toggle **Confirm email** to **OFF**.
3. Click **Save**.

---

## Step 3: Run `supabase/schema.sql`
1. In the Supabase sidebar, click **SQL Editor** -> **New query**.
2. Open [supabase/schema.sql](supabase/schema.sql) from this project, copy the entire file, and paste it into the SQL Editor.
3. Click **Run** (or `Ctrl + Enter`).
4. Confirm it finishes with **Success** (this creates all 6 tables, the `lower(username)` unique index, the signup profile trigger, Row Level Security policies, and the `pulse-media` storage bucket).

---

## Step 4: Add Your Supabase URL & Anon Key to `config.js`
1. In Supabase, go to **Project Settings** (gear icon) -> **API** (or **Data API** / **API Keys**).
2. Copy your **Project URL** (looks like `https://abcdefghijkl.supabase.co`).
3. Copy your **anon / publishable public key** (starts with `eyJ...` or `sb_publishable_...`).
   - *Never use the `service_role` / secret key in `config.js`.*
4. Open [config.js](config.js) and replace the two placeholder strings:
   ```js
   SUPABASE_URL: "https://your-project-ref.supabase.co",
   SUPABASE_ANON_KEY: "your-public-anon-key",
   ```

---

## Step 5: Test Locally with Python HTTP Server
In PowerShell inside the project folder:
```powershell
python -m http.server 8000
```
Open **http://127.0.0.1:8000** in your browser. Verify the login screen appears without console errors or the config warning banner.

---

## Step 6: Push to GitHub
1. Initialize git (if needed) and push your repo to GitHub:
   ```powershell
   git init
   git add .
   git commit -m "Pulse static Supabase + Vercel build"
   git branch -M main
   git remote add origin https://github.com/<your-user>/<your-repo>.git
   git push -u origin main
   ```
   *(Verify `.gitignore` excludes `venv/`, `*.db`, `__pycache__/`, and `legacy-flask/static/uploads/*`.)*

---

## Step 7: Import into Vercel as a Static Site
1. Go to [https://vercel.com](https://vercel.com) and click **Add New...** -> **Project**.
2. Import your GitHub repository.
3. Configure Project Settings:
   - **Framework Preset:** `Other`
   - **Root Directory:** `./` (leave default)
   - **Build Command:** leave empty / disabled
   - **Output Directory:** leave empty / `.`
   - **Environment Variables:** none needed
4. Click **Deploy** and wait ~20 seconds for your live `https://<your-app>.vercel.app` URL.

---

## Step 8: Sign Up the 4 Demo Users
Open your live Vercel URL (`https://<your-app>.vercel.app`), go to **Sign Up**, and create these 4 accounts (password **`demo123`** for all 4):

| Email | Username | Password |
| --- | --- | --- |
| `alex@pulse.demo` | `alex` | `demo123` |
| `maya@pulse.demo` | `maya` | `demo123` |
| `liam@pulse.demo` | `liam` | `demo123` |
| `zara@pulse.demo` | `zara` | `demo123` |

*(Using these exact emails makes the Quick Demo Account chips on `#/login` match immediately!)*

---

## Step 9: Run `supabase/seed.sql`
1. Go back to Supabase -> **SQL Editor** -> **New query**.
2. Paste the contents of [supabase/seed.sql](supabase/seed.sql) and click **Run**.
3. It populates follows, posts, likes, comments, and direct messages for `alex`, `maya`, `liam`, and `zara`. (Safe to re-run without duplicates.)

---

## Step 10: Live Verification Checklist
Test each item on your live `https://<your-app>.vercel.app` link:
- [ ] Log in as `@alex` using the Quick Demo chip (`alex@pulse.demo` / `demo123`) and verify seeded posts appear with `IST` timestamps.
- [ ] Create a text-only post, an image post (`jpg`/`png`/`webp` <= 5 MB), and a video post (`mp4`/`webm` <= 25 MB) — confirm each renders in Feed and persists after browser refresh.
- [ ] Like and comment on a post — confirm counts and comment list update without reload.
- [ ] Open **Find People**, search by username, toggle **Follow/Following**, and open a user's `#/u/<username>` profile to confirm bio, joined date (`IST`), counts, and media posts appear.
- [ ] Open **My Profile**, click **Edit Bio**, save, and refresh to confirm persistence.
- [ ] Open **Chat** in two browser windows (`@alex` and incognito `@maya`), send a message, and confirm it appears in the other window within ~3 seconds.

---

## 5 Most Likely Errors & Fixes

1. **`Email not confirmed` when logging in**
   - **Cause:** Email confirmation was still enabled in Supabase when signing up.
   - **Fix:** Turn OFF **Confirm email** under **Authentication -> Providers -> Email**, then confirm existing users in **Authentication -> Users** or delete and re-create them.

2. **`Missing demo user(s)` error when running `seed.sql`**
   - **Cause:** `seed.sql` was run before signing up `alex`, `maya`, `liam`, and `zara` in the app.
   - **Fix:** Sign up all 4 usernames in the app first (Step 8), then re-run `supabase/seed.sql`.

3. **Media upload fails with `403` / `new row violates row-level security policy`**
   - **Cause:** Storage bucket `pulse-media` or its RLS policies weren't created, or user isn't signed in.
   - **Fix:** Re-run the Storage section of `supabase/schema.sql`, ensure you are logged in, and verify bucket `pulse-media` exists under **Storage** with **Public** enabled.

4. **File rejected or upload fails for large video/image**
   - **Cause:** Image exceeds 5 MB (`jpg/jpeg/png/gif/webp`) or video exceeds 25 MB (`mp4/webm`).
   - **Fix:** Compress or pick a smaller file within limits, and confirm `file_size_limit` on `pulse-media` is `26214400` (25 MB).

5. **Warning banner: `Supabase is not configured yet` on page load**
   - **Cause:** `config.js` still has `"https://YOUR_PROJECT_ID.supabase.co"` or `"YOUR_SUPABASE_ANON_KEY"`.
   - **Fix:** Paste your real URL and anon key into `config.js`, save, commit/push to GitHub (Vercel auto-redeploys), and hard-refresh the browser (`Ctrl + Shift + R`).

6. **Vercel Runtime Error: `could not import app.py: Traceback (most recent call last)`**
   - **Cause:** Vercel's project dashboard still had **Framework Preset: Flask / Python** saved from an earlier attempt, or detected Python files in `legacy-flask/`.
   - **Fix:** Ensure `vercel.json` (`"framework": null`) and `.vercelignore` (ignoring `legacy-flask/`) are pushed to GitHub, and in Vercel go to **Settings -> Build & Deployment** and confirm **Framework Preset** is set to **Other** (not Flask), then **Redeploy**.
