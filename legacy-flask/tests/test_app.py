import io
import os
import re
import sqlite3
import tempfile
import unittest

from flask import Flask

# Point SOCIAL_DB_PATH to an isolated temp file before importing app/db
_TEMP_DIR = tempfile.TemporaryDirectory()
os.environ["SOCIAL_DB_PATH"] = os.path.join(_TEMP_DIR.name, "test_social.db")
os.environ.pop("PULSE_ENV", None)
os.environ.pop("SECRET_KEY", None)

import app as pulse_app_module  # noqa: E402
import db  # noqa: E402
import seed_data  # noqa: E402
import wsgi  # noqa: E402


class PulseAppTestCase(unittest.TestCase):
    def setUp(self):
        self.db_path = os.environ["SOCIAL_DB_PATH"]
        if os.path.exists(self.db_path):
            os.remove(self.db_path)
        db.init_db()
        self.app = pulse_app_module.app
        self.app.config["TESTING"] = True
        self.client = self.app.test_client()
        self.created_uploads = []

    def tearDown(self):
        for rel_path in self.created_uploads:
            filename = os.path.basename(rel_path)
            full_path = os.path.join(self.app.config["UPLOAD_FOLDER"], filename)
            if os.path.exists(full_path):
                os.remove(full_path)

    def _extract_csrf(self, html_bytes):
        html = html_bytes.decode("utf-8")
        meta_match = re.search(r'<meta name="csrf-token" content="([^"]+)"', html)
        if meta_match:
            return meta_match.group(1)
        input_match = re.search(r'name="csrf_token" value="([^"]+)"', html)
        if input_match:
            return input_match.group(1)
        raise AssertionError("Could not find CSRF token in HTML response")

    def _signup(self, client, username, password="secret123", bio="Test bio"):
        resp = client.get("/signup")
        token = self._extract_csrf(resp.data)
        return client.post(
            "/signup",
            data={
                "csrf_token": token,
                "username": username,
                "password": password,
                "bio": bio,
            },
            follow_redirects=True,
        )

    def _login(self, client, username, password):
        resp = client.get("/login")
        token = self._extract_csrf(resp.data)
        return client.post(
            "/login",
            data={
                "csrf_token": token,
                "username": username,
                "password": password,
            },
            follow_redirects=True,
        )

    def _get_api_token(self, client, path="/"):
        resp = client.get(path, follow_redirects=True)
        return self._extract_csrf(resp.data)

    def _get_user_id(self, username):
        conn = db.get_db()
        try:
            row = conn.execute(
                "SELECT id FROM users WHERE username = ?", (username,)
            ).fetchone()
            return row["id"]
        finally:
            conn.close()

    # 1. Anonymous access blocked
    def test_anonymous_access_blocked(self):
        for route in ["/", "/people", "/profile", "/u/alex", "/chat"]:
            res = self.client.get(route)
            self.assertEqual(res.status_code, 302)
            self.assertIn("/login", res.headers["Location"])

        # With valid CSRF token but unauthenticated, API returns 401
        token = self._get_api_token(self.client, "/login")
        api_res = self.client.post(
            "/api/posts",
            json={"content": "Should fail"},
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(api_res.status_code, 401)
        self.assertFalse(api_res.get_json()["ok"])

    # 2. Auth: good & bad signup/login, POST-only logout, hashed passwords
    def test_auth_signup_login_logout_and_hashed_passwords(self):
        res = self._signup(self.client, "alice", "mysecret", "Builder")
        self.assertEqual(res.status_code, 200)
        self.assertIn(b"@alice", res.data)

        # Password stored in SQLite must be hashed, not plaintext
        conn = db.get_db()
        try:
            stored_pw = conn.execute(
                "SELECT password FROM users WHERE username = ?", ("alice",)
            ).fetchone()["password"]
        finally:
            conn.close()
        self.assertNotEqual(stored_pw, "mysecret")
        self.assertIn("$", stored_pw)

        # GET /logout is not allowed (POST-only)
        get_logout = self.client.get("/logout")
        self.assertEqual(get_logout.status_code, 405)

        # POST /logout succeeds with CSRF token
        token = self._get_api_token(self.client, "/")
        out = self.client.post("/logout", data={"csrf_token": token}, follow_redirects=True)
        self.assertEqual(out.status_code, 200)
        self.assertIn(b"logged out", out.data.lower())

        # Bad password rejected
        bad = self._login(self.client, "alice", "wrongpass")
        self.assertEqual(bad.status_code, 401)
        self.assertIn(b"Invalid username or password", bad.data)

        # Good password succeeds
        good = self._login(self.client, "alice", "mysecret")
        self.assertEqual(good.status_code, 200)
        self.assertIn(b"@alice", good.data)

        # Duplicate signup rejected
        client2 = self.app.test_client()
        dup = self._signup(client2, "alice", "otherpass")
        self.assertEqual(dup.status_code, 409)

    # 3. Seed data uses hashed passwords and demo logins work
    def test_seed_data_hashed_demo_login(self):
        seed_data.seed(reset=True)
        for user in ("alex", "maya", "liam", "zara"):
            c = self.app.test_client()
            res = self._login(c, user, "demo123")
            self.assertEqual(res.status_code, 200)
            self.assertIn(f"@{user}".encode(), res.data)

    # 4. Posting, Likes, and Comments
    def test_posts_likes_and_comments(self):
        self._signup(self.client, "poster")
        token = self._get_api_token(self.client)

        # Empty post rejected
        empty = self.client.post(
            "/api/posts",
            json={"content": "   "},
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(empty.status_code, 400)

        # Create post
        create = self.client.post(
            "/api/posts",
            json={"content": "First Pulse post!"},
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(create.status_code, 201)
        post_id = create.get_json()["post"]["id"]

        # Appears on home feed
        feed = self.client.get("/")
        self.assertIn(b"First Pulse post!", feed.data)

        # Like and Unlike
        like1 = self.client.post(
            f"/api/posts/{post_id}/like",
            json={},
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(like1.status_code, 200)
        self.assertEqual(like1.get_json()["like_count"], 1)
        self.assertTrue(like1.get_json()["liked"])

        like2 = self.client.post(
            f"/api/posts/{post_id}/like",
            json={},
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(like2.get_json()["like_count"], 0)
        self.assertFalse(like2.get_json()["liked"])

        # Add comment
        cmt = self.client.post(
            f"/api/posts/{post_id}/comments",
            json={"content": "Nice update!"},
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(cmt.status_code, 201)
        cmt_json = cmt.get_json()
        self.assertEqual(cmt_json["comment_count"], 1)
        self.assertEqual(cmt_json["comment"]["content"], "Nice update!")

    # 5. Follow / Unfollow and Feed filtering
    def test_follow_unfollow_and_feed_visibility(self):
        c1 = self.app.test_client()
        c2 = self.app.test_client()
        self._signup(c1, "user_one")
        self._signup(c2, "user_two")

        t2 = self._get_api_token(c2)
        c2.post(
            "/api/posts",
            json={"content": "Post from user two"},
            headers={"X-CSRF-Token": t2},
        )

        # Before following, user_one does not see user_two's post
        self.assertNotIn(b"Post from user two", c1.get("/").data)

        t1 = self._get_api_token(c1)
        uid2 = self._get_user_id("user_two")
        uid1 = self._get_user_id("user_one")

        # Cannot follow self
        self_follow = c1.post(f"/api/follow/{uid1}", json={}, headers={"X-CSRF-Token": t1})
        self.assertEqual(self_follow.status_code, 400)

        # Follow user_two
        f_res = c1.post(f"/api/follow/{uid2}", json={}, headers={"X-CSRF-Token": t1})
        self.assertEqual(f_res.status_code, 200)
        self.assertTrue(f_res.get_json()["following"])
        self.assertEqual(f_res.get_json()["follower_count"], 1)
        self.assertIn(b"Post from user two", c1.get("/").data)

        # Unfollow user_two
        uf_res = c1.post(f"/api/follow/{uid2}", json={}, headers={"X-CSRF-Token": t1})
        self.assertFalse(uf_res.get_json()["following"])
        self.assertEqual(uf_res.get_json()["follower_count"], 0)
        self.assertNotIn(b"Post from user two", c1.get("/").data)

    # 6. Bio update & Joined date on profile
    def test_bio_update_and_profile_joined_date(self):
        self._signup(self.client, "biouser", bio="Initial bio")
        token = self._get_api_token(self.client)
        res = self.client.post(
            "/api/profile/bio",
            json={"bio": "Updated IST bio"},
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.get_json()["bio"], "Updated IST bio")

        prof = self.client.get("/u/biouser")
        self.assertEqual(prof.status_code, 200)
        self.assertIn(b"Updated IST bio", prof.data)
        self.assertIn(b"Joined ", prof.data)

    # 7. Chat send and incremental polling
    def test_chat_send_and_poll(self):
        c1 = self.app.test_client()
        c2 = self.app.test_client()
        self._signup(c1, "chatter1")
        self._signup(c2, "chatter2")

        uid1 = self._get_user_id("chatter1")
        uid2 = self._get_user_id("chatter2")
        t1 = self._get_api_token(c1)
        t2 = self._get_api_token(c2)

        send1 = c1.post(
            f"/api/messages/{uid2}",
            json={"content": "Ping from chatter1"},
            headers={"X-CSRF-Token": t1},
        )
        self.assertEqual(send1.status_code, 201)
        msg1_id = send1.get_json()["message"]["id"]

        poll2 = c2.get(f"/api/messages/{uid1}?after_id=0")
        msgs2 = poll2.get_json()["messages"]
        self.assertEqual(len(msgs2), 1)
        self.assertEqual(msgs2[0]["content"], "Ping from chatter1")
        self.assertFalse(msgs2[0]["is_mine"])

        send2 = c2.post(
            f"/api/messages/{uid1}",
            json={"content": "Pong from chatter2"},
            headers={"X-CSRF-Token": t2},
        )
        self.assertEqual(send2.status_code, 201)

        poll1 = c1.get(f"/api/messages/{uid2}?after_id={msg1_id}")
        msgs1 = poll1.get_json()["messages"]
        self.assertEqual(len(msgs1), 1)
        self.assertEqual(msgs1[0]["content"], "Pong from chatter2")
        self.assertIn("IST", msgs1[0]["created_at"])

    # 8. HTML escaping (XSS safety)
    def test_html_escaping_in_posts_comments_and_bio(self):
        payload = '<script>alert("xss")</script>'
        self._signup(self.client, "xssuser", bio=payload)
        token = self._get_api_token(self.client)

        post_res = self.client.post(
            "/api/posts",
            json={"content": payload},
            headers={"X-CSRF-Token": token},
        )
        post_id = post_res.get_json()["post"]["id"]
        self.client.post(
            f"/api/posts/{post_id}/comments",
            json={"content": payload},
            headers={"X-CSRF-Token": token},
        )

        feed_html = self.client.get("/").data.decode("utf-8")
        prof_html = self.client.get("/u/xssuser").data.decode("utf-8")
        self.assertNotIn("<script>alert", feed_html)
        self.assertNotIn("<script>alert", prof_html)
        self.assertIn("&lt;script&gt;alert(&#34;xss&#34;)&lt;/script&gt;", feed_html)
        self.assertIn("&lt;script&gt;alert(&#34;xss&#34;)&lt;/script&gt;", prof_html)

    # 9. CSRF rejection on forms and JSON APIs
    def test_csrf_rejection(self):
        # Missing CSRF token on login form
        self.client.get("/login")
        bad_login = self.client.post(
            "/login", data={"username": "alex", "password": "demo123"}
        )
        self.assertEqual(bad_login.status_code, 403)

        # Authenticated session without X-CSRF-Token on JSON API
        self._signup(self.client, "csrfuser")
        no_hdr = self.client.post("/api/posts", json={"content": "blocked"})
        self.assertEqual(no_hdr.status_code, 403)
        self.assertFalse(no_hdr.get_json()["ok"])

        wrong_hdr = self.client.post(
            "/api/posts",
            json={"content": "blocked"},
            headers={"X-CSRF-Token": "wrong-token"},
        )
        self.assertEqual(wrong_hdr.status_code, 403)

    # 10. IST timezone conversion from UTC
    def test_ist_timezone_conversion(self):
        self._signup(self.client, "timeuser")
        uid = self._get_user_id("timeuser")
        conn = db.get_db()
        try:
            conn.execute(
                "UPDATE users SET created_at = '2026-01-15 20:00:00' WHERE id = ?",
                (uid,),
            )
            cur = conn.execute(
                "INSERT INTO posts (user_id, content, created_at) VALUES (?, ?, ?)",
                (uid, "UTC time check", "2026-01-15 10:00:00"),
            )
            post_id = cur.lastrowid
            conn.execute(
                "INSERT INTO messages (sender_id, receiver_id, content, created_at) VALUES (?, ?, ?, ?)",
                (uid, uid, "Self msg", "2026-01-15 18:45:00"),
            )
            conn.commit()
        finally:
            conn.close()

        # 2026-01-15 10:00:00 UTC -> 2026-01-15 15:30 IST
        self.assertEqual(
            pulse_app_module.short_time_filter("2026-01-15 10:00:00"),
            "2026-01-15 15:30 IST",
        )
        # 2026-01-15 20:00:00 UTC -> 2026-01-16 01:30 IST -> Jan 16, 2026
        self.assertEqual(
            pulse_app_module.joined_date_filter("2026-01-15 20:00:00"),
            "Jan 16, 2026",
        )

        feed_html = self.client.get("/").data.decode("utf-8")
        self.assertIn("2026-01-15 15:30 IST", feed_html)
        prof_html = self.client.get("/u/timeuser").data.decode("utf-8")
        self.assertIn("Joined Jan 16, 2026", prof_html)

        # JSON payload timestamps also in IST
        token = self._get_api_token(self.client)
        cmt = self.client.post(
            f"/api/posts/{post_id}/comments",
            json={"content": "IST comment"},
            headers={"X-CSRF-Token": token},
        )
        self.assertIn("IST", cmt.get_json()["comment"]["created_at"])

    # 11. 404 page, production config guard, and WSGI entrypoint
    def test_error_pages_production_guard_and_wsgi(self):
        self._signup(self.client, "navuser")
        res_404 = self.client.get("/this-page-does-not-exist")
        self.assertEqual(res_404.status_code, 404)
        self.assertIn(b"Page not found", res_404.data)

        api_404 = self.client.get("/api/does-not-exist")
        self.assertEqual(api_404.status_code, 404)
        self.assertFalse(api_404.get_json()["ok"])

        # Production config refuses to start without SECRET_KEY
        test_flask_app = Flask("prod_check")
        prev_env = os.environ.get("PULSE_ENV")
        prev_key = os.environ.get("SECRET_KEY")
        try:
            os.environ["PULSE_ENV"] = "production"
            os.environ.pop("SECRET_KEY", None)
            with self.assertRaises(RuntimeError):
                pulse_app_module.configure_security(test_flask_app)

            os.environ["SECRET_KEY"] = "super-strong-prod-key"
            pulse_app_module.configure_security(test_flask_app)
            self.assertTrue(test_flask_app.config["SESSION_COOKIE_SECURE"])
            self.assertTrue(test_flask_app.config["SESSION_COOKIE_HTTPONLY"])
            self.assertEqual(test_flask_app.config["SESSION_COOKIE_SAMESITE"], "Lax")
        finally:
            if prev_env is None:
                os.environ.pop("PULSE_ENV", None)
            else:
                os.environ["PULSE_ENV"] = prev_env
            if prev_key is None:
                os.environ.pop("SECRET_KEY", None)
            else:
                os.environ["SECRET_KEY"] = prev_key

        # WSGI exports application callable
        self.assertIs(wsgi.application, pulse_app_module.app)

    # 12. Image upload posts (text-only, image-only, both, unique filenames, feed, profile, likes/comments)
    def test_image_upload_posts_and_profiles(self):
        self._signup(self.client, "photouser")
        token = self._get_api_token(self.client)

        # a) Text-only post via FormData
        text_only = self.client.post(
            "/api/posts",
            data={"content": "Text only via FormData"},
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(text_only.status_code, 201)
        self.assertIsNone(text_only.get_json()["post"]["image_url"])

        # b) Image-only post (PNG)
        png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
        img_only = self.client.post(
            "/api/posts",
            data={
                "content": "",
                "image": (io.BytesIO(png_bytes), "vacation.png"),
            },
            content_type="multipart/form-data",
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(img_only.status_code, 201)
        img_post = img_only.get_json()["post"]
        self.created_uploads.append(img_post["image_path"])
        self.assertEqual(img_post["content"], "")
        self.assertTrue(img_post["image_url"].startswith("/static/uploads/"))

        # Uploaded image file is served via static route
        with self.client.get(img_post["image_url"]) as img_resp:
            self.assertEqual(img_resp.status_code, 200)
            self.assertEqual(img_resp.data, png_bytes)

        # c) Post with both text and image (WEBP & duplicate filename collision check)
        both_1 = self.client.post(
            "/api/posts",
            data={
                "content": "Sunset caption with photo",
                "image": (io.BytesIO(b"RIFF\x00\x00\x00\x00WEBP"), "photo.webp"),
            },
            content_type="multipart/form-data",
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(both_1.status_code, 201)
        both_post_1 = both_1.get_json()["post"]
        self.created_uploads.append(both_post_1["image_path"])

        both_2 = self.client.post(
            "/api/posts",
            data={
                "content": "Second upload same original filename",
                "image": (io.BytesIO(b"\xff\xd8\xff\xe0jpegbytes"), "photo.webp"),
            },
            content_type="multipart/form-data",
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(both_2.status_code, 201)
        both_post_2 = both_2.get_json()["post"]
        self.created_uploads.append(both_post_2["image_path"])
        self.assertNotEqual(both_post_1["image_path"], both_post_2["image_path"])

        # d) Verify images appear in Home Feed and Public Profile
        feed_html = self.client.get("/").data.decode("utf-8")
        prof_html = self.client.get("/u/photouser").data.decode("utf-8")
        for url in (img_post["image_url"], both_post_1["image_url"], both_post_2["image_url"]):
            self.assertIn(url, feed_html)
            self.assertIn(url, prof_html)
        self.assertIn("Sunset caption with photo", feed_html)
        self.assertIn("Sunset caption with photo", prof_html)

        # e) Verify likes & comments work on an image post
        like_res = self.client.post(
            f"/api/posts/{both_post_1['id']}/like",
            json={},
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(like_res.status_code, 200)
        self.assertEqual(like_res.get_json()["like_count"], 1)

        cmt_res = self.client.post(
            f"/api/posts/{both_post_1['id']}/comments",
            json={"content": "Great shot!"},
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(cmt_res.status_code, 201)
        self.assertEqual(cmt_res.get_json()["comment_count"], 1)

    # 13. Image upload validation (invalid formats, >5 MB, multiple images, empty post)
    def test_image_upload_validation_and_limits(self):
        self._signup(self.client, "valuser")
        token = self._get_api_token(self.client)

        # Empty text and no image
        empty = self.client.post(
            "/api/posts",
            data={"content": "   "},
            content_type="multipart/form-data",
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(empty.status_code, 400)

        # Invalid extensions (.txt, .svg, .gif)
        for bad_name in ("notes.txt", "vector.svg", "anim.gif"):
            bad = self.client.post(
                "/api/posts",
                data={
                    "content": "Trying invalid format",
                    "image": (io.BytesIO(b"hello"), bad_name),
                },
                content_type="multipart/form-data",
                headers={"X-CSRF-Token": token},
            )
            self.assertEqual(bad.status_code, 400)
            self.assertFalse(bad.get_json()["ok"])

        # Empty 0-byte image
        zero = self.client.post(
            "/api/posts",
            data={
                "content": "",
                "image": (io.BytesIO(b""), "empty.jpg"),
            },
            content_type="multipart/form-data",
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(zero.status_code, 400)

        # Over 5 MB (5 MB + 1 byte -> 400)
        too_big = self.client.post(
            "/api/posts",
            data={
                "content": "Oversized photo",
                "image": (io.BytesIO(b"a" * (5 * 1024 * 1024 + 1)), "huge.jpg"),
            },
            content_type="multipart/form-data",
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(too_big.status_code, 400)
        self.assertIn("5 MB", too_big.get_json()["error"])

        # Over MAX_CONTENT_LENGTH (6.5 MB -> 413)
        way_too_big = self.client.post(
            "/api/posts",
            data={
                "content": "Way too big",
                "image": (io.BytesIO(b"a" * (6 * 1024 * 1024 + 512 * 1024)), "giant.png"),
            },
            content_type="multipart/form-data",
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(way_too_big.status_code, 413)

        # Multiple images rejected
        multi = self.client.post(
            "/api/posts",
            data={
                "content": "Two images",
                "image": [
                    (io.BytesIO(b"123"), "one.jpg"),
                    (io.BytesIO(b"456"), "two.png"),
                ],
            },
            content_type="multipart/form-data",
            headers={"X-CSRF-Token": token},
        )
        self.assertEqual(multi.status_code, 400)

    # 14. Existing DB without image_path migrates safely without deleting existing posts
    def test_safe_migration_adds_image_path_column_without_data_loss(self):
        legacy_db = os.path.join(_TEMP_DIR.name, "legacy_social.db")
        if os.path.exists(legacy_db):
            os.remove(legacy_db)

        conn = sqlite3.connect(legacy_db)
        conn.executescript(
            """
            CREATE TABLE users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL COLLATE NOCASE,
                password TEXT NOT NULL,
                bio TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            CREATE TABLE posts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            INSERT INTO users (username, password, bio) VALUES ('olduser', 'hash', 'legacy');
            INSERT INTO posts (user_id, content) VALUES (1, 'Legacy post preserved');
            """
        )
        conn.commit()
        conn.close()

        prev_path = os.environ["SOCIAL_DB_PATH"]
        try:
            os.environ["SOCIAL_DB_PATH"] = legacy_db
            db.init_db()
            conn2 = db.get_db()
            cols = {r["name"] for r in conn2.execute("PRAGMA table_info(posts)").fetchall()}
            self.assertIn("image_path", cols)
            row = conn2.execute("SELECT content, image_path FROM posts WHERE id = 1").fetchone()
            self.assertEqual(row["content"], "Legacy post preserved")
            self.assertIsNone(row["image_path"])
            conn2.close()
        finally:
            os.environ["SOCIAL_DB_PATH"] = prev_path


if __name__ == "__main__":
    unittest.main()
