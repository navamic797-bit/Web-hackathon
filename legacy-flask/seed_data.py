import sys
from werkzeug.security import generate_password_hash
from db import get_db, init_db


def seed(reset=False):
    """Populate the database with 4 demo users (hashed passwords), posts, follows, likes, comments, and messages."""
    init_db()
    conn = get_db()
    try:
        if reset:
            conn.executescript(
                """
                DELETE FROM messages;
                DELETE FROM comments;
                DELETE FROM likes;
                DELETE FROM follows;
                DELETE FROM posts;
                DELETE FROM users;
                """
            )
            conn.commit()

        existing_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if existing_count > 0:
            print(f"Database already has {existing_count} user(s); skipping seed.")
            return False

        demo_users = [
            ("alex", "demo123", "Full-stack hacker building clean web tools. Coffee + Python."),
            ("maya", "demo123", "Product designer & UI nerd. Obsessed with crisp typography."),
            ("liam", "demo123", "CS student exploring AI agents, databases, and indie games."),
            ("zara", "demo123", "Startup builder & community host. Always shipping something new."),
        ]

        user_ids = {}
        for username, password, bio in demo_users:
            password_hash = generate_password_hash(password)
            cur = conn.execute(
                "INSERT INTO users (username, password, bio) VALUES (?, ?, ?)",
                (username, password_hash, bio),
            )
            user_ids[username] = cur.lastrowid

        follows = [
            ("alex", "maya"),
            ("alex", "liam"),
            ("maya", "alex"),
            ("maya", "zara"),
            ("liam", "alex"),
            ("liam", "maya"),
            ("zara", "alex"),
            ("zara", "maya"),
            ("zara", "liam"),
        ]
        for follower, following in follows:
            conn.execute(
                "INSERT INTO follows (follower_id, following_id) VALUES (?, ?)",
                (user_ids[follower], user_ids[following]),
            )

        sample_posts = [
            ("zara", "Welcome everyone to Pulse! Drop what you are building this weekend.", "-4 hours"),
            ("liam", "Just finished writing a tiny SQLite query helper with zero ORM overhead. Feels super fast.", "-3 hours"),
            ("maya", "Pro tip for hackathon demos: bump your font contrast so the back row can read every card on the projector!", "-2 hours"),
            ("alex", "Shipping our social network MVP using pure Flask, SQLite, and vanilla JS. Simplicity wins.", "-45 minutes"),
            ("maya", "Testing out the new live feed layout—super clean and responsive!", "-15 minutes"),
        ]
        post_ids = []
        for username, content, offset in sample_posts:
            cur = conn.execute(
                "INSERT INTO posts (user_id, content, created_at) VALUES (?, ?, datetime('now', ?))",
                (user_ids[username], content, offset),
            )
            post_ids.append(cur.lastrowid)

        likes = [
            ("alex", post_ids[1]),
            ("alex", post_ids[2]),
            ("maya", post_ids[3]),
            ("liam", post_ids[2]),
            ("liam", post_ids[3]),
            ("zara", post_ids[3]),
            ("zara", post_ids[4]),
        ]
        for username, post_id in likes:
            conn.execute(
                "INSERT INTO likes (user_id, post_id) VALUES (?, ?)",
                (user_ids[username], post_id),
            )

        comments = [
            (post_ids[2], "alex", "100% agree—readable UI makes all the difference.", "-90 minutes"),
            (post_ids[3], "maya", "Love how snappy the feed feels without heavy frameworks!", "-30 minutes"),
            (post_ids[3], "liam", "Wait until they see the live 3-second chat polling.", "-20 minutes"),
            (post_ids[4], "zara", "Looks awesome on screen!", "-10 minutes"),
        ]
        for post_id, username, content, offset in comments:
            conn.execute(
                "INSERT INTO comments (post_id, user_id, content, created_at) VALUES (?, ?, ?, datetime('now', ?))",
                (post_id, user_ids[username], content, offset),
            )

        messages = [
            ("maya", "alex", "Hey Alex! Ready for the hackathon pitch?", "-35 minutes"),
            ("alex", "maya", "Almost! Just seeded the demo accounts and tested the live chat.", "-32 minutes"),
            ("maya", "alex", "Awesome, I will open my browser tab to test the 3-second sync.", "-28 minutes"),
            ("liam", "alex", "Yo Alex, let me know when you want to test follow/unfollow!", "-18 minutes"),
            ("zara", "maya", "Love the color palette you picked for Pulse!", "-12 minutes"),
        ]
        for sender, receiver, content, offset in messages:
            conn.execute(
                """
                INSERT INTO messages (sender_id, receiver_id, content, created_at)
                VALUES (?, ?, ?, datetime('now', ?))
                """,
                (user_ids[sender], user_ids[receiver], content, offset),
            )

        conn.commit()
        print("Seeded 4 demo users (alex, maya, liam, zara) with hashed password for 'demo123'.")
        return True
    finally:
        conn.close()


if __name__ == "__main__":
    reset_flag = "--reset" in sys.argv
    seed(reset=reset_flag)
