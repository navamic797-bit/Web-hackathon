import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from functools import wraps
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from flask import (
    Flask,
    abort,
    flash,
    g,
    jsonify,
    redirect,
    render_template,
    request,
    session,
    url_for,
)
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

from db import BASE_DIR, get_db, init_db

ALLOWED_IMAGE_EXTENSIONS = {"jpg", "jpeg", "png", "webp"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB

try:
    IST_TZ = ZoneInfo("Asia/Kolkata")
except ZoneInfoNotFoundError:
    IST_TZ = timezone(timedelta(hours=5, minutes=30), name="IST")


def configure_security(flask_app):
    """Apply environment-based secret key and session cookie security settings."""
    env = os.environ.get("PULSE_ENV", "development").strip().lower()
    secret_key = os.environ.get("SECRET_KEY", "").strip()

    if env == "production" and not secret_key:
        raise RuntimeError(
            "SECRET_KEY environment variable is required when PULSE_ENV=production."
        )

    flask_app.secret_key = secret_key or "pulse-social-local-dev-secret-2026"
    flask_app.config["PULSE_ENV"] = env
    flask_app.config["SESSION_COOKIE_HTTPONLY"] = True
    flask_app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    flask_app.config["SESSION_COOKIE_SECURE"] = env == "production"


app = Flask(__name__)
configure_security(app)
app.config["UPLOAD_FOLDER"] = os.path.join(BASE_DIR, "static", "uploads")
app.config["MAX_CONTENT_LENGTH"] = 6 * 1024 * 1024
os.makedirs(app.config["UPLOAD_FOLDER"], exist_ok=True)

# Ensure database tables exist when the app is imported (e.g. via wsgi.py)
init_db()


def get_csrf_token():
    """Get or create a per-session CSRF token."""
    token = session.get("csrf_token")
    if not token:
        token = secrets.token_urlsafe(32)
        session["csrf_token"] = token
    return token


@app.context_processor
def inject_csrf_token():
    """Expose csrf_token() helper to all Jinja templates."""
    return {"csrf_token": get_csrf_token}


@app.before_request
def check_csrf_and_load_user():
    """Validate CSRF tokens on state-changing requests and load g.user."""
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        expected = session.get("csrf_token")
        provided = (
            request.headers.get("X-CSRF-Token")
            or request.form.get("csrf_token")
            or ""
        )
        if not expected or not secrets.compare_digest(expected, provided):
            if request.path.startswith("/api/"):
                return jsonify({"ok": False, "error": "Invalid or missing CSRF token."}), 403
            abort(403)

    user_id = session.get("user_id")
    if user_id is None:
        g.user = None
        return

    conn = get_db()
    try:
        user = conn.execute(
            "SELECT id, username, bio, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    finally:
        conn.close()

    if user is None:
        session.clear()
        session["csrf_token"] = secrets.token_urlsafe(32)
        g.user = None
    else:
        g.user = dict(user)


def login_required(view):
    """Require an authenticated user, returning JSON 401 for /api/* routes."""

    @wraps(view)
    def wrapped(*args, **kwargs):
        if g.user is None:
            if request.path.startswith("/api/"):
                return jsonify({"ok": False, "error": "Please log in first."}), 401
            return redirect(url_for("login"))
        return view(*args, **kwargs)

    return wrapped


def parse_utc_to_ist(value):
    """Parse a stored UTC timestamp string and convert it to Asia/Kolkata (IST)."""
    if not value:
        return None
    raw = str(value).strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            dt = datetime.strptime(raw[:19], fmt)
            return dt.replace(tzinfo=timezone.utc).astimezone(IST_TZ)
        except ValueError:
            continue
    return None


@app.template_filter("short_time")
def short_time_filter(value):
    """Convert stored UTC timestamp to IST formatted as 'YYYY-MM-DD HH:MM IST'."""
    dt_ist = parse_utc_to_ist(value)
    if dt_ist is None:
        return str(value or "")[:16]
    return dt_ist.strftime("%Y-%m-%d %H:%M IST")


@app.template_filter("joined_date")
def joined_date_filter(value):
    """Convert stored UTC timestamp to IST calendar date e.g. 'Dec 10, 2026'."""
    dt_ist = parse_utc_to_ist(value)
    if dt_ist is None:
        return str(value or "")[:10]
    return dt_ist.strftime("%b %d, %Y")


def fetch_posts(conn, current_user_id, where_clause, params):
    """Fetch posts matching where_clause along with like counts, user like state, and comments."""
    rows = conn.execute(
        f"""
        SELECT
            p.id,
            p.user_id,
            p.content,
            p.image_path,
            p.created_at,
            u.username,
            (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS like_count,
            EXISTS(
                SELECT 1 FROM likes l
                WHERE l.post_id = p.id AND l.user_id = ?
            ) AS liked_by_me
        FROM posts p
        JOIN users u ON u.id = p.user_id
        WHERE {where_clause}
        ORDER BY p.created_at DESC, p.id DESC
        """,
        (current_user_id, *params),
    ).fetchall()

    posts = [dict(r) for r in rows]
    if not posts:
        return posts

    post_ids = [p["id"] for p in posts]
    placeholders = ",".join("?" for _ in post_ids)
    comment_rows = conn.execute(
        f"""
        SELECT c.id, c.post_id, c.user_id, c.content, c.created_at, u.username
        FROM comments c
        JOIN users u ON u.id = c.user_id
        WHERE c.post_id IN ({placeholders})
        ORDER BY c.created_at ASC, c.id ASC
        """,
        post_ids,
    ).fetchall()

    comments_by_post = {pid: [] for pid in post_ids}
    for c in comment_rows:
        comments_by_post[c["post_id"]].append(dict(c))

    for p in posts:
        p["liked_by_me"] = bool(p["liked_by_me"])
        p["comments"] = comments_by_post[p["id"]]
        p["comment_count"] = len(p["comments"])

    return posts


def serialize_post(post):
    """Convert a post dict into a JSON-safe payload with IST timestamps."""
    image_path = post.get("image_path")
    return {
        "id": post["id"],
        "user_id": post["user_id"],
        "username": post["username"],
        "content": post["content"],
        "image_path": image_path,
        "image_url": url_for("static", filename=image_path) if image_path else None,
        "created_at": short_time_filter(post["created_at"]),
        "like_count": post["like_count"],
        "liked_by_me": post["liked_by_me"],
        "comment_count": post["comment_count"],
        "comments": [
            {
                "id": c["id"],
                "username": c["username"],
                "content": c["content"],
                "created_at": short_time_filter(c["created_at"]),
            }
            for c in post["comments"]
        ],
    }


@app.route("/")
def index():
    """Home feed showing posts from the current user and people they follow."""
    if g.user is None:
        return redirect(url_for("login"))

    conn = get_db()
    try:
        posts = fetch_posts(
            conn,
            g.user["id"],
            """
            p.user_id = ?
            OR p.user_id IN (
                SELECT following_id FROM follows WHERE follower_id = ?
            )
            """,
            (g.user["id"], g.user["id"]),
        )
        following_count = conn.execute(
            "SELECT COUNT(*) FROM follows WHERE follower_id = ?",
            (g.user["id"],),
        ).fetchone()[0]
        follower_count = conn.execute(
            "SELECT COUNT(*) FROM follows WHERE following_id = ?",
            (g.user["id"],),
        ).fetchone()[0]
    finally:
        conn.close()

    return render_template(
        "feed.html",
        posts=posts,
        following_count=following_count,
        follower_count=follower_count,
    )


@app.route("/signup", methods=["GET", "POST"])
def signup():
    """Register a new user account with a hashed password."""
    if g.user is not None:
        return redirect(url_for("index"))

    if request.method == "POST":
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "").strip()
        bio = request.form.get("bio", "").strip()

        if not username or not password:
            flash("Username and password are required.", "error")
            return render_template("signup.html", username=username, bio=bio), 400

        if len(username) < 2 or len(username) > 24 or " " in username:
            flash("Username must be 2–24 characters with no spaces.", "error")
            return render_template("signup.html", username=username, bio=bio), 400

        password_hash = generate_password_hash(password)
        conn = get_db()
        try:
            existing = conn.execute(
                "SELECT id FROM users WHERE username = ?",
                (username,),
            ).fetchone()
            if existing:
                flash("That username is already taken.", "error")
                return render_template("signup.html", username=username, bio=bio), 409

            cursor = conn.execute(
                "INSERT INTO users (username, password, bio) VALUES (?, ?, ?)",
                (username, password_hash, bio or "New member on Pulse!"),
            )
            conn.commit()
            user_id = cursor.lastrowid
        finally:
            conn.close()

        session.clear()
        session["user_id"] = user_id
        session["csrf_token"] = secrets.token_urlsafe(32)
        flash(f"Welcome to Pulse, @{username}!", "success")
        return redirect(url_for("index"))

    return render_template("signup.html", username="", bio="")


@app.route("/login", methods=["GET", "POST"])
def login():
    """Log in with username and hashed password verification."""
    if g.user is not None:
        return redirect(url_for("index"))

    if request.method == "POST":
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "").strip()

        if not username or not password:
            flash("Please enter both username and password.", "error")
            return render_template("login.html", username=username), 400

        conn = get_db()
        try:
            user = conn.execute(
                "SELECT id, username, password FROM users WHERE username = ?",
                (username,),
            ).fetchone()
        finally:
            conn.close()

        if user is None or not check_password_hash(user["password"], password):
            flash("Invalid username or password.", "error")
            return render_template("login.html", username=username), 401

        session.clear()
        session["user_id"] = user["id"]
        session["csrf_token"] = secrets.token_urlsafe(32)
        return redirect(url_for("index"))

    return render_template("login.html", username="")


@app.route("/logout", methods=["POST"])
def logout():
    """Clear the session (POST-only) and return to the login page."""
    session.clear()
    session["csrf_token"] = secrets.token_urlsafe(32)
    flash("You have been logged out.", "info")
    return redirect(url_for("login"))


@app.route("/people")
@login_required
def people():
    """List all users so the current user can follow or unfollow them."""
    conn = get_db()
    try:
        rows = conn.execute(
            """
            SELECT
                u.id,
                u.username,
                u.bio,
                (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id) AS follower_count,
                (SELECT COUNT(*) FROM follows f WHERE f.follower_id = u.id) AS following_count,
                (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id) AS post_count,
                EXISTS(
                    SELECT 1 FROM follows f
                    WHERE f.follower_id = ? AND f.following_id = u.id
                ) AS is_following
            FROM users u
            WHERE u.id != ?
            ORDER BY u.username ASC
            """,
            (g.user["id"], g.user["id"]),
        ).fetchall()
    finally:
        conn.close()

    users = []
    for r in rows:
        item = dict(r)
        item["is_following"] = bool(item["is_following"])
        users.append(item)

    return render_template("people.html", users=users)


@app.route("/profile")
@login_required
def my_profile():
    """Redirect shortcut to the current user's public profile."""
    return redirect(url_for("profile", username=g.user["username"]))


@app.route("/u/<username>")
@login_required
def profile(username):
    """Public profile page showing user info, bio, joined date, counts, and posts."""
    conn = get_db()
    try:
        target = conn.execute(
            "SELECT id, username, bio, created_at FROM users WHERE username = ?",
            (username,),
        ).fetchone()
        if target is None:
            flash(f"User @{username} not found.", "error")
            return redirect(url_for("index"))

        target_dict = dict(target)
        follower_count = conn.execute(
            "SELECT COUNT(*) FROM follows WHERE following_id = ?",
            (target_dict["id"],),
        ).fetchone()[0]
        following_count = conn.execute(
            "SELECT COUNT(*) FROM follows WHERE follower_id = ?",
            (target_dict["id"],),
        ).fetchone()[0]
        is_following = bool(
            conn.execute(
                "SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?",
                (g.user["id"], target_dict["id"]),
            ).fetchone()
        )
        posts = fetch_posts(conn, g.user["id"], "p.user_id = ?", (target_dict["id"],))
    finally:
        conn.close()

    return render_template(
        "profile.html",
        profile_user=target_dict,
        follower_count=follower_count,
        following_count=following_count,
        is_following=is_following,
        is_own_profile=(target_dict["id"] == g.user["id"]),
        posts=posts,
    )


@app.route("/chat")
@login_required
def chat():
    """Direct messaging inbox with user picker and active conversation panel."""
    selected_id = request.args.get("user", type=int)

    conn = get_db()
    try:
        others = conn.execute(
            """
            SELECT
                u.id,
                u.username,
                u.bio,
                (
                    SELECT m.content
                    FROM messages m
                    WHERE (m.sender_id = ? AND m.receiver_id = u.id)
                       OR (m.sender_id = u.id AND m.receiver_id = ?)
                    ORDER BY m.id DESC
                    LIMIT 1
                ) AS last_message
            FROM users u
            WHERE u.id != ?
            ORDER BY u.username ASC
            """,
            (g.user["id"], g.user["id"], g.user["id"]),
        ).fetchall()
        contacts = [dict(r) for r in others]

        active_user = None
        if selected_id is not None:
            active_user = next((c for c in contacts if c["id"] == selected_id), None)
        if active_user is None and contacts:
            active_user = contacts[0]

        messages = []
        if active_user is not None:
            rows = conn.execute(
                """
                SELECT m.id, m.sender_id, m.receiver_id, m.content, m.created_at, u.username AS sender_username
                FROM messages m
                JOIN users u ON u.id = m.sender_id
                WHERE (m.sender_id = ? AND m.receiver_id = ?)
                   OR (m.sender_id = ? AND m.receiver_id = ?)
                ORDER BY m.id ASC
                """,
                (g.user["id"], active_user["id"], active_user["id"], g.user["id"]),
            ).fetchall()
            messages = [dict(r) for r in rows]
    finally:
        conn.close()

    return render_template(
        "chat.html",
        contacts=contacts,
        active_user=active_user,
        messages=messages,
    )


# ---------------------------------------------------------------------------
# JSON API Endpoints for Vanilla JS fetch()
# ---------------------------------------------------------------------------


def save_uploaded_image(file_storage):
    """Validate and save an uploaded post image, returning (relative_path, error_message)."""
    safe_name = secure_filename(file_storage.filename or "")
    if not safe_name or "." not in safe_name:
        return None, "Invalid image filename. Allowed formats: JPG, JPEG, PNG, WEBP."

    ext = safe_name.rsplit(".", 1)[1].lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        return None, "Unsupported file format. Please upload JPG, JPEG, PNG, or WEBP."

    file_storage.stream.seek(0, os.SEEK_END)
    size = file_storage.stream.tell()
    file_storage.stream.seek(0)

    if size <= 0:
        return None, "The selected image file is empty."
    if size > MAX_IMAGE_BYTES:
        return None, "Image size must be 5 MB or smaller."

    upload_dir = app.config["UPLOAD_FOLDER"]
    os.makedirs(upload_dir, exist_ok=True)
    unique_name = f"{uuid.uuid4().hex}_{safe_name}"
    file_storage.save(os.path.join(upload_dir, unique_name))
    return f"uploads/{unique_name}", None


@app.route("/api/posts", methods=["POST"])
@login_required
def api_create_post():
    """Create a text, image, or combined post and return the created post JSON."""
    if request.is_json:
        data = request.get_json(silent=True) or {}
        content = (data.get("content") or "").strip()
        image_files = []
    else:
        content = (request.form.get("content") or "").strip()
        image_files = [f for f in request.files.getlist("image") if f and f.filename]

    if len(image_files) > 1:
        return jsonify({"ok": False, "error": "Only one image per post is allowed."}), 400

    image_file = image_files[0] if image_files else None

    if not content and image_file is None:
        return jsonify({"ok": False, "error": "Please write a post or attach an image."}), 400
    if len(content) > 500:
        return jsonify({"ok": False, "error": "Post must be 500 characters or fewer."}), 400

    image_path = None
    if image_file is not None:
        image_path, err = save_uploaded_image(image_file)
        if err:
            return jsonify({"ok": False, "error": err}), 400

    conn = get_db()
    try:
        cursor = conn.execute(
            "INSERT INTO posts (user_id, content, image_path) VALUES (?, ?, ?)",
            (g.user["id"], content, image_path),
        )
        conn.commit()
        post_id = cursor.lastrowid
        posts = fetch_posts(conn, g.user["id"], "p.id = ?", (post_id,))
    finally:
        conn.close()

    return jsonify({"ok": True, "post": serialize_post(posts[0])}), 201


@app.route("/api/posts/<int:post_id>/like", methods=["POST"])
@login_required
def api_toggle_like(post_id):
    """Toggle like/unlike on a post for the current user."""
    conn = get_db()
    try:
        post = conn.execute("SELECT id FROM posts WHERE id = ?", (post_id,)).fetchone()
        if post is None:
            return jsonify({"ok": False, "error": "Post not found."}), 404

        existing = conn.execute(
            "SELECT 1 FROM likes WHERE user_id = ? AND post_id = ?",
            (g.user["id"], post_id),
        ).fetchone()

        if existing:
            conn.execute(
                "DELETE FROM likes WHERE user_id = ? AND post_id = ?",
                (g.user["id"], post_id),
            )
            liked = False
        else:
            conn.execute(
                "INSERT INTO likes (user_id, post_id) VALUES (?, ?)",
                (g.user["id"], post_id),
            )
            liked = True

        conn.commit()
        like_count = conn.execute(
            "SELECT COUNT(*) FROM likes WHERE post_id = ?",
            (post_id,),
        ).fetchone()[0]
    finally:
        conn.close()

    return jsonify({"ok": True, "liked": liked, "like_count": like_count})


@app.route("/api/posts/<int:post_id>/comments", methods=["POST"])
@login_required
def api_add_comment(post_id):
    """Add a comment to a post and return the created comment JSON."""
    data = request.get_json(silent=True) or request.form
    content = (data.get("content") or "").strip()

    if not content:
        return jsonify({"ok": False, "error": "Comment cannot be empty."}), 400
    if len(content) > 300:
        return jsonify({"ok": False, "error": "Comment must be 300 characters or fewer."}), 400

    conn = get_db()
    try:
        post = conn.execute("SELECT id FROM posts WHERE id = ?", (post_id,)).fetchone()
        if post is None:
            return jsonify({"ok": False, "error": "Post not found."}), 404

        cursor = conn.execute(
            "INSERT INTO comments (post_id, user_id, content) VALUES (?, ?, ?)",
            (post_id, g.user["id"], content),
        )
        conn.commit()
        comment_id = cursor.lastrowid
        row = conn.execute(
            """
            SELECT c.id, c.content, c.created_at, u.username
            FROM comments c
            JOIN users u ON u.id = c.user_id
            WHERE c.id = ?
            """,
            (comment_id,),
        ).fetchone()
        comment_count = conn.execute(
            "SELECT COUNT(*) FROM comments WHERE post_id = ?",
            (post_id,),
        ).fetchone()[0]
    finally:
        conn.close()

    return (
        jsonify(
            {
                "ok": True,
                "comment": {
                    "id": row["id"],
                    "username": row["username"],
                    "content": row["content"],
                    "created_at": short_time_filter(row["created_at"]),
                },
                "comment_count": comment_count,
            }
        ),
        201,
    )


@app.route("/api/follow/<int:target_id>", methods=["POST"])
@login_required
def api_toggle_follow(target_id):
    """Toggle follow/unfollow for target_id from the current user."""
    if target_id == g.user["id"]:
        return jsonify({"ok": False, "error": "You cannot follow yourself."}), 400

    conn = get_db()
    try:
        target = conn.execute("SELECT id FROM users WHERE id = ?", (target_id,)).fetchone()
        if target is None:
            return jsonify({"ok": False, "error": "User not found."}), 404

        existing = conn.execute(
            "SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?",
            (g.user["id"], target_id),
        ).fetchone()

        if existing:
            conn.execute(
                "DELETE FROM follows WHERE follower_id = ? AND following_id = ?",
                (g.user["id"], target_id),
            )
            following = False
        else:
            conn.execute(
                "INSERT INTO follows (follower_id, following_id) VALUES (?, ?)",
                (g.user["id"], target_id),
            )
            following = True

        conn.commit()
        follower_count = conn.execute(
            "SELECT COUNT(*) FROM follows WHERE following_id = ?",
            (target_id,),
        ).fetchone()[0]
        following_count = conn.execute(
            "SELECT COUNT(*) FROM follows WHERE follower_id = ?",
            (target_id,),
        ).fetchone()[0]
    finally:
        conn.close()

    return jsonify(
        {
            "ok": True,
            "following": following,
            "follower_count": follower_count,
            "following_count": following_count,
        }
    )


@app.route("/api/profile/bio", methods=["POST"])
@login_required
def api_update_bio():
    """Update the current user's bio."""
    data = request.get_json(silent=True) or request.form
    bio = (data.get("bio") or "").strip()

    if len(bio) > 220:
        return jsonify({"ok": False, "error": "Bio must be 220 characters or fewer."}), 400

    conn = get_db()
    try:
        conn.execute(
            "UPDATE users SET bio = ? WHERE id = ?",
            (bio, g.user["id"]),
        )
        conn.commit()
    finally:
        conn.close()

    return jsonify({"ok": True, "bio": bio})


@app.route("/api/messages/<int:other_id>", methods=["GET"])
@login_required
def api_get_messages(other_id):
    """Fetch messages between current user and other_id, optionally after a message ID."""
    after_id = request.args.get("after_id", default=0, type=int)

    conn = get_db()
    try:
        other = conn.execute("SELECT id FROM users WHERE id = ?", (other_id,)).fetchone()
        if other is None:
            return jsonify({"ok": False, "error": "User not found."}), 404

        rows = conn.execute(
            """
            SELECT m.id, m.sender_id, m.receiver_id, m.content, m.created_at, u.username AS sender_username
            FROM messages m
            JOIN users u ON u.id = m.sender_id
            WHERE (
                (m.sender_id = ? AND m.receiver_id = ?)
                OR (m.sender_id = ? AND m.receiver_id = ?)
            )
            AND m.id > ?
            ORDER BY m.id ASC
            """,
            (g.user["id"], other_id, other_id, g.user["id"], after_id),
        ).fetchall()
    finally:
        conn.close()

    payload = [
        {
            "id": r["id"],
            "sender_id": r["sender_id"],
            "sender_username": r["sender_username"],
            "receiver_id": r["receiver_id"],
            "content": r["content"],
            "created_at": short_time_filter(r["created_at"]),
            "is_mine": r["sender_id"] == g.user["id"],
        }
        for r in rows
    ]
    return jsonify({"ok": True, "messages": payload})


@app.route("/api/messages/<int:other_id>", methods=["POST"])
@login_required
def api_send_message(other_id):
    """Send a direct message from current user to other_id."""
    if other_id == g.user["id"]:
        return jsonify({"ok": False, "error": "Cannot message yourself."}), 400

    data = request.get_json(silent=True) or request.form
    content = (data.get("content") or "").strip()
    if not content:
        return jsonify({"ok": False, "error": "Message cannot be empty."}), 400
    if len(content) > 1000:
        return jsonify({"ok": False, "error": "Message must be 1000 characters or fewer."}), 400

    conn = get_db()
    try:
        other = conn.execute("SELECT id FROM users WHERE id = ?", (other_id,)).fetchone()
        if other is None:
            return jsonify({"ok": False, "error": "Recipient not found."}), 404

        cursor = conn.execute(
            "INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)",
            (g.user["id"], other_id, content),
        )
        conn.commit()
        msg_id = cursor.lastrowid
        row = conn.execute(
            """
            SELECT m.id, m.sender_id, m.receiver_id, m.content, m.created_at, u.username AS sender_username
            FROM messages m
            JOIN users u ON u.id = m.sender_id
            WHERE m.id = ?
            """,
            (msg_id,),
        ).fetchone()
    finally:
        conn.close()

    return (
        jsonify(
            {
                "ok": True,
                "message": {
                    "id": row["id"],
                    "sender_id": row["sender_id"],
                    "sender_username": row["sender_username"],
                    "receiver_id": row["receiver_id"],
                    "content": row["content"],
                    "created_at": short_time_filter(row["created_at"]),
                    "is_mine": True,
                },
            }
        ),
        201,
    )


# ---------------------------------------------------------------------------
# Error Handlers
# ---------------------------------------------------------------------------


@app.errorhandler(404)
def page_not_found(_error):
    """Render friendly 404 page or return JSON 404 for API endpoints."""
    if request.path.startswith("/api/"):
        return jsonify({"ok": False, "error": "Endpoint not found."}), 404
    return render_template("404.html"), 404


@app.errorhandler(413)
def request_entity_too_large(_error):
    """Return a clean error when an uploaded image exceeds the size ceiling."""
    if request.path.startswith("/api/"):
        return jsonify({"ok": False, "error": "Image size must be 5 MB or smaller."}), 413
    flash("Image size must be 5 MB or smaller.", "error")
    return redirect(url_for("index"))


@app.errorhandler(500)
def server_error(_error):
    """Render friendly 500 page or return JSON 500 for API endpoints."""
    if request.path.startswith("/api/"):
        return jsonify({"ok": False, "error": "Internal server error."}), 500
    return render_template("500.html"), 500


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
