import {
  initials,
  sanitizeUsername,
  formatTime,
  validatePostInput,
  validateProfileInput,
  toggleLikeState,
  toggleReactionOnList,
  resolveAuthorProfile,
  postMatchesFilter
} from "/lib/sayseone-core.js";

const LOCAL_STATE_KEY = "sayseone.user.v3";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const state = {
  mode: "local", // "local" | "firebase"
  firebase: null,
  user: null,
  profile: null,
  posts: [],
  friends: [],
  usersByUid: {},
  stories: [],
  threads: [],
  saved: new Set(),
  myNote: "",
  view: "home",
  profileTab: "posts",
  activeThreadId: null,
  threadSearch: "",
  replyingTo: null,
  popoverTarget: null,
  createType: "post",
  selectedFilter: "none",
  selectedFileDataUrl: null,
  selectedFileObj: null,
  selectedAvatarFile: null,
  selectedAvatarDataUrl: null,
  avatarRemoved: false,
  lightboxPostId: null,
  storyViewer: { items: [], index: 0, timer: null },
  expandedComments: new Set(),
  openMenuPostId: null,
  authMode: "login",
  confirmCallback: null,
  unsubscribeFeed: null,
  unsubscribeUsers: null,
  feedLoading: false,
  toastTimer: null
};

// ---------- Helpers ----------
function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function showToast(message) {
  const toast = $("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function setBusy(button, busy, label) {
  if (!button) return;
  button.disabled = busy;
  if (busy) {
    button.dataset.originalHtml = button.innerHTML;
    button.textContent = label || "Please wait…";
  } else if (button.dataset.originalHtml) {
    button.innerHTML = button.dataset.originalHtml;
    delete button.dataset.originalHtml;
  }
}

function setAvatar(el, name, photoURL) {
  if (!el) return;
  if (photoURL) {
    el.innerHTML = `<img src="${escapeHtml(photoURL)}" alt="${escapeHtml(name || "Avatar")}" referrerpolicy="no-referrer">`;
  } else {
    el.textContent = initials(name || "G");
  }
}

function filterClassName(filter) {
  if (!filter || filter === "none") return "";
  return `filter-${filter}`;
}

function compressImageToDataUrl(file, filter = "none", maxSize = 960) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read this image."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (filter === "warm") ctx.filter = "sepia(0.22) contrast(1.06) saturate(1.16)";
        else if (filter === "mono") ctx.filter = "grayscale(1) contrast(1.15)";
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.84));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function uploadToCloudinary(file) {
  if (!state.user || typeof state.user.getIdToken !== "function") {
    throw new Error("Sign in first to upload.");
  }
  const token = await state.user.getIdToken();
  const sigRes = await fetch("/api/cloudinary-signature", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: "{}"
  });
  if (!sigRes.ok) {
    const errBody = await sigRes.json().catch(() => ({}));
    throw new Error(errBody.error || "Could not prepare upload.");
  }
  const signed = await sigRes.json();
  const form = new FormData();
  form.append("file", file);
  form.append("api_key", signed.apiKey);
  form.append("timestamp", signed.timestamp);
  form.append("folder", signed.folder);
  form.append("signature", signed.signature);
  const upRes = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`, {
    method: "POST",
    body: form
  });
  const uploaded = await upRes.json();
  if (!upRes.ok) throw new Error(uploaded.error?.message || "Image upload failed.");
  return uploaded;
}

// ---------- Local Storage Persistence (User-created data only, zero mock data) ----------
function storageKeyForUser() {
  if (state.mode === "local") return `${LOCAL_STATE_KEY}.local`;
  const uid = state.user?.uid || "guest";
  return `${LOCAL_STATE_KEY}.${uid}`;
}

function saveUserExtras() {
  try {
    const payload = {
      threads: state.threads,
      stories: state.stories,
      myNote: state.myNote
    };
    if (state.mode === "local") {
      payload.user = state.user;
      payload.profile = state.profile;
      payload.posts = state.posts;
      payload.savedIds = [...state.saved];
    }
    localStorage.setItem(storageKeyForUser(), JSON.stringify(payload));
  } catch (err) {
    console.warn("Could not save preferences:", err);
  }
}

function loadUserExtras() {
  try {
    const raw = localStorage.getItem(storageKeyForUser());
    if (!raw) {
      state.threads = [];
      state.stories = [];
      state.myNote = "";
      return;
    }
    const parsed = JSON.parse(raw);
    state.threads = Array.isArray(parsed.threads) ? parsed.threads : [];
    state.stories = Array.isArray(parsed.stories) ? parsed.stories : [];
    state.myNote = typeof parsed.myNote === "string" ? parsed.myNote : "";
    if (state.mode === "local") {
      state.user = parsed.user || null;
      state.profile = parsed.profile || null;
      state.posts = Array.isArray(parsed.posts) ? parsed.posts : [];
      state.saved = new Set(Array.isArray(parsed.savedIds) ? parsed.savedIds : []);
    }
  } catch {
    state.threads = [];
    state.stories = [];
    state.myNote = "";
  }
}

// ---------- Modals ----------
function openModal(id) {
  const modal = $(`#${id}`);
  if (!modal) return;
  if (id === "postModal" && !state.user) {
    openAuth("login");
    showToast("Sign in first to share a post.");
    return;
  }
  modal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeModal(id) {
  const modal = $(`#${id}`);
  if (!modal) return;
  modal.hidden = true;
  if (id === "storyModal") {
    clearTimeout(state.storyViewer.timer);
  }
  if ($$(".modal-backdrop:not([hidden])").length === 0) {
    document.body.style.overflow = "";
  }
}

function openConfirm({ title, message, confirmLabel = "Delete", onConfirm }) {
  $("#confirmTitle").textContent = title;
  $("#confirmMessage").textContent = message;
  $("#confirmAcceptBtn").textContent = confirmLabel;
  state.confirmCallback = onConfirm;
  openModal("confirmModal");
}

function openAuth(mode = "login") {
  state.authMode = mode;
  updateAuthMode();
  $("#authError").textContent = "";
  openModal("authModal");
}

function updateAuthMode() {
  const signup = state.authMode === "signup";
  $("#authTitle").textContent = signup ? "Create account" : "Sign in";
  $("#nameLabel").hidden = !signup;
  $("#displayName").required = signup;
  $("#password").autocomplete = signup ? "new-password" : "current-password";
  $("#authSubmit").textContent = signup ? "Create account" : "Sign in";
  $$("[data-auth-mode]").forEach((btn) =>
    btn.classList.toggle("active", btn.dataset.authMode === state.authMode)
  );
}

// ---------- Navigation & Views ----------
function setView(nextView) {
  state.view = nextView;
  document.body.dataset.view = nextView;
  $$("button[data-view]").forEach((btn) =>
    btn.classList.toggle("active", btn.dataset.view === nextView)
  );
  renderAll();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderUnreadCounts() {
  const unreadTotal = state.threads.reduce((sum, t) => sum + (Number(t.unread) || 0), 0);
  const navBadge = $("#navUnreadCount");
  const topBadge = $("#topUnreadBadge");
  if (navBadge) {
    navBadge.textContent = String(unreadTotal);
    navBadge.hidden = unreadTotal === 0;
  }
  if (topBadge) {
    topBadge.textContent = String(unreadTotal);
    topBadge.hidden = unreadTotal === 0;
  }
}

function resolveAuthor(uid, fallback = {}) {
  return resolveAuthorProfile(uid, fallback, {
    currentUser: state.user,
    currentProfile: state.profile,
    usersByUid: state.usersByUid
  });
}

function getFriendsList() {
  const map = new Map();
  state.friends.forEach((f) => {
    if (f.uid && f.uid !== state.user?.uid) map.set(f.uid, f);
  });
  state.posts.forEach((p) => {
    if (p.uid && p.uid !== state.user?.uid && !map.has(p.uid)) {
      const author = resolveAuthor(p.uid, p);
      map.set(p.uid, {
        uid: p.uid,
        displayName: author.displayName,
        username: author.username,
        photoURL: author.photoURL
      });
    }
  });
  return [...map.values()];
}

function renderProfileSummary() {
  const user = state.user;
  const profile = state.profile || {};
  const name = profile.displayName || user?.displayName || "Guest";
  const username = profile.username || (user?.email ? user.email.split("@")[0] : "guest");
  const photo = profile.photoURL !== undefined ? profile.photoURL : user?.photoURL || "";
  const ownPosts = state.posts.filter((p) => p.uid === user?.uid);
  const friends = getFriendsList();

  setAvatar($("#topAvatar"), name, photo);
  setAvatar($("#sidebarAvatar"), name, photo);
  setAvatar($("#noteOwnAvatar"), name, photo);

  $("#sidebarUserName").textContent = user ? name : "Guest";
  $("#sidebarUserHandle").textContent = user ? `@${username}` : "Not signed in";
  $("#authButtonLabel").textContent = user ? "Sign out" : "Sign in";

  setAvatar($("#profileHeroAvatar"), name, photo);
  $("#profileAvatarBadge").hidden = !user;
  $("#profileHeroUsername").textContent = user ? `@${username}` : "@guest";
  $("#profileHeroName").textContent = user ? name : "Not signed in";
  $("#profileHeroBio").textContent = user
    ? profile.bio || ""
    : "Sign in to create posts, upload a profile photo, and save moments.";
  $("#profileHeroBio").hidden = !$("#profileHeroBio").textContent;
  $("#profilePostCount").textContent = String(ownPosts.length);
  $("#profilePostLabel").textContent = ownPosts.length === 1 ? "post" : "posts";
  $("#profileFriendsCount").textContent = String(friends.length);
  $("#profileFriendsLabel").textContent = friends.length === 1 ? "friend" : "friends";
  $("#profileSavedCount").textContent = String(state.saved.size);
  $("#profileEditBtn").hidden = !user;
  $("#profileSignInBtn").hidden = !!user;
  $("#profileAuthBtn").hidden = !user;
}

// ---------- Stories ----------
function renderStories() {
  const panel = $("#storiesPanel");
  const row = $("#storiesRow");
  if (!panel || !row) return;
  panel.hidden = state.view !== "home";
  if (state.view !== "home") return;

  const myName = state.profile?.displayName || state.user?.displayName || "Y";
  const myPhoto =
    state.profile && state.profile.photoURL !== undefined
      ? state.profile.photoURL
      : state.user?.photoURL || "";
  const ownStories = state.stories.filter((s) => s.uid === state.user?.uid);

  const ownButton = `
    <button class="story-item" type="button" id="storyAddBtn" aria-label="${ownStories.length ? "View or add to your story" : "Add story"}">
      <span class="story-ring ${ownStories.length ? "" : "add-own"}">
        <span class="story-ring-inner">
          ${myPhoto ? `<img src="${escapeHtml(myPhoto)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(myName))}
        </span>
        <span class="story-add-badge" aria-hidden="true"><i class="fa-solid fa-plus"></i></span>
      </span>
      <span class="story-label">Your story</span>
    </button>
  `;

  const byAuthor = new Map();
  state.stories.forEach((story) => {
    if (story.uid === state.user?.uid) return;
    if (!byAuthor.has(story.uid)) byAuthor.set(story.uid, []);
    byAuthor.get(story.uid).push(story);
  });

  const friendButtons = [...byAuthor.entries()]
    .map(([uid, items]) => {
      const latest = items[0];
      const author = resolveAuthor(uid, latest);
      const allSeen = items.every((s) => s.seen);
      const thumb = author.photoURL || latest.imageURL || "";
      return `
        <button class="story-item" type="button" data-open-story-uid="${escapeHtml(uid)}" aria-label="View ${escapeHtml(author.displayName)}'s story">
          <span class="story-ring ${allSeen ? "seen" : ""}">
            <span class="story-ring-inner">${thumb ? `<img src="${escapeHtml(thumb)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(author.displayName))}</span>
          </span>
          <span class="story-label">${escapeHtml(author.username || author.displayName)}</span>
        </button>
      `;
    })
    .join("");

  row.innerHTML = ownButton + friendButtons;
}

function openStoryViewer(items, startIndex = 0) {
  if (!items || items.length === 0) return;
  state.storyViewer.items = items;
  state.storyViewer.index = Math.max(0, Math.min(startIndex, items.length - 1));
  renderStorySlide();
  openModal("storyModal");
}

function renderStorySlide() {
  const { items, index } = state.storyViewer;
  const story = items[index];
  if (!story) {
    closeModal("storyModal");
    return;
  }
  story.seen = true;
  saveUserExtras();
  renderStories();

  const author = resolveAuthor(story.uid, story);

  $("#storyProgressBars").innerHTML = items
    .map(
      (_item, idx) =>
        `<div class="story-progress-track ${idx < index ? "done" : idx === index ? "active" : ""}"><div class="story-progress-fill"></div></div>`
    )
    .join("");

  setAvatar($("#storyViewerAvatar"), author.displayName, author.photoURL);
  $("#storyViewerName").textContent = author.displayName;
  $("#storyViewerTime").textContent = formatTime(story.createdAt);
  $("#storyViewerImg").src = story.imageURL;
  $("#storyViewerCaption").textContent = story.caption || "";
  $("#storyViewerCaption").hidden = !story.caption;
  $("#storyPrevBtn").hidden = index === 0;
  $("#storyNextBtn").hidden = index === items.length - 1;

  clearTimeout(state.storyViewer.timer);
  state.storyViewer.timer = setTimeout(() => {
    if (state.storyViewer.index < items.length - 1) {
      state.storyViewer.index += 1;
      renderStorySlide();
    } else {
      closeModal("storyModal");
    }
  }, 5000);
}

// ---------- Post Card, Grid & Activity ----------
function createPostCardElement(post) {
  const article = document.createElement("article");
  article.className = "post-card";
  article.dataset.postId = post.id;

  const liked = !!(state.user && post.likes?.includes(state.user.uid));
  const saved = state.saved.has(post.id);
  const isOwner = !!(state.user && post.uid === state.user.uid);
  const hasStory = state.stories.some((s) => s.uid === post.uid);
  const comments = Array.isArray(post.comments) ? post.comments : [];
  const expanded = state.expandedComments.has(post.id);
  const visibleComments = expanded ? comments : comments.slice(0, 2);
  const likesCount = Number(post.likeCount ?? post.likes?.length ?? 0);
  const author = resolveAuthor(post.uid, post);
  const authorName = author.displayName;
  const authorUsername = author.username;
  const authorPhoto = author.photoURL;

  article.innerHTML = `
    <div class="post-header">
      <button class="post-avatar-btn ${hasStory ? "has-story" : ""}" type="button" data-avatar-uid="${escapeHtml(post.uid)}" aria-label="View ${escapeHtml(authorName)}">
        <span class="post-user-avatar">
          ${authorPhoto ? `<img src="${escapeHtml(authorPhoto)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(authorName))}
        </span>
      </button>
      <div class="post-user-info">
        <div class="post-user-top">
          <strong>${escapeHtml(authorName)}</strong>
        </div>
        <div class="post-meta-line">@${escapeHtml(authorUsername)} · ${escapeHtml(formatTime(post.createdAt))}</div>
      </div>
      <div class="post-menu-wrap">
        <button class="post-menu-btn" type="button" data-action="menu" data-id="${escapeHtml(post.id)}" aria-label="Post options for ${escapeHtml(authorName)}">
          <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
        </button>
        <div class="post-dropdown" ${state.openMenuPostId === post.id ? "" : "hidden"}>
          <button type="button" data-action="open-lightbox" data-id="${escapeHtml(post.id)}"><i class="fa-regular fa-eye" aria-hidden="true"></i> View post</button>
          <button type="button" data-action="share" data-id="${escapeHtml(post.id)}"><i class="fa-regular fa-paper-plane" aria-hidden="true"></i> Copy link</button>
          ${isOwner ? `<button type="button" data-action="edit" data-id="${escapeHtml(post.id)}"><i class="fa-regular fa-pen-to-square" aria-hidden="true"></i> Edit caption</button>` : ""}
          ${isOwner ? `<button type="button" class="danger" data-action="delete" data-id="${escapeHtml(post.id)}"><i class="fa-regular fa-trash-can" aria-hidden="true"></i> Delete post</button>` : ""}
        </div>
      </div>
    </div>

    <div class="post-media-wrap" data-media-post="${escapeHtml(post.id)}">
      <img class="post-image ${filterClassName(post.filter)}" src="${escapeHtml(post.imageURL)}" alt="${escapeHtml(post.caption || `Photo by ${authorName}`)}" loading="lazy" referrerpolicy="no-referrer">
      <span class="heart-burst" aria-hidden="true"><i class="fa-solid fa-heart"></i></span>
    </div>

    <div class="post-actions">
      <button class="action-button ${liked ? "liked" : ""}" type="button" data-action="like" data-id="${escapeHtml(post.id)}" aria-label="${liked ? "Unlike" : "Like"} post" title="Like">
        <i class="${liked ? "fa-solid" : "fa-regular"} fa-heart" aria-hidden="true"></i>
      </button>
      <button class="action-button" type="button" data-action="focus-comment" data-id="${escapeHtml(post.id)}" aria-label="Comment on post" title="Comment">
        <i class="fa-regular fa-comment" aria-hidden="true"></i>
      </button>
      <button class="action-button" type="button" data-action="share" data-id="${escapeHtml(post.id)}" aria-label="Share post" title="Share">
        <i class="fa-regular fa-paper-plane" aria-hidden="true"></i>
      </button>
      <button class="action-button action-spacer ${saved ? "saved" : ""}" type="button" data-action="save" data-id="${escapeHtml(post.id)}" aria-label="${saved ? "Unsave" : "Save"} post" title="Save">
        <i class="${saved ? "fa-solid" : "fa-regular"} fa-bookmark" aria-hidden="true"></i>
      </button>
    </div>

    <div class="post-likes">${likesCount.toLocaleString()} ${likesCount === 1 ? "like" : "likes"}</div>
    ${post.caption ? `<div class="post-caption"><strong>${escapeHtml(authorName)}</strong><span class="caption-text">${escapeHtml(post.caption)}</span></div>` : ""}

    ${comments.length > 2 && !expanded ? `<button class="comment-toggle-btn" type="button" data-action="expand-comments" data-id="${escapeHtml(post.id)}">View all ${comments.length} comments</button>` : ""}
    ${visibleComments.length ? `<div class="comment-list">${visibleComments.map((c) => {
      const cAuthor = resolveAuthor(c.uid, c);
      return `<div class="comment-item"><strong>${escapeHtml(cAuthor.displayName)}</strong><span>${escapeHtml(c.text || "")}</span></div>`;
    }).join("")}</div>` : ""}

    <form class="comment-area" data-comment-form="${escapeHtml(post.id)}">
      <input name="comment" type="text" maxlength="500" placeholder="${state.user ? "Add a comment…" : "Sign in to comment"}" aria-label="Add a comment">
      <button type="submit">Post</button>
    </form>
  `;

  return article;
}

function renderGridTiles(posts, emptyTitle, emptyDesc) {
  const grid = $("#photoGrid");
  const empty = $("#emptyState");
  grid.className = "photo-grid";
  if (!posts.length) {
    grid.hidden = true;
    grid.innerHTML = "";
    $("#emptyTitle").textContent = emptyTitle;
    $("#emptyDescription").textContent = emptyDesc;
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  grid.hidden = false;
  grid.innerHTML = posts
    .map((post) => {
      const likes = Number(post.likeCount ?? post.likes?.length ?? 0);
      const commentCount = Array.isArray(post.comments) ? post.comments.length : Number(post.commentCount || 0);
      const author = resolveAuthor(post.uid, post);
      return `
        <button class="grid-tile" type="button" data-action="open-lightbox" data-id="${escapeHtml(post.id)}" aria-label="Open photo by ${escapeHtml(author.displayName)}">
          <img class="${filterClassName(post.filter)}" src="${escapeHtml(post.imageURL)}" alt="${escapeHtml(post.caption || "Photo")}" loading="lazy" referrerpolicy="no-referrer">
          <div class="grid-tile-overlay">
            <span><i class="fa-solid fa-heart" aria-hidden="true"></i> ${likes}</span>
            <span><i class="fa-solid fa-comment" aria-hidden="true"></i> ${commentCount}</span>
          </div>
        </button>
      `;
    })
    .join("");
}

function renderActivityView() {
  const container = $("#activityView");
  if (!container) return;
  const items = [];

  state.posts.forEach((post) => {
    (post.likes || []).forEach((uid) => {
      if (uid === state.user?.uid) return;
      const author = resolveAuthor(uid);
      items.push({
        postId: post.id,
        name: author.displayName,
        photoURL: author.photoURL,
        text: "liked your post",
        time: formatTime(post.createdAt),
        thumb: post.imageURL
      });
    });
    (post.comments || []).forEach((comment) => {
      const author = resolveAuthor(comment.uid, comment);
      items.push({
        postId: post.id,
        name: author.displayName,
        photoURL: author.photoURL,
        text: `commented: "${comment.text}"`,
        time: formatTime(comment.createdAt),
        thumb: post.imageURL
      });
    });
  });

  if (!items.length) {
    container.innerHTML = "";
    $("#emptyTitle").textContent = "No activity yet";
    $("#emptyDescription").textContent = "Likes and comments on posts will appear here.";
    $("#emptyState").hidden = false;
    return;
  }

  $("#emptyState").hidden = true;
  container.innerHTML = items
    .slice(0, 25)
    .map(
      (item) => `
      <button class="activity-row" type="button" data-action="open-lightbox" data-id="${escapeHtml(item.postId)}">
        <span class="avatar avatar-small">${item.photoURL ? `<img src="${escapeHtml(item.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(item.name))}</span>
        <div class="activity-text">
          <strong>${escapeHtml(item.name)}</strong> ${escapeHtml(item.text)}
          <span class="activity-time">${escapeHtml(item.time)}</span>
        </div>
        <img class="activity-thumb" src="${escapeHtml(item.thumb)}" alt="" referrerpolicy="no-referrer">
      </button>
    `
    )
    .join("");
}

function renderMainContent() {
  const term = $("#searchInput").value.trim();
  const view = state.view;

  $("#storiesPanel").hidden = view !== "home";
  $("#viewHeader").hidden = view !== "activity";
  $("#profileHero").hidden = view !== "profile";
  $("#messagesView").hidden = view !== "messages";
  $("#activityView").hidden = view !== "activity";
  $("#feed").hidden = view !== "home";
  $("#photoGrid").hidden = true;
  $("#emptyState").hidden = true;

  if (view === "home") {
    renderStories();
    const feedEl = $("#feed");
    if (state.feedLoading) {
      feedEl.hidden = false;
      feedEl.innerHTML = `<div class="loading-card"><span class="loader"></span><span>Loading posts…</span></div>`;
      return;
    }
    const posts = state.posts.filter((p) => {
      const resolved = { ...p, ...resolveAuthor(p.uid, p) };
      return postMatchesFilter(resolved, { term, view: "home" });
    });
    feedEl.innerHTML = "";
    if (!posts.length) {
      feedEl.hidden = true;
      $("#emptyTitle").textContent = term ? "No matching posts" : "No posts yet";
      $("#emptyDescription").textContent = term
        ? "Try searching a different name or caption."
        : "Share a photo to start your feed.";
      $("#emptyState").hidden = false;
    } else {
      feedEl.hidden = false;
      posts.forEach((post) => feedEl.appendChild(createPostCardElement(post)));
    }
    return;
  }

  if (view === "activity") {
    $("#feedTitle").textContent = "Activity";
    $("#feedSubtitle").textContent = "Recent likes and comments";
    renderActivityView();
    return;
  }

  if (view === "profile") {
    $$(".profile-tab").forEach((tab) => {
      const isActive = tab.dataset.profileTab === state.profileTab;
      tab.classList.toggle("active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
    });
    if (state.profileTab === "posts") {
      const own = state.posts.filter((p) =>
        postMatchesFilter(p, { view: "profile", profileTab: "posts", currentUid: state.user?.uid })
      );
      renderGridTiles(own, "No posts yet", "Posts you share will appear here.");
    } else if (state.profileTab === "saved") {
      const savedPosts = state.posts.filter((p) =>
        postMatchesFilter(p, { view: "profile", profileTab: "saved", savedIds: state.saved })
      );
      renderGridTiles(savedPosts, "No saved posts", "Bookmark posts from the feed to keep them here.");
    } else {
      const friends = getFriendsList();
      const grid = $("#photoGrid");
      if (!friends.length) {
        grid.hidden = true;
        $("#emptyTitle").textContent = "No friends listed yet";
        $("#emptyDescription").textContent = "Friends who join and share posts will appear here.";
        $("#emptyState").hidden = false;
        return;
      }
      $("#emptyState").hidden = true;
      grid.hidden = false;
      grid.className = "activity-view";
      grid.innerHTML = friends
        .map(
          (f) => `
          <div class="activity-row">
            <span class="avatar avatar-medium">${f.photoURL ? `<img src="${escapeHtml(f.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(f.displayName))}</span>
            <div class="activity-text">
              <strong>${escapeHtml(f.displayName)}</strong>
              <div>@${escapeHtml(f.username || "friend")}</div>
            </div>
            <button class="secondary-button compact" type="button" data-quick-dm="${escapeHtml(f.uid)}">Message</button>
          </div>
        `
        )
        .join("");
    }
    return;
  }

  if (view === "messages") {
    renderMessagesView();
  }
}

// ---------- Lightbox ----------
function openLightbox(postId) {
  const post = state.posts.find((p) => p.id === postId);
  if (!post) return;
  state.lightboxPostId = postId;

  const author = resolveAuthor(post.uid, post);
  const authorName = author.displayName;
  const authorUsername = author.username;
  const authorPhoto = author.photoURL;
  const isOwner = !!(state.user && post.uid === state.user.uid);
  const liked = !!(state.user && post.likes?.includes(state.user.uid));
  const saved = state.saved.has(post.id);
  const likesCount = Number(post.likeCount ?? post.likes?.length ?? 0);

  $("#lightboxImage").src = post.imageURL;
  $("#lightboxImage").className = filterClassName(post.filter);
  setAvatar($("#lightboxAvatar"), authorName, authorPhoto);
  $("#lightboxName").textContent = authorName;
  $("#lightboxMeta").textContent = `@${authorUsername} · ${formatTime(post.createdAt)}`;
  $("#lightboxOwnerActions").hidden = !isOwner;
  $("#lightboxCaption").textContent = post.caption || "";
  $("#lightboxCaption").hidden = !post.caption;
  $("#lightboxEditForm").hidden = true;

  $("#lightboxLikeBtn").classList.toggle("liked", liked);
  $("#lightboxLikeBtn").innerHTML = `<i class="${liked ? "fa-solid" : "fa-regular"} fa-heart" aria-hidden="true"></i>`;
  $("#lightboxSaveBtn").classList.toggle("saved", saved);
  $("#lightboxSaveBtn").innerHTML = `<i class="${saved ? "fa-solid" : "fa-regular"} fa-bookmark" aria-hidden="true"></i>`;
  $("#lightboxLikesCount").textContent = `${likesCount.toLocaleString()} ${likesCount === 1 ? "like" : "likes"}`;

  const comments = Array.isArray(post.comments) ? post.comments : [];
  $("#lightboxComments").innerHTML = comments.length
    ? comments
        .map((c) => {
          const cAuthor = resolveAuthor(c.uid, c);
          return `<div class="comment-item"><strong>${escapeHtml(cAuthor.displayName)}</strong><span>${escapeHtml(c.text || "")}</span></div>`;
        })
        .join("")
    : `<p style="color:var(--ink-muted);font-size:13px;margin:0">No comments yet.</p>`;

  openModal("lightboxModal");
}

// ---------- Redesigned Messages ----------
function renderMessagesView() {
  $("#ownNoteText").textContent = state.myNote || "Share a quick thought…";
  renderInboxList();
  renderChatThread();
}

function renderInboxList() {
  const list = $("#inboxList");
  if (!list) return;
  const term = state.threadSearch.trim().toLowerCase();
  const visible = state.threads.filter((t) => {
    const partner = resolveAuthor(t.uid, { displayName: t.name, username: t.username, photoURL: t.photoURL });
    if (!term) return true;
    return `${partner.displayName || ""} ${partner.username || ""}`.toLowerCase().includes(term);
  });

  if (!visible.length) {
    list.innerHTML = `<div class="inbox-empty">${term ? "No matching conversations." : "No conversations yet. Tap New message to start chatting."}</div>`;
    return;
  }

  list.innerHTML = visible
    .map((thread) => {
      const partner = resolveAuthor(thread.uid, {
        displayName: thread.name,
        username: thread.username,
        photoURL: thread.photoURL
      });
      const last = thread.messages[thread.messages.length - 1];
      const snippet = last
        ? last.imageURL && !last.text
          ? "Sent a photo"
          : last.text || ""
        : "No messages yet";
      return `
        <button class="inbox-row ${thread.id === state.activeThreadId ? "active" : ""}" type="button" data-thread-id="${escapeHtml(thread.id)}">
          <span class="avatar avatar-medium">${partner.photoURL ? `<img src="${escapeHtml(partner.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(partner.displayName))}</span>
          <div class="inbox-row-body">
            <div class="inbox-row-top">
              <strong>${escapeHtml(partner.displayName)}</strong>
              <time>${escapeHtml(formatTime(thread.lastAt))}</time>
            </div>
            <div class="inbox-row-snippet">${escapeHtml(snippet)}</div>
          </div>
          ${thread.unread > 0 ? `<span class="inbox-unread" aria-label="Unread messages"></span>` : ""}
        </button>
      `;
    })
    .join("");
}

function renderChatThread() {
  const thread = state.threads.find((t) => t.id === state.activeThreadId);
  if (!thread) {
    $("#chatEmptyState").hidden = false;
    $("#chatActiveWrap").hidden = true;
    return;
  }
  $("#chatEmptyState").hidden = true;
  $("#chatActiveWrap").hidden = false;

  if (thread.unread > 0) {
    thread.unread = 0;
    renderUnreadCounts();
    saveUserExtras();
  }

  const partner = resolveAuthor(thread.uid, {
    displayName: thread.name,
    username: thread.username,
    photoURL: thread.photoURL
  });
  setAvatar($("#chatThreadAvatar"), partner.displayName, partner.photoURL);
  $("#chatThreadName").textContent = partner.displayName;
  $("#chatThreadSub").textContent = partner.username ? `@${partner.username}` : "";

  const pinnedMsg = thread.pinnedMessageId
    ? thread.messages.find((m) => m.id === thread.pinnedMessageId)
    : null;
  $("#pinnedBanner").hidden = !pinnedMsg;
  if (pinnedMsg) {
    $("#pinnedBannerText").textContent = pinnedMsg.text || "Pinned photo";
  }

  if (state.replyingTo && state.replyingTo.threadId === thread.id) {
    const replyAuthor = resolveAuthor(state.replyingTo.senderUid, { displayName: state.replyingTo.senderName });
    $("#replyPreviewBar").hidden = false;
    $("#replyPreviewSender").textContent = replyAuthor.displayName;
    $("#replyPreviewText").textContent = state.replyingTo.text || "Photo";
  } else {
    $("#replyPreviewBar").hidden = true;
  }

  const msgContainer = $("#chatMessages");
  if (!thread.messages.length) {
    msgContainer.innerHTML = `<div style="margin:auto;text-align:center;color:var(--ink-muted);font-size:13px">Say hello to ${escapeHtml(partner.displayName)}.</div>`;
    return;
  }

  msgContainer.innerHTML = thread.messages
    .map((msg) => {
      const mine = msg.from === "outgoing";
      const myUid = state.user?.uid || "local-you";
      const replyName = msg.replyTo
        ? resolveAuthor(msg.replyTo.senderUid, { displayName: msg.replyTo.senderName }).displayName
        : "";
      const reactionsHtml = (msg.reactions || []).length
        ? `<div class="msg-reactions">
            ${msg.reactions
              .map(
                (r) =>
                  `<button class="reaction-btn ${r.users.includes(myUid) ? "mine" : ""}" type="button" data-toggle-react="${escapeHtml(r.emoji)}" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(r.emoji)} <span>${r.users.length}</span></button>`
              )
              .join("")}
          </div>`
        : "";
      return `
        <div class="msg-row ${mine ? "outgoing" : "incoming"}" data-msg-id="${escapeHtml(msg.id)}">
          <div class="msg-stack">
            <div class="msg-bubble-wrap">
              <div class="bubble">
                ${msg.replyTo ? `<div class="bubble-reply-quote"><strong>${escapeHtml(replyName)}</strong>: ${escapeHtml(msg.replyTo.text || "Photo")}</div>` : ""}
                ${msg.imageURL ? `<img class="bubble-photo" src="${escapeHtml(msg.imageURL)}" alt="Shared photo" referrerpolicy="no-referrer">` : ""}
                ${msg.text ? `<span>${escapeHtml(msg.text)}</span>` : ""}
              </div>
              <button class="msg-action-trigger" type="button" data-msg-menu="${escapeHtml(msg.id)}" aria-label="Message options">
                <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
              </button>
            </div>
            ${reactionsHtml}
          </div>
        </div>
      `;
    })
    .join("");
  msgContainer.scrollTop = msgContainer.scrollHeight;
}

function startOrOpenThread({ uid, displayName, username, photoURL = "" }) {
  const cleanUser = sanitizeUsername(username || displayName || "friend");
  let thread = state.threads.find(
    (t) => (uid && t.uid === uid) || (cleanUser && t.username === cleanUser)
  );
  if (!thread) {
    thread = {
      id: `thread-${uid || cleanUser || Date.now()}`,
      uid: uid || "",
      name: displayName || cleanUser || "Friend",
      username: cleanUser,
      photoURL,
      unread: 0,
      lastAt: Date.now(),
      pinnedMessageId: null,
      messages: []
    };
    state.threads.unshift(thread);
    saveUserExtras();
  }
  state.activeThreadId = thread.id;
  $("#messageLayout").dataset.mobilePane = "chat";
  setView("messages");
}

// ---------- Auth & Mutations ----------
async function handleAuthSubmit(event) {
  event.preventDefault();
  const button = $("#authSubmit");
  const email = $("#email").value.trim();
  const password = $("#password").value;
  const displayName = $("#displayName").value.trim();
  $("#authError").textContent = "";

  if (state.mode === "firebase" && state.firebase) {
    const { auth, db, mods } = state.firebase;
    setBusy(button, true, state.authMode === "signup" ? "Creating account…" : "Signing in…");
    try {
      if (state.authMode === "signup") {
        const cred = await mods.createUserWithEmailAndPassword(auth, email, password);
        if (displayName) await mods.updateProfile(cred.user, { displayName });
        await mods.setDoc(mods.doc(db, "users", cred.user.uid), {
          uid: cred.user.uid,
          displayName: displayName || "Member",
          username: sanitizeUsername(email.split("@")[0]) || "member",
          email,
          bio: "",
          photoURL: "",
          createdAt: mods.serverTimestamp()
        });
        showToast("Account created.");
      } else {
        await mods.signInWithEmailAndPassword(auth, email, password);
        showToast("Signed in.");
      }
      closeModal("authModal");
      $("#authForm").reset();
    } catch (error) {
      $("#authError").textContent = error.message || "Authentication failed.";
    } finally {
      setBusy(button, false);
    }
    return;
  }

  if (!email || password.length < 6) {
    $("#authError").textContent = "Enter a valid email and a password of at least 6 characters.";
    return;
  }
  const name = state.authMode === "signup" ? displayName || email.split("@")[0] : state.profile?.displayName || email.split("@")[0];
  const username = sanitizeUsername(email.split("@")[0]) || "member";
  state.user = { uid: "local-you", displayName: name, username, email, photoURL: "" };
  state.profile = { uid: "local-you", displayName: name, username, email, bio: "", photoURL: "" };
  saveUserExtras();
  closeModal("authModal");
  $("#authForm").reset();
  showToast("Signed in.");
  renderAll();
}

async function handleSignOut() {
  if (!state.user) {
    openAuth("login");
    return;
  }
  if (state.mode === "firebase" && state.firebase) {
    await state.firebase.mods.signOut(state.firebase.auth);
    showToast("Signed out.");
    return;
  }
  state.user = null;
  state.profile = null;
  saveUserExtras();
  showToast("Signed out.");
  renderAll();
}

async function handlePostSubmit(event) {
  event.preventDefault();
  if (!state.user) {
    openAuth("login");
    return;
  }
  const caption = $("#caption").value.trim();
  const errorEl = $("#postError");
  errorEl.textContent = "";

  const file = state.selectedFileObj;
  const check = validatePostInput({
    hasMedia: !!(file || state.selectedFileDataUrl),
    fileType: file?.type,
    fileSizeBytes: file?.size,
    caption
  });
  if (!check.valid) {
    errorEl.textContent = check.error;
    return;
  }

  const button = $("#publishBtn");
  setBusy(button, true, "Sharing…");
  try {
    if (state.createType === "story") {
      let imageURL;
      if (state.mode === "firebase" && file) {
        const uploaded = await uploadToCloudinary(file);
        imageURL = uploaded.secure_url;
      } else {
        imageURL = await compressImageToDataUrl(file, state.selectedFilter, 900);
      }
      state.stories.unshift({
        id: `story-${Date.now()}`,
        uid: state.user.uid,
        displayName: state.profile?.displayName || state.user.displayName || "You",
        username: state.profile?.username || "user",
        photoURL: state.profile?.photoURL || state.user.photoURL || "",
        imageURL,
        caption,
        createdAt: Date.now(),
        seen: false
      });
      saveUserExtras();
      resetPostModal();
      closeModal("postModal");
      showToast("Added to your story.");
      setView("home");
      return;
    }

    if (state.mode === "firebase" && state.firebase && file) {
      const { db, mods } = state.firebase;
      const uploaded = await uploadToCloudinary(file);
      const postRef = mods.doc(mods.collection(db, "posts"));
      const profile = state.profile || {};
      await mods.setDoc(postRef, {
        uid: state.user.uid,
        displayName: profile.displayName || state.user.displayName || "Member",
        username: profile.username || sanitizeUsername(state.user.email?.split("@")[0] || "member"),
        photoURL: profile.photoURL || state.user.photoURL || "",
        imageURL: uploaded.secure_url,
        cloudinaryPublicId: uploaded.public_id,
        caption,
        likes: [],
        likeCount: 0,
        commentCount: 0,
        createdAt: mods.serverTimestamp()
      });
    } else {
      const imageURL = await compressImageToDataUrl(file, state.selectedFilter, 960);
      state.posts.unshift({
        id: `post-${Date.now()}`,
        uid: state.user.uid,
        displayName: state.profile?.displayName || state.user.displayName || "You",
        username: state.profile?.username || "user",
        photoURL: state.profile?.photoURL || "",
        filter: state.selectedFilter,
        imageURL,
        caption,
        likes: [],
        likeCount: 0,
        comments: [],
        createdAt: Date.now()
      });
      saveUserExtras();
    }

    resetPostModal();
    closeModal("postModal");
    showToast("Post shared.");
    setView("home");
  } catch (err) {
    errorEl.textContent = err.message || "Could not share post.";
  } finally {
    setBusy(button, false);
  }
}

function resetPostModal() {
  $("#postForm").reset();
  $("#imagePreview").hidden = true;
  $("#previewImage").src = "";
  $("#previewImage").className = "";
  state.selectedFileDataUrl = null;
  state.selectedFileObj = null;
  state.selectedFilter = "none";
  $$("[data-filter]").forEach((btn) =>
    btn.classList.toggle("active", btn.dataset.filter === "none")
  );
}

async function toggleLike(postId) {
  if (!state.user) {
    openAuth("login");
    return;
  }
  const post = state.posts.find((p) => p.id === postId);
  if (!post) return;

  if (state.mode === "firebase" && state.firebase) {
    const { db, mods } = state.firebase;
    const postRef = mods.doc(db, "posts", postId);
    const likeRef = mods.doc(db, "posts", postId, "likes", state.user.uid);
    await mods.runTransaction(db, async (tx) => {
      const snap = await tx.get(postRef);
      if (!snap.exists()) return;
      const next = toggleLikeState(snap.data().likes || [], state.user.uid);
      tx.update(postRef, { likes: next.likes, likeCount: next.likeCount });
      if (next.liked) tx.set(likeRef, { uid: state.user.uid, createdAt: mods.serverTimestamp() });
      else tx.delete(likeRef);
    });
    return;
  }

  const next = toggleLikeState(post.likes || [], state.user.uid);
  post.likes = next.likes;
  post.likeCount = next.likeCount;
  saveUserExtras();
  renderMainContent();
  if (state.lightboxPostId === postId && !$("#lightboxModal").hidden) {
    openLightbox(postId);
  }
}

async function toggleSave(postId) {
  if (!state.user) {
    openAuth("login");
    return;
  }
  if (state.mode === "firebase" && state.firebase) {
    const { db, mods } = state.firebase;
    const ref = mods.doc(db, "users", state.user.uid, "savedPosts", postId);
    if (state.saved.has(postId)) {
      await mods.deleteDoc(ref);
      state.saved.delete(postId);
      showToast("Removed from saved.");
    } else {
      await mods.setDoc(ref, { postId, createdAt: mods.serverTimestamp() });
      state.saved.add(postId);
      showToast("Post saved.");
    }
  } else {
    if (state.saved.has(postId)) {
      state.saved.delete(postId);
      showToast("Removed from saved.");
    } else {
      state.saved.add(postId);
      showToast("Post saved.");
    }
    saveUserExtras();
  }
  renderProfileSummary();
  renderMainContent();
  if (state.lightboxPostId === postId && !$("#lightboxModal").hidden) {
    openLightbox(postId);
  }
}

async function addComment(postId, text) {
  if (!state.user) {
    openAuth("login");
    return false;
  }
  const clean = text.trim();
  if (!clean) return false;
  if (clean.length > 500) {
    showToast("Comments can be up to 500 characters.");
    return false;
  }
  const authorName = state.profile?.displayName || state.user.displayName || "Friend";

  if (state.mode === "firebase" && state.firebase) {
    const { db, mods } = state.firebase;
    const commentRef = await mods.addDoc(mods.collection(db, "posts", postId, "comments"), {
      uid: state.user.uid,
      displayName: authorName,
      text: clean,
      createdAt: mods.serverTimestamp()
    });
    const post = state.posts.find((p) => p.id === postId);
    if (post) {
      if (!Array.isArray(post.comments)) post.comments = [];
      post.comments.push({ id: commentRef.id, uid: state.user.uid, displayName: authorName, text: clean, createdAt: Date.now() });
      renderMainContent();
      if (state.lightboxPostId === postId && !$("#lightboxModal").hidden) openLightbox(postId);
    }
    return true;
  }

  const post = state.posts.find((p) => p.id === postId);
  if (!post) return false;
  if (!Array.isArray(post.comments)) post.comments = [];
  post.comments.push({
    id: `c-${Date.now()}`,
    uid: state.user.uid,
    displayName: authorName,
    text: clean,
    createdAt: Date.now()
  });
  saveUserExtras();
  renderMainContent();
  if (state.lightboxPostId === postId && !$("#lightboxModal").hidden) {
    openLightbox(postId);
  }
  return true;
}

async function updatePostCaption(postId, newCaption) {
  const clean = newCaption.trim();
  if (clean.length > 1000) {
    showToast("Caption can be up to 1000 characters.");
    return;
  }
  if (state.mode === "firebase" && state.firebase) {
    const { db, mods } = state.firebase;
    await mods.setDoc(mods.doc(db, "posts", postId), { caption: clean }, { merge: true });
  } else {
    const post = state.posts.find((p) => p.id === postId);
    if (post) post.caption = clean;
    saveUserExtras();
  }
  showToast("Caption updated.");
  renderMainContent();
  if (state.lightboxPostId === postId && !$("#lightboxModal").hidden) {
    openLightbox(postId);
  }
}

function requestDeletePost(postId) {
  openConfirm({
    title: "Delete post?",
    message: "This post will be permanently removed.",
    confirmLabel: "Delete",
    onConfirm: async () => {
      if (state.mode === "firebase" && state.firebase) {
        await state.firebase.mods.deleteDoc(state.firebase.mods.doc(state.firebase.db, "posts", postId));
      } else {
        state.posts = state.posts.filter((p) => p.id !== postId);
        state.saved.delete(postId);
        saveUserExtras();
      }
      if (state.lightboxPostId === postId) closeModal("lightboxModal");
      showToast("Post deleted.");
      renderAll();
    }
  });
}

// ---------- Profile & Profile Picture Editing ----------
function openProfileEditor() {
  if (!state.user) {
    openAuth("login");
    return;
  }
  const p = state.profile || {};
  const currentPhoto = p.photoURL || state.user.photoURL || "";
  state.selectedAvatarFile = null;
  state.selectedAvatarDataUrl = currentPhoto;
  state.avatarRemoved = false;

  setAvatar($("#editAvatarPreview"), p.displayName || state.user.displayName || "Y", currentPhoto);
  $("#removeAvatarBtn").hidden = !currentPhoto;
  $("#editAvatarInput").value = "";
  $("#editDisplayName").value = p.displayName || state.user.displayName || "";
  $("#editUsername").value = p.username || sanitizeUsername(state.user.email?.split("@")[0] || "member");
  $("#editBio").value = p.bio || "";
  $("#profileError").textContent = "";
  openModal("profileModal");
}

async function handleProfileSave(event) {
  event.preventDefault();
  const check = validateProfileInput({
    displayName: $("#editDisplayName").value,
    username: $("#editUsername").value,
    bio: $("#editBio").value
  });
  if (!check.valid) {
    $("#profileError").textContent = check.error;
    return;
  }

  const button = $("#saveProfile");
  setBusy(button, true, "Saving…");
  try {
    let photoURL = state.avatarRemoved ? "" : state.profile?.photoURL || state.user?.photoURL || "";

    if (state.selectedAvatarFile) {
      if (state.mode === "firebase") {
        const uploaded = await uploadToCloudinary(state.selectedAvatarFile);
        photoURL = uploaded.secure_url;
      } else {
        photoURL = await compressImageToDataUrl(state.selectedAvatarFile, "none", 320);
      }
    }

    if (state.mode === "firebase" && state.firebase) {
      const { db, mods } = state.firebase;
      const userRef = mods.doc(db, "users", state.user.uid);
      const existing = await mods.getDoc(userRef);
      const allowedFields = { ...check.data, photoURL };

      if (existing.exists()) {
        await mods.setDoc(userRef, allowedFields, { merge: true });
      } else {
        await mods.setDoc(userRef, {
          uid: state.user.uid,
          ...allowedFields,
          email: state.user.email || "",
          createdAt: mods.serverTimestamp()
        });
      }
      await mods.updateProfile(state.user, {
        displayName: check.data.displayName,
        photoURL
      });
      state.profile = { ...(state.profile || {}), ...allowedFields, uid: state.user.uid };
    } else {
      state.user = { ...state.user, ...check.data, photoURL };
      state.profile = { ...(state.profile || {}), ...check.data, photoURL };
    }

    const uid = state.user?.uid;
    if (uid) {
      state.usersByUid[uid] = { ...(state.usersByUid[uid] || {}), uid, ...check.data, photoURL };
      state.posts.forEach((post) => {
        if (post.uid === uid) {
          post.displayName = check.data.displayName;
          post.username = check.data.username;
          post.photoURL = photoURL;
        }
        if (Array.isArray(post.comments)) {
          post.comments.forEach((c) => {
            if (c.uid === uid) c.displayName = check.data.displayName;
          });
        }
      });
      state.stories.forEach((story) => {
        if (story.uid === uid) {
          story.displayName = check.data.displayName;
          story.username = check.data.username;
          story.photoURL = photoURL;
        }
      });
      state.threads.forEach((thread) => {
        (thread.messages || []).forEach((m) => {
          if (m.senderUid === uid || (m.from === "outgoing" && !m.senderUid)) {
            m.senderUid = uid;
            m.senderName = check.data.displayName;
          }
          if (m.replyTo && m.replyTo.senderUid === uid) {
            m.replyTo.senderName = check.data.displayName;
          }
        });
      });
      saveUserExtras();
    }

    closeModal("profileModal");
    showToast("Profile updated.");
    renderAll();
  } catch (err) {
    $("#profileError").textContent = err.message || "Could not update profile.";
  } finally {
    setBusy(button, false);
  }
}

// ---------- Firebase Bootstrap ----------
function subscribeFirebaseUsers(db, fsMod) {
  if (state.unsubscribeUsers) {
    state.unsubscribeUsers();
    state.unsubscribeUsers = null;
  }
  if (!state.user) {
    state.friends = [];
    state.usersByUid = {};
    return;
  }
  const usersQuery = fsMod.query(fsMod.collection(db, "users"), fsMod.limit(50));
  state.unsubscribeUsers = fsMod.onSnapshot(
    usersQuery,
    (snap) => {
      const nextMap = {};
      const nextFriends = [];
      snap.docs.forEach((d) => {
        const data = { uid: d.id, ...d.data() };
        nextMap[data.uid || d.id] = data;
        if ((data.uid || d.id) !== state.user?.uid) {
          nextFriends.push({ id: d.id, ...data });
        }
      });
      state.usersByUid = nextMap;
      state.friends = nextFriends;
      if (state.user?.uid && nextMap[state.user.uid]) {
        state.profile = { ...(state.profile || {}), ...nextMap[state.user.uid] };
      }
      renderAll();
    },
    () => {
      state.friends = [];
    }
  );
}

async function initFirebaseMode(cfg) {
  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js")
    ]);
    const app = appMod.initializeApp(cfg);
    const auth = authMod.getAuth(app);
    const db = fsMod.getFirestore(app);
    const mods = { ...authMod, ...fsMod };
    state.mode = "firebase";
    state.firebase = { auth, db, mods };
    state.feedLoading = true;
    loadUserExtras();
    renderAll();

    authMod.onAuthStateChanged(auth, async (user) => {
      state.user = user;
      loadUserExtras();
      if (user) {
        try {
          const snap = await fsMod.getDoc(fsMod.doc(db, "users", user.uid));
          state.profile = snap.exists()
            ? snap.data()
            : {
                displayName: user.displayName || "Member",
                username: sanitizeUsername(user.email?.split("@")[0] || "member"),
                photoURL: user.photoURL || "",
                bio: ""
              };
          state.usersByUid[user.uid] = { uid: user.uid, ...state.profile };
          const savedSnap = await fsMod.getDocs(fsMod.collection(db, "users", user.uid, "savedPosts"));
          state.saved = new Set(savedSnap.docs.map((d) => d.id));
        } catch {
          state.profile = {
            displayName: user.displayName || "Member",
            username: sanitizeUsername(user.email?.split("@")[0] || "member"),
            photoURL: user.photoURL || "",
            bio: ""
          };
        }
        subscribeFirebaseUsers(db, fsMod);
      } else {
        if (state.unsubscribeUsers) {
          state.unsubscribeUsers();
          state.unsubscribeUsers = null;
        }
        state.profile = null;
        state.saved = new Set();
        state.friends = [];
        state.usersByUid = {};
      }
      renderAll();
    });

    const postsQuery = fsMod.query(fsMod.collection(db, "posts"), fsMod.orderBy("createdAt", "desc"), fsMod.limit(50));
    state.unsubscribeFeed = fsMod.onSnapshot(postsQuery, async (snap) => {
      const prevComments = new Map(state.posts.map((p) => [p.id, p.comments || []]));
      const nextPosts = snap.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        comments: prevComments.get(d.id) || []
      }));
      state.posts = nextPosts;
      state.feedLoading = false;
      renderAll();

      await Promise.all(
        nextPosts.map(async (post) => {
          try {
            const cSnap = await fsMod.getDocs(
              fsMod.query(fsMod.collection(db, "posts", post.id, "comments"), fsMod.orderBy("createdAt", "asc"), fsMod.limit(20))
            );
            post.comments = cSnap.docs.map((c) => ({ id: c.id, ...c.data() }));
          } catch {
            // Keep cached comments
          }
        })
      );
      renderMainContent();
    });
  } catch (err) {
    console.warn("Firebase failed to initialize:", err);
    state.mode = "local";
    state.feedLoading = false;
    loadUserExtras();
    renderAll();
  }
}

// ---------- Render All ----------
function renderAll() {
  renderUnreadCounts();
  renderProfileSummary();
  renderMainContent();
  if ($("#lightboxModal") && !$("#lightboxModal").hidden && state.lightboxPostId) {
    openLightbox(state.lightboxPostId);
  }
}

// ---------- Event Listeners ----------
function bindEvents() {
  $$("[data-brand-home]").forEach((el) =>
    el.addEventListener("click", (e) => {
      e.preventDefault();
      setView("home");
    })
  );

  $$("button[data-view]").forEach((btn) =>
    btn.addEventListener("click", () => setView(btn.dataset.view))
  );

  $("#activityTopBtn")?.addEventListener("click", () => setView("activity"));
  $("#messagesTopBtn")?.addEventListener("click", () => setView("messages"));
  $("#topAvatar")?.addEventListener("click", () => setView("profile"));
  $("#sidebarAvatar")?.addEventListener("click", () => setView("profile"));

  // Search
  $("#searchInput")?.addEventListener("input", () => {
    const val = $("#searchInput").value.trim();
    $("#searchClear").hidden = !val;
    if (val && state.view !== "home") {
      setView("home");
    } else {
      renderMainContent();
    }
  });

  $("#searchClear")?.addEventListener("click", () => {
    $("#searchInput").value = "";
    $("#searchClear").hidden = true;
    renderMainContent();
  });

  $("#refreshBtn")?.addEventListener("click", () => {
    renderMainContent();
    showToast("Refreshed.");
  });

  // Create Post / Story
  ["#newPostSidebar", "#newPostTop", "#newPostMobile", "#emptyCreate"].forEach((sel) => {
    $(sel)?.addEventListener("click", () => {
      state.createType = "post";
      updateCreateTypeUi();
      openModal("postModal");
    });
  });

  $$("[data-create-type]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.createType = btn.dataset.createType;
      updateCreateTypeUi();
    })
  );

  function updateCreateTypeUi() {
    $$("[data-create-type]").forEach((b) =>
      b.classList.toggle("active", b.dataset.createType === state.createType)
    );
    $("#postModalTitle").textContent = state.createType === "story" ? "Add to story" : "New post";
    $("#publishBtn").textContent = state.createType === "story" ? "Add to story" : "Share";
  }

  $("#postImage")?.addEventListener("change", () => {
    const file = $("#postImage").files[0];
    $("#postError").textContent = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      $("#postError").textContent = "Please choose a JPG, PNG, or WebP image.";
      $("#postImage").value = "";
      return;
    }
    state.selectedFileObj = file;
    state.selectedFileDataUrl = URL.createObjectURL(file);
    $("#previewImage").src = state.selectedFileDataUrl;
    $("#imagePreview").hidden = false;
  });

  $("#removeImage")?.addEventListener("click", () => {
    $("#postImage").value = "";
    state.selectedFileObj = null;
    state.selectedFileDataUrl = null;
    $("#imagePreview").hidden = true;
  });

  $$("[data-filter]").forEach((chip) =>
    chip.addEventListener("click", () => {
      state.selectedFilter = chip.dataset.filter;
      $$("[data-filter]").forEach((c) => c.classList.toggle("active", c === chip));
      $("#previewImage").className = filterClassName(state.selectedFilter);
    })
  );

  $("#postForm")?.addEventListener("submit", handlePostSubmit);

  // Stories
  $("#storiesRow")?.addEventListener("click", (e) => {
    const addBtn = e.target.closest("#storyAddBtn");
    if (addBtn) {
      const own = state.stories.filter((s) => s.uid === state.user?.uid);
      if (own.length) {
        openStoryViewer(own, 0);
      } else {
        state.createType = "story";
        updateCreateTypeUi();
        openModal("postModal");
      }
      return;
    }
    const friendBtn = e.target.closest("[data-open-story-uid]");
    if (friendBtn) {
      const items = state.stories.filter((s) => s.uid === friendBtn.dataset.openStoryUid);
      openStoryViewer(items, 0);
    }
  });

  $("#storyPrevBtn")?.addEventListener("click", () => {
    if (state.storyViewer.index > 0) {
      state.storyViewer.index -= 1;
      renderStorySlide();
    }
  });

  $("#storyNextBtn")?.addEventListener("click", () => {
    if (state.storyViewer.index < state.storyViewer.items.length - 1) {
      state.storyViewer.index += 1;
      renderStorySlide();
    } else {
      closeModal("storyModal");
    }
  });

  $("#storyReplyForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#storyReplyInput");
    const text = input.value.trim();
    if (!text) return;
    const story = state.storyViewer.items[state.storyViewer.index];
    if (!story) return;
    startOrOpenThread({
      uid: story.uid,
      displayName: story.displayName,
      username: story.username,
      photoURL: story.photoURL || ""
    });
    const thread = state.threads.find((t) => t.id === state.activeThreadId);
    if (thread) {
      thread.messages.push({
        id: `m-${Date.now()}`,
        senderUid: state.user?.uid || "local-you",
        senderName: state.profile?.displayName || "You",
        from: "outgoing",
        text: `Replied to story: ${text}`,
        createdAt: Date.now(),
        reactions: []
      });
      thread.lastAt = Date.now();
      saveUserExtras();
    }
    input.value = "";
    closeModal("storyModal");
    showToast(`Reply sent to ${story.displayName}.`);
  });

  // Feed Interactions
  $("#feed")?.addEventListener("click", (e) => {
    const avatarBtn = e.target.closest("[data-avatar-uid]");
    if (avatarBtn) {
      const uid = avatarBtn.dataset.avatarUid;
      const stories = state.stories.filter((s) => s.uid === uid);
      if (stories.length) openStoryViewer(stories, 0);
      else setView("profile");
      return;
    }

    const actionBtn = e.target.closest("[data-action]");
    if (!actionBtn) return;
    const { action, id } = actionBtn.dataset;
    if (action === "menu") {
      state.openMenuPostId = state.openMenuPostId === id ? null : id;
      renderMainContent();
      return;
    }
    state.openMenuPostId = null;
    if (action === "like") toggleLike(id);
    else if (action === "save") toggleSave(id);
    else if (action === "open-lightbox") openLightbox(id);
    else if (action === "edit") {
      openLightbox(id);
      $("#lightboxEditBtn")?.click();
    } else if (action === "delete") requestDeletePost(id);
    else if (action === "expand-comments") {
      state.expandedComments.add(id);
      renderMainContent();
    } else if (action === "focus-comment") {
      const input = $(`[data-comment-form="${CSS.escape(id)}"] input`);
      if (!state.user) {
        openAuth("login");
        return;
      }
      input?.focus();
    } else if (action === "share") {
      const url = `${location.origin}${location.pathname}#post-${id}`;
      navigator.clipboard?.writeText(url).catch(() => {});
      showToast("Link copied.");
    }
  });

  $("#feed")?.addEventListener("dblclick", (e) => {
    const mediaWrap = e.target.closest("[data-media-post]");
    if (!mediaWrap) return;
    const postId = mediaWrap.dataset.mediaPost;
    const post = state.posts.find((p) => p.id === postId);
    if (post && !(state.user && post.likes?.includes(state.user.uid))) {
      toggleLike(postId);
    }
    const burst = mediaWrap.querySelector(".heart-burst");
    if (burst) {
      burst.classList.remove("animate");
      void burst.offsetWidth;
      burst.classList.add("animate");
    }
  });

  $("#feed")?.addEventListener("submit", async (e) => {
    const form = e.target.closest("[data-comment-form]");
    if (!form) return;
    e.preventDefault();
    const input = form.elements.comment;
    if (await addComment(form.dataset.commentForm, input.value)) {
      input.value = "";
    }
  });

  // Grid & Activity
  $("#photoGrid")?.addEventListener("click", (e) => {
    const dmBtn = e.target.closest("[data-quick-dm]");
    if (dmBtn) {
      const friend = getFriendsList().find((f) => f.uid === dmBtn.dataset.quickDm);
      if (friend) startOrOpenThread(friend);
      return;
    }
    const tile = e.target.closest("[data-action='open-lightbox']");
    if (tile) openLightbox(tile.dataset.id);
  });

  $("#activityView")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-action='open-lightbox']");
    if (row) openLightbox(row.dataset.id);
  });

  // Lightbox
  $("#lightboxLikeBtn")?.addEventListener("click", () => {
    if (state.lightboxPostId) toggleLike(state.lightboxPostId);
  });
  $("#lightboxSaveBtn")?.addEventListener("click", () => {
    if (state.lightboxPostId) toggleSave(state.lightboxPostId);
  });
  $("#lightboxFocusComment")?.addEventListener("click", () => $("#lightboxCommentInput")?.focus());
  $("#lightboxShareBtn")?.addEventListener("click", () => {
    navigator.clipboard?.writeText(`${location.origin}/#post-${state.lightboxPostId}`).catch(() => {});
    showToast("Link copied.");
  });
  $("#lightboxDeleteBtn")?.addEventListener("click", () => {
    if (state.lightboxPostId) requestDeletePost(state.lightboxPostId);
  });
  $("#lightboxEditBtn")?.addEventListener("click", () => {
    const post = state.posts.find((p) => p.id === state.lightboxPostId);
    if (!post) return;
    $("#lightboxEditTextarea").value = post.caption || "";
    $("#lightboxCaption").hidden = true;
    $("#lightboxEditForm").hidden = false;
    $("#lightboxEditTextarea").focus();
  });
  $("#lightboxEditCancel")?.addEventListener("click", () => {
    $("#lightboxEditForm").hidden = true;
    $("#lightboxCaption").hidden = false;
  });
  $("#lightboxEditForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.lightboxPostId) return;
    await updatePostCaption(state.lightboxPostId, $("#lightboxEditTextarea").value);
  });
  $("#lightboxCommentForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("#lightboxCommentInput");
    if (state.lightboxPostId && (await addComment(state.lightboxPostId, input.value))) {
      input.value = "";
    }
  });

  // Profile & Profile Photo
  $("#profileEditBtn")?.addEventListener("click", openProfileEditor);
  $("#profileSignInBtn")?.addEventListener("click", () => openAuth("login"));
  $("#profileHeroAvatarBtn")?.addEventListener("click", () => {
    if (state.user) openProfileEditor();
    else openAuth("login");
  });
  $("#profileShareBtn")?.addEventListener("click", () => {
    navigator.clipboard?.writeText(location.href).catch(() => {});
    showToast("Profile link copied.");
  });
  $("#profileAuthBtn")?.addEventListener("click", handleSignOut);
  $("#profileFriendsBtn")?.addEventListener("click", () => {
    state.profileTab = "friends";
    renderMainContent();
  });
  $$(".profile-tab").forEach((tab) =>
    tab.addEventListener("click", () => {
      state.profileTab = tab.dataset.profileTab;
      renderMainContent();
    })
  );

  $("#editAvatarInput")?.addEventListener("change", async () => {
    const file = $("#editAvatarInput").files[0];
    $("#profileError").textContent = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      $("#profileError").textContent = "Choose a JPG, PNG, or WebP image.";
      $("#editAvatarInput").value = "";
      return;
    }
    state.selectedAvatarFile = file;
    state.avatarRemoved = false;
    state.selectedAvatarDataUrl = URL.createObjectURL(file);
    setAvatar($("#editAvatarPreview"), $("#editDisplayName").value || "Y", state.selectedAvatarDataUrl);
    $("#removeAvatarBtn").hidden = false;
  });

  $("#removeAvatarBtn")?.addEventListener("click", () => {
    state.selectedAvatarFile = null;
    state.selectedAvatarDataUrl = "";
    state.avatarRemoved = true;
    $("#editAvatarInput").value = "";
    setAvatar($("#editAvatarPreview"), $("#editDisplayName").value || "Y", "");
    $("#removeAvatarBtn").hidden = true;
  });

  $("#profileForm")?.addEventListener("submit", handleProfileSave);

  // Messages
  $("#threadSearchInput")?.addEventListener("input", () => {
    state.threadSearch = $("#threadSearchInput").value;
    renderInboxList();
  });

  $("#editOwnNoteBtn")?.addEventListener("click", () => {
    $("#noteInput").value = state.myNote || "";
    openModal("noteModal");
  });

  $("#noteForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    state.myNote = $("#noteInput").value.trim();
    saveUserExtras();
    closeModal("noteModal");
    renderMessagesView();
    showToast("Note saved.");
  });

  $("#clearNoteBtn")?.addEventListener("click", () => {
    state.myNote = "";
    saveUserExtras();
    closeModal("noteModal");
    renderMessagesView();
    showToast("Note cleared.");
  });

  ["#newMessageBtn", "#chatEmptyNewBtn"].forEach((sel) => {
    $(sel)?.addEventListener("click", () => {
      const friends = getFriendsList();
      $("#customChatInput").value = "";
      $("#memberPickList").innerHTML = friends.length
        ? friends
            .map(
              (f) => `
              <button class="member-pick-row" type="button" data-pick-friend="${escapeHtml(f.uid)}">
                <span class="avatar avatar-small">${f.photoURL ? `<img src="${escapeHtml(f.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(f.displayName))}</span>
                <div style="min-width:0;flex:1">
                  <strong style="display:block;font-size:13.5px">${escapeHtml(f.displayName)}</strong>
                  <span style="font-size:12px;color:var(--ink-muted)">@${escapeHtml(f.username || "friend")}</span>
                </div>
              </button>
            `
            )
            .join("")
        : `<p style="color:var(--ink-muted);font-size:13px;margin:4px 0">Enter a friend's name or username above to start chatting.</p>`;
      openModal("newMessageModal");
    });
  });

  $("#customChatForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = $("#customChatInput").value.trim();
    if (!raw) return;
    const clean = raw.replace(/^@/, "");
    closeModal("newMessageModal");
    startOrOpenThread({ displayName: clean, username: sanitizeUsername(clean) || "friend" });
  });

  $("#memberPickList")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pick-friend]");
    if (!btn) return;
    const friend = getFriendsList().find((f) => f.uid === btn.dataset.pickFriend);
    if (!friend) return;
    closeModal("newMessageModal");
    startOrOpenThread(friend);
  });

  $("#inboxList")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-thread-id]");
    if (!row) return;
    state.activeThreadId = row.dataset.threadId;
    $("#messageLayout").dataset.mobilePane = "chat";
    renderMessagesView();
  });

  $("#chatBackBtn")?.addEventListener("click", () => {
    $("#messageLayout").dataset.mobilePane = "inbox";
  });

  $("#deleteThreadBtn")?.addEventListener("click", () => {
    if (!state.activeThreadId) return;
    openConfirm({
      title: "Delete conversation?",
      message: "This chat history will be removed from this device.",
      confirmLabel: "Delete",
      onConfirm: () => {
        state.threads = state.threads.filter((t) => t.id !== state.activeThreadId);
        state.activeThreadId = state.threads[0]?.id || null;
        $("#messageLayout").dataset.mobilePane = "inbox";
        saveUserExtras();
        renderUnreadCounts();
        renderMessagesView();
        showToast("Conversation deleted.");
      }
    });
  });

  $("#chatForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#chatInput");
    const text = input.value.trim();
    if (!text) return;
    sendChatMessage({ text });
    input.value = "";
  });

  $("#chatHeartBtn")?.addEventListener("click", () => {
    sendChatMessage({ text: "❤️" });
  });

  $("#chatPhotoInput")?.addEventListener("change", async () => {
    const file = $("#chatPhotoInput").files[0];
    if (!file) return;
    let imageURL;
    if (state.mode === "firebase" && state.user) {
      try {
        const uploaded = await uploadToCloudinary(file);
        imageURL = uploaded.secure_url;
      } catch {
        imageURL = await compressImageToDataUrl(file, "none", 720);
      }
    } else {
      imageURL = await compressImageToDataUrl(file, "none", 720);
    }
    sendChatMessage({ imageURL, text: "" });
    $("#chatPhotoInput").value = "";
  });

  $("#cancelReplyBtn")?.addEventListener("click", () => {
    state.replyingTo = null;
    renderChatThread();
  });

  $("#unpinBannerBtn")?.addEventListener("click", () => {
    const thread = state.threads.find((t) => t.id === state.activeThreadId);
    if (!thread) return;
    thread.pinnedMessageId = null;
    saveUserExtras();
    renderChatThread();
  });

  $("#chatMessages")?.addEventListener("click", (e) => {
    const reactBtn = e.target.closest("[data-toggle-react]");
    if (reactBtn) {
      const thread = state.threads.find((t) => t.id === state.activeThreadId);
      const msg = thread?.messages.find((m) => m.id === reactBtn.dataset.msgId);
      if (!msg) return;
      msg.reactions = toggleReactionOnList(msg.reactions, reactBtn.dataset.toggleReact, state.user?.uid || "local-you");
      saveUserExtras();
      renderChatThread();
      return;
    }

    const menuTrigger = e.target.closest("[data-msg-menu]");
    if (menuTrigger) {
      const rect = menuTrigger.getBoundingClientRect();
      const pop = $("#msgPopover");
      state.popoverTarget = { threadId: state.activeThreadId, msgId: menuTrigger.dataset.msgMenu };
      pop.hidden = false;
      pop.style.top = `${Math.min(window.innerHeight - 230, rect.bottom + 6)}px`;
      pop.style.left = `${Math.max(12, Math.min(window.innerWidth - 232, rect.left - 180))}px`;
    }
  });

  $("#msgPopover")?.addEventListener("click", (e) => {
    const target = state.popoverTarget;
    if (!target) return;
    const thread = state.threads.find((t) => t.id === target.threadId);
    const msg = thread?.messages.find((m) => m.id === target.msgId);
    if (!thread || !msg) return;

    const reactBtn = e.target.closest("[data-react]");
    if (reactBtn) {
      msg.reactions = toggleReactionOnList(msg.reactions, reactBtn.dataset.react, state.user?.uid || "local-you");
      saveUserExtras();
      $("#msgPopover").hidden = true;
      renderChatThread();
      return;
    }

    const actionBtn = e.target.closest("[data-msg-action]");
    if (!actionBtn) return;
    const action = actionBtn.dataset.msgAction;
    $("#msgPopover").hidden = true;
    if (action === "reply") {
      state.replyingTo = {
        threadId: thread.id,
        msgId: msg.id,
        senderUid: msg.senderUid || (msg.from === "outgoing" ? state.user?.uid : thread.uid) || "",
        senderName: msg.senderName || thread.name,
        text: msg.text || "Photo"
      };
      renderChatThread();
      $("#chatInput")?.focus();
    } else if (action === "pin") {
      thread.pinnedMessageId = thread.pinnedMessageId === msg.id ? null : msg.id;
      saveUserExtras();
      renderChatThread();
      showToast(thread.pinnedMessageId ? "Message pinned." : "Message unpinned.");
    } else if (action === "save") {
      if (msg.text) navigator.clipboard?.writeText(msg.text).catch(() => {});
      showToast("Copied.");
    } else if (action === "delete") {
      thread.messages = thread.messages.filter((m) => m.id !== msg.id);
      if (thread.pinnedMessageId === msg.id) thread.pinnedMessageId = null;
      saveUserExtras();
      renderMessagesView();
      showToast("Message deleted.");
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".post-menu-wrap") && state.openMenuPostId) {
      state.openMenuPostId = null;
      renderMainContent();
    }
    if (!e.target.closest("#msgPopover") && !e.target.closest("[data-msg-menu]")) {
      $("#msgPopover").hidden = true;
    }
  });

  $("#signoutBtn")?.addEventListener("click", handleSignOut);
  $$("[data-auth-mode]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.authMode = btn.dataset.authMode;
      updateAuthMode();
      $("#authError").textContent = "";
    })
  );
  $("#authForm")?.addEventListener("submit", handleAuthSubmit);

  $$("[data-close]").forEach((btn) =>
    btn.addEventListener("click", () => closeModal(btn.dataset.close))
  );
  $$(".modal-backdrop").forEach((backdrop) =>
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    })
  );
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      $("#msgPopover").hidden = true;
      $$(".modal-backdrop:not([hidden])").forEach((m) => closeModal(m.id));
    }
  });

  $("#confirmAcceptBtn")?.addEventListener("click", async () => {
    const cb = state.confirmCallback;
    state.confirmCallback = null;
    closeModal("confirmModal");
    if (cb) await cb();
  });
}

function sendChatMessage({ text = "", imageURL = "" }) {
  const thread = state.threads.find((t) => t.id === state.activeThreadId);
  if (!thread) return;
  thread.messages.push({
    id: `m-${Date.now()}`,
    senderUid: state.user?.uid || "local-you",
    senderName: state.profile?.displayName || state.user?.displayName || "You",
    from: "outgoing",
    text,
    imageURL,
    replyTo: state.replyingTo?.threadId === thread.id ? { ...state.replyingTo } : null,
    createdAt: Date.now(),
    reactions: []
  });
  thread.lastAt = Date.now();
  state.replyingTo = null;
  saveUserExtras();
  renderMessagesView();
}

// ---------- Bootstrap ----------
async function bootstrap() {
  bindEvents();
  try {
    const res = await fetch("/api/firebase-config");
    if (res.ok) {
      const cfg = await res.json();
      if (cfg && cfg.configured && cfg.apiKey && cfg.projectId) {
        await initFirebaseMode(cfg);
        return;
      }
    }
  } catch {
    // Fallback below
  }
  state.mode = "local";
  loadUserExtras();
  renderAll();
}

bootstrap();