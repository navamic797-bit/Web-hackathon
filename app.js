(() => {
  "use strict";

  const CFG = window.PULSE_CONFIG || {};
  const SUPABASE_URL = (CFG.SUPABASE_URL || "").trim();
  const SUPABASE_ANON_KEY = (CFG.SUPABASE_ANON_KEY || "").trim();
  const STORAGE_BUCKET = CFG.STORAGE_BUCKET || "pulse-media";
  const DEMO_USERS = CFG.DEMO_USERS || {};

  const ALLOWED_IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp"]);
  const ALLOWED_VIDEO_EXT = new Set(["mp4", "webm"]);
  const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
  const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB

  let sb = null;
  let currentUser = null;
  let currentProfile = null;
  let chatPollTimer = null;
  let activeRouteToken = 0;

  // DOM helpers: NEVER pass user-controlled strings to innerHTML
  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(attrs)) {
      if (val === undefined || val === null) continue;
      if (key === "className") {
        node.className = val;
      } else if (key === "text") {
        node.textContent = val;
      } else if (key === "dataset") {
        for (const [dk, dv] of Object.entries(val)) {
          node.dataset[dk] = String(dv);
        }
      } else if (key === "hidden") {
        node.hidden = Boolean(val);
      } else if (key === "disabled") {
        node.disabled = Boolean(val);
      } else if (key === "required") {
        node.required = Boolean(val);
      } else if (key.startsWith("on") && typeof val === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), val);
      } else {
        node.setAttribute(key, String(val));
      }
    }
    const list = Array.isArray(children) ? children : [children];
    for (const child of list) {
      if (child !== null && child !== undefined) {
        node.append(typeof child === "string" ? document.createTextNode(child) : child);
      }
    }
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function isConfigured() {
    return (
      SUPABASE_URL.startsWith("https://") &&
      !SUPABASE_URL.includes("YOUR_PROJECT_ID") &&
      SUPABASE_ANON_KEY.length > 20 &&
      !SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY")
    );
  }

  function generateUUID() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function formatIST(isoValue) {
    if (!isoValue) return "";
    const date = new Date(isoValue);
    if (Number.isNaN(date.getTime())) return String(isoValue).slice(0, 16);
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute} IST`;
  }

  function formatJoinedIST(isoValue) {
    if (!isoValue) return "";
    const date = new Date(isoValue);
    if (Number.isNaN(date.getTime())) return String(isoValue).slice(0, 10);
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      month: "short",
      day: "2-digit",
      year: "numeric",
    }).format(date);
  }

  function showFlash(message, category = "info") {
    const stack = document.getElementById("flash-stack");
    if (!stack) return;
    clearNode(stack);
    if (!message) return;
    const item = el("div", {
      className: `flash flash-${category}`,
      text: message,
    });
    stack.append(item);
    setTimeout(() => {
      if (item.parentNode === stack) item.remove();
    }, 4500);
  }

  function clearFlash() {
    const stack = document.getElementById("flash-stack");
    if (stack) clearNode(stack);
  }

  function stopChatPolling() {
    if (chatPollTimer !== null) {
      clearInterval(chatPollTimer);
      chatPollTimer = null;
    }
  }

  function getMediaPublicUrl(mediaPath) {
    if (!mediaPath || !sb) return null;
    const { data } = sb.storage.from(STORAGE_BUCKET).getPublicUrl(mediaPath);
    return data ? data.publicUrl : null;
  }

  function createAvatar(username, sizeClass = "avatar-sm") {
    const letter = (username || "?").charAt(0).toUpperCase();
    return el("span", { className: `avatar ${sizeClass}`, text: letter });
  }

  // Routing & Navigation
  function parseHash() {
    const raw = window.location.hash || "#/feed";
    const withoutHash = raw.startsWith("#") ? raw.slice(1) : raw;
    const [pathPart, queryPart = ""] = withoutHash.split("?");
    const path = pathPart || "/feed";
    const params = new URLSearchParams(queryPart);
    return { path, params };
  }

  function updateNavbar(routePath) {
    const mainNav = document.getElementById("main-nav");
    const authUser = document.getElementById("nav-auth-user");
    const guestNav = document.getElementById("nav-guest");
    const userPill = document.getElementById("nav-user-pill");
    const myProfLink = document.getElementById("nav-my-profile");

    const signedIn = Boolean(currentUser && currentProfile);
    mainNav.hidden = !signedIn;
    authUser.hidden = !signedIn;
    guestNav.hidden = signedIn;

    if (signedIn) {
      const uname = currentProfile.username;
      userPill.textContent = `@${uname}`;
      userPill.href = `#/u/${encodeURIComponent(uname)}`;
      myProfLink.href = `#/u/${encodeURIComponent(uname)}`;
    }

    document.querySelectorAll(".nav-link[data-nav]").forEach((link) => {
      const target = link.dataset.nav;
      let isActive = false;
      if (target === "feed" && (routePath === "/" || routePath === "/feed")) {
        isActive = true;
      } else if (target === "people" && routePath === "/people") {
        isActive = true;
      } else if (target === "chat" && routePath === "/chat") {
        isActive = true;
      } else if (
        target === "profile" &&
        signedIn &&
        routePath.toLowerCase() === `/u/${currentProfile.username.toLowerCase()}`
      ) {
        isActive = true;
      } else if (target === "login" && routePath === "/login") {
        isActive = true;
      }
      link.classList.toggle("active", isActive);
    });
  }

  async function syncAuthState() {
    if (!sb) {
      currentUser = null;
      currentProfile = null;
      return;
    }
    const { data } = await sb.auth.getSession();
    const session = data ? data.session : null;
    currentUser = session ? session.user : null;
    if (!currentUser) {
      currentProfile = null;
      return;
    }
    await loadCurrentProfile();
  }

  async function loadCurrentProfile() {
    if (!sb || !currentUser) {
      currentProfile = null;
      return;
    }
    const { data, error } = await sb
      .from("profiles")
      .select("id, username, bio, created_at")
      .eq("id", currentUser.id)
      .maybeSingle();

    if (!error && data) {
      currentProfile = data;
      return;
    }

    // Fallback: create profile row from auth metadata if trigger had not committed yet
    const meta = currentUser.user_metadata || {};
    const fallbackUsername =
      (meta.username || "").trim() || `user_${currentUser.id.replace(/-/g, "").slice(0, 8)}`;
    const fallbackBio = (meta.bio || "").trim();

    const { data: inserted } = await sb
      .from("profiles")
      .upsert(
        { id: currentUser.id, username: fallbackUsername, bio: fallbackBio },
        { onConflict: "id" }
      )
      .select("id, username, bio, created_at")
      .maybeSingle();

    currentProfile = inserted || {
      id: currentUser.id,
      username: fallbackUsername,
      bio: fallbackBio,
      created_at: new Date().toISOString(),
    };
  }

  async function handleRoute() {
    stopChatPolling();
    const routeToken = ++activeRouteToken;
    const { path, params } = parseHash();
    const viewRoot = document.getElementById("app-view");

    if (!isConfigured()) {
      updateNavbar(path);
      if (path === "/signup") {
        renderSignupView(viewRoot);
      } else {
        renderLoginView(viewRoot);
      }
      return;
    }

    if (path === "/profile" && currentProfile) {
      window.location.hash = `#/u/${encodeURIComponent(currentProfile.username)}`;
      return;
    }

    const isAuthRoute = path === "/login" || path === "/signup";
    if (!currentUser && !isAuthRoute) {
      window.location.hash = "#/login";
      return;
    }
    if (currentUser && (isAuthRoute || path === "/")) {
      window.location.hash = "#/feed";
      return;
    }

    updateNavbar(path);
    clearNode(viewRoot);

    if (path === "/login") {
      renderLoginView(viewRoot);
    } else if (path === "/signup") {
      renderSignupView(viewRoot);
    } else if (path === "/feed" || path === "/") {
      await renderFeedView(viewRoot, routeToken);
    } else if (path === "/people") {
      await renderPeopleView(viewRoot, routeToken);
    } else if (path === "/chat") {
      await renderChatView(viewRoot, params.get("user"), routeToken);
    } else if (path.startsWith("/u/") && path.length > 3) {
      const username = decodeURIComponent(path.slice(3)).trim();
      await renderProfileView(viewRoot, username, routeToken);
    } else {
      renderNotFoundView(viewRoot);
    }
  }

  // -------------------------------------------------------------------------
  // Auth Views (Login & Signup)
  // -------------------------------------------------------------------------

  function renderLoginView(root) {
    clearNode(root);
    const emailInput = el("input", {
      id: "login-email",
      type: "email",
      className: "input",
      placeholder: "e.g. alex@pulse.demo",
      required: true,
    });
    const passwordInput = el("input", {
      id: "login-password",
      type: "password",
      className: "input",
      placeholder: "Enter your password",
      required: true,
    });
    const errorBox = el("p", { className: "form-error", hidden: true });
    const submitBtn = el("button", {
      type: "submit",
      className: "btn btn-primary btn-block",
      text: "Log In",
    });

    const form = el(
      "form",
      {
        className: "stack-form",
        onSubmit: async (e) => {
          e.preventDefault();
          errorBox.hidden = true;
          clearFlash();

          if (!isConfigured()) {
            errorBox.textContent = "Please configure SUPABASE_URL and SUPABASE_ANON_KEY in config.js first.";
            errorBox.hidden = false;
            return;
          }

          submitBtn.disabled = true;
          submitBtn.textContent = "Logging in...";
          try {
            const { error } = await sb.auth.signInWithPassword({
              email: emailInput.value.trim(),
              password: passwordInput.value,
            });
            if (error) throw error;
            await syncAuthState();
            window.location.hash = "#/feed";
          } catch (err) {
            errorBox.textContent = err.message || "Invalid email or password.";
            errorBox.hidden = false;
          } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = "Log In";
          }
        },
      },
      [
        el("div", { className: "field" }, [
          el("label", { for: "login-email", text: "Email" }),
          emailInput,
        ]),
        el("div", { className: "field" }, [
          el("label", { for: "login-password", text: "Password" }),
          passwordInput,
        ]),
        submitBtn,
        errorBox,
      ]
    );

    const authCard = el("section", { className: "card auth-card" }, [
      el("div", { className: "auth-header" }, [
        el("h1", { text: "Welcome back to Pulse" }),
        el("p", {
          className: "muted",
          text: "Connect with friends, share updates, and chat in real time.",
        }),
      ]),
      form,
      el("p", { className: "auth-footer" }, [
        "New here? ",
        el("a", { href: "#/signup", text: "Create an account" }),
      ]),
    ]);

    const demoChips = ["alex", "maya", "liam", "zara"].map((uname) =>
      el("button", {
        type: "button",
        className: "demo-chip",
        text: `@${uname}`,
        onClick: () => {
          emailInput.value = DEMO_USERS[uname] || `${uname}@pulse.demo`;
          passwordInput.value = "demo123";
          emailInput.focus();
        },
      })
    );

    const demoBox = el("aside", { className: "card demo-box" }, [
      el("h2", { text: "Quick Demo Accounts" }),
      el("p", { className: "muted" }, [
        "Click any user to pre-fill email + password (",
        el("code", { text: "demo123" }),
        "):",
      ]),
      el("div", { className: "demo-chips" }, demoChips),
    ]);

    root.append(el("div", { className: "auth-layout" }, [authCard, demoBox]));
  }

  function renderSignupView(root) {
    clearNode(root);
    const emailInput = el("input", {
      id: "signup-email",
      type: "email",
      className: "input",
      placeholder: "e.g. sam@pulse.demo",
      required: true,
    });
    const usernameInput = el("input", {
      id: "signup-username",
      type: "text",
      className: "input",
      placeholder: "e.g. sam_dev",
      minlength: 2,
      maxlength: 24,
      required: true,
    });
    const passwordInput = el("input", {
      id: "signup-password",
      type: "password",
      className: "input",
      placeholder: "At least 6 characters",
      minlength: 6,
      required: true,
    });
    const bioInput = el("input", {
      id: "signup-bio",
      type: "text",
      className: "input",
      placeholder: "Builder, student, coffee enthusiast...",
      maxlength: 220,
    });
    const errorBox = el("p", { className: "form-error", hidden: true });
    const submitBtn = el("button", {
      type: "submit",
      className: "btn btn-primary btn-block",
      text: "Create Account",
    });

    const form = el(
      "form",
      {
        className: "stack-form",
        onSubmit: async (e) => {
          e.preventDefault();
          errorBox.hidden = true;
          clearFlash();

          if (!isConfigured()) {
            errorBox.textContent = "Please configure SUPABASE_URL and SUPABASE_ANON_KEY in config.js first.";
            errorBox.hidden = false;
            return;
          }

          const email = emailInput.value.trim();
          const username = usernameInput.value.trim();
          const password = passwordInput.value;
          const bio = bioInput.value.trim() || "New member on Pulse!";

          if (username.length < 2 || username.length > 24 || /\s/.test(username)) {
            errorBox.textContent = "Username must be 2–24 characters with no spaces.";
            errorBox.hidden = false;
            return;
          }

          submitBtn.disabled = true;
          submitBtn.textContent = "Creating account...";
          try {
            const { data: available, error: rpcErr } = await sb.rpc(
              "is_username_available",
              { candidate: username }
            );
            if (!rpcErr && available === false) {
              throw new Error("That username is already taken.");
            }

            const { data, error } = await sb.auth.signUp({
              email,
              password,
              options: { data: { username, bio } },
            });
            if (error) throw error;

            if (!data.session) {
              showFlash(
                "Account created! Check your email or disable email confirmation in Supabase Auth settings.",
                "info"
              );
              window.location.hash = "#/login";
              return;
            }

            await syncAuthState();
            showFlash(`Welcome to Pulse, @${username}!`, "success");
            window.location.hash = "#/feed";
          } catch (err) {
            errorBox.textContent = err.message || "Could not create account.";
            errorBox.hidden = false;
          } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = "Create Account";
          }
        },
      },
      [
        el("div", { className: "field" }, [
          el("label", { for: "signup-email", text: "Email" }),
          emailInput,
        ]),
        el("div", { className: "field" }, [
          el("label", { for: "signup-username", text: "Username" }),
          usernameInput,
        ]),
        el("div", { className: "field" }, [
          el("label", { for: "signup-password", text: "Password" }),
          passwordInput,
        ]),
        el("div", { className: "field" }, [
          el("label", { for: "signup-bio" }, [
            "Short Bio ",
            el("span", { className: "muted", text: "(optional)" }),
          ]),
          bioInput,
        ]),
        submitBtn,
        errorBox,
      ]
    );

    const card = el("section", { className: "card auth-card" }, [
      el("div", { className: "auth-header" }, [
        el("h1", { text: "Create your Pulse account" }),
        el("p", {
          className: "muted",
          text: "Join the community in seconds — powered by Supabase Auth.",
        }),
      ]),
      form,
      el("p", { className: "auth-footer" }, [
        "Already have an account? ",
        el("a", { href: "#/login", text: "Log in" }),
      ]),
    ]);

    root.append(el("div", { className: "auth-layout" }, [card]));
  }

  // -------------------------------------------------------------------------
  // Shared Post Data Loader & Post Card Builder
  // -------------------------------------------------------------------------

  async function hydratePosts(postRows) {
    if (!postRows || postRows.length === 0) return [];
    const postIds = postRows.map((p) => p.id);

    const [likesRes, commentsRes] = await Promise.all([
      sb.from("likes").select("post_id, user_id").in("post_id", postIds),
      sb
        .from("comments")
        .select(
          "id, post_id, user_id, content, created_at, author:profiles!comments_user_id_fkey(id, username)"
        )
        .in("post_id", postIds)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
    ]);

    const likesByPost = new Map();
    for (const pid of postIds) likesByPost.set(pid, []);
    for (const l of likesRes.data || []) {
      likesByPost.get(l.post_id)?.push(l.user_id);
    }

    const commentsByPost = new Map();
    for (const pid of postIds) commentsByPost.set(pid, []);
    for (const c of commentsRes.data || []) {
      commentsByPost.get(c.post_id)?.push({
        id: c.id,
        username: c.author ? c.author.username : "user",
        content: c.content,
        created_at: c.created_at,
      });
    }

    return postRows.map((p) => {
      const likers = likesByPost.get(p.id) || [];
      const comments = commentsByPost.get(p.id) || [];
      return {
        id: p.id,
        user_id: p.user_id,
        username: p.author ? p.author.username : "user",
        content: p.content || "",
        media_path: p.media_path || null,
        media_type: p.media_type || null,
        created_at: p.created_at,
        like_count: likers.length,
        liked_by_me: likers.includes(currentUser.id),
        comments,
      };
    });
  }

  function buildCommentItem(comment) {
    return el("li", { className: "comment-item" }, [
      el("a", {
        href: `#/u/${encodeURIComponent(comment.username)}`,
        className: "comment-author",
        text: `@${comment.username}`,
      }),
      el("span", { className: "comment-text", text: comment.content }),
      el("span", { className: "comment-time", text: formatIST(comment.created_at) }),
    ]);
  }

  function buildPostCard(post) {
    const card = el("article", {
      className: "card post-card",
      dataset: { postId: post.id },
    });

    const header = el("div", { className: "post-header" }, [
      el("a", { href: `#/u/${encodeURIComponent(post.username)}`, className: "post-author" }, [
        createAvatar(post.username, "avatar-sm"),
        el("span", { className: "post-author-meta" }, [
          el("span", { className: "author-name", text: `@${post.username}` }),
          el("span", { className: "post-time", text: formatIST(post.created_at) }),
        ]),
      ]),
    ]);
    card.append(header);

    if (post.content) {
      card.append(el("p", { className: "post-content", text: post.content }));
    }

    if (post.media_path) {
      const publicUrl = getMediaPublicUrl(post.media_path);
      if (publicUrl) {
        const mediaWrap = el("div", { className: "post-media" });
        if (post.media_type === "video") {
          mediaWrap.append(
            el("video", {
              src: publicUrl,
              className: "post-video",
              controls: true,
              preload: "metadata",
            })
          );
        } else {
          mediaWrap.append(
            el("img", {
              src: publicUrl,
              alt: `Post image by @${post.username}`,
              className: "post-image",
              loading: "lazy",
            })
          );
        }
        card.append(mediaWrap);
      }
    }

    let liked = Boolean(post.liked_by_me);
    let likeCount = post.like_count;

    const likeLabel = el("span", {
      className: "like-label",
      text: liked ? "Liked" : "Like",
    });
    const likeBadge = el("span", {
      className: "count-badge",
      text: String(likeCount),
    });

    const likeBtn = el(
      "button",
      {
        type: "button",
        className: `action-btn ${liked ? "is-liked" : ""}`,
        "aria-pressed": liked ? "true" : "false",
        onClick: async () => {
          likeBtn.disabled = true;
          try {
            if (liked) {
              const { error } = await sb
                .from("likes")
                .delete()
                .eq("user_id", currentUser.id)
                .eq("post_id", post.id);
              if (error) throw error;
              liked = false;
              likeCount = Math.max(0, likeCount - 1);
            } else {
              const { error } = await sb
                .from("likes")
                .insert({ user_id: currentUser.id, post_id: post.id });
              if (error) throw error;
              liked = true;
              likeCount += 1;
            }
            likeBtn.classList.toggle("is-liked", liked);
            likeBtn.setAttribute("aria-pressed", liked ? "true" : "false");
            likeLabel.textContent = liked ? "Liked" : "Like";
            likeBadge.textContent = String(likeCount);
          } catch (err) {
            showFlash(err.message || "Could not update like.", "error");
          } finally {
            likeBtn.disabled = false;
          }
        },
      },
      [el("span", { className: "like-heart", text: "\u2665" }), likeLabel, likeBadge]
    );

    let commentCount = post.comments.length;
    const commentBadge = el("span", {
      className: "count-badge",
      text: String(commentCount),
    });

    const actions = el("div", { className: "post-actions" }, [
      likeBtn,
      el("span", { className: "action-stat" }, ["Comments ", commentBadge]),
    ]);
    card.append(actions);

    const commentList = el(
      "ul",
      { className: "comment-list" },
      post.comments.map(buildCommentItem)
    );
    const commentInput = el("input", {
      type: "text",
      className: "input input-sm",
      placeholder: "Write a comment...",
      maxlength: 300,
      required: true,
    });
    const replyBtn = el("button", {
      type: "submit",
      className: "btn btn-secondary btn-sm",
      text: "Reply",
    });
    const commentForm = el(
      "form",
      {
        className: "comment-form",
        onSubmit: async (e) => {
          e.preventDefault();
          const text = commentInput.value.trim();
          if (!text) return;
          replyBtn.disabled = true;
          try {
            const { data, error } = await sb
              .from("comments")
              .insert({
                post_id: post.id,
                user_id: currentUser.id,
                content: text,
              })
              .select("id, content, created_at")
              .single();
            if (error) throw error;

            commentList.append(
              buildCommentItem({
                id: data.id,
                username: currentProfile.username,
                content: data.content,
                created_at: data.created_at,
              })
            );
            commentCount += 1;
            commentBadge.textContent = String(commentCount);
            commentInput.value = "";
          } catch (err) {
            showFlash(err.message || "Could not post comment.", "error");
          } finally {
            replyBtn.disabled = false;
          }
        },
      },
      [commentInput, replyBtn]
    );

    card.append(el("div", { className: "comments-section" }, [commentList, commentForm]));
    return card;
  }

  // -------------------------------------------------------------------------
  // Home Feed View
  // -------------------------------------------------------------------------

  function createMediaIconSvg() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "photo-icon");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "18");
    svg.setAttribute("height", "18");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", "3");
    rect.setAttribute("y", "3");
    rect.setAttribute("width", "18");
    rect.setAttribute("height", "18");
    rect.setAttribute("rx", "2");
    rect.setAttribute("ry", "2");

    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", "8.5");
    circle.setAttribute("cy", "8.5");
    circle.setAttribute("r", "1.5");

    const poly = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    poly.setAttribute("points", "21 15 16 10 5 21");

    svg.append(rect, circle, poly);
    return svg;
  }

  async function renderFeedView(root, routeToken) {
    root.append(el("div", { className: "card empty-state" }, [el("p", { className: "muted", text: "Loading feed..." })]));

    const [followersRes, followingRes] = await Promise.all([
      sb.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", currentUser.id),
      sb.from("follows").select("following_id").eq("follower_id", currentUser.id),
    ]);

    if (routeToken !== activeRouteToken) return;

    const followingIds = (followingRes.data || []).map((r) => r.following_id);
    const authorIds = [currentUser.id, ...followingIds];

    const { data: rawPosts, error: postsErr } = await sb
      .from("posts")
      .select(
        "id, user_id, content, media_path, media_type, created_at, author:profiles!posts_user_id_fkey(id, username)"
      )
      .in("user_id", authorIds)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });

    if (routeToken !== activeRouteToken) return;
    if (postsErr) {
      clearNode(root);
      showFlash(postsErr.message || "Failed to load feed.", "error");
      return;
    }

    const posts = await hydratePosts(rawPosts || []);
    if (routeToken !== activeRouteToken) return;
    clearNode(root);

    // Sidebar Summary
    const sidebar = el("aside", { className: "sidebar" }, [
      el("div", { className: "card profile-summary" }, [
        createAvatar(currentProfile.username, "avatar-lg"),
        el("h2", { className: "summary-name", text: `@${currentProfile.username}` }),
        el("p", {
          className: "summary-bio",
          text: currentProfile.bio || "No bio yet.",
        }),
        el("div", { className: "stats-row" }, [
          el("div", { className: "stat-box" }, [
            el("span", { className: "stat-value", text: String(followersRes.count || 0) }),
            el("span", { className: "stat-label", text: "Followers" }),
          ]),
          el("div", { className: "stat-box" }, [
            el("span", { className: "stat-value", text: String(followingIds.length) }),
            el("span", { className: "stat-label", text: "Following" }),
          ]),
        ]),
        el("div", { className: "summary-actions" }, [
          el("a", {
            href: `#/u/${encodeURIComponent(currentProfile.username)}`,
            className: "btn btn-secondary btn-sm btn-block",
            text: "View Profile",
          }),
          el("a", {
            href: "#/people",
            className: "btn btn-outline btn-sm btn-block",
            text: "Find People",
          }),
        ]),
      ]),
    ]);

    // Composer
    const textarea = el("textarea", {
      id: "post-content",
      className: "textarea",
      rows: 3,
      maxlength: 500,
      placeholder: `What are you building or thinking about today, @${currentProfile.username}?`,
    });
    const charCounter = el("span", { className: "muted", text: "0 / 500" });
    textarea.addEventListener("input", () => {
      charCounter.textContent = `${textarea.value.length} / 500`;
    });

    const fileInput = el("input", {
      id: "post-image-input",
      type: "file",
      accept:
        ".jpg,.jpeg,.png,.gif,.webp,.mp4,.webm,image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm",
      hidden: true,
    });

    const previewName = el("span", { className: "image-preview-name", text: "Selected media" });
    const previewBody = el("div");
    const previewWrap = el("div", { className: "image-preview-wrap", hidden: true }, [
      el("div", { className: "image-preview-header" }, [
        previewName,
        el("button", {
          type: "button",
          className: "btn-remove-image",
          text: "Remove",
          onClick: () => clearSelectedMedia(),
        }),
      ]),
      previewBody,
    ]);

    const errorBox = el("p", { className: "form-error", hidden: true });
    const successBox = el("p", { className: "form-success", hidden: true });
    const submitBtn = el("button", {
      type: "submit",
      className: "btn btn-primary",
      text: "Post Update",
    });

    let selectedFile = null;
    let selectedMediaType = null;
    let previewUrl = null;

    function clearSelectedMedia() {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = null;
      }
      selectedFile = null;
      selectedMediaType = null;
      fileInput.value = "";
      clearNode(previewBody);
      previewName.textContent = "Selected media";
      previewWrap.hidden = true;
    }

    function showComposerError(msg) {
      successBox.hidden = true;
      errorBox.textContent = msg;
      errorBox.hidden = false;
    }

    function showComposerSuccess(msg) {
      errorBox.hidden = true;
      successBox.textContent = msg;
      successBox.hidden = false;
      setTimeout(() => {
        successBox.hidden = true;
      }, 2600);
    }

    fileInput.addEventListener("change", () => {
      errorBox.hidden = true;
      successBox.hidden = true;
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        clearSelectedMedia();
        return;
      }

      const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
      let mType = null;
      if (ALLOWED_IMAGE_EXT.has(ext)) {
        mType = "image";
        if (file.size > MAX_IMAGE_BYTES) {
          clearSelectedMedia();
          showComposerError("Images must be 5 MB or smaller.");
          return;
        }
      } else if (ALLOWED_VIDEO_EXT.has(ext)) {
        mType = "video";
        if (file.size > MAX_VIDEO_BYTES) {
          clearSelectedMedia();
          showComposerError("Videos must be 25 MB or smaller.");
          return;
        }
      } else {
        clearSelectedMedia();
        showComposerError(
          "Unsupported format. Allowed images: JPG, JPEG, PNG, GIF, WEBP (5 MB). Videos: MP4, WEBM (25 MB)."
        );
        return;
      }

      if (file.size <= 0) {
        clearSelectedMedia();
        showComposerError("Selected file is empty.");
        return;
      }

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(file);
      selectedFile = file;
      selectedMediaType = mType;

      clearNode(previewBody);
      if (mType === "video") {
        previewBody.append(
          el("video", { src: previewUrl, className: "image-preview-video", controls: true })
        );
      } else {
        previewBody.append(
          el("img", { src: previewUrl, className: "image-preview-img", alt: "Selected preview" })
        );
      }
      const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
      previewName.textContent = `${file.name} (${sizeMB} MB)`;
      previewWrap.hidden = false;
    });

    const addPhotoBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-photo btn-sm",
        onClick: () => fileInput.click(),
      },
      [createMediaIconSvg(), el("span", { text: "Add Photo / Video" })]
    );

    const feedList = el("div", { className: "post-list" });
    if (posts.length > 0) {
      posts.forEach((p) => feedList.append(buildPostCard(p)));
    } else {
      feedList.append(
        el("div", { id: "empty-feed", className: "card empty-state" }, [
          el("h3", { text: "Your feed is quiet" }),
          el("p", {
            className: "muted",
            text: "Write your first post above or follow people to see their updates here.",
          }),
          el("a", { href: "#/people", className: "btn btn-primary btn-sm", text: "Find People" }),
        ])
      );
    }

    const composerForm = el(
      "form",
      {
        className: "composer-form",
        onSubmit: async (e) => {
          e.preventDefault();
          errorBox.hidden = true;
          successBox.hidden = true;

          const content = textarea.value.trim();
          if (!content && !selectedFile) {
            showComposerError("Please write a post or attach an image/video.");
            return;
          }

          submitBtn.disabled = true;
          submitBtn.textContent = selectedFile ? "Uploading..." : "Posting...";

          let uploadedPath = null;
          try {
            if (selectedFile) {
              const ext = selectedFile.name.split(".").pop().toLowerCase();
              uploadedPath = `${currentUser.id}/${generateUUID()}.${ext}`;
              const { error: upErr } = await sb.storage
                .from(STORAGE_BUCKET)
                .upload(uploadedPath, selectedFile, {
                  contentType: selectedFile.type || undefined,
                  upsert: false,
                });
              if (upErr) throw upErr;
            }

            const { data: created, error: insErr } = await sb
              .from("posts")
              .insert({
                user_id: currentUser.id,
                content,
                media_path: uploadedPath,
                media_type: selectedMediaType,
              })
              .select("id, user_id, content, media_path, media_type, created_at")
              .single();

            if (insErr) {
              if (uploadedPath) {
                await sb.storage.from(STORAGE_BUCKET).remove([uploadedPath]);
              }
              throw insErr;
            }

            const emptyBanner = document.getElementById("empty-feed");
            if (emptyBanner) emptyBanner.remove();

            feedList.prepend(
              buildPostCard({
                id: created.id,
                user_id: created.user_id,
                username: currentProfile.username,
                content: created.content || "",
                media_path: created.media_path,
                media_type: created.media_type,
                created_at: created.created_at,
                like_count: 0,
                liked_by_me: false,
                comments: [],
              })
            );

            textarea.value = "";
            charCounter.textContent = "0 / 500";
            clearSelectedMedia();
            showComposerSuccess("Post published!");
          } catch (err) {
            showComposerError(err.message || "Could not publish post.");
          } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = "Post Update";
          }
        },
      },
      [
        textarea,
        fileInput,
        previewWrap,
        el("div", { className: "composer-footer" }, [
          el("div", { className: "composer-left-actions" }, [addPhotoBtn, charCounter]),
          submitBtn,
        ]),
      ]
    );

    const composerCard = el("div", { className: "card composer-card" }, [
      el("h1", { className: "section-title", text: "Share an update" }),
      composerForm,
      errorBox,
      successBox,
    ]);

    const feedMain = el("section", { className: "feed-main" }, [
      composerCard,
      el("div", { className: "feed-header" }, [
        el("h2", { text: "Your Feed" }),
        el("span", { className: "muted", text: "Posts from you & people you follow" }),
      ]),
      feedList,
    ]);

    root.append(el("div", { className: "feed-layout" }, [sidebar, feedMain]));
  }

  // -------------------------------------------------------------------------
  // Find People View
  // -------------------------------------------------------------------------

  async function toggleFollow(targetUserId) {
    const { data: existing } = await sb
      .from("follows")
      .select("follower_id")
      .eq("follower_id", currentUser.id)
      .eq("following_id", targetUserId)
      .maybeSingle();

    if (existing) {
      const { error } = await sb
        .from("follows")
        .delete()
        .eq("follower_id", currentUser.id)
        .eq("following_id", targetUserId);
      if (error) throw error;
      return false;
    }

    const { error } = await sb
      .from("follows")
      .insert({ follower_id: currentUser.id, following_id: targetUserId });
    if (error) throw error;
    return true;
  }

  async function renderPeopleView(root, routeToken) {
    root.append(el("div", { className: "card empty-state" }, [el("p", { className: "muted", text: "Loading people..." })]));

    const [profilesRes, followsRes, postsRes] = await Promise.all([
      sb
        .from("profiles")
        .select("id, username, bio")
        .neq("id", currentUser.id)
        .order("username", { ascending: true }),
      sb.from("follows").select("follower_id, following_id"),
      sb.from("posts").select("user_id"),
    ]);

    if (routeToken !== activeRouteToken) return;
    clearNode(root);

    if (profilesRes.error) {
      showFlash(profilesRes.error.message || "Failed to load people.", "error");
      return;
    }

    const followerCounts = new Map();
    const myFollowing = new Set();
    for (const f of followsRes.data || []) {
      followerCounts.set(f.following_id, (followerCounts.get(f.following_id) || 0) + 1);
      if (f.follower_id === currentUser.id) myFollowing.add(f.following_id);
    }

    const postCounts = new Map();
    for (const p of postsRes.data || []) {
      postCounts.set(p.user_id, (postCounts.get(p.user_id) || 0) + 1);
    }

    const header = el("div", { className: "page-header" }, [
      el("div", {}, [
        el("h1", { text: "Find People" }),
        el("p", {
          className: "muted",
          text: "Follow creators and friends to see their posts in your home feed.",
        }),
      ]),
      el("a", { href: "#/feed", className: "btn btn-secondary btn-sm", text: "Back to Feed" }),
    ]);
    root.append(header);

    const people = profilesRes.data || [];
    if (people.length === 0) {
      root.append(
        el("div", { className: "card empty-state" }, [
          el("h3", { text: "No other users yet" }),
          el("p", {
            className: "muted",
            text: "Sign up another account or run supabase/seed.sql to see more people.",
          }),
        ])
      );
      return;
    }

    const searchInput = el("input", {
      id: "people-search",
      type: "search",
      className: "input",
      placeholder: "Search people by username...",
      autocomplete: "off",
    });

    const emptySearch = el("div", { className: "card empty-state", hidden: true }, [
      el("h3", { text: "No matching users" }),
      el("p", { className: "muted", text: "Try another username." }),
    ]);

    const cards = people.map((person) => {
      let isFollowing = myFollowing.has(person.id);
      let followers = followerCounts.get(person.id) || 0;
      const postsCount = postCounts.get(person.id) || 0;

      const followerSpan = el("span", { text: String(followers) });
      const followBtn = el("button", {
        type: "button",
        className: `btn btn-sm ${isFollowing ? "btn-outline" : "btn-primary"}`,
        text: isFollowing ? "Following" : "Follow",
        onClick: async () => {
          followBtn.disabled = true;
          try {
            isFollowing = await toggleFollow(person.id);
            followers = isFollowing ? followers + 1 : Math.max(0, followers - 1);
            followerSpan.textContent = String(followers);
            followBtn.textContent = isFollowing ? "Following" : "Follow";
            followBtn.classList.toggle("btn-outline", isFollowing);
            followBtn.classList.toggle("btn-primary", !isFollowing);
          } catch (err) {
            showFlash(err.message || "Could not update follow status.", "error");
          } finally {
            followBtn.disabled = false;
          }
        },
      });

      return el(
        "article",
        {
          className: "card person-card",
          dataset: { username: person.username.toLowerCase() },
        },
        [
          el("div", { className: "person-top" }, [
            el(
              "a",
              {
                href: `#/u/${encodeURIComponent(person.username)}`,
                className: "person-identity",
              },
              [
                createAvatar(person.username, "avatar-md"),
                el("div", {}, [
                  el("h2", { className: "person-name", text: `@${person.username}` }),
                  el("p", { className: "person-meta" }, [
                    followerSpan,
                    ` followers \u00b7 ${postsCount} posts`,
                  ]),
                ]),
              ]
            ),
          ]),
          el("p", {
            className: "person-bio",
            text: person.bio || "No bio added yet.",
          }),
          el("div", { className: "person-actions" }, [
            followBtn,
            el("a", {
              href: `#/chat?user=${encodeURIComponent(person.id)}`,
              className: "btn btn-secondary btn-sm",
              text: "Message",
            }),
            el("a", {
              href: `#/u/${encodeURIComponent(person.username)}`,
              className: "btn btn-ghost btn-sm",
              text: "Profile",
            }),
          ]),
        ]
      );
    });

    const grid = el("div", { className: "people-grid" }, cards);

    searchInput.addEventListener("input", () => {
      const q = searchInput.value.trim().toLowerCase();
      let visible = 0;
      cards.forEach((c) => {
        const match = !q || c.dataset.username.includes(q);
        c.hidden = !match;
        if (match) visible += 1;
      });
      emptySearch.hidden = visible > 0;
    });

    root.append(
      el("div", { className: "search-bar" }, [
        el("label", { for: "people-search", className: "sr-only", text: "Search people" }),
        searchInput,
      ]),
      grid,
      emptySearch
    );
  }

  // -------------------------------------------------------------------------
  // Public Profile View
  // -------------------------------------------------------------------------

  async function renderProfileView(root, username, routeToken) {
    root.append(el("div", { className: "card empty-state" }, [el("p", { className: "muted", text: "Loading profile..." })]));

    const { data: candidates, error: profErr } = await sb
      .from("profiles")
      .select("id, username, bio, created_at")
      .ilike("username", username);

    if (routeToken !== activeRouteToken) return;
    clearNode(root);

    if (profErr) {
      showFlash(profErr.message || "Error loading profile.", "error");
      return;
    }

    const profileUser = (candidates || []).find(
      (p) => p.username.toLowerCase() === username.toLowerCase()
    );
    if (!profileUser) {
      root.append(
        el("section", { className: "card error-card" }, [
          el("span", { className: "error-code", text: "404" }),
          el("h1", { text: "User not found" }),
          el("p", { className: "muted", text: `No profile exists for @${username}.` }),
          el("a", { href: "#/feed", className: "btn btn-primary", text: "Back to Feed" }),
        ])
      );
      return;
    }

    const [followersRes, followingRes, isFollowingRes, rawPostsRes] = await Promise.all([
      sb
        .from("follows")
        .select("follower_id", { count: "exact", head: true })
        .eq("following_id", profileUser.id),
      sb
        .from("follows")
        .select("following_id", { count: "exact", head: true })
        .eq("follower_id", profileUser.id),
      sb
        .from("follows")
        .select("follower_id")
        .eq("follower_id", currentUser.id)
        .eq("following_id", profileUser.id)
        .maybeSingle(),
      sb
        .from("posts")
        .select(
          "id, user_id, content, media_path, media_type, created_at, author:profiles!posts_user_id_fkey(id, username)"
        )
        .eq("user_id", profileUser.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false }),
    ]);

    if (routeToken !== activeRouteToken) return;
    const posts = await hydratePosts(rawPostsRes.data || []);
    if (routeToken !== activeRouteToken) return;

    const isOwn = profileUser.id === currentUser.id;
    let followerCount = followersRes.count || 0;
    const followingCount = followingRes.count || 0;
    let isFollowing = Boolean(isFollowingRes.data);

    const bioText = el("p", {
      className: "profile-bio",
      text: profileUser.bio || "No bio yet.",
    });
    const followerStat = el("strong", { text: String(followerCount) });

    const heroActions = el("div", { className: "profile-actions" });
    let bioEditForm = null;

    if (isOwn) {
      const bioInput = el("input", {
        type: "text",
        className: "input",
        value: profileUser.bio || "",
        placeholder: "Write something about yourself...",
        maxlength: 220,
      });
      const bioStatus = el("span", { className: "bio-status", hidden: true });
      bioEditForm = el(
        "form",
        {
          className: "bio-edit-form",
          hidden: true,
          onSubmit: async (e) => {
            e.preventDefault();
            const newBio = bioInput.value.trim();
            try {
              const { error } = await sb
                .from("profiles")
                .update({ bio: newBio })
                .eq("id", currentUser.id);
              if (error) throw error;
              currentProfile.bio = newBio;
              bioText.textContent = newBio || "No bio yet.";
              bioStatus.textContent = "Saved!";
              bioStatus.hidden = false;
              setTimeout(() => {
                bioStatus.hidden = true;
                bioEditForm.hidden = true;
              }, 900);
            } catch (err) {
              bioStatus.textContent = err.message || "Could not update bio.";
              bioStatus.hidden = false;
            }
          },
        },
        [
          bioInput,
          el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Save Bio" }),
          el("button", {
            type: "button",
            className: "btn btn-ghost btn-sm",
            text: "Cancel",
            onClick: () => {
              bioEditForm.hidden = true;
            },
          }),
          bioStatus,
        ]
      );

      heroActions.append(
        el("button", {
          type: "button",
          className: "btn btn-secondary btn-sm",
          text: "Edit Bio",
          onClick: () => {
            bioEditForm.hidden = !bioEditForm.hidden;
            if (!bioEditForm.hidden) bioInput.focus();
          },
        })
      );
    } else {
      const followBtn = el("button", {
        type: "button",
        className: `btn btn-sm ${isFollowing ? "btn-outline" : "btn-primary"}`,
        text: isFollowing ? "Following" : "Follow",
        onClick: async () => {
          followBtn.disabled = true;
          try {
            isFollowing = await toggleFollow(profileUser.id);
            followerCount = isFollowing ? followerCount + 1 : Math.max(0, followerCount - 1);
            followerStat.textContent = String(followerCount);
            followBtn.textContent = isFollowing ? "Following" : "Follow";
            followBtn.classList.toggle("btn-outline", isFollowing);
            followBtn.classList.toggle("btn-primary", !isFollowing);
          } catch (err) {
            showFlash(err.message || "Could not update follow status.", "error");
          } finally {
            followBtn.disabled = false;
          }
        },
      });
      heroActions.append(
        followBtn,
        el("a", {
          href: `#/chat?user=${encodeURIComponent(profileUser.id)}`,
          className: "btn btn-secondary btn-sm",
          text: "Message",
        })
      );
    }

    const heroChildren = [
      el("div", { className: "profile-hero-top" }, [
        el("div", { className: "profile-identity" }, [
          createAvatar(profileUser.username, "avatar-xl"),
          el("div", {}, [
            el("h1", { className: "profile-title", text: `@${profileUser.username}` }),
            bioText,
            el("p", {
              className: "profile-joined",
              text: `Joined ${formatJoinedIST(profileUser.created_at)}`,
            }),
          ]),
        ]),
        heroActions,
      ]),
    ];
    if (bioEditForm) heroChildren.push(bioEditForm);
    heroChildren.push(
      el("div", { className: "profile-stats" }, [
        el("div", { className: "stat-pill" }, [
          el("strong", { text: String(posts.length) }),
          el("span", { text: "Posts" }),
        ]),
        el("div", { className: "stat-pill" }, [followerStat, el("span", { text: "Followers" })]),
        el("div", { className: "stat-pill" }, [
          el("strong", { text: String(followingCount) }),
          el("span", { text: "Following" }),
        ]),
      ])
    );

    const postsWrap = el("div", { className: "post-list" });
    if (posts.length > 0) {
      posts.forEach((p) => postsWrap.append(buildPostCard(p)));
    } else {
      postsWrap.append(
        el("div", { className: "card empty-state" }, [
          el("h3", { text: "No posts yet" }),
          el("p", {
            className: "muted",
            text: `@${profileUser.username} has not shared any updates yet.`,
          }),
        ])
      );
    }

    root.append(
      el("section", { className: "card profile-hero" }, heroChildren),
      el("section", { className: "profile-posts" }, [
        el("h2", { className: "section-heading", text: `Posts by @${profileUser.username}` }),
        postsWrap,
      ])
    );
  }

  // -------------------------------------------------------------------------
  // Chat Inbox & 3-Second Polling
  // -------------------------------------------------------------------------

  async function renderChatView(root, selectedUserId, routeToken) {
    root.append(el("div", { className: "card empty-state" }, [el("p", { className: "muted", text: "Loading inbox..." })]));

    const [contactsRes, recentMsgsRes] = await Promise.all([
      sb
        .from("profiles")
        .select("id, username, bio")
        .neq("id", currentUser.id)
        .order("username", { ascending: true }),
      sb
        .from("messages")
        .select("id, sender_id, receiver_id, content")
        .or(`sender_id.eq.${currentUser.id},receiver_id.eq.${currentUser.id}`)
        .order("id", { ascending: false })
        .limit(200),
    ]);

    if (routeToken !== activeRouteToken) return;
    clearNode(root);

    if (contactsRes.error) {
      showFlash(contactsRes.error.message || "Could not load contacts.", "error");
      return;
    }

    const contacts = contactsRes.data || [];
    const lastByPeer = new Map();
    for (const m of recentMsgsRes.data || []) {
      const peerId = m.sender_id === currentUser.id ? m.receiver_id : m.sender_id;
      if (!lastByPeer.has(peerId)) lastByPeer.set(peerId, m.content);
    }

    let activeUser = null;
    if (selectedUserId) {
      activeUser = contacts.find((c) => c.id === selectedUserId) || null;
    }
    if (!activeUser && contacts.length > 0) {
      activeUser = contacts[0];
    }

    const snippetNodes = new Map();
    const contactItems = contacts.map((contact) => {
      const snippet = el("span", {
        className: "contact-snippet",
        text: lastByPeer.get(contact.id) || "Start a conversation",
      });
      snippetNodes.set(contact.id, snippet);

      return el("li", {}, [
        el(
          "a",
          {
            href: `#/chat?user=${encodeURIComponent(contact.id)}`,
            className: `contact-item ${activeUser && activeUser.id === contact.id ? "active" : ""}`,
          },
          [
            createAvatar(contact.username, "avatar-sm"),
            el("span", { className: "contact-meta" }, [
              el("span", { className: "contact-name", text: `@${contact.username}` }),
              snippet,
            ]),
          ]
        ),
      ]);
    });

    const sidebar = el("aside", { className: "card chat-sidebar" }, [
      el("div", { className: "chat-sidebar-header" }, [
        el("h1", { text: "Inbox" }),
        el("span", { className: "muted", text: "Pick a person" }),
      ]),
      contacts.length > 0
        ? el("ul", { className: "contact-list" }, contactItems)
        : el("p", { className: "muted pad-md", text: "No other users available to chat with yet." }),
    ]);

    if (!activeUser) {
      root.append(
        el("div", { className: "chat-layout" }, [
          sidebar,
          el("section", { className: "card chat-panel" }, [
            el("div", { className: "empty-state" }, [
              el("h3", { text: "No conversation selected" }),
              el("p", { className: "muted", text: "Sign up another user to test direct messaging." }),
            ]),
          ]),
        ])
      );
      return;
    }

    const pairFilter = `and(sender_id.eq.${currentUser.id},receiver_id.eq.${activeUser.id}),and(sender_id.eq.${activeUser.id},receiver_id.eq.${currentUser.id})`;
    const { data: initialMsgs, error: msgErr } = await sb
      .from("messages")
      .select("id, sender_id, receiver_id, content, created_at")
      .or(pairFilter)
      .order("id", { ascending: true });

    if (routeToken !== activeRouteToken) return;
    if (msgErr) {
      showFlash(msgErr.message || "Could not load conversation.", "error");
    }

    const messagesBox = el("div", { id: "chat-messages", className: "chat-messages" });
    const seenIds = new Set();
    let lastId = 0;

    function appendMessage(msg) {
      if (seenIds.has(msg.id)) return;
      seenIds.add(msg.id);
      if (msg.id > lastId) lastId = msg.id;

      const empty = messagesBox.querySelector(".chat-empty");
      if (empty) empty.remove();

      const isMine = msg.sender_id === currentUser.id;
      messagesBox.append(
        el("div", { className: `chat-bubble-row ${isMine ? "mine" : "theirs"}` }, [
          el("div", { className: "chat-bubble" }, [
            el("p", { className: "chat-text", text: msg.content }),
            el("span", { className: "chat-time", text: formatIST(msg.created_at) }),
          ]),
        ])
      );

      const activeSnippet = snippetNodes.get(activeUser.id);
      if (activeSnippet) activeSnippet.textContent = msg.content;
    }

    if (initialMsgs && initialMsgs.length > 0) {
      initialMsgs.forEach(appendMessage);
    } else {
      messagesBox.append(
        el("div", { className: "chat-empty" }, [
          el("p", {
            className: "muted",
            text: `No messages yet. Say hello to @${activeUser.username}!`,
          }),
        ])
      );
    }

    const scrollToBottom = () => {
      messagesBox.scrollTop = messagesBox.scrollHeight;
    };

    const chatInput = el("input", {
      type: "text",
      className: "input",
      placeholder: `Message @${activeUser.username}...`,
      maxlength: 1000,
      autocomplete: "off",
      required: true,
    });
    const sendBtn = el("button", { type: "submit", className: "btn btn-primary", text: "Send" });

    const chatForm = el(
      "form",
      {
        className: "chat-input-bar",
        onSubmit: async (e) => {
          e.preventDefault();
          const content = chatInput.value.trim();
          if (!content) return;
          chatInput.disabled = true;
          sendBtn.disabled = true;
          try {
            const { data: sent, error } = await sb
              .from("messages")
              .insert({
                sender_id: currentUser.id,
                receiver_id: activeUser.id,
                content,
              })
              .select("id, sender_id, receiver_id, content, created_at")
              .single();
            if (error) throw error;
            appendMessage(sent);
            chatInput.value = "";
            scrollToBottom();
          } catch (err) {
            showFlash(err.message || "Could not send message.", "error");
          } finally {
            chatInput.disabled = false;
            sendBtn.disabled = false;
            chatInput.focus();
          }
        },
      },
      [chatInput, sendBtn]
    );

    const chatPanel = el("section", { className: "card chat-panel" }, [
      el("header", { className: "chat-header" }, [
        el(
          "a",
          {
            href: `#/u/${encodeURIComponent(activeUser.username)}`,
            className: "chat-peer",
          },
          [
            createAvatar(activeUser.username, "avatar-sm"),
            el("div", {}, [
              el("h2", { text: `@${activeUser.username}` }),
              el("p", { className: "muted", text: activeUser.bio || "Pulse member" }),
            ]),
          ]
        ),
        el("span", {
          className: "live-badge",
          title: "Auto-refreshes every 3 seconds",
          text: "Live \u2022 3s sync",
        }),
      ]),
      messagesBox,
      chatForm,
    ]);

    root.append(el("div", { className: "chat-layout" }, [sidebar, chatPanel]));
    scrollToBottom();

    // Poll every 3 seconds for new messages in this conversation
    chatPollTimer = setInterval(async () => {
      if (routeToken !== activeRouteToken) {
        stopChatPolling();
        return;
      }
      try {
        const { data: newer, error } = await sb
          .from("messages")
          .select("id, sender_id, receiver_id, content, created_at")
          .or(pairFilter)
          .gt("id", lastId)
          .order("id", { ascending: true });

        if (!error && newer && newer.length > 0) {
          newer.forEach(appendMessage);
          scrollToBottom();
        }
      } catch (err) {
        console.error("Chat poll error:", err);
      }
    }, 3000);
  }

  // -------------------------------------------------------------------------
  // Friendly 404 View
  // -------------------------------------------------------------------------

  function renderNotFoundView(root) {
    clearNode(root);
    root.append(
      el("section", { className: "card error-card" }, [
        el("span", { className: "error-code", text: "404" }),
        el("h1", { text: "Page not found" }),
        el("p", {
          className: "muted",
          text: "The page you are looking for does not exist or may have moved.",
        }),
        el("a", {
          href: currentUser ? "#/feed" : "#/login",
          className: "btn btn-primary",
          text: "Back to Home",
        }),
      ])
    );
  }

  // -------------------------------------------------------------------------
  // Bootstrap
  // -------------------------------------------------------------------------

  async function initApp() {
    const configWarn = document.getElementById("config-warning");
    const logoutBtn = document.getElementById("logout-btn");

    if (!isConfigured()) {
      if (configWarn) configWarn.hidden = false;
      window.addEventListener("hashchange", handleRoute);
      await handleRoute();
      return;
    }

    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      showFlash("Supabase JS SDK failed to load from CDN. Check internet connection.", "error");
      return;
    }

    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        logoutBtn.disabled = true;
        try {
          await sb.auth.signOut();
          currentUser = null;
          currentProfile = null;
          stopChatPolling();
          showFlash("You have been logged out.", "info");
          window.location.hash = "#/login";
          await handleRoute();
        } finally {
          logoutBtn.disabled = false;
        }
      });
    }

    await syncAuthState();

    sb.auth.onAuthStateChange(async (_event, session) => {
      const nextUserId = session && session.user ? session.user.id : null;
      const prevUserId = currentUser ? currentUser.id : null;
      if (nextUserId !== prevUserId) {
        await syncAuthState();
        await handleRoute();
      }
    });

    window.addEventListener("hashchange", handleRoute);
    if (!window.location.hash) {
      window.location.hash = currentUser ? "#/feed" : "#/login";
    } else {
      await handleRoute();
    }
  }

  document.addEventListener("DOMContentLoaded", initApp);
})();
