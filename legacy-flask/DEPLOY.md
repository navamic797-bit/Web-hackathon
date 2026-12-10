# Deploying Pulse to PythonAnywhere (Free Tier)

Follow these exact beginner steps to host **Pulse** live at `https://<your-username>.pythonanywhere.com` using SQLite.

---

## Step 1: Create a Free PythonAnywhere Account
1. Go to [https://www.pythonanywhere.com](https://www.pythonanywhere.com) and click **Start running Python online now** -> **Create a Beginner account** (free).
2. Confirm your email address and log in to your **Dashboard**.

---

## Step 2: Upload Your Project (Zip or GitHub)

### Option A: Upload via Zip (Fastest for Beginners)
1. On your Windows PC, select all project files **except** `venv/`, `__pycache__/`, and `social.db`, and compress them into `pulse.zip`.
2. In PythonAnywhere, click the **Files** tab.
3. Click **Upload a file** and upload `pulse.zip` to `/home/<your-username>/`.
4. Open a **Bash** console (from the **Consoles** tab -> **Bash**) and run:
   ```bash
   mkdir -p ~/pulse
   unzip ~/pulse.zip -d ~/pulse
   cd ~/pulse
   ```

### Option B: Clone from GitHub
1. Push this project to a GitHub repository (`.gitignore` already excludes `venv/`, `__pycache__/`, `*.db`, and `.env`).
2. Open a **Bash** console on PythonAnywhere and run:
   ```bash
   git clone https://github.com/<your-user>/<your-repo>.git ~/pulse
   cd ~/pulse
   ```

---

## Step 3: Create a Virtual Environment & Install Packages
In the PythonAnywhere **Bash** console:
```bash
cd ~/pulse
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```
*(Wait until `Flask` and `tzdata` finish installing.)*

---

## Step 4: Create the Web App (Manual Configuration)
1. Click the **Web** tab -> **Add a new web app**.
2. Click **Next** on your domain (`<your-username>.pythonanywhere.com`).
3. Choose **Manual configuration** (do **not** choose the default Flask wizard, so it uses your uploaded `wsgi.py`).
4. Choose the latest Python version shown (matching or near your local Python, e.g. Python 3.10–3.13).
5. Under **Virtualenv**, click **Enter path to a virtualenv** and type:
   ```text
   /home/<your-username>/pulse/venv
   ```
6. Under **Static files**, add:
   - URL: `/static/`
   - Directory: `/home/<your-username>/pulse/static`

---

## Step 5: Edit the WSGI File & Set `SECRET_KEY` / `PULSE_ENV`
1. On the **Web** tab under **Code**, click the link next to **WSGI configuration file** (e.g. `/var/www/<your-username>_pythonanywhere_com_wsgi.py`).
2. Delete everything in that file and replace it with:
   ```python
   import os
   import sys

   project_home = "/home/<your-username>/pulse"
   if project_home not in sys.path:
       sys.path.insert(0, project_home)

   # Generate a strong random key in Bash with:
   # python3 -c "import secrets; print(secrets.token_hex(32))"
   os.environ["PULSE_ENV"] = "production"
   os.environ["SECRET_KEY"] = "replace-this-with-a-long-random-secret-key"

   from wsgi import application  # noqa: E402, F401
   ```
3. Replace `<your-username>` with your actual PythonAnywhere username and replace the `SECRET_KEY` placeholder with a random hex string.
4. Click **Save** (top right of the editor).

---

## Step 6: Seed the Demo Database
Go back to your **Bash** console (with the virtualenv active) and run:
```bash
cd ~/pulse
source venv/bin/activate
python seed_data.py
```
You should see:
```text
Seeded 4 demo users (alex, maya, liam, zara) with hashed password for 'demo123'.
```
*(Note: `seed_data.py` automatically creates `~/pulse/social.db` with all 6 tables and hashed passwords.)*

---

## Step 7: Reload & Open Your Public URL
1. Go to the **Web** tab and click the green **Reload `<your-username>.pythonanywhere.com`** button.
2. Click the link `https://<your-username>.pythonanywhere.com` at the top of the **Web** tab.

---

## Post-Deploy Verification Checklist
Run through these 4 checks right after deploying:
1. **Sign up:** Click **Sign Up**, create a new user (e.g. `demo_judge`), and verify you land on the home feed.
2. **Create a post:** Type a short update and click **Post Update**. Verify it appears at the top with an `IST` timestamp.
3. **Reload the web app:** Go to the PythonAnywhere **Web** tab and click **Reload**.
4. **Confirm persistence:** Refresh your browser at `https://<your-username>.pythonanywhere.com`—confirm your new account is still logged in (or can log back in) and your new post is still in the feed!

---

## 5 Most Likely Errors & Exact Fixes

1. **`RuntimeError: SECRET_KEY environment variable is required when PULSE_ENV=production.`**
   - **Cause:** `PULSE_ENV=production` is set in your WSGI file, but `SECRET_KEY` is missing or empty.
   - **Fix:** Add `os.environ["SECRET_KEY"] = "your-long-random-string"` **before** `from wsgi import application` in the WSGI file, save, and click **Reload**.

2. **`ModuleNotFoundError: No module named 'flask'` (or `'app'`)**
   - **Cause:** The Virtualenv path on the **Web** tab is wrong or `project_home` in the WSGI file points to the wrong folder.
   - **Fix:** Confirm `/home/<your-username>/pulse/venv` exists and contains Flask (`pip list`), and check `project_home` matches `pwd` in your Bash console.

3. **404 or broken styling (`/static/style.css` or `/static/app.js` not loading)**
   - **Cause:** Static files mapping wasn't configured on the **Web** tab.
   - **Fix:** Under **Static files**, set URL `/static/` to Directory `/home/<your-username>/pulse/static` and click **Reload**.

4. **`sqlite3.OperationalError: no such table: users` or empty login**
   - **Cause:** `seed_data.py` wasn't run inside `~/pulse`, or `SOCIAL_DB_PATH` points somewhere else.
   - **Fix:** Run `cd ~/pulse && source venv/bin/activate && python seed_data.py` in Bash. Note that `db.py` resolves `social.db` relative to its own directory (`~/pulse/social.db`), so it works regardless of working directory.

5. **`403 Forbidden` or `"Invalid or missing CSRF token."` on login or API calls**
   - **Cause:** A stale browser tab from before reload, or `HTTPS` vs `HTTP` mismatch (`SESSION_COOKIE_SECURE=True` requires `https://`).
   - **Fix:** Always open your site via **`https://`**`<your-username>.pythonanywhere.com` (not `http://`), refresh the page once so a fresh session cookie + CSRF meta token is issued, and retry.
