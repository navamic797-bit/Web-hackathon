document.addEventListener("DOMContentLoaded", () => {
  initDemoLoginChips();
  initCreatePost();
  initPostEngagement();
  initFollowButtons();
  initPeopleSearch();
  initBioEditor();
  initChat();
});

function getCsrfToken() {
  const meta = document.querySelector('meta[name="csrf-token"]');
  return meta ? meta.getAttribute("content") || "" : "";
}

async function postJSON(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": getCsrfToken(),
    },
    body: JSON.stringify(payload || {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Request failed.");
  }
  return data;
}

/* 1. Demo Quick-Fill Chips on Login Page */
function initDemoLoginChips() {
  document.querySelectorAll(".js-demo-login").forEach((chip) => {
    chip.addEventListener("click", () => {
      const usernameInput = document.getElementById("login-username");
      const passwordInput = document.getElementById("login-password");
      if (usernameInput && passwordInput) {
        usernameInput.value = chip.dataset.username || "";
        passwordInput.value = "demo123";
        usernameInput.focus();
      }
    });
  });
}

/* 2. Create Post (Text, Image, or Both) without Reload */
function initCreatePost() {
  const form = document.getElementById("create-post-form");
  const textarea = document.getElementById("post-content");
  const counter = document.getElementById("post-char-count");
  const errorBox = document.getElementById("post-error");
  const successBox = document.getElementById("post-success");
  const feedList = document.getElementById("feed-list");

  const fileInput = document.getElementById("post-image-input");
  const addPhotoBtn = document.getElementById("add-photo-btn");
  const previewWrap = document.getElementById("image-preview-wrap");
  const previewImg = document.getElementById("image-preview");
  const previewName = document.getElementById("image-preview-name");
  const removeBtn = document.getElementById("remove-image-btn");
  const submitBtn = document.getElementById("submit-post-btn");

  if (!form || !textarea || !feedList) return;

  const ALLOWED_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp"]);
  const MAX_BYTES = 5 * 1024 * 1024;
  let previewObjectUrl = null;

  const showError = (msg) => {
    if (successBox) successBox.hidden = true;
    if (errorBox) {
      errorBox.textContent = msg;
      errorBox.hidden = false;
    }
  };

  const showSuccess = (msg) => {
    if (errorBox) errorBox.hidden = true;
    if (successBox) {
      successBox.textContent = msg;
      successBox.hidden = false;
      setTimeout(() => {
        successBox.hidden = true;
      }, 2600);
    }
  };

  const clearMessages = () => {
    if (errorBox) errorBox.hidden = true;
    if (successBox) successBox.hidden = true;
  };

  const clearImageSelection = () => {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
    }
    if (fileInput) fileInput.value = "";
    if (previewImg) previewImg.removeAttribute("src");
    if (previewName) previewName.textContent = "Selected image";
    if (previewWrap) previewWrap.hidden = true;
  };

  if (counter) {
    textarea.addEventListener("input", () => {
      counter.textContent = `${textarea.value.length} / 500`;
    });
  }

  if (addPhotoBtn && fileInput) {
    addPhotoBtn.addEventListener("click", () => {
      fileInput.click();
    });
  }

  if (fileInput) {
    fileInput.addEventListener("change", () => {
      clearMessages();
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        clearImageSelection();
        return;
      }

      const nameParts = file.name.split(".");
      const ext = nameParts.length > 1 ? nameParts.pop().toLowerCase() : "";
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        clearImageSelection();
        showError("Unsupported file format. Please choose JPG, JPEG, PNG, or WEBP.");
        return;
      }

      if (file.size <= 0) {
        clearImageSelection();
        showError("The selected image file is empty.");
        return;
      }

      if (file.size > MAX_BYTES) {
        clearImageSelection();
        showError("Image size must be 5 MB or smaller.");
        return;
      }

      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
      previewObjectUrl = URL.createObjectURL(file);
      if (previewImg) previewImg.src = previewObjectUrl;
      if (previewName) {
        const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
        previewName.textContent = `${file.name} (${sizeMB} MB)`;
      }
      if (previewWrap) previewWrap.hidden = false;
    });
  }

  if (removeBtn) {
    removeBtn.addEventListener("click", () => {
      clearImageSelection();
      clearMessages();
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearMessages();

    const content = textarea.value.trim();
    const selectedFile = fileInput && fileInput.files ? fileInput.files[0] : null;

    if (!content && !selectedFile) {
      showError("Please write a post or add a photo before submitting.");
      return;
    }

    const formData = new FormData();
    formData.append("content", content);
    if (selectedFile) {
      formData.append("image", selectedFile);
    }

    if (submitBtn) submitBtn.disabled = true;

    try {
      // Do NOT manually set Content-Type when sending FormData
      const response = await fetch("/api/posts", {
        method: "POST",
        headers: {
          "X-CSRF-Token": getCsrfToken(),
        },
        body: formData,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Failed to publish post.");
      }

      const emptyBanner = document.getElementById("empty-feed");
      if (emptyBanner) emptyBanner.remove();

      feedList.prepend(buildPostCard(data.post));
      textarea.value = "";
      if (counter) counter.textContent = "0 / 500";
      clearImageSelection();
      showSuccess("Post published!");
    } catch (err) {
      showError(err.message);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

function buildPostCard(post) {
  const card = document.createElement("article");
  card.className = "card post-card";
  card.dataset.postId = post.id;

  const header = document.createElement("div");
  header.className = "post-header";

  const authorLink = document.createElement("a");
  authorLink.className = "post-author";
  authorLink.href = `/u/${encodeURIComponent(post.username)}`;

  const avatar = document.createElement("span");
  avatar.className = "avatar avatar-sm";
  avatar.textContent = post.username.charAt(0).toUpperCase();

  const meta = document.createElement("span");
  meta.className = "post-author-meta";

  const nameSpan = document.createElement("span");
  nameSpan.className = "author-name";
  nameSpan.textContent = `@${post.username}`;

  const timeSpan = document.createElement("span");
  timeSpan.className = "post-time";
  timeSpan.textContent = post.created_at;

  meta.append(nameSpan, timeSpan);
  authorLink.append(avatar, meta);
  header.append(authorLink);

  card.append(header);

  if (post.content) {
    const body = document.createElement("p");
    body.className = "post-content";
    body.textContent = post.content;
    card.append(body);
  }

  if (post.image_url) {
    const media = document.createElement("div");
    media.className = "post-media";

    const img = document.createElement("img");
    img.src = post.image_url;
    img.alt = `Post image by @${post.username}`;
    img.className = "post-image";
    img.loading = "lazy";

    media.append(img);
    card.append(media);
  }

  const actions = document.createElement("div");
  actions.className = "post-actions";

  const likeBtn = document.createElement("button");
  likeBtn.type = "button";
  likeBtn.className = "action-btn js-like-btn";
  likeBtn.dataset.postId = post.id;
  likeBtn.setAttribute("aria-pressed", "false");

  const heart = document.createElement("span");
  heart.className = "like-heart";
  heart.textContent = "\u2665";

  const likeLabel = document.createElement("span");
  likeLabel.className = "like-label";
  likeLabel.textContent = "Like";

  const likeCount = document.createElement("span");
  likeCount.className = "count-badge js-like-count";
  likeCount.textContent = String(post.like_count);

  likeBtn.append(heart, likeLabel, likeCount);

  const commentStat = document.createElement("span");
  commentStat.className = "action-stat";
  commentStat.append(document.createTextNode("Comments "));
  const commentCount = document.createElement("span");
  commentCount.className = "count-badge js-comment-count";
  commentCount.textContent = String(post.comment_count);
  commentStat.append(commentCount);

  actions.append(likeBtn, commentStat);

  const commentsSection = document.createElement("div");
  commentsSection.className = "comments-section";

  const commentList = document.createElement("ul");
  commentList.className = "comment-list js-comment-list";

  const commentForm = document.createElement("form");
  commentForm.className = "comment-form js-comment-form";
  commentForm.dataset.postId = post.id;

  const commentInput = document.createElement("input");
  commentInput.type = "text";
  commentInput.name = "content";
  commentInput.className = "input input-sm";
  commentInput.placeholder = "Write a comment...";
  commentInput.maxLength = 300;
  commentInput.required = true;

  const replyBtn = document.createElement("button");
  replyBtn.type = "submit";
  replyBtn.className = "btn btn-secondary btn-sm";
  replyBtn.textContent = "Reply";

  commentForm.append(commentInput, replyBtn);
  commentsSection.append(commentList, commentForm);

  card.append(actions, commentsSection);
  return card;
}

/* 3. Like/Unlike & Comments via Event Delegation */
function initPostEngagement() {
  document.addEventListener("click", async (event) => {
    const likeBtn = event.target.closest(".js-like-btn");
    if (!likeBtn) return;

    const postId = likeBtn.dataset.postId;
    if (!postId) return;

    likeBtn.disabled = true;
    try {
      const data = await postJSON(`/api/posts/${postId}/like`);
      likeBtn.classList.toggle("is-liked", data.liked);
      likeBtn.setAttribute("aria-pressed", data.liked ? "true" : "false");

      const label = likeBtn.querySelector(".like-label");
      const count = likeBtn.querySelector(".js-like-count");
      if (label) label.textContent = data.liked ? "Liked" : "Like";
      if (count) count.textContent = String(data.like_count);
    } catch (err) {
      console.error(err);
    } finally {
      likeBtn.disabled = false;
    }
  });

  document.addEventListener("submit", async (event) => {
    const commentForm = event.target.closest(".js-comment-form");
    if (!commentForm) return;

    event.preventDefault();
    const postId = commentForm.dataset.postId;
    const input = commentForm.querySelector('input[name="content"]');
    const content = input ? input.value.trim() : "";
    if (!postId || !content) return;

    try {
      const data = await postJSON(`/api/posts/${postId}/comments`, { content });
      const card = commentForm.closest(".post-card");
      const list = card ? card.querySelector(".js-comment-list") : null;
      const countBadge = card ? card.querySelector(".js-comment-count") : null;

      if (list) {
        list.append(buildCommentItem(data.comment));
      }
      if (countBadge) {
        countBadge.textContent = String(data.comment_count);
      }
      input.value = "";
    } catch (err) {
      console.error(err);
    }
  });
}

function buildCommentItem(comment) {
  const item = document.createElement("li");
  item.className = "comment-item";

  const author = document.createElement("a");
  author.className = "comment-author";
  author.href = `/u/${encodeURIComponent(comment.username)}`;
  author.textContent = `@${comment.username}`;

  const text = document.createElement("span");
  text.className = "comment-text";
  text.textContent = comment.content;

  const time = document.createElement("span");
  time.className = "comment-time";
  time.textContent = comment.created_at;

  item.append(author, text, time);
  return item;
}

/* 4. Follow / Unfollow without Reload */
function initFollowButtons() {
  document.addEventListener("click", async (event) => {
    const btn = event.target.closest(".js-follow-btn");
    if (!btn) return;

    const userId = btn.dataset.userId;
    if (!userId) return;

    btn.disabled = true;
    try {
      const data = await postJSON(`/api/follow/${userId}`);
      btn.dataset.following = data.following ? "true" : "false";
      btn.textContent = data.following ? "Following" : "Follow";
      btn.classList.toggle("btn-outline", data.following);
      btn.classList.toggle("btn-primary", !data.following);

      document
        .querySelectorAll(`[data-follower-count-for="${userId}"]`)
        .forEach((el) => {
          el.textContent = String(data.follower_count);
        });
    } catch (err) {
      console.error(err);
    } finally {
      btn.disabled = false;
    }
  });
}

/* 4b. Client-Side Search Filter on Find People */
function initPeopleSearch() {
  const searchInput = document.getElementById("people-search");
  const grid = document.getElementById("people-grid");
  const emptyNotice = document.getElementById("people-search-empty");

  if (!searchInput || !grid) return;

  const cards = Array.from(grid.querySelectorAll(".person-card"));

  searchInput.addEventListener("input", () => {
    const query = searchInput.value.trim().toLowerCase();
    let visibleCount = 0;

    cards.forEach((card) => {
      const username = (card.dataset.username || "").toLowerCase();
      const matches = !query || username.includes(query);
      card.hidden = !matches;
      if (matches) visibleCount += 1;
    });

    if (emptyNotice) {
      emptyNotice.hidden = visibleCount > 0;
    }
  });
}

/* 5. Profile Bio Editor */
function initBioEditor() {
  const toggleBtn = document.getElementById("toggle-bio-edit");
  const cancelBtn = document.getElementById("cancel-bio-edit");
  const form = document.getElementById("edit-bio-form");
  const bioInput = document.getElementById("bio-input");
  const bioText = document.getElementById("profile-bio-text");
  const statusEl = document.getElementById("bio-status");

  if (!toggleBtn || !form || !bioInput || !bioText) return;

  toggleBtn.addEventListener("click", () => {
    form.hidden = !form.hidden;
    if (!form.hidden) {
      bioInput.focus();
    }
  });

  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      form.hidden = true;
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const data = await postJSON("/api/profile/bio", {
        bio: bioInput.value.trim(),
      });
      bioText.textContent = data.bio || "No bio yet.";
      if (statusEl) {
        statusEl.textContent = "Saved!";
        statusEl.hidden = false;
        setTimeout(() => {
          statusEl.hidden = true;
          form.hidden = true;
        }, 900);
      } else {
        form.hidden = true;
      }
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = err.message;
        statusEl.hidden = false;
      }
    }
  });
}

/* 6. Chat Inbox & 3-Second Polling */
function initChat() {
  const panel = document.getElementById("chat-panel");
  const messagesBox = document.getElementById("chat-messages");
  const chatForm = document.getElementById("chat-form");
  const chatInput = document.getElementById("chat-input");

  if (!panel || !messagesBox || !panel.dataset.otherId) return;

  const otherId = panel.dataset.otherId;
  let lastId = Number(panel.dataset.lastId || 0);
  const seenIds = new Set();

  messagesBox.querySelectorAll("[data-message-id]").forEach((row) => {
    const id = Number(row.dataset.messageId);
    if (id) seenIds.add(id);
  });

  const scrollToBottom = () => {
    messagesBox.scrollTop = messagesBox.scrollHeight;
  };
  scrollToBottom();

  const appendMessage = (msg) => {
    if (seenIds.has(msg.id)) return;
    seenIds.add(msg.id);
    if (msg.id > lastId) lastId = msg.id;

    const emptyNotice = document.getElementById("chat-empty");
    if (emptyNotice) emptyNotice.remove();

    const row = document.createElement("div");
    row.className = `chat-bubble-row ${msg.is_mine ? "mine" : "theirs"}`;
    row.dataset.messageId = msg.id;

    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";

    const text = document.createElement("p");
    text.className = "chat-text";
    text.textContent = msg.content;

    const time = document.createElement("span");
    time.className = "chat-time";
    time.textContent = msg.created_at;

    bubble.append(text, time);
    row.append(bubble);
    messagesBox.append(row);

    const activeSnippet = document.querySelector(
      `.contact-item[data-contact-id="${otherId}"] .js-contact-snippet`
    );
    if (activeSnippet) {
      activeSnippet.textContent = msg.content;
    }
  };

  if (chatForm && chatInput) {
    chatForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const content = chatInput.value.trim();
      if (!content) return;

      chatInput.disabled = true;
      try {
        const data = await postJSON(`/api/messages/${otherId}`, { content });
        appendMessage(data.message);
        chatInput.value = "";
        scrollToBottom();
      } catch (err) {
        console.error(err);
      } finally {
        chatInput.disabled = false;
        chatInput.focus();
      }
    });
  }

  const pollMessages = async () => {
    try {
      const response = await fetch(`/api/messages/${otherId}?after_id=${lastId}`);
      if (!response.ok) return;
      const data = await response.json();
      if (!data.ok || !Array.isArray(data.messages) || data.messages.length === 0) {
        return;
      }
      data.messages.forEach(appendMessage);
      scrollToBottom();
    } catch (err) {
      console.error("Chat poll error:", err);
    }
  };

  setInterval(pollMessages, 3000);
}
