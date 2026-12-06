import {
  initials,
  sanitizeUsername,
  formatTime,
  validatePostInput,
  validateProfileInput,
  toggleLikeState,
  toggleReactionOnList,
  resolveAuthorProfile,
  postMatchesFilter,
  timestampToMs,
  buildThreadId,
  getPartnerUidFromThread,
  isThreadUnread,
  shouldHideThreadForUser,
  getThreadUnreadCount,
  computeTotalUnreadMessages,
  computeActivityBadgeCount,
  mergeHydratedThreads,
  activeStoriesFilter,
  groupStoriesByAuthor,
  computeShellState,
  formatUnreadBadge,
  buildOwnPostActivity,
  parsePostHash,
  formatSharedPostMessage,
  parseSharedPostMessage,
  formatDurationClock,
  formatFileSize,
  formatCallLogText,
  formatThreadSnippet,
  buildNotesStripItems,
  buildFriendshipId,
  getFriendshipStatus,
  partitionFriendships,
  rankFeedPosts,
  isPartnerTyping,
  getLastOutgoingReadStatus,
  getAspectRatioNumeric,
  computeCropGeometry,
  extractThreadDetails,
  formatClockTime,
  formatChatDayLabel,
  isSameMessageGroup,
  isSingleEmojiMessage,
  linkifyTextSegments,
  computeVoiceWaveformBars,
  mergeRealtimeMessages,
  reconcileThreadsWithCache,
  shouldAutoScrollChat,
  upsertFriendshipRecord
} from "/lib/sayseone-core.js";
import { createCallController } from "/lib/sayseone-rtc.js";
import {
  DEFAULT_LOGO_ID,
  getLogoOptions,
  getLogoOption,
  normalizeLogoId,
  buildBrandLogoSvg,
  buildLogoDataUri
} from "/lib/sayseone-logos.js";

const LOCAL_STATE_KEY = "sayseone.user.v3";
const ALERTS_PREF_KEY = "sayseone.alerts.enabled";
const LOGO_PREF_KEY = "sayseone.logo.v1";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const state = {
  mode: "local", // "local" | "firebase"
  firebase: null,
  user: null,
  profile: null,
  posts: [],
  friends: [],
  friendships: [],
  usersByUid: {},
  stories: [],
  seenStoryIds: new Set(),
  notesByUid: {},
  threads: [],
  messagesByThreadId: {},
  saved: new Set(),
  myNote: "",
  view: "home",
  previousView: "home",
  viewedProfileUid: null,
  profileTab: "posts",
  activeThreadId: null,
  activeMessagesThreadId: null,
  activeDocThreadId: null,
  forceScrollChatToBottom: false,
  threadSearch: "",
  replyingTo: null,
  popoverTarget: null,
  sharePostId: null,
  pendingHashPostId: parsePostHash(window.location.hash),
  createType: "post",
  selectedFilter: "none",
  selectedFileDataUrl: null,
  selectedFileObj: null,
  crop: {
    aspect: "original",
    zoom: 1,
    panX: 0,
    panY: 0,
    naturalWidth: 0,
    naturalHeight: 0,
    frameWidth: 340,
    frameHeight: 260
  },
  selectedAvatarFile: null,
  selectedAvatarDataUrl: null,
  avatarRemoved: false,
  avatarCrop: {
    zoom: 1,
    panX: 0,
    panY: 0,
    naturalWidth: 0,
    naturalHeight: 0,
    frameSize: 220
  },
  chatDetailsOpen: false,
  chatDetailsTab: "media",
  pendingChatAttachment: null,
  voiceNote: {
    recorder: null,
    stream: null,
    chunks: [],
    startedAt: 0,
    timer: null,
    cancelled: false
  },
  activeAudio: {
    audio: null,
    msgId: null,
    timer: null
  },
  lastSeenActivityAt: 0,
  lightboxPostId: null,
  storyViewer: {
    groups: [],
    groupIndex: 0,
    slideIndex: 0,
    timer: null,
    paused: false,
    manualPause: false,
    durationMs: 5000,
    remainingMs: 5000,
    startedAt: 0
  },
  expandedComments: new Set(),
  openMenuPostId: null,
  authMode: "login",
  confirmCallback: null,
  unsubscribeFeed: null,
  unsubscribeUsers: null,
  unsubscribeFriendships: null,
  unsubscribeStories: null,
  unsubscribeConversations: null,
  unsubscribeActiveMessages: null,
  unsubscribeActiveThreadDoc: null,
  unsubscribeNotes: null,
  commentUnsubscribes: new Map(),
  seededCommentPosts: new Set(),
  typingMeta: {
    lastSentAt: 0,
    threadId: null,
    clearTimer: null
  },
  typingRefreshTimer: null,
  alerts: {
    enabled: false,
    seeded: {
      messages: false,
      requests: false,
      likes: false
    },
    seenMsgKeys: new Set(),
    seenRequestIds: new Set(),
    seenActivityKeys: new Set()
  },
  feedLoading: false,
  toastTimer: null,
  pwa: {
    deferredPrompt: null,
    isStandalone: false,
    isIOS: false
  },
  selectedLogoId: DEFAULT_LOGO_ID
};

// ---------- Helpers ----------
function readDocData(snapDoc) {
  if (!snapDoc || typeof snapDoc.data !== "function") return {};
  try {
    return snapDoc.data({ serverTimestamps: "estimate" }) || {};
  } catch {
    return snapDoc.data() || {};
  }
}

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

function resetCropState({ aspect = "original" } = {}) {
  state.crop = {
    aspect,
    zoom: 1,
    panX: 0,
    panY: 0,
    naturalWidth: 0,
    naturalHeight: 0,
    frameWidth: 340,
    frameHeight: 260
  };
  if ($("#cropZoomInput")) $("#cropZoomInput").value = "1";
}

function getCropFrameDimensions(aspectPreset, naturalWidth, naturalHeight) {
  const previewWrap = $("#imagePreview");
  const containerW = Math.max(240, Math.min(420, (previewWrap?.clientWidth || 360) - 2));
  const maxH = 280;
  const ratio = getAspectRatioNumeric(aspectPreset, naturalWidth, naturalHeight);
  let frameWidth = containerW;
  let frameHeight = Math.round(frameWidth / ratio);
  if (frameHeight > maxH) {
    frameHeight = maxH;
    frameWidth = Math.max(140, Math.round(frameHeight * ratio));
  }
  return { frameWidth, frameHeight };
}

function renderCropPreview() {
  const stage = $("#cropStage");
  const img = $("#previewImage");
  if (!stage || !img || !state.crop.naturalWidth || !state.crop.naturalHeight) return;

  const { frameWidth, frameHeight } = getCropFrameDimensions(
    state.crop.aspect,
    state.crop.naturalWidth,
    state.crop.naturalHeight
  );
  state.crop.frameWidth = frameWidth;
  state.crop.frameHeight = frameHeight;

  const geom = computeCropGeometry({
    naturalWidth: state.crop.naturalWidth,
    naturalHeight: state.crop.naturalHeight,
    frameWidth,
    frameHeight,
    zoom: state.crop.zoom,
    panX: state.crop.panX,
    panY: state.crop.panY
  });

  state.crop.panX = geom.panX;
  state.crop.panY = geom.panY;
  state.crop.zoom = geom.zoom;

  stage.style.width = `${frameWidth}px`;
  stage.style.height = `${frameHeight}px`;
  img.style.width = `${geom.drawW}px`;
  img.style.height = `${geom.drawH}px`;
  img.style.left = `${geom.left}px`;
  img.style.top = `${geom.top}px`;
  img.className = filterClassName(state.selectedFilter);

  $$("#aspectStrip [data-aspect]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.aspect === state.crop.aspect);
  });
  if ($("#cropZoomInput")) $("#cropZoomInput").value = String(geom.zoom);
}

function exportCroppedImage(file, { filter = "none", maxSize = 960, applyFilter = true } = {}) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read this image."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        const nw = img.naturalWidth || img.width || 1;
        const nh = img.naturalHeight || img.height || 1;
        const { frameWidth, frameHeight } = getCropFrameDimensions(state.crop.aspect, nw, nh);
        const geom = computeCropGeometry({
          naturalWidth: nw,
          naturalHeight: nh,
          frameWidth,
          frameHeight,
          zoom: state.crop.zoom,
          panX: state.crop.panX,
          panY: state.crop.panY
        });

        const scale = Math.min(1, maxSize / Math.max(geom.sw, geom.sh));
        const outW = Math.max(1, Math.round(geom.sw * scale));
        const outH = Math.max(1, Math.round(geom.sh * scale));

        const canvas = document.createElement("canvas");
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext("2d");
        if (applyFilter) {
          if (filter === "warm") ctx.filter = "sepia(0.22) contrast(1.06) saturate(1.16)";
          else if (filter === "mono") ctx.filter = "grayscale(1) contrast(1.15)";
        }
        ctx.drawImage(img, geom.sx, geom.sy, geom.sw, geom.sh, 0, 0, outW, outH);

        const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error("Could not export cropped image."));
              return;
            }
            const baseName = (file?.name || "photo").replace(/\.[^.]+$/, "");
            const croppedFile = new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
            resolve({ file: croppedFile, dataUrl });
          },
          "image/jpeg",
          0.88
        );
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function uploadToCloudinary(file, resourceType = "image") {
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
  const endpointType = resourceType === "image" ? "image" : "auto";
  const upRes = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/${endpointType}/upload`, {
    method: "POST",
    body: form
  });
  const uploaded = await upRes.json();
  if (!upRes.ok) throw new Error(uploaded.error?.message || "Upload failed.");
  return uploaded;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.onload = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(file);
  });
}

// ---------- Local Storage Persistence (User-created data only, zero mock data) ----------
function storageKeyForUser() {
  if (state.mode === "local") return `${LOCAL_STATE_KEY}.local`;
  const uid = state.user?.uid || "guest";
  return `${LOCAL_STATE_KEY}.${uid}`;
}

function serializeThreadsForCache(threads = []) {
  return (Array.isArray(threads) ? threads : []).slice(0, 60).map((t) => ({
    ...t,
    lastAt: timestampToMs(t.lastAt) || Date.now(),
    lastReadAt: Object.fromEntries(
      Object.entries(t.lastReadAt || {}).map(([k, v]) => [k, timestampToMs(v)])
    ),
    hiddenFor: Object.fromEntries(
      Object.entries(t.hiddenFor || {}).map(([k, v]) => [k, timestampToMs(v)])
    ),
    messages: (Array.isArray(t.messages) ? t.messages : []).slice(-40).map((m) => ({
      ...m,
      createdAt: timestampToMs(m.createdAt) || Date.now()
    }))
  }));
}

function saveUserExtras() {
  try {
    const payload = {
      seenStoryIds: [...state.seenStoryIds].slice(-300),
      myNote: state.myNote,
      lastSeenActivityAt: Number(state.lastSeenActivityAt) || 0,
      activeThreadId: state.activeThreadId || null
    };
    if (state.mode === "firebase" && state.user?.uid) {
      payload.cachedThreads = serializeThreadsForCache(state.threads);
    }
    if (state.mode === "local") {
      payload.threads = state.threads;
      payload.stories = state.stories;
      payload.user = state.user;
      payload.profile = state.profile;
      payload.posts = state.posts;
      payload.savedIds = [...state.saved];
      payload.notesByUid = state.notesByUid;
      payload.friendships = state.friendships;
      payload.usersByUid = state.usersByUid;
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
      state.seenStoryIds = new Set();
      state.lastSeenActivityAt = 0;
      if (state.mode === "local") {
        state.threads = [];
        state.stories = [];
        state.myNote = "";
        state.friendships = [];
        state.activeThreadId = null;
      }
      return;
    }
    const parsed = JSON.parse(raw);
    state.seenStoryIds = new Set(Array.isArray(parsed.seenStoryIds) ? parsed.seenStoryIds : []);
    state.lastSeenActivityAt = Number(parsed.lastSeenActivityAt) || 0;
    if (typeof parsed.activeThreadId === "string" && parsed.activeThreadId) {
      state.activeThreadId = parsed.activeThreadId;
    }
    if (state.mode === "firebase" && Array.isArray(parsed.cachedThreads) && !state.threads.length) {
      const uid = state.user?.uid;
      state.threads = parsed.cachedThreads.filter((t) => !uid || !shouldHideThreadForUser(t, uid));
    }
    if (state.mode === "local") {
      state.threads = Array.isArray(parsed.threads) ? parsed.threads : [];
      state.stories = activeStoriesFilter(Array.isArray(parsed.stories) ? parsed.stories : []);
      state.myNote = typeof parsed.myNote === "string" ? parsed.myNote : "";
      state.user = parsed.user || null;
      state.profile = parsed.profile || null;
      state.posts = Array.isArray(parsed.posts) ? parsed.posts : [];
      state.saved = new Set(Array.isArray(parsed.savedIds) ? parsed.savedIds : []);
      state.notesByUid = parsed.notesByUid && typeof parsed.notesByUid === "object" ? parsed.notesByUid : {};
      state.friendships = Array.isArray(parsed.friendships) ? parsed.friendships : [];
      if (parsed.usersByUid && typeof parsed.usersByUid === "object") state.usersByUid = parsed.usersByUid;
    }
  } catch {
    state.seenStoryIds = new Set();
    state.lastSeenActivityAt = 0;
    if (state.mode === "local") {
      state.threads = [];
      state.stories = [];
      state.myNote = "";
      state.friendships = [];
      state.activeThreadId = null;
    }
  }
}

// ---------- Opt-In Notification Alerts ----------
function loadAlertsPreference() {
  try {
    const stored = localStorage.getItem(ALERTS_PREF_KEY) === "true";
    const granted = "Notification" in window && Notification.permission === "granted";
    state.alerts.enabled = Boolean(stored && granted);
  } catch {
    state.alerts.enabled = false;
  }
}

function saveAlertsPreference() {
  try {
    localStorage.setItem(ALERTS_PREF_KEY, state.alerts.enabled ? "true" : "false");
  } catch {
    // Ignore storage error
  }
}

function syncAlertsUi() {
  const enabled = Boolean(state.alerts.enabled);
  const actBtn = $("#alertsToggleBtn");
  const actLabel = $("#alertsToggleLabel");
  if (actBtn) {
    actBtn.classList.toggle("alerts-enabled", enabled);
    actBtn.setAttribute("aria-pressed", String(enabled));
    const icon = actBtn.querySelector("i");
    if (icon) icon.className = enabled ? "fa-solid fa-bell" : "fa-regular fa-bell";
  }
  if (actLabel) {
    actLabel.textContent = enabled ? "Alerts on" : "Enable alerts";
  }

  const profBtn = $("#alertsProfileBtn");
  if (profBtn) {
    profBtn.hidden = !state.user || isViewingFriendProfile();
    profBtn.classList.toggle("alerts-enabled", enabled);
    profBtn.setAttribute("aria-pressed", String(enabled));
    profBtn.title = enabled ? "Alerts on (tap to mute)" : "Enable notification alerts";
    const icon = profBtn.querySelector("i");
    if (icon) icon.className = enabled ? "fa-solid fa-bell" : "fa-regular fa-bell";
  }
}

// ---------- Brand Logo Options ----------
function loadLogoPreference() {
  try {
    state.selectedLogoId = normalizeLogoId(localStorage.getItem(LOGO_PREF_KEY));
  } catch {
    state.selectedLogoId = DEFAULT_LOGO_ID;
  }
}

function saveLogoPreference() {
  try {
    localStorage.setItem(LOGO_PREF_KEY, state.selectedLogoId);
  } catch {
    // Ignore storage error
  }
}

function applyBrandLogo(logoId = state.selectedLogoId) {
  const id = normalizeLogoId(logoId);
  state.selectedLogoId = id;
  $$(".brand-emblem").forEach((el, idx) => {
    el.innerHTML = buildBrandLogoSvg(id, `emblem-${idx}`);
  });
  const favicon = document.querySelector('link[rel="icon"]');
  if (favicon) {
    favicon.setAttribute("href", buildLogoDataUri(id));
  }
}

function renderLogoModal() {
  const stage = $("#logoPreviewStage");
  const grid = $("#logoOptionsGrid");
  if (!stage || !grid) return;

  const activeOpt = getLogoOption(state.selectedLogoId);
  stage.innerHTML = `
    <div class="logo-preview-lockup">
      <span class="logo-preview-mark" aria-hidden="true">${buildBrandLogoSvg(activeOpt.id, "stage-mark")}</span>
      <div class="logo-preview-meta">
        <span class="logo-preview-wordmark">SaySeone</span>
        <span class="logo-preview-sub">${escapeHtml(activeOpt.name)}${activeOpt.recommended ? " · Recommended" : ""}</span>
      </div>
    </div>
    <span class="logo-preview-tile" title="App icon tile preview" aria-hidden="true">
      ${buildBrandLogoSvg(activeOpt.id, "stage-tile", { maskable: true })}
    </span>
  `;

  grid.innerHTML = getLogoOptions()
    .map((opt) => {
      const active = opt.id === activeOpt.id;
      const statusLabel = active ? "Active" : opt.recommended ? "Recommended" : "Select";
      return `
        <button
          type="button"
          class="logo-option-card ${active ? "active" : ""}"
          role="radio"
          aria-checked="${active ? "true" : "false"}"
          data-logo-option="${escapeHtml(opt.id)}"
        >
          <div class="logo-option-top">
            <span class="logo-option-art" aria-hidden="true">${buildBrandLogoSvg(opt.id, `modal-${opt.id}`)}</span>
            <span class="logo-option-status">${statusLabel}</span>
          </div>
          <div class="logo-option-copy">
            <strong>${escapeHtml(opt.name)}</strong>
            <span>${escapeHtml(opt.tagline)}</span>
          </div>
        </button>
      `;
    })
    .join("");
}

function selectLogoOption(logoId) {
  const opt = getLogoOption(logoId);
  applyBrandLogo(opt.id);
  saveLogoPreference();
  renderLogoModal();
  showToast(`Applied ${opt.name} logo.`);
}

function seedCurrentAlertSnapshots() {
  const currentUid = state.user?.uid;
  if (!currentUid) return;
  state.threads.forEach((t) => {
    const key = `${t.id}:${timestampToMs(t.lastAt)}`;
    if (isThreadUnread(t, currentUid)) state.alerts.seenMsgKeys.add(key);
  });
  const { incomingRequests } = getFriendshipState();
  incomingRequests.forEach((req) => {
    if (req.id) state.alerts.seenRequestIds.add(req.id);
  });
  buildOwnPostActivity(state.posts, currentUid, resolveAuthor).forEach((item) => {
    const key = `${item.type}:${item.postId}:${item.actorUid}:${item.timestampMs}`;
    state.alerts.seenActivityKeys.add(key);
  });
  state.alerts.seeded = { messages: true, requests: true, likes: true };
}

function navigateFromAppUrl(rawUrl = "") {
  const hashIdx = String(rawUrl || "").indexOf("#");
  const hash = hashIdx >= 0 ? String(rawUrl).slice(hashIdx) : String(rawUrl || "");
  if (hash === "#messages") {
    setView("messages");
    return;
  }
  if (hash === "#activity") {
    setView("activity");
    return;
  }
  const postId = parsePostHash(hash);
  if (postId) {
    state.pendingHashPostId = postId;
    setView("home");
    consumePendingHashPost();
  }
}

async function dispatchWebNotification({ key, title, body, url = "/", icon = "/icon.svg" }) {
  if (!state.alerts.enabled) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const options = {
    body: String(body || ""),
    icon: icon || "/icon.svg",
    badge: "/icon.svg",
    tag: key,
    data: { url }
  };
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, options);
        return;
      }
    }
    const notif = new Notification(title, options);
    notif.onclick = () => {
      window.focus();
      navigateFromAppUrl(url);
      notif.close();
    };
  } catch {
    // Ignore browser notification failure
  }
}

async function toggleNotificationAlerts() {
  if (!("Notification" in window)) {
    showToast("Browser notifications are not supported on this device.");
    return;
  }
  if (state.alerts.enabled) {
    state.alerts.enabled = false;
    saveAlertsPreference();
    syncAlertsUi();
    showToast("Notification alerts turned off.");
    return;
  }

  let perm = Notification.permission;
  if (perm === "default") {
    perm = await Notification.requestPermission();
  }
  if (perm === "granted") {
    state.alerts.enabled = true;
    seedCurrentAlertSnapshots();
    saveAlertsPreference();
    syncAlertsUi();
    showToast("Alerts enabled for messages and activity.");
  } else {
    state.alerts.enabled = false;
    saveAlertsPreference();
    syncAlertsUi();
    showToast(
      perm === "denied"
        ? "Notifications are blocked in your browser settings."
        : "Notification permission was not granted."
    );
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
    state.storyViewer.timer = null;
    state.storyViewer.paused = false;
    state.storyViewer.manualPause = false;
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
function isViewingFriendProfile() {
  return Boolean(state.viewedProfileUid && state.viewedProfileUid !== state.user?.uid);
}

function getEffectiveProfileUid() {
  return isViewingFriendProfile() ? state.viewedProfileUid : state.user?.uid || null;
}

function openProfile(targetUid = null) {
  if (state.view !== "profile") {
    state.previousView = state.view;
  }
  if (!targetUid || targetUid === state.user?.uid) {
    state.viewedProfileUid = null;
  } else {
    state.viewedProfileUid = targetUid;
    if (state.profileTab === "saved") {
      state.profileTab = "posts";
    }
  }
  setView("profile");
}

function syncShellState() {
  const layout = $("#messageLayout");
  const mobilePane = layout?.dataset.mobilePane || "inbox";
  const shell = computeShellState({
    view: state.view,
    mobilePane,
    hasActiveThread: Boolean(state.activeThreadId)
  });

  state.view = shell.view;
  document.body.dataset.view = shell.view;
  document.body.dataset.mobileChat = String(shell.isMobileChatActive);
  document.body.dataset.friendProfile = String(shell.view === "profile" && isViewingFriendProfile());

  const topbar = $(".topbar");
  if (topbar) topbar.hidden = !shell.showGlobalTopbar;

  const mobileNav = $(".mobile-nav");
  if (mobileNav) mobileNav.hidden = !shell.showMobileNav;

  $$("button[data-view]").forEach((btn) =>
    btn.classList.toggle("active", btn.dataset.view === shell.view)
  );
}

function setView(nextView, { mobilePane } = {}) {
  if (nextView !== "profile") {
    state.previousView = nextView;
  }
  state.view = nextView;
  if (nextView === "activity" && state.user) {
    state.lastSeenActivityAt = Date.now();
    saveUserExtras();
  }
  const layout = $("#messageLayout");
  if (layout) {
    if (nextView === "messages") {
      layout.dataset.mobilePane = mobilePane || "inbox";
    } else {
      layout.dataset.mobilePane = "inbox";
    }
  }
  syncShellState();
  if (nextView === "messages" && state.mode === "firebase" && state.firebase && state.user && state.activeThreadId) {
    subscribeActiveThreadMessages(state.firebase.db, state.firebase.mods, state.activeThreadId);
  }
  renderAll();
  if (nextView !== "messages") {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function renderUnreadCounts() {
  const currentUid = state.user?.uid || "local-you";
  const unreadTotal = state.user ? computeTotalUnreadMessages(state.threads, currentUid) : 0;
  const label = formatUnreadBadge(unreadTotal);
  const hasUnread = Boolean(label);
  [$("#navUnreadCount"), $("#topUnreadBadge"), $("#mobileUnreadBadge")].forEach((badge) => {
    if (!badge) return;
    badge.textContent = label || "0";
    badge.hidden = !hasUnread;
  });

  const { incomingRequests } = getFriendshipState();
  const activityItems = state.user ? buildOwnPostActivity(state.posts, state.user.uid, resolveAuthor) : [];
  if (state.view === "activity" && state.user) {
    const newestActivityTs = activityItems.reduce((max, item) => Math.max(max, Number(item.timestampMs) || 0), 0);
    if (newestActivityTs > state.lastSeenActivityAt) {
      state.lastSeenActivityAt = newestActivityTs;
      saveUserExtras();
    }
  }
  const actCount = state.user
    ? computeActivityBadgeCount({
        incomingRequests,
        activityItems,
        lastSeenActivityAt: state.lastSeenActivityAt
      })
    : 0;
  const actLabel = formatUnreadBadge(actCount);
  const hasAct = Boolean(actLabel);
  [$("#navActivityCount"), $("#mobileActivityBadge"), $("#topActivityBadge")].forEach((badge) => {
    if (!badge) return;
    badge.textContent = actLabel || "0";
    badge.hidden = !hasAct;
  });
}

function resolveAuthor(uid, fallback = {}) {
  return resolveAuthorProfile(uid, fallback, {
    currentUser: state.user,
    currentProfile: state.profile,
    usersByUid: state.usersByUid
  });
}

function getFriendshipState() {
  return partitionFriendships(state.friendships, state.user?.uid || null);
}

function getAcceptedFriendUids() {
  return getFriendshipState().acceptedUids;
}

function getFriendsList() {
  const map = new Map();
  state.friends.forEach((f) => {
    if (f.uid && f.uid !== state.user?.uid) map.set(f.uid, f);
  });
  Object.values(state.usersByUid || {}).forEach((u) => {
    if (u?.uid && u.uid !== state.user?.uid && !map.has(u.uid)) {
      map.set(u.uid, u);
    }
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
  const accepted = getAcceptedFriendUids();
  return [...map.values()].sort((a, b) => {
    const aFriend = accepted.has(a.uid);
    const bFriend = accepted.has(b.uid);
    if (aFriend !== bFriend) return aFriend ? -1 : 1;
    return String(a.displayName || "").localeCompare(String(b.displayName || ""));
  });
}

function getConnectedFriends() {
  const accepted = getAcceptedFriendUids();
  const directory = new Map(getFriendsList().map((f) => [f.uid, f]));
  return [...accepted].map((uid) => {
    const known = directory.get(uid) || {};
    const resolved = resolveAuthor(uid, known);
    return {
      uid,
      displayName: resolved.displayName,
      username: resolved.username,
      photoURL: resolved.photoURL
    };
  });
}

async function sendFriendRequest(targetUid) {
  if (!state.user) {
    openAuth("login");
    showToast("Sign in first to add friends.");
    return;
  }
  if (!targetUid || targetUid === state.user.uid) return;
  const rel = getFriendshipStatus(state.friendships, state.user.uid, targetUid);
  if (rel.status === "accepted" || rel.status === "pending_sent") return;
  if (rel.status === "pending_received") {
    await acceptFriendRequest(targetUid);
    return;
  }

  const pairId = buildFriendshipId(state.user.uid, targetUid);
  if (!pairId) return;
  const users = [state.user.uid, targetUid].sort();

  if (state.mode === "firebase" && state.firebase) {
    try {
      const { db, mods } = state.firebase;
      const friendRef = mods.doc(db, "friendships", pairId);
      const existingSnap = await mods.getDoc(friendRef);

      if (existingSnap.exists()) {
        const existingRecord = { id: pairId, ...readDocData(existingSnap) };
        state.friendships = upsertFriendshipRecord(state.friendships, existingRecord);
        renderAll();
        if (existingRecord.status === "accepted") {
          showToast("You are already friends.");
          return;
        }
        if (existingRecord.status === "pending" && existingRecord.recipientUid === state.user.uid) {
          await acceptFriendRequest(targetUid);
          return;
        }
        showToast("Friend request already sent.");
        return;
      }

      await mods.setDoc(friendRef, {
        users,
        requesterUid: state.user.uid,
        recipientUid: targetUid,
        status: "pending",
        createdAt: mods.serverTimestamp(),
        updatedAt: mods.serverTimestamp()
      });

      const now = Date.now();
      state.friendships = upsertFriendshipRecord(state.friendships, {
        id: pairId,
        users,
        requesterUid: state.user.uid,
        recipientUid: targetUid,
        status: "pending",
        createdAt: now,
        updatedAt: now
      });
      renderAll();
      showToast("Friend request sent.");
    } catch (err) {
      console.warn("Send friend request failed:", err?.code, err?.message || err);
      showToast(
        err?.code === "permission-denied"
          ? "Permission denied by Firestore rules. Please publish the latest firestore.rules in Firebase Console."
          : err?.message || "Could not send friend request."
      );
    }
    return;
  }

  const now = Date.now();
  state.friendships = upsertFriendshipRecord(state.friendships, {
    id: pairId,
    users,
    requesterUid: state.user.uid,
    recipientUid: targetUid,
    status: "pending",
    createdAt: now,
    updatedAt: now
  });
  saveUserExtras();
  renderAll();
  showToast("Friend request sent.");
}

async function acceptFriendRequest(targetUid) {
  if (!state.user || !targetUid) return;
  const pairId = buildFriendshipId(state.user.uid, targetUid);
  if (!pairId) return;

  if (state.mode === "firebase" && state.firebase) {
    const { db, mods } = state.firebase;
    const friendRef = mods.doc(db, "friendships", pairId);
    try {
      await mods.updateDoc(friendRef, {
        status: "accepted",
        updatedAt: mods.serverTimestamp()
      });
      const existing = state.friendships.find((f) => f.id === pairId);
      if (existing) {
        state.friendships = upsertFriendshipRecord(state.friendships, {
          ...existing,
          status: "accepted",
          updatedAt: Date.now()
        });
        renderAll();
      }
      showToast("Friend request accepted.");
    } catch (err) {
      try {
        const snap = await mods.getDoc(friendRef);
        if (snap.exists()) {
          const data = { id: pairId, ...readDocData(snap) };
          state.friendships = upsertFriendshipRecord(state.friendships, data);
          renderAll();
          if (data.status === "accepted") {
            showToast("Friend request accepted.");
            return;
          }
        }
      } catch {
        // Fall through to error toast
      }
      console.warn("Accept friend request failed:", err?.code, err?.message || err);
      showToast(
        err?.code === "permission-denied"
          ? "Permission denied by Firestore rules. Please publish the latest firestore.rules in Firebase Console."
          : err?.message || "Could not accept request."
      );
    }
    return;
  }

  const doc = state.friendships.find(
    (f) => f.id === pairId || (Array.isArray(f.users) && f.users.includes(state.user.uid) && f.users.includes(targetUid))
  );
  if (doc) {
    doc.status = "accepted";
    doc.updatedAt = Date.now();
    saveUserExtras();
    renderAll();
    showToast("Friend request accepted.");
  }
}

async function removeFriendshipRecord(targetUid) {
  if (!state.user || !targetUid) return;
  const pairId = buildFriendshipId(state.user.uid, targetUid);
  if (!pairId) return;

  if (state.mode === "firebase" && state.firebase) {
    try {
      const { db, mods } = state.firebase;
      await mods.deleteDoc(mods.doc(db, "friendships", pairId));
    } catch (err) {
      showToast(err?.message || "Could not update friend connection.");
      return;
    }
  } else {
    state.friendships = state.friendships.filter(
      (f) => f.id !== pairId && !(Array.isArray(f.users) && f.users.includes(state.user.uid) && f.users.includes(targetUid))
    );
    saveUserExtras();
  }
  renderAll();
}

function declineOrRemoveFriend(targetUid, { confirmRemove = false, label = "this friend" } = {}) {
  if (!state.user || !targetUid) return;
  if (confirmRemove) {
    openConfirm({
      title: `Remove ${label}?`,
      message: "You can send a friend request again anytime.",
      confirmLabel: "Remove",
      onConfirm: async () => {
        await removeFriendshipRecord(targetUid);
        showToast("Removed from friends.");
      }
    });
    return;
  }
  removeFriendshipRecord(targetUid).then(() => showToast("Request updated."));
}

function syncPwaInstallButtons() {
  const hide = state.pwa.isStandalone;
  const sidebarBtn = $("#installAppSidebarBtn");
  const profileBtn = $("#installAppProfileBtn");
  if (sidebarBtn) sidebarBtn.hidden = hide;
  if (profileBtn) profileBtn.hidden = hide || isViewingFriendProfile();
}

function renderProfileSummary() {
  const user = state.user;
  const profile = state.profile || {};
  const selfName = profile.displayName || user?.displayName || "Guest";
  const selfUsername = profile.username || (user?.email ? user.email.split("@")[0] : "guest");
  const selfPhoto = profile.photoURL !== undefined ? profile.photoURL : user?.photoURL || "";
  const { acceptedUids } = getFriendshipState();
  const connectedCount = acceptedUids.size;

  // Keep global shell avatars synced to signed-in user (desktop sidebar nav + mobile bottom nav + topbar)
  setAvatar($("#topAvatar"), selfName, user ? selfPhoto : "");
  setAvatar($("#sidebarNavAvatar"), selfName, user ? selfPhoto : "");
  setAvatar($("#mobileNavAvatar"), selfName, user ? selfPhoto : "");
  if ($("#sidebarProfileLabel")) {
    $("#sidebarProfileLabel").textContent = "Profile";
  }
  if ($("#sidebarProfileNavBtn")) {
    $("#sidebarProfileNavBtn").setAttribute(
      "aria-label",
      user ? `Profile (${selfName})` : "Profile (Guest)"
    );
  }
  $("#authButtonLabel").textContent = user ? "Sign out" : "Sign in";

  const viewingFriend = isViewingFriendProfile();
  const targetUid = getEffectiveProfileUid();
  const savedTabBtn = $(`.profile-tab[data-profile-tab="saved"]`);
  const friendBtn = $("#profileFriendBtn");
  const declineBtn = $("#profileDeclineFriendBtn");

  if (viewingFriend && targetUid) {
    const friendPosts = state.posts.filter((p) => p.uid === targetUid);
    const friendFallback =
      friendPosts[0] ||
      state.stories.find((s) => s.uid === targetUid) ||
      state.friends.find((f) => f.uid === targetUid) ||
      {};
    const friendAuthor = resolveAuthor(targetUid, friendFallback);
    const friendBio = state.usersByUid?.[targetUid]?.bio || "";
    const targetAcceptedCount = partitionFriendships(state.friendships, targetUid).acceptedUids.size;

    setAvatar($("#profileHeroAvatar"), friendAuthor.displayName, friendAuthor.photoURL);
    $("#profileAvatarBadge").hidden = true;
    $("#profileHeroAvatarBtn").setAttribute("aria-label", `View ${friendAuthor.displayName}`);
    $("#profileBackBtn").hidden = false;
    $("#profileHeaderDesktopTitle").textContent = `@${friendAuthor.username}`;
    $("#profileHeaderUsername").textContent = `@${friendAuthor.username}`;
    $("#profileHeaderCreateBtn").hidden = true;
    if ($("#profileHeaderLogoBtn")) $("#profileHeaderLogoBtn").hidden = true;
    $("#profileHeaderEditBtn").hidden = true;
    $("#profileHeaderAuthBtn").hidden = true;

    $("#profileHeroUsername").textContent = `@${friendAuthor.username}`;
    $("#profileHeroName").textContent = friendAuthor.displayName;
    $("#profileHeroBio").textContent = friendBio;
    $("#profileHeroBio").hidden = !friendBio;

    $("#profilePostCount").textContent = String(friendPosts.length);
    $("#profilePostLabel").textContent = friendPosts.length === 1 ? "post" : "posts";
    $("#profileFriendsCount").textContent = String(targetAcceptedCount);
    $("#profileFriendsLabel").textContent = targetAcceptedCount === 1 ? "friend" : "friends";
    $("#profileSavedBtn").hidden = true;
    if (savedTabBtn) savedTabBtn.hidden = true;

    if (friendBtn && declineBtn) {
      const rel = getFriendshipStatus(state.friendships, user?.uid, targetUid);
      friendBtn.hidden = false;
      friendBtn.dataset.friendUid = targetUid;
      friendBtn.dataset.friendStatus = rel.status;
      friendBtn.dataset.friendName = friendAuthor.displayName;
      declineBtn.dataset.friendUid = targetUid;

      if (rel.status === "accepted") {
        friendBtn.textContent = "Friends";
        friendBtn.className = "secondary-button compact";
        declineBtn.hidden = true;
      } else if (rel.status === "pending_sent") {
        friendBtn.textContent = "Requested";
        friendBtn.className = "secondary-button compact";
        declineBtn.hidden = true;
      } else if (rel.status === "pending_received") {
        friendBtn.textContent = "Accept";
        friendBtn.className = "primary-button compact";
        declineBtn.hidden = false;
      } else {
        friendBtn.textContent = "Add friend";
        friendBtn.className = "primary-button compact";
        declineBtn.hidden = true;
      }
    }

    $("#profileMessageBtn").hidden = false;
    $("#profileEditBtn").hidden = true;
    $("#profileSignInBtn").hidden = true;
    if ($("#profileLogoBtn")) $("#profileLogoBtn").hidden = true;
    $("#profileAuthBtn").hidden = true;
  } else {
    const ownPosts = state.posts.filter((p) => p.uid === user?.uid);
    setAvatar($("#profileHeroAvatar"), selfName, selfPhoto);
    $("#profileAvatarBadge").hidden = !user;
    $("#profileHeroAvatarBtn").setAttribute("aria-label", user ? "Change profile photo" : "Sign in");
    $("#profileBackBtn").hidden = true;
    $("#profileHeaderDesktopTitle").textContent = "Profile";
    $("#profileHeaderUsername").textContent = user ? `@${selfUsername}` : "@guest";
    $("#profileHeaderCreateBtn").hidden = false;
    if ($("#profileHeaderLogoBtn")) $("#profileHeaderLogoBtn").hidden = false;
    $("#profileHeaderEditBtn").hidden = !user;
    $("#profileHeaderAuthBtn").hidden = !user;

    $("#profileHeroUsername").textContent = user ? `@${selfUsername}` : "@guest";
    $("#profileHeroName").textContent = user ? selfName : "Not signed in";
    $("#profileHeroBio").textContent = user
      ? profile.bio || ""
      : "Sign in to create posts, upload a profile photo, and save moments.";
    $("#profileHeroBio").hidden = !$("#profileHeroBio").textContent;
    $("#profilePostCount").textContent = String(ownPosts.length);
    $("#profilePostLabel").textContent = ownPosts.length === 1 ? "post" : "posts";
    $("#profileFriendsCount").textContent = String(connectedCount);
    $("#profileFriendsLabel").textContent = connectedCount === 1 ? "friend" : "friends";
    $("#profileSavedBtn").hidden = false;
    $("#profileSavedCount").textContent = String(state.saved.size);
    if (savedTabBtn) savedTabBtn.hidden = false;

    if (friendBtn) friendBtn.hidden = true;
    if (declineBtn) declineBtn.hidden = true;
    $("#profileMessageBtn").hidden = true;
    $("#profileEditBtn").hidden = !user;
    $("#profileSignInBtn").hidden = !!user;
    if ($("#profileLogoBtn")) $("#profileLogoBtn").hidden = false;
    $("#profileAuthBtn").hidden = !user;
  }

  syncAlertsUi();
  syncPwaInstallButtons();
}

// ---------- Stories ----------
function getActiveStories() {
  return activeStoriesFilter(state.stories);
}

function getOwnStories() {
  if (!state.user?.uid) return [];
  return getActiveStories()
    .filter((s) => s.uid === state.user.uid)
    .sort((a, b) => timestampToMs(a.createdAt) - timestampToMs(b.createdAt));
}

function getFriendStoryGroups() {
  return groupStoriesByAuthor(state.stories, state.user?.uid || null, state.seenStoryIds, {
    includeOwn: false
  });
}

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
  const ownStories = getOwnStories();
  const ownAllSeen = ownStories.length > 0 && ownStories.every((s) => s.seen || state.seenStoryIds.has(s.id));

  const ownButton = `
    <div class="story-item-wrap">
      <button class="story-item" type="button" id="storyAddBtn" aria-label="${ownStories.length ? "View your story" : "Add story"}">
        <span class="story-ring ${ownStories.length ? (ownAllSeen ? "seen" : "") : "add-own"}">
          <span class="story-ring-inner">
            ${myPhoto ? `<img src="${escapeHtml(myPhoto)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(myName))}
          </span>
        </span>
        <span class="story-label">Your story</span>
      </button>
      <button class="story-add-badge" type="button" id="storyQuickAddBtn" aria-label="Add photo to your story" title="Add to story">
        <i class="fa-solid fa-plus" aria-hidden="true"></i>
      </button>
    </div>
  `;

  const friendGroups = getFriendStoryGroups();
  const friendButtons = friendGroups
    .map((group) => {
      const latest = group.stories[group.stories.length - 1];
      const author = resolveAuthor(group.uid, latest);
      const thumb = author.photoURL || latest.imageURL || "";
      return `
        <button class="story-item" type="button" data-open-story-uid="${escapeHtml(group.uid)}" aria-label="View ${escapeHtml(author.displayName)}'s story">
          <span class="story-ring ${group.allSeen ? "seen" : ""}">
            <span class="story-ring-inner">${thumb ? `<img src="${escapeHtml(thumb)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(author.displayName))}</span>
          </span>
          <span class="story-label">${escapeHtml(author.username || author.displayName)}</span>
        </button>
      `;
    })
    .join("");

  row.innerHTML = ownButton + friendButtons;
}

function getCurrentStoryRef() {
  const sv = state.storyViewer;
  const group = sv.groups[sv.groupIndex];
  const story = group?.stories?.[sv.slideIndex];
  return { group, story };
}

function openStoryViewer(groups, startGroupIndex = 0, startSlideIndex = 0) {
  if (!Array.isArray(groups) || groups.length === 0) return;
  const sv = state.storyViewer;
  sv.groups = groups;
  sv.groupIndex = Math.max(0, Math.min(startGroupIndex, groups.length - 1));
  const group = sv.groups[sv.groupIndex];
  sv.slideIndex = Math.max(0, Math.min(startSlideIndex, (group?.stories?.length || 1) - 1));
  sv.paused = false;
  sv.manualPause = false;
  sv.remainingMs = sv.durationMs;
  renderStorySlide();
  openModal("storyModal");
}

function scheduleStoryAdvance(ms) {
  const sv = state.storyViewer;
  clearTimeout(sv.timer);
  if (sv.paused) return;
  sv.startedAt = Date.now();
  sv.remainingMs = Math.max(50, ms);
  sv.timer = setTimeout(() => {
    nextStorySlide();
  }, sv.remainingMs);
}

function pauseStory({ manual = false } = {}) {
  const sv = state.storyViewer;
  if ($("#storyModal")?.hidden) return;
  if (manual) sv.manualPause = true;
  if (sv.paused) return;
  clearTimeout(sv.timer);
  sv.timer = null;
  if (sv.startedAt) {
    sv.remainingMs = Math.max(50, sv.remainingMs - (Date.now() - sv.startedAt));
  }
  sv.paused = true;
  updateStoryPauseUi();
}

function resumeStory({ force = false } = {}) {
  const sv = state.storyViewer;
  if ($("#storyModal")?.hidden) return;
  if (sv.manualPause && !force) return;
  sv.manualPause = false;
  if (!sv.paused) return;
  sv.paused = false;
  updateStoryPauseUi();
  scheduleStoryAdvance(sv.remainingMs);
}

function toggleStoryPause() {
  if (state.storyViewer.paused) resumeStory({ force: true });
  else pauseStory({ manual: true });
}

function updateStoryPauseUi() {
  const paused = state.storyViewer.paused;
  $("#storyViewer")?.classList.toggle("paused", paused);
  $("#storyPausedTag").hidden = !paused;
  const btn = $("#storyPauseBtn");
  if (btn) {
    btn.setAttribute("aria-label", paused ? "Resume story" : "Pause story");
    btn.innerHTML = `<i class="fa-solid ${paused ? "fa-play" : "fa-pause"}" aria-hidden="true"></i>`;
  }
}

function prevStorySlide() {
  const sv = state.storyViewer;
  if (sv.slideIndex > 0) {
    sv.slideIndex -= 1;
  } else if (sv.groupIndex > 0) {
    sv.groupIndex -= 1;
    sv.slideIndex = Math.max(0, sv.groups[sv.groupIndex].stories.length - 1);
  } else {
    sv.slideIndex = 0;
  }
  sv.paused = false;
  sv.manualPause = false;
  renderStorySlide();
}

function nextStorySlide() {
  const sv = state.storyViewer;
  const group = sv.groups[sv.groupIndex];
  if (!group) {
    closeModal("storyModal");
    return;
  }
  if (sv.slideIndex < group.stories.length - 1) {
    sv.slideIndex += 1;
  } else if (sv.groupIndex < sv.groups.length - 1) {
    sv.groupIndex += 1;
    sv.slideIndex = 0;
  } else {
    closeModal("storyModal");
    return;
  }
  sv.paused = false;
  sv.manualPause = false;
  renderStorySlide();
}

function renderStorySlide() {
  const sv = state.storyViewer;
  const { group, story } = getCurrentStoryRef();
  if (!group || !story) {
    closeModal("storyModal");
    return;
  }

  story.seen = true;
  if (story.id) state.seenStoryIds.add(story.id);
  saveUserExtras();
  renderStories();

  const author = resolveAuthor(story.uid, story);
  const isOwner = !!(state.user && story.uid === state.user.uid);

  const viewerEl = $("#storyViewer");
  if (viewerEl) {
    viewerEl.style.setProperty("--story-duration", `${sv.durationMs}ms`);
  }

  $("#storyProgressBars").innerHTML = group.stories
    .map(
      (_item, idx) =>
        `<div class="story-progress-track ${idx < sv.slideIndex ? "done" : idx === sv.slideIndex ? "active" : ""}"><div class="story-progress-fill"></div></div>`
    )
    .join("");

  setAvatar($("#storyViewerAvatar"), author.displayName, author.photoURL);
  $("#storyViewerName").textContent = author.displayName;
  $("#storyViewerTime").textContent = `@${author.username} · ${formatTime(story.createdAt)}`;

  const img = $("#storyViewerImg");
  img.src = story.imageURL;
  img.className = filterClassName(story.filter);

  $("#storyViewerCaption").textContent = story.caption || "";
  $("#storyViewerCaption").hidden = !story.caption;

  $("#storyPrevBtn").hidden = sv.groupIndex === 0 && sv.slideIndex === 0;
  const isVeryLast = sv.groupIndex === sv.groups.length - 1 && sv.slideIndex === group.stories.length - 1;
  $("#storyNextBtn").hidden = isVeryLast && group.stories.length === 1 && sv.groups.length === 1;

  $("#storyDeleteBtn").hidden = !isOwner;
  $("#storyReplyPanel").hidden = isOwner;
  $("#storyOwnerBar").hidden = !isOwner;
  if (isOwner) {
    $("#storyOwnerInfo").textContent = `Slide ${sv.slideIndex + 1} of ${group.stories.length} · Active 24h`;
  }

  sv.remainingMs = sv.durationMs;
  updateStoryPauseUi();
  if (!sv.paused) {
    scheduleStoryAdvance(sv.durationMs);
  }
}

function requestDeleteStory(story) {
  if (!story) return;
  pauseStory({ manual: true });
  openConfirm({
    title: "Delete story?",
    message: "This story photo will be permanently removed.",
    confirmLabel: "Delete",
    onConfirm: async () => {
      try {
        if (state.mode === "firebase" && state.firebase) {
          await state.firebase.mods.deleteDoc(state.firebase.mods.doc(state.firebase.db, "stories", story.id));
        } else {
          state.stories = state.stories.filter((s) => s.id !== story.id);
          saveUserExtras();
        }
        const sv = state.storyViewer;
        const group = sv.groups[sv.groupIndex];
        if (group) {
          group.stories = group.stories.filter((s) => s.id !== story.id);
          if (group.stories.length === 0) {
            sv.groups.splice(sv.groupIndex, 1);
            sv.slideIndex = 0;
          } else if (sv.slideIndex >= group.stories.length) {
            sv.slideIndex = group.stories.length - 1;
          }
        }
        renderStories();
        showToast("Story deleted.");
        if (!sv.groups.length) {
          closeModal("storyModal");
        } else {
          sv.paused = false;
          sv.manualPause = false;
          renderStorySlide();
        }
      } catch (err) {
        showToast(err?.message || "Could not delete story.");
      }
    }
  });
}

function renderCommentItemHtml(postId, c) {
  const cAuthor = resolveAuthor(c.uid, c);
  const canDelete = Boolean(state.user && c.uid === state.user.uid && c.id);
  const authorHtml = c.uid
    ? `<button class="comment-author-btn" type="button" data-profile-uid="${escapeHtml(c.uid)}">${escapeHtml(cAuthor.displayName)}</button>`
    : `<strong>${escapeHtml(cAuthor.displayName)}</strong>`;
  return `
    <div class="comment-item">
      <div class="comment-item-body">${authorHtml}<span>${escapeHtml(c.text || "")}</span></div>
      ${
        canDelete
          ? `<button class="comment-delete-btn" type="button" data-action="delete-comment" data-post-id="${escapeHtml(postId)}" data-comment-id="${escapeHtml(c.id)}" aria-label="Delete comment" title="Delete comment"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`
          : ""
      }
    </div>
  `;
}

// ---------- Post Card, Grid & Activity ----------
function createPostCardElement(post) {
  const article = document.createElement("article");
  article.className = "post-card";
  article.dataset.postId = post.id;

  const liked = !!(state.user && post.likes?.includes(state.user.uid));
  const saved = state.saved.has(post.id);
  const isOwner = !!(state.user && post.uid === state.user.uid);
  const hasStory = getActiveStories().some((s) => s.uid === post.uid);
  const comments = Array.isArray(post.comments) ? post.comments : [];
  const expanded = state.expandedComments.has(post.id);
  const visibleComments = expanded ? comments : comments.slice(0, 2);
  const likesCount = Number(post.likeCount ?? post.likes?.length ?? 0);
  const author = resolveAuthor(post.uid, post);
  const authorName = author.displayName;
  const authorUsername = author.username;
  const authorPhoto = author.photoURL;
  const isConnectedFriend = Boolean(state.user && post.uid !== state.user.uid && getAcceptedFriendUids().has(post.uid));

  article.innerHTML = `
    <div class="post-header">
      <button class="post-avatar-btn ${hasStory ? "has-story" : ""}" type="button" data-avatar-uid="${escapeHtml(post.uid)}" aria-label="View ${escapeHtml(authorName)}">
        <span class="post-user-avatar">
          ${authorPhoto ? `<img src="${escapeHtml(authorPhoto)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(authorName))}
        </span>
      </button>
      <div class="post-user-info">
        <div class="post-user-top">
          <button class="author-link-btn" type="button" data-profile-uid="${escapeHtml(post.uid)}" aria-label="Open ${escapeHtml(authorName)}'s profile">
            <strong>${escapeHtml(authorName)}</strong>
          </button>
        </div>
        <div class="post-meta-line">@${escapeHtml(authorUsername)} · ${escapeHtml(formatTime(post.createdAt))}${isConnectedFriend ? `<span class="post-friend-tag"> · Friend</span>` : ""}</div>
      </div>
      <div class="post-menu-wrap">
        <button class="post-menu-btn" type="button" data-action="menu" data-id="${escapeHtml(post.id)}" aria-label="Post options for ${escapeHtml(authorName)}">
          <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
        </button>
        <div class="post-dropdown" ${state.openMenuPostId === post.id ? "" : "hidden"}>
          <button type="button" data-action="open-lightbox" data-id="${escapeHtml(post.id)}"><i class="fa-regular fa-eye" aria-hidden="true"></i> View post</button>
          ${!isOwner && post.uid ? `<button type="button" data-action="dm-author" data-id="${escapeHtml(post.id)}"><i class="fa-regular fa-paper-plane" aria-hidden="true"></i> Message ${escapeHtml(authorName)}</button>` : ""}
          <button type="button" data-action="copy-link" data-id="${escapeHtml(post.id)}"><i class="fa-regular fa-copy" aria-hidden="true"></i> Copy link</button>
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
    ${visibleComments.length ? `<div class="comment-list">${visibleComments.map((c) => renderCommentItemHtml(post.id, c)).join("")}</div>` : ""}

    <form class="comment-area" data-comment-form="${escapeHtml(post.id)}">
      <input name="comment" type="text" maxlength="500" placeholder="${state.user ? "Add a comment…" : "Sign in to comment"}" aria-label="Add a comment">
      <button type="submit">Post</button>
    </form>
  `;

  return article;
}

function renderGridTiles(posts, emptyTitle, emptyDesc, { showCreate = true } = {}) {
  const grid = $("#photoGrid");
  const empty = $("#emptyState");
  grid.className = "photo-grid";
  if (!posts.length) {
    grid.hidden = true;
    grid.innerHTML = "";
    $("#emptyTitle").textContent = emptyTitle;
    $("#emptyDescription").textContent = emptyDesc;
    $("#emptyCreate").hidden = !showCreate;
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

  if (!state.user) {
    container.innerHTML = "";
    $("#emptyTitle").textContent = "Sign in to view activity";
    $("#emptyDescription").textContent = "Friend requests, likes, and comments on your posts will appear here.";
    $("#emptyCreate").hidden = true;
    $("#emptyState").hidden = false;
    return;
  }

  const { incomingRequests } = getFriendshipState();
  const items = buildOwnPostActivity(state.posts, state.user.uid, resolveAuthor);

  if (!incomingRequests.length && !items.length) {
    container.innerHTML = "";
    $("#emptyTitle").textContent = "No activity yet";
    $("#emptyDescription").textContent = "Friend requests and likes or comments on your posts will appear here.";
    $("#emptyCreate").hidden = true;
    $("#emptyState").hidden = false;
    return;
  }

  $("#emptyState").hidden = true;
  const requestsHtml = incomingRequests.length
    ? `
      <div class="section-heading-row"><span>Friend requests</span><span>${incomingRequests.length}</span></div>
      ${incomingRequests
        .map((req) => {
          const sender = resolveAuthor(req.otherUid, state.usersByUid?.[req.otherUid] || {});
          return `
            <div class="activity-row friend-list-row">
              <button class="friend-profile-link" type="button" data-open-profile="${escapeHtml(req.otherUid)}" aria-label="View ${escapeHtml(sender.displayName)}'s profile">
                <span class="avatar avatar-small">${sender.photoURL ? `<img src="${escapeHtml(sender.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(sender.displayName))}</span>
                <div class="activity-text">
                  <strong>${escapeHtml(sender.displayName)}</strong> sent a friend request
                  <span class="activity-time">@${escapeHtml(sender.username)} · ${escapeHtml(formatTime(req.updatedAt || req.createdAt))}</span>
                </div>
              </button>
              <div class="friend-action-pair">
                <button class="primary-button compact" type="button" data-friend-accept="${escapeHtml(req.otherUid)}">Accept</button>
                <button class="secondary-button compact" type="button" data-friend-decline="${escapeHtml(req.otherUid)}">Decline</button>
              </div>
            </div>
          `;
        })
        .join("")}
    `
    : "";

  const activityHeading =
    incomingRequests.length && items.length
      ? `<div class="section-heading-row"><span>Posts activity</span><span>${items.length}</span></div>`
      : "";

  const itemsHtml = items
    .slice(0, 35)
    .map(
      (item) => `
      <button class="activity-row" type="button" data-action="open-lightbox" data-id="${escapeHtml(item.postId)}">
        <span class="avatar avatar-small">${item.photoURL ? `<img src="${escapeHtml(item.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(item.name))}</span>
        <div class="activity-text">
          <strong>${escapeHtml(item.name)}</strong> ${escapeHtml(item.text)}
          <span class="activity-time">${escapeHtml(formatTime(item.createdAt))}</span>
        </div>
        <img class="activity-thumb" src="${escapeHtml(item.thumb)}" alt="" referrerpolicy="no-referrer">
      </button>
    `
    )
    .join("");

  container.innerHTML = requestsHtml + activityHeading + itemsHtml;
}

function renderMainContent() {
  const term = $("#searchInput").value.trim();
  const view = state.view;

  // Preserve active comment input text inside #feed during real-time background refreshes
  let activeCommentState = null;
  const activeEl = document.activeElement;
  if (view === "home" && activeEl && activeEl.tagName === "INPUT") {
    const form = activeEl.closest("[data-comment-form]");
    if (form) {
      activeCommentState = {
        postId: form.dataset.commentForm,
        value: activeEl.value,
        selStart: activeEl.selectionStart,
        selEnd: activeEl.selectionEnd
      };
    }
  }

  $("#storiesPanel").hidden = view !== "home";
  $("#viewHeader").hidden = view !== "activity";
  $("#profileHeader").hidden = view !== "profile";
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
    const acceptedUids = getAcceptedFriendUids();
    const rankedPosts = rankFeedPosts(state.posts, state.user?.uid, acceptedUids);
    const posts = rankedPosts.filter((p) => {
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
      $("#emptyCreate").hidden = Boolean(term);
      $("#emptyState").hidden = false;
    } else {
      feedEl.hidden = false;
      posts.forEach((post) => feedEl.appendChild(createPostCardElement(post)));
      if (activeCommentState) {
        const restored = $(`[data-comment-form="${CSS.escape(activeCommentState.postId)}"] input`);
        if (restored) {
          restored.value = activeCommentState.value;
          restored.focus({ preventScroll: true });
          if (typeof activeCommentState.selStart === "number") {
            restored.setSelectionRange(activeCommentState.selStart, activeCommentState.selEnd);
          }
        }
      }
    }
    return;
  }

  if (view === "activity") {
    $("#feedTitle").textContent = "Activity";
    $("#feedSubtitle").textContent = "Friend requests, likes, and comments";
    renderActivityView();
    return;
  }

  if (view === "profile") {
    const viewingFriend = isViewingFriendProfile();
    const targetUid = getEffectiveProfileUid();
    if (viewingFriend && state.profileTab === "saved") {
      state.profileTab = "posts";
    }
    $$(".profile-tab").forEach((tab) => {
      const isActive = tab.dataset.profileTab === state.profileTab;
      tab.classList.toggle("active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
    });
    if (state.profileTab === "posts") {
      const targetPosts = state.posts.filter((p) =>
        postMatchesFilter(p, { view: "profile", profileTab: "posts", currentUid: targetUid })
      );
      renderGridTiles(
        targetPosts,
        "No posts yet",
        viewingFriend ? "This friend hasn't shared any photos yet." : "Posts you share will appear here.",
        { showCreate: !viewingFriend }
      );
    } else if (state.profileTab === "saved") {
      const savedPosts = state.posts.filter((p) =>
        postMatchesFilter(p, { view: "profile", profileTab: "saved", savedIds: state.saved })
      );
      renderGridTiles(
        savedPosts,
        "No saved posts",
        "Bookmark posts from the feed to keep them here.",
        { showCreate: false }
      );
    } else {
      const grid = $("#photoGrid");
      const directory = getFriendsList();
      if (viewingFriend) {
        if (!directory.length) {
          grid.hidden = true;
          $("#emptyTitle").textContent = "No friends listed yet";
          $("#emptyDescription").textContent = "Members on SaySeone will appear here.";
          $("#emptyCreate").hidden = true;
          $("#emptyState").hidden = false;
          return;
        }
        $("#emptyState").hidden = true;
        grid.hidden = false;
        grid.className = "activity-view";
        grid.innerHTML = directory
          .filter((f) => f.uid !== targetUid)
          .map((f) => {
            const rel = getFriendshipStatus(state.friendships, state.user?.uid, f.uid);
            const actionHtml =
              rel.status === "accepted"
                ? `<button class="secondary-button compact" type="button" data-quick-dm="${escapeHtml(f.uid)}">Message</button>`
                : rel.status === "pending_sent"
                  ? `<button class="secondary-button compact" type="button" data-friend-cancel="${escapeHtml(f.uid)}">Requested</button>`
                  : `<button class="primary-button compact" type="button" data-friend-add="${escapeHtml(f.uid)}">Add friend</button>`;
            return `
              <div class="activity-row friend-list-row">
                <button class="friend-profile-link" type="button" data-open-profile="${escapeHtml(f.uid)}" aria-label="View ${escapeHtml(f.displayName)}'s profile">
                  <span class="avatar avatar-medium">${f.photoURL ? `<img src="${escapeHtml(f.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(f.displayName))}</span>
                  <div class="activity-text">
                    <strong>${escapeHtml(f.displayName)}</strong>
                    <div>@${escapeHtml(f.username || "friend")}</div>
                  </div>
                </button>
                ${actionHtml}
              </div>
            `;
          })
          .join("");
        return;
      }

      const { acceptedUids, incomingRequests } = getFriendshipState();
      const incomingUidSet = new Set(incomingRequests.map((r) => r.otherUid));
      const connectedFriends = getConnectedFriends();
      const discoverPeople = directory.filter(
        (f) => f.uid && f.uid !== state.user?.uid && !acceptedUids.has(f.uid) && !incomingUidSet.has(f.uid)
      );

      if (!incomingRequests.length && !connectedFriends.length && !discoverPeople.length) {
        grid.hidden = true;
        $("#emptyTitle").textContent = "No friends listed yet";
        $("#emptyDescription").textContent = "People who join SaySeone will appear here so you can connect.";
        $("#emptyCreate").hidden = true;
        $("#emptyState").hidden = false;
        return;
      }

      $("#emptyState").hidden = true;
      grid.hidden = false;
      grid.className = "activity-view";

      const requestsHtml = incomingRequests.length
        ? `
          <div class="section-heading-row"><span>Requests</span><span>${incomingRequests.length}</span></div>
          ${incomingRequests
            .map((req) => {
              const sender = resolveAuthor(req.otherUid, state.usersByUid?.[req.otherUid] || {});
              return `
                <div class="activity-row friend-list-row">
                  <button class="friend-profile-link" type="button" data-open-profile="${escapeHtml(req.otherUid)}" aria-label="View ${escapeHtml(sender.displayName)}'s profile">
                    <span class="avatar avatar-medium">${sender.photoURL ? `<img src="${escapeHtml(sender.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(sender.displayName))}</span>
                    <div class="activity-text">
                      <strong>${escapeHtml(sender.displayName)}</strong>
                      <div>@${escapeHtml(sender.username || "friend")}</div>
                    </div>
                  </button>
                  <div class="friend-action-pair">
                    <button class="primary-button compact" type="button" data-friend-accept="${escapeHtml(req.otherUid)}">Accept</button>
                    <button class="secondary-button compact" type="button" data-friend-decline="${escapeHtml(req.otherUid)}">Decline</button>
                  </div>
                </div>
              `;
            })
            .join("")}
        `
        : "";

      const connectedHtml = connectedFriends.length
        ? `
          <div class="section-heading-row"><span>Friends</span><span>${connectedFriends.length}</span></div>
          ${connectedFriends
            .map(
              (f) => `
              <div class="activity-row friend-list-row">
                <button class="friend-profile-link" type="button" data-open-profile="${escapeHtml(f.uid)}" aria-label="View ${escapeHtml(f.displayName)}'s profile">
                  <span class="avatar avatar-medium">${f.photoURL ? `<img src="${escapeHtml(f.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(f.displayName))}</span>
                  <div class="activity-text">
                    <strong>${escapeHtml(f.displayName)}</strong>
                    <div>@${escapeHtml(f.username || "friend")}</div>
                  </div>
                </button>
                <div class="friend-action-pair">
                  <button class="secondary-button compact" type="button" data-quick-dm="${escapeHtml(f.uid)}">Message</button>
                  <button class="ghost-button compact" type="button" data-friend-remove="${escapeHtml(f.uid)}" data-friend-name="${escapeHtml(f.displayName)}">Friends</button>
                </div>
              </div>
            `
            )
            .join("")}
        `
        : "";

      const peopleHtml = discoverPeople.length
        ? `
          <div class="section-heading-row"><span>People on SaySeone</span><span>${discoverPeople.length}</span></div>
          ${discoverPeople
            .map((f) => {
              const rel = getFriendshipStatus(state.friendships, state.user?.uid, f.uid);
              const friendBtnHtml =
                rel.status === "pending_sent"
                  ? `<button class="secondary-button compact" type="button" data-friend-cancel="${escapeHtml(f.uid)}">Requested</button>`
                  : `<button class="primary-button compact" type="button" data-friend-add="${escapeHtml(f.uid)}">Add friend</button>`;
              return `
                <div class="activity-row friend-list-row">
                  <button class="friend-profile-link" type="button" data-open-profile="${escapeHtml(f.uid)}" aria-label="View ${escapeHtml(f.displayName)}'s profile">
                    <span class="avatar avatar-medium">${f.photoURL ? `<img src="${escapeHtml(f.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(f.displayName))}</span>
                    <div class="activity-text">
                      <strong>${escapeHtml(f.displayName)}</strong>
                      <div>@${escapeHtml(f.username || "friend")}</div>
                    </div>
                  </button>
                  <div class="friend-action-pair">
                    ${friendBtnHtml}
                    <button class="secondary-button compact" type="button" data-quick-dm="${escapeHtml(f.uid)}">Message</button>
                  </div>
                </div>
              `;
            })
            .join("")}
        `
        : "";

      grid.innerHTML = requestsHtml + connectedHtml + peopleHtml;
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
  $("#lightboxName").dataset.lightboxUid = post.uid || "";
  $("#lightboxAvatar").dataset.lightboxUid = post.uid || "";
  $("#lightboxOwnerActions").hidden = !isOwner;
  $("#lightboxCaption").textContent = post.caption || "";
  $("#lightboxCaption").hidden = !post.caption;
  $("#lightboxEditForm").hidden = true;
  $(".lightbox-footer").hidden = false;
  $("#lightboxComments").hidden = false;

  $("#lightboxLikeBtn").classList.toggle("liked", liked);
  $("#lightboxLikeBtn").innerHTML = `<i class="${liked ? "fa-solid" : "fa-regular"} fa-heart" aria-hidden="true"></i>`;
  $("#lightboxSaveBtn").classList.toggle("saved", saved);
  $("#lightboxSaveBtn").innerHTML = `<i class="${saved ? "fa-solid" : "fa-regular"} fa-bookmark" aria-hidden="true"></i>`;
  $("#lightboxLikesCount").textContent = `${likesCount.toLocaleString()} ${likesCount === 1 ? "like" : "likes"}`;

  const comments = Array.isArray(post.comments) ? post.comments : [];
  $("#lightboxComments").innerHTML = comments.length
    ? comments.map((c) => renderCommentItemHtml(post.id, c)).join("")
    : `<p style="color:var(--ink-muted);font-size:13px;margin:0">No comments yet.</p>`;

  openModal("lightboxModal");
}

function openMediaPreviewModal({ imageURL, title = "Shared photo", meta = "", caption = "" }) {
  if (!imageURL) return;
  state.lightboxPostId = null;
  $("#lightboxImage").src = imageURL;
  $("#lightboxImage").className = "";
  setAvatar($("#lightboxAvatar"), title, "");
  $("#lightboxName").textContent = title;
  $("#lightboxMeta").textContent = meta || "Chat media";
  $("#lightboxName").dataset.lightboxUid = "";
  $("#lightboxAvatar").dataset.lightboxUid = "";
  $("#lightboxOwnerActions").hidden = true;
  $("#lightboxCaption").textContent = caption || "";
  $("#lightboxCaption").hidden = !caption;
  $("#lightboxEditForm").hidden = true;
  $("#lightboxComments").innerHTML = "";
  $("#lightboxComments").hidden = true;
  $(".lightbox-footer").hidden = true;
  openModal("lightboxModal");
}

// ---------- Redesigned Messages & Friends Notes Strip ----------
function renderNotesStrip() {
  const strip = $("#notesStrip");
  if (!strip) return;

  const myName = state.profile?.displayName || state.user?.displayName || "You";
  const myPhoto =
    state.profile && state.profile.photoURL !== undefined
      ? state.profile.photoURL
      : state.user?.photoURL || "";
  const myNoteText = state.myNote || "";

  const ownCard = `
    <button class="note-card" id="editOwnNoteBtn" type="button" aria-label="Update your note">
      <span class="note-bubble ${myNoteText ? "" : "empty"}"><span class="note-bubble-text">${escapeHtml(myNoteText || "Note…")}</span></span>
      <span class="note-avatar-wrap">
        <span class="avatar avatar-medium">${myPhoto ? `<img src="${escapeHtml(myPhoto)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(myName))}</span>
        ${!myNoteText ? `<span class="note-plus-badge" aria-hidden="true"><i class="fa-solid fa-plus"></i></span>` : ""}
      </span>
      <span class="note-name">Your note</span>
    </button>
  `;

  const friendNotes = buildNotesStripItems(state.notesByUid, state.user?.uid, state.usersByUid, {
    resolveAuthorFn: resolveAuthor
  });

  const friendCards = friendNotes
    .map(
      (item) => `
      <button class="note-card" type="button" data-note-uid="${escapeHtml(item.uid)}" aria-label="Reply to ${escapeHtml(item.displayName)}'s note">
        <span class="note-bubble"><span class="note-bubble-text">${escapeHtml(item.text)}</span></span>
        <span class="note-avatar-wrap">
          <span class="avatar avatar-medium">${item.photoURL ? `<img src="${escapeHtml(item.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(item.displayName))}</span>
        </span>
        <span class="note-name">${escapeHtml(item.username || item.displayName)}</span>
      </button>
    `
    )
    .join("");

  strip.innerHTML = ownCard + friendCards;
}

function renderMessagesView() {
  renderNotesStrip();
  renderInboxList();
  renderChatThread();
}

function getThreadListItems() {
  const currentUid = state.user?.uid || "local-you";
  return [...state.threads]
    .filter((t) => !shouldHideThreadForUser(t, currentUid))
    .map((t) => {
      const partnerUid = getPartnerUidFromThread(t, currentUid);
      const partner = resolveAuthor(partnerUid, {
        displayName: t.name,
        username: t.username,
        photoURL: t.photoURL
      });
      const unreadCount = getThreadUnreadCount(t, currentUid);
      return {
        thread: t,
        partnerUid,
        partner,
        unread: unreadCount > 0,
        unreadCount,
        muted: Boolean(t.mutedBy?.[currentUid])
      };
    })
    .sort((a, b) => timestampToMs(b.thread.lastAt) - timestampToMs(a.thread.lastAt));
}

function renderInboxList() {
  const list = $("#inboxList");
  if (!list) return;
  const term = state.threadSearch.trim().toLowerCase();
  const visible = getThreadListItems().filter(({ partner }) => {
    if (!term) return true;
    return `${partner.displayName || ""} ${partner.username || ""}`.toLowerCase().includes(term);
  });

  if (!visible.length) {
    list.innerHTML = `<div class="inbox-empty">${term ? "No matching conversations." : "No conversations yet. Tap New message to start chatting."}</div>`;
    return;
  }

  list.innerHTML = visible
    .map(({ thread, partner, unread, unreadCount, muted }) => {
      const msgs = Array.isArray(thread.messages) ? thread.messages : [];
      const last = msgs[msgs.length - 1];
      const snippet = last
        ? formatThreadSnippet(last)
        : formatThreadSnippet({ text: thread.lastMessage || "" }, "No messages yet");
      const unreadClass = unread ? "unread" : "";
      return `
        <button class="inbox-row ${thread.id === state.activeThreadId ? "active" : ""} ${unreadClass}" type="button" data-thread-id="${escapeHtml(thread.id)}">
          <span class="avatar avatar-medium">${partner.photoURL ? `<img src="${escapeHtml(partner.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(partner.displayName))}</span>
          <div class="inbox-row-body">
            <div class="inbox-row-top">
              <strong>${escapeHtml(partner.displayName)}</strong>
              ${muted ? `<i class="fa-solid fa-bell-slash inbox-muted-icon" aria-label="Muted" title="Muted"></i>` : ""}
              <time>${escapeHtml(formatTime(thread.lastAt))}</time>
            </div>
            <div class="inbox-row-snippet">${escapeHtml(snippet)}</div>
          </div>
          ${unread ? `<span class="inbox-unread-count ${muted ? "muted" : ""}" aria-label="${unreadCount} unread messages">${escapeHtml(formatUnreadBadge(unreadCount))}</span>` : ""}
        </button>
      `;
    })
    .join("");
}

async function markThreadAsRead(thread) {
  if (!thread || document.visibilityState === "hidden") return;
  const currentUid = state.user?.uid || "local-you";
  if (!isThreadUnread(thread, currentUid) && !getThreadUnreadCount(thread, currentUid)) return;

  const nextLastRead = Math.max(Date.now(), timestampToMs(thread.lastAt) + 1);
  thread.unread = 0;
  thread.unreadCounts = { ...(thread.unreadCounts || {}), [currentUid]: 0 };
  thread.lastReadAt = { ...(thread.lastReadAt || {}), [currentUid]: nextLastRead };
  renderUnreadCounts();
  renderInboxList();
  saveUserExtras();

  if (state.mode === "firebase" && state.firebase && state.user) {
    if (thread._markingRead) {
      thread._needsMarkReadRetry = true;
      return;
    }
    thread._markingRead = true;
    thread._needsMarkReadRetry = false;
    try {
      const { db, mods } = state.firebase;
      await mods.updateDoc(mods.doc(db, "conversations", thread.id), {
        [`lastReadAt.${currentUid}`]: mods.serverTimestamp(),
        [`unreadCounts.${currentUid}`]: 0
      });
    } catch {
      // Ignore read-receipt failure if offline or rules block
    } finally {
      thread._markingRead = false;
      if (thread._needsMarkReadRetry) {
        thread._needsMarkReadRetry = false;
        const latest = state.threads.find((t) => t.id === thread.id);
        if (latest && isThreadUnread(latest, currentUid)) {
          markThreadAsRead(latest);
        }
      }
    }
  }
}

function signalTyping(thread, isTyping) {
  if (!thread || !state.user) return;
  const myUid = state.user.uid;
  const now = Date.now();

  if (isTyping) {
    clearTimeout(state.typingMeta.clearTimer);
    state.typingMeta.clearTimer = setTimeout(() => {
      const latest = state.threads.find((t) => t.id === thread.id);
      if (latest) signalTyping(latest, false);
    }, 4200);
    if (state.typingMeta.threadId === thread.id && now - state.typingMeta.lastSentAt < 2500) {
      return;
    }
    state.typingMeta.lastSentAt = now;
    state.typingMeta.threadId = thread.id;
  } else {
    clearTimeout(state.typingMeta.clearTimer);
    state.typingMeta.clearTimer = null;
    if (state.typingMeta.threadId === thread.id) {
      state.typingMeta.lastSentAt = 0;
    }
  }

  const val = isTyping ? now : 0;
  thread.typing = { ...(thread.typing || {}), [myUid]: val };

  if (state.mode === "firebase" && state.firebase) {
    const { db, mods } = state.firebase;
    mods
      .updateDoc(mods.doc(db, "conversations", thread.id), {
        [`typing.${myUid}`]: val
      })
      .catch(() => {});
  } else {
    saveUserExtras();
  }
}

function scheduleTypingExpiryRefresh(thread, partnerUid) {
  clearTimeout(state.typingRefreshTimer);
  if (!thread || !partnerUid || state.view !== "messages" || state.activeThreadId !== thread.id) return;
  const typingMs = timestampToMs(thread.typing?.[partnerUid]);
  if (!typingMs) return;
  const remaining = 5100 - (Date.now() - typingMs);
  if (remaining > 0) {
    state.typingRefreshTimer = setTimeout(() => {
      if (state.view === "messages" && state.activeThreadId === thread.id) {
        renderChatThread();
      }
    }, Math.min(5200, remaining));
  }
}

function renderChatDetailsDrawer(thread, partner, partnerUid) {
  const drawer = $("#chatDetailsDrawer");
  const body = $("#chatDetailsBody");
  const toggleBtn = $("#chatDetailsToggleBtn");
  const profileBtn = $("#chatThreadProfileBtn");
  if (!drawer || !body) return;

  const isOpen = Boolean(state.chatDetailsOpen && thread);
  drawer.hidden = !isOpen;
  if (toggleBtn) toggleBtn.classList.toggle("active", isOpen);
  if (profileBtn) profileBtn.setAttribute("aria-expanded", String(isOpen));
  if (!isOpen) return;

  const currentUid = state.user?.uid || "local-you";
  const muted = Boolean(thread.mutedBy?.[currentUid]);
  const partnerBio = state.usersByUid?.[partnerUid]?.bio || "";
  const msgs = Array.isArray(thread.messages) ? thread.messages : [];
  const details = extractThreadDetails(msgs, thread.pinnedMessageId);
  const rel = partnerUid && state.user?.uid
    ? getFriendshipStatus(state.friendships, state.user.uid, partnerUid)
    : { status: "none" };

  let friendLabel = "Add friend";
  let friendDanger = false;
  if (rel.status === "accepted") {
    friendLabel = "Unfriend";
    friendDanger = true;
  } else if (rel.status === "pending_sent") {
    friendLabel = "Cancel friend request";
  } else if (rel.status === "pending_received") {
    friendLabel = "Accept friend request";
  }

  const mediaCount = details.photos.length + details.files.length + details.voiceNotes.length + details.sharedPosts.length;
  const linksCount = details.links.length + (details.pinnedMessage ? 1 : 0);

  const mediaTabHtml = `
    <div>
      <div class="details-section-label">Photos (${details.photos.length})</div>
      ${
        details.photos.length
          ? `<div class="details-media-grid">
              ${details.photos
                .map(
                  (p) => `
                  <button class="details-media-tile" type="button" data-preview-image-url="${escapeHtml(p.url)}" data-preview-caption="${escapeHtml(p.caption)}" aria-label="Open shared photo">
                    <img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.caption || "Shared photo")}" loading="lazy" referrerpolicy="no-referrer">
                  </button>
                `
                )
                .join("")}
            </div>`
          : `<p class="details-empty-note">No shared photos yet.</p>`
      }
    </div>
    <div>
      <div class="details-section-label">Files (${details.files.length})</div>
      ${
        details.files.length
          ? `<div class="details-list">
              ${details.files
                .map(
                  (f) => `
                  <a class="details-list-item" href="${escapeHtml(f.url)}" target="_blank" rel="noopener noreferrer" download="${escapeHtml(f.fileName)}">
                    <span class="bubble-file-icon"><i class="fa-regular fa-file-lines" aria-hidden="true"></i></span>
                    <span class="details-list-meta">
                      <strong>${escapeHtml(f.fileName)}</strong>
                      <span>${escapeHtml(formatFileSize(f.fileSizeBytes))} · ${escapeHtml(formatTime(f.createdAt))}</span>
                    </span>
                    <i class="fa-solid fa-download" aria-hidden="true"></i>
                  </a>
                `
                )
                .join("")}
            </div>`
          : `<p class="details-empty-note">No files shared yet.</p>`
      }
    </div>
    ${
      details.voiceNotes.length
        ? `<div>
            <div class="details-section-label">Voice notes (${details.voiceNotes.length})</div>
            <div class="details-list">
              ${details.voiceNotes
                .map(
                  (v) => `
                  <button class="details-list-item" type="button" data-play-voice="${escapeHtml(v.id)}" data-voice-url="${escapeHtml(v.url)}">
                    <span class="voice-play-btn"><i class="fa-solid ${state.activeAudio.msgId === v.id ? "fa-pause" : "fa-play"}" aria-hidden="true"></i></span>
                    <span class="details-list-meta">
                      <strong>Voice note · ${escapeHtml(formatDurationClock(v.durationSec))}</strong>
                      <span>${escapeHtml(v.senderName || partner.displayName)} · ${escapeHtml(formatTime(v.createdAt))}</span>
                    </span>
                  </button>
                `
                )
                .join("")}
            </div>
          </div>`
        : ""
    }
    ${
      details.sharedPosts.length
        ? `<div>
            <div class="details-section-label">Shared posts (${details.sharedPosts.length})</div>
            <div class="details-list">
              ${details.sharedPosts
                .map(
                  (sp) => `
                  <button class="details-list-item" type="button" data-open-shared-post="${escapeHtml(sp.postId)}">
                    <i class="fa-regular fa-images" aria-hidden="true"></i>
                    <span class="details-list-meta">
                      <strong>@${escapeHtml(sp.authorUsername)}'s post</strong>
                      <span>${escapeHtml(sp.caption || formatTime(sp.createdAt))}</span>
                    </span>
                    <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
                  </button>
                `
                )
                .join("")}
            </div>
          </div>`
        : ""
    }
  `;

  const linksTabHtml = `
    <div>
      <div class="details-section-label">Pinned message</div>
      ${
        details.pinnedMessage
          ? `<div class="details-list-item">
              <i class="fa-solid fa-thumbtack" aria-hidden="true"></i>
              <span class="details-list-meta">
                <strong>${escapeHtml(formatThreadSnippet(details.pinnedMessage, "Pinned message"))}</strong>
                <span>${escapeHtml(formatTime(details.pinnedMessage.createdAt))}</span>
              </span>
              <button class="ghost-button compact" type="button" data-details-action="unpin">Unpin</button>
            </div>`
          : `<p class="details-empty-note">No pinned message. Tap … on any message to pin it.</p>`
      }
    </div>
    <div>
      <div class="details-section-label">Shared links (${details.links.length})</div>
      ${
        details.links.length
          ? `<div class="details-list">
              ${details.links
                .map(
                  (l) => `
                  <a class="details-list-item" href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">
                    <i class="fa-solid fa-link" aria-hidden="true"></i>
                    <span class="details-list-meta">
                      <strong>${escapeHtml(l.url)}</strong>
                      <span>${escapeHtml(formatTime(l.createdAt))}</span>
                    </span>
                    <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
                  </a>
                `
                )
                .join("")}
            </div>`
          : `<p class="details-empty-note">Links shared in this chat will appear here.</p>`
      }
    </div>
  `;

  body.innerHTML = `
    <div class="details-profile-card">
      <span class="avatar avatar-large">${partner.photoURL ? `<img src="${escapeHtml(partner.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(partner.displayName))}</span>
      <strong>${escapeHtml(partner.displayName)}</strong>
      <span class="details-profile-handle">${partner.username ? `@${escapeHtml(partner.username)}` : ""}</span>
      ${partnerBio ? `<p class="details-profile-bio">${escapeHtml(partnerBio)}</p>` : ""}
      <div class="details-quick-grid">
        <button class="details-quick-btn" type="button" data-details-action="call-audio">
          <i class="fa-solid fa-phone" aria-hidden="true"></i>
          <span>Audio</span>
        </button>
        <button class="details-quick-btn" type="button" data-details-action="call-video">
          <i class="fa-solid fa-video" aria-hidden="true"></i>
          <span>Video</span>
        </button>
        <button class="details-quick-btn ${muted ? "active" : ""}" type="button" data-details-action="toggle-mute">
          <i class="fa-solid ${muted ? "fa-bell-slash" : "fa-bell"}" aria-hidden="true"></i>
          <span>${muted ? "Muted" : "Mute"}</span>
        </button>
        <button class="details-quick-btn" type="button" data-details-action="view-profile" ${partnerUid ? "" : "disabled"}>
          <i class="fa-regular fa-user" aria-hidden="true"></i>
          <span>Profile</span>
        </button>
      </div>
    </div>

    <div class="details-tabs" role="tablist" aria-label="Shared chat content">
      <button class="details-tab-btn ${state.chatDetailsTab === "media" ? "active" : ""}" type="button" data-details-tab="media">Media & Files (${mediaCount})</button>
      <button class="details-tab-btn ${state.chatDetailsTab === "links" ? "active" : ""}" type="button" data-details-tab="links">Pinned & Links (${linksCount})</button>
    </div>

    ${state.chatDetailsTab === "media" ? mediaTabHtml : linksTabHtml}

    <div class="details-actions-stack">
      <button class="details-action-row" type="button" data-details-action="toggle-mute">
        <span><i class="fa-solid ${muted ? "fa-bell" : "fa-bell-slash"}" aria-hidden="true"></i> ${muted ? "Unmute alerts" : "Mute alerts"}</span>
        <span>${muted ? "Off" : "On"}</span>
      </button>
      <button class="details-action-row danger" type="button" data-details-action="clear-chat">
        <span><i class="fa-regular fa-trash-can" aria-hidden="true"></i> Clear chat</span>
      </button>
      ${
        partnerUid
          ? `<button class="details-action-row ${friendDanger ? "danger" : ""}" type="button" data-details-action="friend-action">
              <span><i class="fa-solid fa-user-group" aria-hidden="true"></i> ${escapeHtml(friendLabel)}</span>
            </button>`
          : ""
      }
    </div>
  `;
}

function renderPendingAttachmentBar() {
  const bar = $("#chatAttachmentBar");
  const preview = $("#chatAttachmentPreview");
  const caption = $("#chatAttachmentCaption");
  if (!bar || !preview) return;
  const att = state.pendingChatAttachment;
  if (!att) {
    bar.hidden = true;
    preview.innerHTML = "";
    if (caption) caption.value = "";
    return;
  }
  bar.hidden = false;
  if (att.type === "photo" && att.previewUrl) {
    preview.innerHTML = `
      <img src="${escapeHtml(att.previewUrl)}" alt="Photo preview">
      <div class="chat-attachment-file-badge">
        <strong>${escapeHtml(att.fileName || "Photo")}</strong>
        <span>${escapeHtml(formatFileSize(att.fileSizeBytes))}</span>
      </div>
    `;
  } else {
    preview.innerHTML = `
      <div class="chat-attachment-file-badge">
        <i class="fa-regular fa-file-lines" aria-hidden="true"></i>
        <div style="min-width:0">
          <strong>${escapeHtml(att.fileName || "Attachment")}</strong>
          <span>${escapeHtml(formatFileSize(att.fileSizeBytes))}</span>
        </div>
      </div>
    `;
  }
}

function updateVoicePlaybackDom() {
  const activeId = state.activeAudio.msgId;
  $$("[data-play-voice]").forEach((btn) => {
    const playing = btn.dataset.playVoice === activeId;
    btn.setAttribute("aria-label", playing ? "Pause voice note" : "Play voice note");
    const icon = btn.querySelector("i");
    if (icon) icon.className = `fa-solid ${playing ? "fa-pause" : "fa-play"}`;
  });
  if (!activeId) {
    $$(".voice-wave-bar").forEach((bar) => {
      bar.classList.remove("active");
    });
  }
}

function stopActiveVoicePlayback() {
  if (state.activeAudio.audio) {
    try {
      state.activeAudio.audio.pause();
      state.activeAudio.audio.src = "";
    } catch {
      // Ignore audio stop failure
    }
  }
  state.activeAudio = { audio: null, msgId: null, timer: null };
  updateVoicePlaybackDom();
}

function toggleVoicePlayback(msgId, url) {
  if (!msgId || !url) return;
  if (state.activeAudio.msgId === msgId && state.activeAudio.audio) {
    stopActiveVoicePlayback();
    return;
  }
  stopActiveVoicePlayback();
  const audio = new Audio(url);
  state.activeAudio = { audio, msgId, timer: null };
  audio.addEventListener("timeupdate", () => {
    if (state.activeAudio.msgId !== msgId) return;
    const ratio =
      audio.duration && Number.isFinite(audio.duration)
        ? Math.min(1, Math.max(0, audio.currentTime / audio.duration))
        : 0;
    const bars = $$(`[data-voice-row="${CSS.escape(msgId)}"] .voice-wave-bar`);
    const activeCount = Math.ceil(ratio * bars.length);
    bars.forEach((bar, i) => {
      bar.classList.toggle("active", i < activeCount);
    });
  });
  audio.addEventListener("ended", stopActiveVoicePlayback);
  audio.addEventListener("error", () => {
    stopActiveVoicePlayback();
    showToast("Could not play voice note.");
  });
  updateVoicePlaybackDom();
  audio.play().catch(() => {
    stopActiveVoicePlayback();
    showToast("Tap play again to listen.");
  });
}

function formatChatTextHtml(text = "") {
  const segments = linkifyTextSegments(text);
  if (!segments.length) return "";
  return segments
    .map((seg) =>
      seg.type === "url"
        ? `<a class="bubble-link" href="${escapeHtml(seg.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(seg.value)}</a>`
        : escapeHtml(seg.value)
    )
    .join("");
}

function updateChatScrollBottomButton() {
  const container = $("#chatMessages");
  const btn = $("#chatScrollBottomBtn");
  if (!container || !btn) return;
  const distFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
  btn.hidden = distFromBottom < 140;
}

function renderChatThread() {
  const thread = state.threads.find((t) => t.id === state.activeThreadId);
  const msgContainer = $("#chatMessages");
  if (!thread) {
    $("#chatEmptyState").hidden = false;
    $("#chatActiveWrap").hidden = true;
    if ($("#chatDetailsDrawer")) $("#chatDetailsDrawer").hidden = true;
    if ($("#chatScrollBottomBtn")) $("#chatScrollBottomBtn").hidden = true;
    if (msgContainer) {
      delete msgContainer.dataset.renderedThreadId;
      delete msgContainer.dataset.renderSignature;
    }
    return;
  }
  $("#chatEmptyState").hidden = true;
  $("#chatActiveWrap").hidden = false;

  const currentUid = state.user?.uid || "local-you";
  const mobileLayout = $("#messageLayout");
  const isChatVisibleOnMobile = window.innerWidth > 900 || mobileLayout?.dataset.mobilePane === "chat";
  if (state.view === "messages" && isChatVisibleOnMobile && isThreadUnread(thread, currentUid)) {
    markThreadAsRead(thread);
  }

  const partnerUid = getPartnerUidFromThread(thread, currentUid);
  const partner = resolveAuthor(partnerUid, {
    displayName: thread.name,
    username: thread.username,
    photoURL: thread.photoURL
  });
  const partnerTyping = isPartnerTyping(thread, partnerUid);
  if (partnerTyping) {
    scheduleTypingExpiryRefresh(thread, partnerUid);
  }

  const muted = Boolean(thread.mutedBy?.[currentUid]);
  setAvatar($("#chatThreadAvatar"), partner.displayName, partner.photoURL);
  $("#chatThreadName").textContent = partner.displayName;
  const subEl = $("#chatThreadSub");
  if (subEl) {
    subEl.classList.toggle("is-typing", partnerTyping);
    if (partnerTyping) {
      subEl.textContent = "Typing…";
    } else if (partner.username && muted) {
      subEl.textContent = `@${partner.username} · Muted`;
    } else if (partner.username) {
      subEl.textContent = `@${partner.username}`;
    } else {
      subEl.textContent = muted ? "Muted" : "";
    }
  }
  $("#chatThreadProfileBtn").dataset.partnerUid = partnerUid || "";

  renderPendingAttachmentBar();
  renderChatDetailsDrawer(thread, partner, partnerUid);

  const msgs = Array.isArray(thread.messages) ? thread.messages : [];
  const pinnedMsg = thread.pinnedMessageId
    ? msgs.find((m) => m.id === thread.pinnedMessageId)
    : null;
  $("#pinnedBanner").hidden = !pinnedMsg;
  if (pinnedMsg) {
    $("#pinnedBannerText").textContent = formatThreadSnippet(pinnedMsg, "Pinned message");
  }

  if (state.replyingTo && state.replyingTo.threadId === thread.id) {
    const replyAuthor = resolveAuthor(state.replyingTo.senderUid, { displayName: state.replyingTo.senderName });
    $("#replyPreviewBar").hidden = false;
    $("#replyPreviewSender").textContent = replyAuthor.displayName;
    $("#replyPreviewText").textContent = state.replyingTo.text || "Attachment";
  } else {
    $("#replyPreviewBar").hidden = true;
  }

  const partnerAvatarHtml = partner.photoURL
    ? `<img src="${escapeHtml(partner.photoURL)}" alt="" referrerpolicy="no-referrer">`
    : escapeHtml(initials(partner.displayName));

  const typingHtml = partnerTyping
    ? `<div class="typing-indicator-row" aria-label="${escapeHtml(partner.displayName)} is typing">
        <span class="avatar avatar-xs msg-avatar">${partnerAvatarHtml}</span>
        <div class="typing-bubble"><span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span></div>
      </div>`
    : "";

  const isThreadChanged = msgContainer.dataset.renderedThreadId !== thread.id;
  const wasNearBottom = msgContainer.scrollHeight - msgContainer.scrollTop - msgContainer.clientHeight < 140;
  const prevScrollTop = msgContainer.scrollTop;
  const autoScroll = shouldAutoScrollChat({
    isThreadChanged,
    wasNearBottom,
    forceScroll: state.forceScrollChatToBottom
  });
  state.forceScrollChatToBottom = false;

  if (!msgs.length && !partnerTyping) {
    msgContainer.dataset.renderedThreadId = thread.id;
    msgContainer.dataset.renderSignature = `${thread.id}:empty:${partner.displayName}:${partner.photoURL}`;
    msgContainer.innerHTML = `
      <div class="chat-thread-starter">
        <span class="avatar avatar-large">${partnerAvatarHtml}</span>
        <strong>${escapeHtml(partner.displayName)}</strong>
        <span>${partner.username ? `@${escapeHtml(partner.username)} · ` : ""}Say hello to start the conversation.</span>
      </div>`;
    if ($("#chatScrollBottomBtn")) $("#chatScrollBottomBtn").hidden = true;
    return;
  }

  let lastOutgoingIndex = -1;
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    const mine = m.senderUid ? m.senderUid === currentUid : m.from === "outgoing";
    if (mine) {
      lastOutgoingIndex = i;
      break;
    }
  }
  const readStatus = getLastOutgoingReadStatus(thread, currentUid, partnerUid);
  const renderSignature = [
    thread.id,
    partner.displayName,
    partner.photoURL,
    partnerTyping ? "1" : "0",
    readStatus,
    msgs
      .map(
        (m) =>
          `${m.id}:${m.text || ""}:${timestampToMs(m.createdAt)}:${m.imageURL || ""}:${m.audioURL || ""}:${m.fileURL || ""}:${JSON.stringify(m.reactions || [])}`
      )
      .join("|")
  ].join("::");

  if (!isThreadChanged && msgContainer.dataset.renderSignature === renderSignature) {
    updateVoicePlaybackDom();
    if (autoScroll) {
      msgContainer.scrollTop = msgContainer.scrollHeight;
    }
    updateChatScrollBottomButton();
    return;
  }

  let prevDayLabel = "";
  const streamHtml = msgs
    .map((msg, idx) => {
      const mine = msg.senderUid ? msg.senderUid === currentUid : msg.from === "outgoing";
      const prevMsg = idx > 0 ? msgs[idx - 1] : null;
      const nextMsg = idx < msgs.length - 1 ? msgs[idx + 1] : null;
      const prevMine = prevMsg ? (prevMsg.senderUid ? prevMsg.senderUid === currentUid : prevMsg.from === "outgoing") : false;
      const nextMine = nextMsg ? (nextMsg.senderUid ? nextMsg.senderUid === currentUid : nextMsg.from === "outgoing") : false;

      const samePrev = isSameMessageGroup(prevMsg, msg, prevMine, mine);
      const sameNext = isSameMessageGroup(msg, nextMsg, mine, nextMine);
      const groupPos = !samePrev && !sameNext
        ? "group-single"
        : !samePrev && sameNext
          ? "group-start"
          : samePrev && sameNext
            ? "group-mid"
            : "group-end";
      const showClusterTail = groupPos === "group-single" || groupPos === "group-end";

      const dayLabel = formatChatDayLabel(msg.createdAt);
      const dayDividerHtml =
        dayLabel && dayLabel !== prevDayLabel
          ? `<div class="chat-day-divider"><span>${escapeHtml(dayLabel)}</span></div>`
          : "";
      if (dayLabel) prevDayLabel = dayLabel;

      const replyName = msg.replyTo
        ? resolveAuthor(msg.replyTo.senderUid, { displayName: msg.replyTo.senderName }).displayName
        : "";
      const shared = parseSharedPostMessage(msg.text || "");
      const linkedPost = shared ? state.posts.find((p) => p.id === shared.postId) : null;
      const thumbSrc = msg.imageURL || linkedPost?.imageURL || "";

      const isCall = Boolean(msg.kind === "call" || msg.callType);
      const isAudio = Boolean(msg.kind === "audio" || msg.audioURL);
      const isFile = Boolean(msg.kind === "file" || msg.fileURL);
      const isEmojiOnly = Boolean(
        !isCall &&
          !isAudio &&
          !isFile &&
          !shared &&
          !msg.imageURL &&
          !msg.replyTo &&
          isSingleEmojiMessage(msg.text || "")
      );
      const hasMediaOnly = Boolean(!isCall && !isAudio && !isFile && (msg.imageURL || shared));

      let contentHtml = "";
      if (isCall) {
        const isVideo = msg.callType === "video";
        const missed = msg.callStatus === "missed" || msg.callStatus === "declined";
        const label = formatCallLogText(msg);
        contentHtml = `
          <div class="bubble-call-log">
            <span class="bubble-call-icon ${missed ? "missed" : ""}">
              <i class="fa-solid ${isVideo ? "fa-video" : "fa-phone"}" aria-hidden="true"></i>
            </span>
            <div class="bubble-call-meta">
              <strong>${escapeHtml(label)}</strong>
              <span>${escapeHtml(formatClockTime(msg.createdAt) || formatTime(msg.createdAt))}</span>
            </div>
          </div>
        `;
      } else if (isAudio) {
        const playing = state.activeAudio.msgId === msg.id;
        const waveBars = computeVoiceWaveformBars(msg.id, 18);
        contentHtml = `
          <div class="bubble-voice" data-voice-row="${escapeHtml(msg.id)}">
            <button class="voice-play-btn" type="button" data-play-voice="${escapeHtml(msg.id)}" data-voice-url="${escapeHtml(msg.audioURL || "")}" aria-label="${playing ? "Pause voice note" : "Play voice note"}">
              <i class="fa-solid ${playing ? "fa-pause" : "fa-play"}" aria-hidden="true"></i>
            </button>
            <div class="voice-waveform" aria-hidden="true">
              ${waveBars
                .map(
                  (h) =>
                    `<span class="voice-wave-bar" style="height:${Math.round(h * 22)}px"></span>`
                )
                .join("")}
            </div>
            <span class="voice-duration">${escapeHtml(formatDurationClock(msg.audioDurationSec || 0))}</span>
          </div>
        `;
      } else if (isFile) {
        contentHtml = `
          <a class="bubble-file" href="${escapeHtml(msg.fileURL || "#")}" target="_blank" rel="noopener noreferrer" download="${escapeHtml(msg.fileName || "attachment")}">
            <span class="bubble-file-icon"><i class="fa-regular fa-file-lines" aria-hidden="true"></i></span>
            <span class="bubble-file-meta">
              <strong>${escapeHtml(msg.fileName || "Attachment")}</strong>
              <span>${escapeHtml(formatFileSize(msg.fileSizeBytes || 0))}</span>
            </span>
            <i class="fa-solid fa-download" aria-hidden="true"></i>
          </a>
          ${msg.text ? `<div class="bubble-text-body bubble-file-caption">${formatChatTextHtml(msg.text)}</div>` : ""}
        `;
      } else if (shared) {
        contentHtml = `
          <button class="bubble-shared-post" type="button" data-open-shared-post="${escapeHtml(shared.postId)}" aria-label="Open post by @${escapeHtml(shared.authorUsername)}">
            <div class="bubble-shared-head">
              <span>@${escapeHtml(shared.authorUsername)}</span>
              <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
            </div>
            ${thumbSrc ? `<img class="bubble-shared-thumb" src="${escapeHtml(thumbSrc)}" alt="Shared post" referrerpolicy="no-referrer">` : ""}
            ${shared.caption ? `<p class="bubble-shared-caption">${escapeHtml(shared.caption)}</p>` : ""}
          </button>
        `;
      } else if (isEmojiOnly) {
        contentHtml = `<span class="bubble-emoji-glyph">${escapeHtml(String(msg.text || "").trim())}</span>`;
      } else {
        contentHtml = `
          ${msg.imageURL ? `<img class="bubble-photo" src="${escapeHtml(msg.imageURL)}" alt="Shared photo" data-preview-image-url="${escapeHtml(msg.imageURL)}" data-preview-caption="${escapeHtml(msg.text || "")}" referrerpolicy="no-referrer">` : ""}
          ${msg.text ? `<div class="bubble-text-body">${formatChatTextHtml(msg.text)}</div>` : ""}
        `;
      }

      const reactionsHtml = (msg.reactions || []).length
        ? `<div class="msg-reactions">
            ${msg.reactions
              .map(
                (r) =>
                  `<button class="reaction-btn ${r.users.includes(currentUid) ? "mine" : ""}" type="button" data-toggle-react="${escapeHtml(r.emoji)}" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(r.emoji)} <span>${r.users.length}</span></button>`
              )
              .join("")}
          </div>`
        : "";

      const clockStr = formatClockTime(msg.createdAt);
      const showReceipt = idx === lastOutgoingIndex && readStatus;
      const metaHtml =
        showClusterTail || showReceipt
          ? `<div class="msg-cluster-meta">
              ${showClusterTail && clockStr ? `<time class="msg-time">${escapeHtml(clockStr)}</time>` : ""}
              ${
                showReceipt
                  ? `<span class="msg-status-meta ${readStatus === "seen" ? "seen" : ""}">${
                      readStatus === "seen"
                        ? `<i class="fa-solid fa-check-double" aria-hidden="true"></i> Seen`
                        : "Sent"
                    }</span>`
                  : ""
              }
            </div>`
          : "";

      const avatarSlotHtml = !mine
        ? showClusterTail
          ? `<span class="avatar avatar-xs msg-avatar">${partnerAvatarHtml}</span>`
          : `<span class="msg-avatar-spacer" aria-hidden="true"></span>`
        : "";

      const bubbleClass = [
        "bubble",
        isEmojiOnly ? "bubble-emoji" : "",
        hasMediaOnly ? "bubble-has-media" : "",
        isCall ? "bubble-call-card" : ""
      ]
        .filter(Boolean)
        .join(" ");

      return `
        ${dayDividerHtml}
        <div class="msg-row ${mine ? "outgoing" : "incoming"} ${groupPos}" data-msg-id="${escapeHtml(msg.id)}">
          ${avatarSlotHtml}
          <div class="msg-stack">
            <div class="msg-bubble-wrap">
              <div class="${bubbleClass}" data-bubble-msg-id="${escapeHtml(msg.id)}">
                ${msg.replyTo ? `<div class="bubble-reply-quote"><strong>${escapeHtml(replyName)}</strong><span>${escapeHtml(msg.replyTo.text || "Attachment")}</span></div>` : ""}
                ${contentHtml}
              </div>
              <div class="msg-hover-actions">
                <button class="msg-action-trigger msg-quick-heart" type="button" data-quick-heart-msg="${escapeHtml(msg.id)}" aria-label="Heart message" title="Heart">
                  <i class="fa-regular fa-heart" aria-hidden="true"></i>
                </button>
                <button class="msg-action-trigger" type="button" data-msg-menu="${escapeHtml(msg.id)}" aria-label="Message options" title="More">
                  <i class="fa-solid fa-ellipsis" aria-hidden="true"></i>
                </button>
              </div>
            </div>
            ${reactionsHtml}
            ${metaHtml}
          </div>
        </div>
      `;
    })
    .join("");

  msgContainer.dataset.renderedThreadId = thread.id;
  msgContainer.dataset.renderSignature = renderSignature;
  msgContainer.innerHTML = streamHtml + typingHtml;
  const scrollToBottomNow = () => {
    msgContainer.scrollTop = msgContainer.scrollHeight;
    updateChatScrollBottomButton();
  };
  if (autoScroll) {
    scrollToBottomNow();
    requestAnimationFrame(scrollToBottomNow);
    msgContainer.querySelectorAll("img").forEach((img) => {
      if (!img.complete) {
        img.addEventListener("load", scrollToBottomNow, { once: true });
      }
    });
  } else {
    msgContainer.scrollTop = prevScrollTop;
    updateChatScrollBottomButton();
  }
  updateVoicePlaybackDom();
}

async function startOrOpenThread(
  { uid, displayName, username, photoURL = "" },
  { switchView = true } = {}
) {
  if (state.activeThreadId) {
    const prev = state.threads.find((t) => t.id === state.activeThreadId);
    if (prev) signalTyping(prev, false);
  }
  state.pendingChatAttachment = null;
  if (state.mode === "firebase" && state.firebase) {
    if (!state.user) {
      openAuth("login");
      showToast("Sign in first to message friends.");
      return null;
    }
    if (!uid || uid === state.user.uid) {
      showToast("Select a registered friend to start chatting.");
      return null;
    }

    const threadId = buildThreadId(state.user.uid, uid);
    let thread = state.threads.find((t) => t.id === threadId);
    const { db, mods } = state.firebase;

    try {
      const convRef = mods.doc(db, "conversations", threadId);
      const snap = await mods.getDoc(convRef);
      if (!snap.exists()) {
        const participants = [state.user.uid, uid].sort();
        await mods.setDoc(convRef, {
          participants,
          lastMessage: "",
          lastSenderUid: "",
          lastAt: mods.serverTimestamp(),
          pinnedMessageId: null,
          lastReadAt: { [state.user.uid]: mods.serverTimestamp() },
          unreadCounts: { [state.user.uid]: 0, [uid]: 0 },
          mutedBy: {},
          hiddenFor: {},
          typing: {}
        });
      } else if (readDocData(snap)?.hiddenFor?.[state.user.uid]) {
        await mods.updateDoc(convRef, {
          [`hiddenFor.${state.user.uid}`]: 0
        });
      }
      if (!thread) {
        const docData = snap.exists() ? readDocData(snap) : {};
        thread = {
          id: threadId,
          uid,
          participants: [state.user.uid, uid].sort(),
          name: displayName || username || "Friend",
          username: sanitizeUsername(username || displayName || "friend"),
          photoURL,
          lastMessage: docData.lastMessage || "",
          lastSenderUid: docData.lastSenderUid || "",
          lastAt: docData.lastAt || Date.now(),
          lastReadAt: docData.lastReadAt || {},
          unreadCounts: docData.unreadCounts || {},
          mutedBy: docData.mutedBy || {},
          hiddenFor: { ...(docData.hiddenFor || {}), [state.user.uid]: 0 },
          typing: docData.typing || {},
          pinnedMessageId: docData.pinnedMessageId || null,
          _hydratedFallback: true,
          messages: state.messagesByThreadId[threadId] || []
        };
        state.threads.unshift(thread);
      } else {
        thread.hiddenFor = { ...(thread.hiddenFor || {}), [state.user.uid]: 0 };
      }
      state.activeThreadId = threadId;
      saveUserExtras();
      subscribeActiveThreadMessages(db, mods, threadId);
      if (switchView) {
        setView("messages", { mobilePane: "chat" });
      }
      return thread;
    } catch (err) {
      const msg =
        err?.code === "permission-denied"
          ? "Messaging requires publishing the updated firestore.rules in Firebase Console."
          : err?.message || "Could not open conversation.";
      showToast(msg);
      return null;
    }
  }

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
      unreadCounts: {},
      mutedBy: {},
      lastAt: Date.now(),
      pinnedMessageId: null,
      messages: []
    };
    state.threads.unshift(thread);
    saveUserExtras();
  }
  state.activeThreadId = thread.id;
  saveUserExtras();
  if (switchView) {
    setView("messages", { mobilePane: "chat" });
  }
  return thread;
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
    const exported = file
      ? await exportCroppedImage(file, {
          filter: state.selectedFilter,
          maxSize: state.createType === "story" ? 900 : 960,
          applyFilter: true
        })
      : null;

    if (state.createType === "story") {
      if (state.mode === "firebase" && state.firebase && exported) {
        const { db, mods } = state.firebase;
        const uploaded = await uploadToCloudinary(exported.file);
        const profile = state.profile || {};
        await mods.addDoc(mods.collection(db, "stories"), {
          uid: state.user.uid,
          displayName: profile.displayName || state.user.displayName || "Member",
          username: profile.username || sanitizeUsername(state.user.email?.split("@")[0] || "member"),
          photoURL: profile.photoURL || state.user.photoURL || "",
          imageURL: uploaded.secure_url,
          filter: "none",
          caption,
          createdAt: mods.serverTimestamp(),
          expiresAt: Date.now() + 24 * 60 * 60 * 1000
        });
      } else {
        const imageURL = exported ? exported.dataUrl : state.selectedFileDataUrl;
        state.stories.unshift({
          id: `story-${Date.now()}`,
          uid: state.user.uid,
          displayName: state.profile?.displayName || state.user.displayName || "You",
          username: state.profile?.username || "user",
          photoURL: state.profile?.photoURL || state.user.photoURL || "",
          filter: "none",
          imageURL,
          caption,
          createdAt: Date.now(),
          expiresAt: Date.now() + 24 * 60 * 60 * 1000,
          seen: false
        });
        saveUserExtras();
      }
      resetPostModal();
      closeModal("postModal");
      showToast("Added to your story.");
      setView("home");
      return;
    }

    if (state.mode === "firebase" && state.firebase && exported) {
      const { db, mods } = state.firebase;
      const uploaded = await uploadToCloudinary(exported.file);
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
      const imageURL = exported ? exported.dataUrl : state.selectedFileDataUrl;
      state.posts.unshift({
        id: `post-${Date.now()}`,
        uid: state.user.uid,
        displayName: state.profile?.displayName || state.user.displayName || "You",
        username: state.profile?.username || "user",
        photoURL: state.profile?.photoURL || "",
        filter: "none",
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
  $("#previewImage").removeAttribute("style");
  $("#cropStage")?.removeAttribute("style");
  state.selectedFileDataUrl = null;
  state.selectedFileObj = null;
  state.selectedFilter = "none";
  resetCropState();
  $$("[data-filter]").forEach((btn) =>
    btn.classList.toggle("active", btn.dataset.filter === "none")
  );
  $$("#aspectStrip [data-aspect]").forEach((btn) =>
    btn.classList.toggle("active", btn.dataset.aspect === "original")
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
      if (!post.comments.some((c) => c.id === commentRef.id)) {
        post.comments.push({ id: commentRef.id, uid: state.user.uid, displayName: authorName, text: clean, createdAt: Date.now() });
      }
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

async function deleteComment(postId, commentId) {
  if (!state.user || !postId || !commentId) return;
  const post = state.posts.find((p) => p.id === postId);
  if (!post) return;
  const target = (post.comments || []).find((c) => c.id === commentId);
  if (!target || target.uid !== state.user.uid) return;

  if (state.mode === "firebase" && state.firebase) {
    try {
      const { db, mods } = state.firebase;
      await mods.deleteDoc(mods.doc(db, "posts", postId, "comments", commentId));
    } catch (err) {
      showToast(err?.message || "Could not delete comment.");
      return;
    }
  }
  post.comments = (post.comments || []).filter((c) => c.id !== commentId);
  if (state.mode === "local") saveUserExtras();
  renderMainContent();
  if (state.lightboxPostId === postId && !$("#lightboxModal").hidden) {
    openLightbox(postId);
  }
  showToast("Comment deleted.");
}

// ---------- Share Post Sheet & Deep Links ----------
function renderShareFriendList(queryTerm = "") {
  const listEl = $("#shareFriendList");
  if (!listEl) return;
  const clean = queryTerm.trim().replace(/^@/, "").toLowerCase();
  const friends = getFriendsList().filter((f) => {
    if (!clean) return true;
    return `${f.displayName || ""} ${f.username || ""}`.toLowerCase().includes(clean);
  });

  if (!friends.length) {
    listEl.innerHTML = `<p style="color:var(--ink-muted);font-size:13px;margin:4px 0">${
      clean ? "No matching friends found." : "No friends available yet. You can still copy the post link below."
    }</p>`;
    return;
  }

  listEl.innerHTML = friends
    .map(
      (f) => `
      <div class="member-pick-row">
        <span class="avatar avatar-small">${f.photoURL ? `<img src="${escapeHtml(f.photoURL)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(initials(f.displayName))}</span>
        <div style="min-width:0;flex:1">
          <strong style="display:block;font-size:13.5px">${escapeHtml(f.displayName)}</strong>
          <span style="font-size:12px;color:var(--ink-muted)">@${escapeHtml(f.username || "friend")}</span>
        </div>
        <button class="primary-button compact" type="button" data-share-to-uid="${escapeHtml(f.uid)}">Send</button>
      </div>
    `
    )
    .join("");
}

function openShareModal(postId) {
  const post = state.posts.find((p) => p.id === postId);
  if (!post) return;
  state.sharePostId = postId;
  const author = resolveAuthor(post.uid, post);
  const preview = $("#sharePostPreview");
  if (preview) {
    preview.innerHTML = `
      <img src="${escapeHtml(post.imageURL)}" alt="" referrerpolicy="no-referrer">
      <div class="share-post-preview-meta">
        <strong>@${escapeHtml(author.username)}</strong>
        <span>${escapeHtml(post.caption || "Photo post")}</span>
      </div>
    `;
  }
  if ($("#shareSearchInput")) $("#shareSearchInput").value = "";
  renderShareFriendList("");
  openModal("shareModal");
}

function copyPostDeepLink(postId) {
  const url = `${location.origin}${location.pathname}#post-${postId}`;
  navigator.clipboard?.writeText(url).catch(() => {});
  showToast("Link copied.");
}

function consumePendingHashPost() {
  if (!state.pendingHashPostId) return;
  const match = state.posts.find((p) => p.id === state.pendingHashPostId);
  if (match) {
    state.pendingHashPostId = "";
    openLightbox(match.id);
  }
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
function syncAvatarPreviewMeta() {
  const nameEl = $("#editPreviewName");
  const handleEl = $("#editPreviewHandle");
  const rawName = $("#editDisplayName")?.value?.trim() || "";
  const rawHandle = sanitizeUsername($("#editUsername")?.value || "");
  if (nameEl) {
    nameEl.textContent = rawName || state.profile?.displayName || state.user?.displayName || "Your name";
  }
  if (handleEl) {
    handleEl.textContent = `@${rawHandle || "username"}`;
  }
  if (!state.selectedAvatarFile && (state.avatarRemoved || !state.selectedAvatarDataUrl)) {
    setAvatar(
      $("#editAvatarPreview"),
      rawName || state.profile?.displayName || state.user?.displayName || "Y",
      state.avatarRemoved ? "" : state.selectedAvatarDataUrl || ""
    );
  }
}

function resetAvatarCropState() {
  state.avatarCrop = {
    zoom: 1,
    panX: 0,
    panY: 0,
    naturalWidth: 0,
    naturalHeight: 0,
    frameSize: 220
  };
  if ($("#avatarCropZoom")) $("#avatarCropZoom").value = "1";
}

function renderAvatarCropPreview() {
  const stage = $("#avatarCropStage");
  const img = $("#avatarCropImg");
  const preview = $("#editAvatarPreview");
  if (!stage || !img || !state.avatarCrop.naturalWidth || !state.avatarCrop.naturalHeight) return;

  const frameSize = Math.max(160, Math.min(240, stage.clientWidth || 220));
  state.avatarCrop.frameSize = frameSize;

  const geom = computeCropGeometry({
    naturalWidth: state.avatarCrop.naturalWidth,
    naturalHeight: state.avatarCrop.naturalHeight,
    frameWidth: frameSize,
    frameHeight: frameSize,
    zoom: state.avatarCrop.zoom,
    panX: state.avatarCrop.panX,
    panY: state.avatarCrop.panY
  });

  state.avatarCrop.panX = geom.panX;
  state.avatarCrop.panY = geom.panY;
  state.avatarCrop.zoom = geom.zoom;

  img.style.width = `${geom.drawW}px`;
  img.style.height = `${geom.drawH}px`;
  img.style.left = `${geom.left}px`;
  img.style.top = `${geom.top}px`;
  if ($("#avatarCropZoom")) $("#avatarCropZoom").value = String(geom.zoom);

  if (preview && img.complete && img.naturalWidth > 0) {
    try {
      const c = document.createElement("canvas");
      c.width = 116;
      c.height = 116;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, geom.sx, geom.sy, geom.sw, geom.sh, 0, 0, 116, 116);
      setAvatar(preview, $("#editDisplayName")?.value || "Y", c.toDataURL("image/jpeg", 0.88));
    } catch {
      setAvatar(preview, $("#editDisplayName")?.value || "Y", state.selectedAvatarDataUrl || "");
    }
  }
}

function exportCroppedAvatar(file, maxSize = 400) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read this image."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        const nw = img.naturalWidth || img.width || 1;
        const nh = img.naturalHeight || img.height || 1;
        const frameSize = state.avatarCrop.frameSize || 220;
        const geom = computeCropGeometry({
          naturalWidth: nw,
          naturalHeight: nh,
          frameWidth: frameSize,
          frameHeight: frameSize,
          zoom: state.avatarCrop.zoom,
          panX: state.avatarCrop.panX,
          panY: state.avatarCrop.panY
        });

        const canvas = document.createElement("canvas");
        canvas.width = maxSize;
        canvas.height = maxSize;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, geom.sx, geom.sy, geom.sw, geom.sh, 0, 0, maxSize, maxSize);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error("Could not export profile photo."));
              return;
            }
            const croppedFile = new File([blob], "avatar.jpg", { type: "image/jpeg" });
            resolve({ file: croppedFile, dataUrl });
          },
          "image/jpeg",
          0.88
        );
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function openProfileEditor() {
  if (!state.user) {
    openAuth("login");
    return;
  }
  const p = state.profile || {};
  const currentPhoto = p.photoURL !== undefined ? p.photoURL : state.user.photoURL || "";
  state.selectedAvatarFile = null;
  state.selectedAvatarDataUrl = currentPhoto;
  state.avatarRemoved = false;
  resetAvatarCropState();

  if ($("#avatarCropWrap")) $("#avatarCropWrap").hidden = true;
  if ($("#avatarCropImg")) {
    $("#avatarCropImg").src = "";
    $("#avatarCropImg").removeAttribute("style");
  }

  setAvatar($("#editAvatarPreview"), p.displayName || state.user.displayName || "Y", currentPhoto);
  $("#removeAvatarBtn").hidden = !currentPhoto;
  $("#editAvatarInput").value = "";
  $("#editDisplayName").value = p.displayName || state.user.displayName || "";
  $("#editUsername").value = p.username || sanitizeUsername(state.user.email?.split("@")[0] || "member");
  $("#editBio").value = p.bio || "";
  $("#profileError").textContent = "";
  syncAvatarPreviewMeta();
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
      const cropped = await exportCroppedAvatar(state.selectedAvatarFile, 400);
      if (state.mode === "firebase") {
        const uploaded = await uploadToCloudinary(cropped.file, "image");
        photoURL = uploaded.secure_url;
      } else {
        photoURL = cropped.dataUrl;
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

// ---------- WebRTC Call Controller ----------
async function writeCallLog({ threadId, partner, callType, callStatus, callDurationSec = 0 }) {
  await sendChatMessage(
    {
      kind: "call",
      text: "",
      callType: callType || "audio",
      callStatus: callStatus || "ended",
      callDurationSec: Number(callDurationSec) || 0
    },
    { threadId, partner }
  );
}

const callCtrl = createCallController({
  getState: () => state,
  showToast,
  resolveAuthor,
  setAvatar,
  writeCallLog,
  dispatchNotification: dispatchWebNotification,
  $
});

function startCallForActiveThread(type = "audio") {
  const thread = state.threads.find((t) => t.id === state.activeThreadId);
  if (!thread) {
    showToast("Open a conversation first.");
    return;
  }
  const currentUid = state.user?.uid || "local-you";
  const partnerUid = getPartnerUidFromThread(thread, currentUid) || thread.uid || "";
  if (state.mode === "firebase" && (!partnerUid || partnerUid === currentUid || partnerUid === "local-you")) {
    showToast("Select a registered friend to place a call.");
    return;
  }
  const partner = resolveAuthor(partnerUid, {
    displayName: thread.name,
    username: thread.username,
    photoURL: thread.photoURL
  });
  callCtrl.startCall({
    thread,
    partner: {
      uid: partnerUid,
      displayName: partner.displayName,
      username: partner.username,
      photoURL: partner.photoURL
    },
    type
  });
}

// ---------- Firebase Bootstrap ----------
let convHydrationSeq = 0;
let friendshipsListBlocked = false;

function clearUserFirebaseSubscriptions() {
  convHydrationSeq += 1;
  friendshipsListBlocked = false;
  [
    "unsubscribeUsers",
    "unsubscribeFriendships",
    "unsubscribeConversations",
    "unsubscribeActiveMessages",
    "unsubscribeActiveThreadDoc",
    "unsubscribeNotes"
  ].forEach((key) => {
    if (state[key]) {
      state[key]();
      state[key] = null;
    }
  });
  callCtrl.clearCallSubscriptions();
  state.activeMessagesThreadId = null;
  state.activeDocThreadId = null;
  state.messagesByThreadId = {};
  state.alerts.seeded = { messages: false, requests: false, likes: false };
  state.alerts.seenMsgKeys.clear();
  state.alerts.seenRequestIds.clear();
  state.alerts.seenActivityKeys.clear();
  state.seededCommentPosts.clear();
}

async function hydrateFallbackThreads(db, fsMod, myUid, primaryThreads, seq) {
  if (!myUid || !db || !fsMod) return;
  const primaryIds = new Set((Array.isArray(primaryThreads) ? primaryThreads : []).map((t) => t.id));
  const candidatePartnerUids = new Set();

  state.threads.forEach((t) => {
    const pUid = getPartnerUidFromThread(t, myUid);
    if (pUid && pUid !== myUid) candidatePartnerUids.add(pUid);
  });
  (state.friendships || []).forEach((f) => {
    if (!Array.isArray(f?.users) || !f.users.includes(myUid)) return;
    const other = f.users.find((u) => u && u !== myUid);
    if (other) candidatePartnerUids.add(other);
  });
  Object.keys(state.usersByUid || {}).slice(0, 45).forEach((uid) => {
    if (uid && uid !== myUid) candidatePartnerUids.add(uid);
  });

  const missingThreadIds = [];
  candidatePartnerUids.forEach((otherUid) => {
    const tid = buildThreadId(myUid, otherUid);
    if (tid && !primaryIds.has(tid)) missingThreadIds.push(tid);
  });
  if (!missingThreadIds.length) return;

  const prevMsgs = new Map(state.threads.map((t) => [t.id, t.messages || []]));
  const snaps = await Promise.allSettled(
    missingThreadIds.slice(0, 30).map((tid) => fsMod.getDoc(fsMod.doc(db, "conversations", tid)))
  );
  if (seq !== convHydrationSeq || state.user?.uid !== myUid) return;

  const fallbackThreads = [];
  snaps.forEach((res) => {
    if (res.status !== "fulfilled" || !res.value?.exists()) return;
    const snapDoc = res.value;
    const data = readDocData(snapDoc);
    if (!Array.isArray(data?.participants) || !data.participants.includes(myUid)) return;
    if (shouldHideThreadForUser(data, myUid)) return;
    const partnerUid = getPartnerUidFromThread(data, myUid);
    const partner = resolveAuthor(partnerUid, {});
    const cachedMsgs = state.messagesByThreadId[snapDoc.id] || prevMsgs.get(snapDoc.id) || [];
    fallbackThreads.push({
      id: snapDoc.id,
      uid: partnerUid,
      name: partner.displayName,
      username: partner.username,
      photoURL: partner.photoURL,
      ...data,
      _hydratedFallback: true,
      messages: mergeRealtimeMessages(cachedMsgs, prevMsgs.get(snapDoc.id) || [], myUid)
    });
  });

  if (!fallbackThreads.length) return;
  const merged = mergeHydratedThreads(state.threads, fallbackThreads, myUid);
  state.threads = merged;
  merged.forEach((t) => callCtrl.syncIncomingCallFromThread(t));
  if (state.activeThreadId && merged.some((t) => t.id === state.activeThreadId)) {
    subscribeActiveThreadMessages(db, fsMod, state.activeThreadId);
  } else if (merged.length) {
    state.activeThreadId = merged[0].id;
    subscribeActiveThreadMessages(db, fsMod, state.activeThreadId);
  }
  saveUserExtras();
  renderUnreadCounts();
  if (state.view === "messages") renderMessagesView();
}

async function hydrateFallbackFriendships(db, fsMod, myUid) {
  if (!myUid || !db || !fsMod) return;
  const candidateUids = new Set();
  Object.keys(state.usersByUid || {}).forEach((uid) => {
    if (uid && uid !== myUid) candidateUids.add(uid);
  });
  (state.friends || []).forEach((f) => {
    if (f?.uid && f.uid !== myUid) candidateUids.add(f.uid);
  });
  (state.posts || []).forEach((p) => {
    if (p?.uid && p.uid !== myUid) candidateUids.add(p.uid);
  });
  (state.threads || []).forEach((t) => {
    const pUid = getPartnerUidFromThread(t, myUid);
    if (pUid && pUid !== myUid) candidateUids.add(pUid);
  });

  const pairIds = [...candidateUids]
    .slice(0, 45)
    .map((otherUid) => buildFriendshipId(myUid, otherUid))
    .filter(Boolean);
  if (!pairIds.length) return;

  const snaps = await Promise.allSettled(
    pairIds.map((pairId) => fsMod.getDoc(fsMod.doc(db, "friendships", pairId)))
  );
  if (state.user?.uid !== myUid) return;

  let next = [...state.friendships];
  let changed = false;
  snaps.forEach((res) => {
    if (res.status !== "fulfilled" || !res.value?.exists()) return;
    const snapDoc = res.value;
    next = upsertFriendshipRecord(next, { id: snapDoc.id, ...readDocData(snapDoc) });
    changed = true;
  });

  if (changed) {
    state.friendships = next;
    renderAll();
  }
}

function subscribeFirebaseFriendships(db, fsMod) {
  if (state.unsubscribeFriendships) {
    state.unsubscribeFriendships();
    state.unsubscribeFriendships = null;
  }
  friendshipsListBlocked = false;
  if (!state.user) {
    state.friendships = [];
    return;
  }
  const q = fsMod.query(
    fsMod.collection(db, "friendships"),
    fsMod.where("users", "array-contains", state.user.uid)
  );
  state.unsubscribeFriendships = fsMod.onSnapshot(
    q,
    (snap) => {
      friendshipsListBlocked = false;
      const next = snap.docs.map((d) => ({ id: d.id, ...readDocData(d) }));
      state.friendships = next;

      const { incomingRequests } = partitionFriendships(next, state.user?.uid);
      if (!state.alerts.seeded.requests) {
        incomingRequests.forEach((req) => state.alerts.seenRequestIds.add(req.id));
        state.alerts.seeded.requests = true;
      } else {
        incomingRequests.forEach((req) => {
          if (!state.alerts.seenRequestIds.has(req.id)) {
            state.alerts.seenRequestIds.add(req.id);
            if (document.hidden || state.view !== "activity") {
              const sender = resolveAuthor(req.otherUid, state.usersByUid?.[req.otherUid] || {});
              dispatchWebNotification({
                key: `req:${req.id}`,
                title: "New friend request",
                body: `${sender.displayName} (@${sender.username}) wants to connect`,
                url: "/#activity",
                icon: sender.photoURL
              });
            }
          }
        });
      }

      if (state.user?.uid) {
        hydrateFallbackThreads(db, fsMod, state.user.uid, state.threads, convHydrationSeq);
      }
      renderAll();
    },
    (err) => {
      console.warn("Friendships listener warning:", err?.code, err?.message || err);
      if (err?.code === "permission-denied" && state.user?.uid) {
        friendshipsListBlocked = true;
        hydrateFallbackFriendships(db, fsMod, state.user.uid);
      }
    }
  );
}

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
  const usersQuery = fsMod.query(fsMod.collection(db, "users"), fsMod.limit(100));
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
      if (state.user?.uid) {
        hydrateFallbackThreads(db, fsMod, state.user.uid, state.threads, convHydrationSeq);
        if (friendshipsListBlocked) {
          hydrateFallbackFriendships(db, fsMod, state.user.uid);
        }
      }
      renderAll();
    },
    () => {
      state.friends = [];
    }
  );
}

function subscribeActiveThreadDoc(db, fsMod, threadId) {
  if (!threadId || !state.user) return;
  if (state.activeDocThreadId === threadId && state.unsubscribeActiveThreadDoc) return;
  if (state.unsubscribeActiveThreadDoc) {
    state.unsubscribeActiveThreadDoc();
    state.unsubscribeActiveThreadDoc = null;
  }
  state.activeDocThreadId = threadId;
  const convRef = fsMod.doc(db, "conversations", threadId);
  state.unsubscribeActiveThreadDoc = fsMod.onSnapshot(
    convRef,
    (snapDoc) => {
      if (!state.user || state.activeDocThreadId !== threadId) return;
      if (!snapDoc.exists()) return;
      const myUid = state.user.uid;
      const data = readDocData(snapDoc);
      if (!Array.isArray(data?.participants) || !data.participants.includes(myUid)) return;
      if (shouldHideThreadForUser(data, myUid)) return;

      const partnerUid = getPartnerUidFromThread(data, myUid);
      const partner = resolveAuthor(partnerUid, {});
      const idx = state.threads.findIndex((t) => t.id === threadId);
      const prevThread = idx >= 0 ? state.threads[idx] : null;
      const cachedMsgs = state.messagesByThreadId[threadId] || prevThread?.messages || [];

      const updated = {
        ...(prevThread || {}),
        id: threadId,
        uid: partnerUid,
        name: partner.displayName,
        username: partner.username,
        photoURL: partner.photoURL,
        ...data,
        _hydratedFallback: prevThread?._hydratedFallback ?? (idx < 0),
        messages: mergeRealtimeMessages(cachedMsgs, prevThread?.messages || [], myUid)
      };
      if (prevThread?._markingRead) {
        updated._markingRead = true;
        updated.unreadCounts = { ...(updated.unreadCounts || {}), [myUid]: 0 };
        if (timestampToMs(prevThread.lastReadAt?.[myUid]) > timestampToMs(updated.lastReadAt?.[myUid])) {
          updated.lastReadAt = {
            ...(updated.lastReadAt || {}),
            [myUid]: prevThread.lastReadAt[myUid]
          };
        }
      }

      if (idx >= 0) {
        state.threads[idx] = updated;
      } else {
        state.threads.unshift(updated);
      }
      state.threads.sort((a, b) => timestampToMs(b.lastAt) - timestampToMs(a.lastAt));
      callCtrl.syncIncomingCallFromThread(updated);

      saveUserExtras();
      renderUnreadCounts();
      if (state.view === "messages") {
        renderMessagesView();
      }
    },
    (err) => {
      console.warn("Active conversation doc listener warning:", err?.message || err);
      state.unsubscribeActiveThreadDoc = null;
      state.activeDocThreadId = null;
    }
  );
}

function subscribeActiveThreadMessages(db, fsMod, threadId) {
  if (!threadId || !state.user) return;
  subscribeActiveThreadDoc(db, fsMod, threadId);
  if (state.activeMessagesThreadId === threadId && state.unsubscribeActiveMessages) return;
  if (state.unsubscribeActiveMessages) {
    state.unsubscribeActiveMessages();
    state.unsubscribeActiveMessages = null;
  }
  state.activeMessagesThreadId = threadId;
  const msgQuery = fsMod.query(
    fsMod.collection(db, "conversations", threadId, "messages"),
    fsMod.orderBy("createdAt", "desc"),
    fsMod.limit(150)
  );
  state.unsubscribeActiveMessages = fsMod.onSnapshot(
    msgQuery,
    (snap) => {
      if (!state.user || state.activeMessagesThreadId !== threadId) return;
      const myUid = state.user.uid;
      const serverMessages = snap.docs
        .map((d) => ({
          id: d.id,
          ...readDocData(d)
        }))
        .reverse();
      const thread = state.threads.find((t) => t.id === threadId);
      const existingMsgs = thread?.messages || state.messagesByThreadId[threadId] || [];
      const merged = mergeRealtimeMessages(serverMessages, existingMsgs, myUid);
      state.messagesByThreadId[threadId] = merged;
      if (thread) {
        thread.messages = merged;
      }
      saveUserExtras();
      if (state.view === "messages" && state.activeThreadId === threadId) {
        renderMessagesView();
      }
      renderUnreadCounts();
    },
    (err) => {
      console.warn("Could not listen to messages:", err?.message || err);
      state.unsubscribeActiveMessages = null;
      state.activeMessagesThreadId = null;
    }
  );
}

function subscribeFirebaseConversations(db, fsMod) {
  if (state.unsubscribeConversations) {
    state.unsubscribeConversations();
    state.unsubscribeConversations = null;
  }
  if (!state.user) {
    state.threads = [];
    return;
  }
  const convQuery = fsMod.query(
    fsMod.collection(db, "conversations"),
    fsMod.where("participants", "array-contains", state.user.uid)
  );
  state.unsubscribeConversations = fsMod.onSnapshot(
    convQuery,
    (snap) => {
      convHydrationSeq += 1;
      const seq = convHydrationSeq;
      const myUid = state.user?.uid;
      const rawPrimary = [];

      snap.docs.forEach((d) => {
        const data = readDocData(d);
        if (shouldHideThreadForUser(data, myUid)) return;
        const partnerUid = getPartnerUidFromThread(data, myUid);
        const partner = resolveAuthor(partnerUid, {});
        rawPrimary.push({
          id: d.id,
          uid: partnerUid,
          name: partner.displayName,
          username: partner.username,
          photoURL: partner.photoURL,
          ...data
        });
      });

      const reconciled = reconcileThreadsWithCache({
        primaryThreads: rawPrimary,
        prevThreads: state.threads,
        messagesByThreadId: state.messagesByThreadId,
        activeThreadId: state.activeThreadId,
        currentUid: myUid
      });
      state.threads = reconciled;

      if (!state.alerts.seeded.messages) {
        reconciled.forEach((t) => {
          if (isThreadUnread(t, myUid)) {
            state.alerts.seenMsgKeys.add(`${t.id}:${timestampToMs(t.lastAt)}`);
          }
        });
        state.alerts.seeded.messages = true;
      } else {
        reconciled.forEach((t) => {
          if (!isThreadUnread(t, myUid) || t.lastSenderUid === myUid || t.mutedBy?.[myUid]) return;
          const msgKey = `${t.id}:${timestampToMs(t.lastAt)}`;
          if (state.alerts.seenMsgKeys.has(msgKey)) return;
          state.alerts.seenMsgKeys.add(msgKey);
          const mobileChatClosed =
            window.innerWidth <= 900 && $("#messageLayout")?.dataset.mobilePane !== "chat";
          const viewingThisChat =
            !document.hidden &&
            state.view === "messages" &&
            state.activeThreadId === t.id &&
            !mobileChatClosed;
          if (!viewingThisChat) {
            dispatchWebNotification({
              key: `msg:${msgKey}`,
              title: t.name || "New message",
              body: formatThreadSnippet({ text: t.lastMessage || "" }, "Sent a message"),
              url: "/#messages",
              icon: t.photoURL
            });
          }
        });
      }

      if (state.activeThreadId) {
        subscribeActiveThreadMessages(db, fsMod, state.activeThreadId);
      } else if (reconciled.length) {
        state.activeThreadId = reconciled[0].id;
        subscribeActiveThreadMessages(db, fsMod, state.activeThreadId);
      }

      reconciled.forEach((t) => callCtrl.syncIncomingCallFromThread(t));
      saveUserExtras();
      renderUnreadCounts();
      if (state.view === "messages") {
        renderMessagesView();
      }
      hydrateFallbackThreads(db, fsMod, myUid, rawPrimary, seq);
    },
    (err) => {
      console.warn("Conversations listener warning:", err?.message || err);
      if (err?.code === "permission-denied" && state.user?.uid) {
        hydrateFallbackThreads(db, fsMod, state.user.uid, state.threads, convHydrationSeq);
      }
    }
  );
}

function subscribeFirebaseNotes(db, fsMod) {
  if (state.unsubscribeNotes) {
    state.unsubscribeNotes();
    state.unsubscribeNotes = null;
  }
  if (!state.user) {
    state.notesByUid = {};
    state.myNote = "";
    return;
  }
  const notesQuery = fsMod.query(fsMod.collection(db, "notes"), fsMod.limit(50));
  state.unsubscribeNotes = fsMod.onSnapshot(
    notesQuery,
    (snap) => {
      const next = {};
      snap.docs.forEach((d) => {
        next[d.id] = readDocData(d);
      });
      state.notesByUid = next;
      state.myNote = next[state.user?.uid]?.text || "";
      if (state.view === "messages") renderNotesStrip();
    },
    () => {}
  );
}

function subscribeFirebaseStories(db, fsMod) {
  if (state.unsubscribeStories) {
    state.unsubscribeStories();
    state.unsubscribeStories = null;
  }
  const storiesQuery = fsMod.query(
    fsMod.collection(db, "stories"),
    fsMod.orderBy("createdAt", "desc"),
    fsMod.limit(80)
  );
  state.unsubscribeStories = fsMod.onSnapshot(
    storiesQuery,
    (snap) => {
      const raw = snap.docs.map((d) => ({
        id: d.id,
        ...readDocData(d),
        seen: state.seenStoryIds.has(d.id)
      }));
      state.stories = activeStoriesFilter(raw);
      renderStories();
      renderMainContent();
    },
    (err) => {
      console.warn("Stories listener warning:", err?.message || err);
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
    state.firebase = {
      auth,
      db,
      mods,
      iceServers: Array.isArray(cfg?.iceServers) ? cfg.iceServers : []
    };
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
        subscribeFirebaseFriendships(db, fsMod);
        subscribeFirebaseConversations(db, fsMod);
        subscribeFirebaseNotes(db, fsMod);
        callCtrl.subscribeIncomingCalls(db, fsMod, user.uid);
      } else {
        clearUserFirebaseSubscriptions();
        state.profile = null;
        state.saved = new Set();
        state.friends = [];
        state.friendships = [];
        state.usersByUid = {};
        state.threads = [];
        state.activeThreadId = null;
        state.myNote = "";
        state.notesByUid = {};
      }
      renderAll();
    });

    subscribeFirebaseStories(db, fsMod);

function syncCommentListeners(db, fsMod, posts) {
  const activeIds = new Set(posts.slice(0, 30).map((p) => p.id));
  if (state.lightboxPostId) activeIds.add(state.lightboxPostId);

  for (const [postId, unsub] of state.commentUnsubscribes.entries()) {
    if (!activeIds.has(postId)) {
      unsub();
      state.commentUnsubscribes.delete(postId);
      state.seededCommentPosts.delete(postId);
    }
  }

  activeIds.forEach((postId) => {
    if (state.commentUnsubscribes.has(postId)) return;
    const q = fsMod.query(
      fsMod.collection(db, "posts", postId, "comments"),
      fsMod.orderBy("createdAt", "asc"),
      fsMod.limit(30)
    );
    const unsub = fsMod.onSnapshot(
      q,
      (cSnap) => {
        const post = state.posts.find((p) => p.id === postId);
        if (!post) return;
        const nextComments = cSnap.docs.map((c) => ({ id: c.id, ...readDocData(c) }));
        post.comments = nextComments;
        post.commentCount = nextComments.length;

        const myUid = state.user?.uid;
        if (myUid && post.uid === myUid) {
          if (!state.seededCommentPosts.has(postId)) {
            nextComments.forEach((c) => {
              state.alerts.seenActivityKeys.add(`comment:${postId}:${c.id}`);
            });
            state.seededCommentPosts.add(postId);
          } else {
            nextComments.forEach((c) => {
              if (!c.uid || c.uid === myUid) return;
              const key = `comment:${postId}:${c.id}`;
              if (state.alerts.seenActivityKeys.has(key)) return;
              state.alerts.seenActivityKeys.add(key);
              if (document.hidden || state.view !== "activity") {
                const author = resolveAuthor(c.uid, c);
                dispatchWebNotification({
                  key,
                  title: `${author.displayName} commented`,
                  body: c.text || "Commented on your post",
                  url: `/#post-${postId}`,
                  icon: author.photoURL
                });
              }
            });
          }
        }

        renderMainContent();
        if (state.lightboxPostId === postId && !$("#lightboxModal").hidden) {
          openLightbox(postId);
        }
      },
      () => {}
    );
    state.commentUnsubscribes.set(postId, unsub);
  });
}

    const postsQuery = fsMod.query(fsMod.collection(db, "posts"), fsMod.orderBy("createdAt", "desc"), fsMod.limit(50));
    state.unsubscribeFeed = fsMod.onSnapshot(postsQuery, (snap) => {
      const prevComments = new Map(state.posts.map((p) => [p.id, p.comments || []]));
      const nextPosts = snap.docs.map((d) => ({
        id: d.id,
        ...readDocData(d),
        comments: prevComments.get(d.id) || []
      }));
      state.posts = nextPosts;
      state.feedLoading = false;

      const myUid = state.user?.uid;
      if (myUid) {
        if (!state.alerts.seeded.likes) {
          nextPosts.forEach((p) => {
            if (p.uid !== myUid) return;
            (Array.isArray(p.likes) ? p.likes : []).forEach((uid) => {
              if (uid && uid !== myUid) state.alerts.seenActivityKeys.add(`like:${p.id}:${uid}`);
            });
          });
          state.alerts.seeded.likes = true;
        } else {
          nextPosts.forEach((p) => {
            if (p.uid !== myUid) return;
            (Array.isArray(p.likes) ? p.likes : []).forEach((uid) => {
              if (!uid || uid === myUid) return;
              const key = `like:${p.id}:${uid}`;
              if (state.alerts.seenActivityKeys.has(key)) return;
              state.alerts.seenActivityKeys.add(key);
              if (document.hidden || state.view !== "activity") {
                const author = resolveAuthor(uid, {});
                dispatchWebNotification({
                  key,
                  title: `${author.displayName} liked your post`,
                  body: p.caption || "Tap to view your post",
                  url: `/#post-${p.id}`,
                  icon: author.photoURL
                });
              }
            });
          });
        }
      }

      syncCommentListeners(db, fsMod, nextPosts);
      renderAll();
      consumePendingHashPost();
    });
  } catch (err) {
    console.warn("Firebase failed to initialize:", err);
    state.mode = "local";
    state.feedLoading = false;
    loadUserExtras();
    renderAll();
    consumePendingHashPost();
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
    btn.addEventListener("click", () => {
      if (btn.dataset.view === "profile") openProfile(null);
      else setView(btn.dataset.view);
    })
  );

  $("#activityTopBtn")?.addEventListener("click", () => setView("activity"));
  $("#messagesTopBtn")?.addEventListener("click", () => setView("messages"));
  $("#topAvatar")?.addEventListener("click", () => openProfile(null));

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
  ["#newPostSidebar", "#newPostTop", "#newPostMobile", "#emptyCreate", "#profileHeaderCreateBtn"].forEach((sel) => {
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

  $("#alertsToggleBtn")?.addEventListener("click", toggleNotificationAlerts);
  $("#alertsProfileBtn")?.addEventListener("click", toggleNotificationAlerts);

  ["#profileLogoBtn", "#profileHeaderLogoBtn"].forEach((sel) => {
    $(sel)?.addEventListener("click", () => {
      renderLogoModal();
      openModal("logoModal");
    });
  });

  $("#logoOptionsGrid")?.addEventListener("click", (e) => {
    const card = e.target.closest("[data-logo-option]");
    if (!card) return;
    selectLogoOption(card.dataset.logoOption);
  });

  $("#logoResetBtn")?.addEventListener("click", () => {
    selectLogoOption(DEFAULT_LOGO_ID);
  });

  function updateCreateTypeUi() {
    $$("[data-create-type]").forEach((b) =>
      b.classList.toggle("active", b.dataset.createType === state.createType)
    );
    $("#postModalTitle").textContent = state.createType === "story" ? "Add to story" : "New post";
    $("#publishBtn").textContent = state.createType === "story" ? "Add to story" : "Share";
    const storyRatioBtn = $('#aspectStrip [data-aspect="9:16"]');
    if (storyRatioBtn) {
      storyRatioBtn.hidden = state.createType !== "story";
    }
    if (state.createType === "post" && state.crop.aspect === "9:16") {
      state.crop.aspect = "original";
    }
    if (state.crop.naturalWidth) {
      renderCropPreview();
    }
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
    resetCropState({ aspect: state.createType === "story" ? "9:16" : "original" });
    const img = $("#previewImage");
    img.onload = () => {
      state.crop.naturalWidth = img.naturalWidth || img.width || 1;
      state.crop.naturalHeight = img.naturalHeight || img.height || 1;
      $("#imagePreview").hidden = false;
      renderCropPreview();
    };
    img.src = state.selectedFileDataUrl;
  });

  $("#removeImage")?.addEventListener("click", () => {
    $("#postImage").value = "";
    state.selectedFileObj = null;
    state.selectedFileDataUrl = null;
    resetCropState();
    $("#previewImage").src = "";
    $("#previewImage").removeAttribute("style");
    $("#cropStage")?.removeAttribute("style");
    $("#imagePreview").hidden = true;
  });

  $("#aspectStrip")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-aspect]");
    if (!btn) return;
    state.crop.aspect = btn.dataset.aspect;
    state.crop.panX = 0;
    state.crop.panY = 0;
    renderCropPreview();
  });

  $("#cropZoomInput")?.addEventListener("input", () => {
    state.crop.zoom = Number($("#cropZoomInput").value) || 1;
    renderCropPreview();
  });

  $("#cropResetBtn")?.addEventListener("click", () => {
    state.crop.aspect = state.createType === "story" ? "9:16" : "original";
    state.crop.zoom = 1;
    state.crop.panX = 0;
    state.crop.panY = 0;
    renderCropPreview();
  });

  let cropDrag = { active: false, pointerId: null, startX: 0, startY: 0, basePanX: 0, basePanY: 0 };
  const cropStage = $("#cropStage");
  cropStage?.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (!state.crop.naturalWidth) return;
    cropDrag = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      basePanX: state.crop.panX,
      basePanY: state.crop.panY
    };
    cropStage.classList.add("dragging");
    cropStage.setPointerCapture?.(e.pointerId);
  });
  cropStage?.addEventListener("pointermove", (e) => {
    if (!cropDrag.active || e.pointerId !== cropDrag.pointerId) return;
    state.crop.panX = cropDrag.basePanX + (e.clientX - cropDrag.startX);
    state.crop.panY = cropDrag.basePanY + (e.clientY - cropDrag.startY);
    renderCropPreview();
  });
  ["pointerup", "pointercancel"].forEach((evt) => {
    cropStage?.addEventListener(evt, (e) => {
      if (cropDrag.active && e.pointerId === cropDrag.pointerId) {
        cropDrag.active = false;
        cropStage.classList.remove("dragging");
        cropStage.releasePointerCapture?.(e.pointerId);
      }
    });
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
    const quickAdd = e.target.closest("#storyQuickAddBtn");
    if (quickAdd) {
      state.createType = "story";
      updateCreateTypeUi();
      openModal("postModal");
      return;
    }
    const addBtn = e.target.closest("#storyAddBtn");
    if (addBtn) {
      const own = getOwnStories();
      if (own.length) {
        const ownGroup = {
          uid: state.user.uid,
          isOwn: true,
          stories: own
        };
        openStoryViewer([ownGroup], 0, 0);
      } else {
        state.createType = "story";
        updateCreateTypeUi();
        openModal("postModal");
      }
      return;
    }
    const friendBtn = e.target.closest("[data-open-story-uid]");
    if (friendBtn) {
      const groups = getFriendStoryGroups();
      const idx = groups.findIndex((g) => g.uid === friendBtn.dataset.openStoryUid);
      if (idx >= 0) openStoryViewer(groups, idx, 0);
    }
  });

  $("#storyPrevBtn")?.addEventListener("click", prevStorySlide);
  $("#storyNextBtn")?.addEventListener("click", nextStorySlide);
  $("#storyPauseBtn")?.addEventListener("click", toggleStoryPause);
  $("#storyDeleteBtn")?.addEventListener("click", () => {
    requestDeleteStory(getCurrentStoryRef().story);
  });
  $("#storyOwnerAddBtn")?.addEventListener("click", () => {
    closeModal("storyModal");
    state.createType = "story";
    updateCreateTypeUi();
    openModal("postModal");
  });

  let storyHoldTimer = null;
  let storyDidHold = false;
  $("#storyMediaStage")?.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    storyDidHold = false;
    clearTimeout(storyHoldTimer);
    storyHoldTimer = setTimeout(() => {
      storyDidHold = true;
      pauseStory();
    }, 160);
  });
  ["pointerup", "pointercancel"].forEach((evt) => {
    $("#storyMediaStage")?.addEventListener(evt, () => {
      clearTimeout(storyHoldTimer);
      if (storyDidHold) {
        resumeStory();
      }
    });
  });
  $("#storyTapPrev")?.addEventListener("click", () => {
    if (storyDidHold) {
      storyDidHold = false;
      return;
    }
    prevStorySlide();
  });
  $("#storyTapNext")?.addEventListener("click", () => {
    if (storyDidHold) {
      storyDidHold = false;
      return;
    }
    nextStorySlide();
  });

  $("#storyReplyInput")?.addEventListener("focus", () => pauseStory());
  $("#storyReplyInput")?.addEventListener("blur", () => resumeStory());

  $$("[data-story-react]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const { story } = getCurrentStoryRef();
      if (!story) return;
      const emoji = btn.dataset.storyReact;
      const author = resolveAuthor(story.uid, story);
      const res = await sendChatMessage(
        { text: `Reacted ${emoji} to your story` },
        {
          partner: {
            uid: story.uid,
            displayName: author.displayName,
            username: author.username,
            photoURL: author.photoURL
          }
        }
      );
      if (res.ok) {
        showToast(`Sent ${emoji} to ${author.displayName}.`);
      }
    })
  );

  $("#storyReplyForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("#storyReplyInput");
    const text = input.value.trim();
    if (!text) return;
    const { story } = getCurrentStoryRef();
    if (!story) return;
    const author = resolveAuthor(story.uid, story);
    const res = await sendChatMessage(
      { text: `Replied to story: ${text}` },
      {
        partner: {
          uid: story.uid,
          displayName: author.displayName,
          username: author.username,
          photoURL: author.photoURL
        }
      }
    );
    if (res.ok) {
      input.value = "";
      closeModal("storyModal");
      showToast(`Reply sent to ${author.displayName}.`);
    }
  });

  // Feed Interactions
  $("#feed")?.addEventListener("click", async (e) => {
    const avatarBtn = e.target.closest("[data-avatar-uid]");
    if (avatarBtn) {
      const uid = avatarBtn.dataset.avatarUid;
      if (uid === state.user?.uid) {
        const own = getOwnStories();
        if (own.length) {
          openStoryViewer([{ uid, isOwn: true, stories: own }], 0, 0);
        } else {
          openProfile(null);
        }
        return;
      }
      const friendGroups = getFriendStoryGroups();
      const idx = friendGroups.findIndex((g) => g.uid === uid);
      if (idx >= 0) {
        openStoryViewer(friendGroups, idx, 0);
      } else {
        openProfile(uid);
      }
      return;
    }

    const profileTrigger = e.target.closest("[data-profile-uid]");
    if (profileTrigger) {
      openProfile(profileTrigger.dataset.profileUid);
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
    else if (action === "delete-comment") {
      await deleteComment(actionBtn.dataset.postId, actionBtn.dataset.commentId);
    } else if (action === "dm-author") {
      const post = state.posts.find((p) => p.id === id);
      if (post?.uid) {
        const author = resolveAuthor(post.uid, post);
        await startOrOpenThread({
          uid: post.uid,
          displayName: author.displayName,
          username: author.username,
          photoURL: author.photoURL
        });
      }
    } else if (action === "edit") {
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
    } else if (action === "copy-link") {
      copyPostDeepLink(id);
    } else if (action === "share") {
      openShareModal(id);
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
  $("#photoGrid")?.addEventListener("click", async (e) => {
    const acceptBtn = e.target.closest("[data-friend-accept]");
    if (acceptBtn) {
      await acceptFriendRequest(acceptBtn.dataset.friendAccept);
      return;
    }
    const declineBtn = e.target.closest("[data-friend-decline]");
    if (declineBtn) {
      declineOrRemoveFriend(declineBtn.dataset.friendDecline);
      return;
    }
    const addBtn = e.target.closest("[data-friend-add]");
    if (addBtn) {
      await sendFriendRequest(addBtn.dataset.friendAdd);
      return;
    }
    const cancelBtn = e.target.closest("[data-friend-cancel]");
    if (cancelBtn) {
      declineOrRemoveFriend(cancelBtn.dataset.friendCancel);
      return;
    }
    const removeBtn = e.target.closest("[data-friend-remove]");
    if (removeBtn) {
      declineOrRemoveFriend(removeBtn.dataset.friendRemove, {
        confirmRemove: true,
        label: removeBtn.dataset.friendName || "this friend"
      });
      return;
    }
    const dmBtn = e.target.closest("[data-quick-dm]");
    if (dmBtn) {
      const friend = getFriendsList().find((f) => f.uid === dmBtn.dataset.quickDm);
      if (friend) startOrOpenThread(friend);
      return;
    }
    const profileBtn = e.target.closest("[data-open-profile]");
    if (profileBtn) {
      openProfile(profileBtn.dataset.openProfile);
      return;
    }
    const tile = e.target.closest("[data-action='open-lightbox']");
    if (tile) openLightbox(tile.dataset.id);
  });

  $("#activityView")?.addEventListener("click", async (e) => {
    const acceptBtn = e.target.closest("[data-friend-accept]");
    if (acceptBtn) {
      await acceptFriendRequest(acceptBtn.dataset.friendAccept);
      return;
    }
    const declineBtn = e.target.closest("[data-friend-decline]");
    if (declineBtn) {
      declineOrRemoveFriend(declineBtn.dataset.friendDecline);
      return;
    }
    const profileBtn = e.target.closest("[data-open-profile]");
    if (profileBtn) {
      openProfile(profileBtn.dataset.openProfile);
      return;
    }
    const row = e.target.closest("[data-action='open-lightbox']");
    if (row) openLightbox(row.dataset.id);
  });

  // Lightbox
  $("#lightboxComments")?.addEventListener("click", async (e) => {
    const delBtn = e.target.closest("[data-action='delete-comment']");
    if (delBtn) {
      await deleteComment(delBtn.dataset.postId, delBtn.dataset.commentId);
      return;
    }
    const profileBtn = e.target.closest("[data-profile-uid]");
    if (profileBtn) {
      closeModal("lightboxModal");
      openProfile(profileBtn.dataset.profileUid);
    }
  });
  ["#lightboxAvatar", "#lightboxName"].forEach((sel) => {
    $(sel)?.addEventListener("click", (e) => {
      const uid = e.currentTarget.dataset.lightboxUid;
      if (!uid) return;
      closeModal("lightboxModal");
      openProfile(uid);
    });
  });
  $("#lightboxLikeBtn")?.addEventListener("click", () => {
    if (state.lightboxPostId) toggleLike(state.lightboxPostId);
  });
  $("#lightboxSaveBtn")?.addEventListener("click", () => {
    if (state.lightboxPostId) toggleSave(state.lightboxPostId);
  });
  $("#lightboxFocusComment")?.addEventListener("click", () => $("#lightboxCommentInput")?.focus());
  $("#lightboxShareBtn")?.addEventListener("click", () => {
    if (state.lightboxPostId) openShareModal(state.lightboxPostId);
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

  // Share Modal Events
  $("#shareSearchInput")?.addEventListener("input", () => {
    renderShareFriendList($("#shareSearchInput").value);
  });
  $("#shareFriendList")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-share-to-uid]");
    if (!btn || !state.sharePostId) return;
    const friend = getFriendsList().find((f) => f.uid === btn.dataset.shareToUid);
    const post = state.posts.find((p) => p.id === state.sharePostId);
    if (!friend || !post) return;
    const author = resolveAuthor(post.uid, post);
    const text = formatSharedPostMessage({
      postId: post.id,
      authorUsername: author.username,
      caption: post.caption
    });
    const isCloudinary = /^https:\/\/res\.cloudinary\.com\/llgo3roe\/image\/upload\//.test(post.imageURL || "");
    const imageURL = state.mode === "firebase" ? (isCloudinary ? post.imageURL : "") : post.imageURL;
    state.replyingTo = null;
    const res = await sendChatMessage({ text, imageURL }, { partner: friend });
    if (res.ok) {
      closeModal("shareModal");
      showToast(`Sent post to ${friend.displayName}.`);
    }
  });
  $("#shareCopyLinkBtn")?.addEventListener("click", () => {
    if (!state.sharePostId) return;
    copyPostDeepLink(state.sharePostId);
    closeModal("shareModal");
  });

  // Profile & Profile Photo
  $("#profileBackBtn")?.addEventListener("click", () => {
    state.viewedProfileUid = null;
    setView(state.previousView && state.previousView !== "profile" ? state.previousView : "home");
  });
  $("#profileFriendBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const targetUid = btn.dataset.friendUid;
    const status = btn.dataset.friendStatus;
    if (!targetUid) return;
    if (status === "pending_received") {
      await acceptFriendRequest(targetUid);
    } else if (status === "pending_sent") {
      declineOrRemoveFriend(targetUid);
    } else if (status === "accepted") {
      declineOrRemoveFriend(targetUid, {
        confirmRemove: true,
        label: btn.dataset.friendName || "this friend"
      });
    } else {
      await sendFriendRequest(targetUid);
    }
  });
  $("#profileDeclineFriendBtn")?.addEventListener("click", (e) => {
    const targetUid = e.currentTarget.dataset.friendUid;
    if (targetUid) declineOrRemoveFriend(targetUid);
  });
  $("#profileMessageBtn")?.addEventListener("click", async () => {
    if (!isViewingFriendProfile()) return;
    const targetUid = state.viewedProfileUid;
    const fallback =
      state.posts.find((p) => p.uid === targetUid) ||
      state.stories.find((s) => s.uid === targetUid) ||
      state.friends.find((f) => f.uid === targetUid) ||
      {};
    const friend = resolveAuthor(targetUid, fallback);
    await startOrOpenThread({
      uid: targetUid,
      displayName: friend.displayName,
      username: friend.username,
      photoURL: friend.photoURL
    });
  });
  $("#profileEditBtn")?.addEventListener("click", openProfileEditor);
  $("#profileHeaderEditBtn")?.addEventListener("click", openProfileEditor);
  $("#profileSignInBtn")?.addEventListener("click", () => openAuth("login"));
  $("#profileHeroAvatarBtn")?.addEventListener("click", () => {
    if (isViewingFriendProfile()) {
      const friendGroups = getFriendStoryGroups();
      const idx = friendGroups.findIndex((g) => g.uid === state.viewedProfileUid);
      if (idx >= 0) openStoryViewer(friendGroups, idx, 0);
      return;
    }
    if (state.user) openProfileEditor();
    else openAuth("login");
  });
  $("#profileShareBtn")?.addEventListener("click", () => {
    navigator.clipboard?.writeText(location.href).catch(() => {});
    showToast("Profile link copied.");
  });
  $("#profileAuthBtn")?.addEventListener("click", handleSignOut);
  $("#profileHeaderAuthBtn")?.addEventListener("click", handleSignOut);
  $("#profilePostsBtn")?.addEventListener("click", () => {
    state.profileTab = "posts";
    renderMainContent();
  });
  $("#profileFriendsBtn")?.addEventListener("click", () => {
    state.profileTab = "friends";
    renderMainContent();
  });
  $("#profileSavedBtn")?.addEventListener("click", () => {
    state.profileTab = "saved";
    renderMainContent();
  });
  $$(".profile-tab").forEach((tab) =>
    tab.addEventListener("click", () => {
      state.profileTab = tab.dataset.profileTab;
      renderMainContent();
    })
  );

  $("#editDisplayName")?.addEventListener("input", syncAvatarPreviewMeta);
  $("#editUsername")?.addEventListener("input", syncAvatarPreviewMeta);

  $("#editAvatarInput")?.addEventListener("change", () => {
    const file = $("#editAvatarInput").files[0];
    $("#profileError").textContent = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      $("#profileError").textContent = "Choose a JPG, PNG, or WebP image.";
      $("#editAvatarInput").value = "";
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      $("#profileError").textContent = "Choose a photo smaller than 8 MB.";
      $("#editAvatarInput").value = "";
      return;
    }
    state.selectedAvatarFile = file;
    state.avatarRemoved = false;
    state.selectedAvatarDataUrl = URL.createObjectURL(file);
    resetAvatarCropState();
    const cropImg = $("#avatarCropImg");
    cropImg.onload = () => {
      state.avatarCrop.naturalWidth = cropImg.naturalWidth || cropImg.width || 1;
      state.avatarCrop.naturalHeight = cropImg.naturalHeight || cropImg.height || 1;
      if ($("#avatarCropWrap")) $("#avatarCropWrap").hidden = false;
      renderAvatarCropPreview();
    };
    cropImg.src = state.selectedAvatarDataUrl;
    $("#removeAvatarBtn").hidden = false;
  });

  $("#avatarCropZoom")?.addEventListener("input", () => {
    state.avatarCrop.zoom = Number($("#avatarCropZoom").value) || 1;
    renderAvatarCropPreview();
  });

  $("#avatarCropResetBtn")?.addEventListener("click", () => {
    state.avatarCrop.zoom = 1;
    state.avatarCrop.panX = 0;
    state.avatarCrop.panY = 0;
    renderAvatarCropPreview();
  });

  let avatarDrag = { active: false, pointerId: null, startX: 0, startY: 0, basePanX: 0, basePanY: 0 };
  const avatarStage = $("#avatarCropStage");
  avatarStage?.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (!state.avatarCrop.naturalWidth) return;
    avatarDrag = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      basePanX: state.avatarCrop.panX,
      basePanY: state.avatarCrop.panY
    };
    avatarStage.classList.add("dragging");
    avatarStage.setPointerCapture?.(e.pointerId);
  });
  avatarStage?.addEventListener("pointermove", (e) => {
    if (!avatarDrag.active || e.pointerId !== avatarDrag.pointerId) return;
    state.avatarCrop.panX = avatarDrag.basePanX + (e.clientX - avatarDrag.startX);
    state.avatarCrop.panY = avatarDrag.basePanY + (e.clientY - avatarDrag.startY);
    renderAvatarCropPreview();
  });
  ["pointerup", "pointercancel"].forEach((evt) => {
    avatarStage?.addEventListener(evt, (e) => {
      if (avatarDrag.active && e.pointerId === avatarDrag.pointerId) {
        avatarDrag.active = false;
        avatarStage.classList.remove("dragging");
        avatarStage.releasePointerCapture?.(e.pointerId);
      }
    });
  });

  $("#removeAvatarBtn")?.addEventListener("click", () => {
    state.selectedAvatarFile = null;
    state.selectedAvatarDataUrl = "";
    state.avatarRemoved = true;
    resetAvatarCropState();
    $("#editAvatarInput").value = "";
    if ($("#avatarCropWrap")) $("#avatarCropWrap").hidden = true;
    if ($("#avatarCropImg")) {
      $("#avatarCropImg").src = "";
      $("#avatarCropImg").removeAttribute("style");
    }
    setAvatar($("#editAvatarPreview"), $("#editDisplayName").value || "Y", "");
    $("#removeAvatarBtn").hidden = true;
  });

  $("#profileForm")?.addEventListener("submit", handleProfileSave);

  // Messages & Notes Strip
  $("#threadSearchInput")?.addEventListener("input", () => {
    state.threadSearch = $("#threadSearchInput").value;
    renderInboxList();
  });

  $("#notesStrip")?.addEventListener("click", async (e) => {
    if (e.target.closest("#editOwnNoteBtn")) {
      $("#noteInput").value = state.myNote || "";
      openModal("noteModal");
      return;
    }
    const friendNoteBtn = e.target.closest("[data-note-uid]");
    if (friendNoteBtn) {
      const uid = friendNoteBtn.dataset.noteUid;
      const note = state.notesByUid?.[uid];
      const friend = resolveAuthor(uid, state.usersByUid?.[uid] || {});
      const thread = await startOrOpenThread({
        uid,
        displayName: friend.displayName,
        username: friend.username,
        photoURL: friend.photoURL
      });
      if (thread && note?.text) {
        state.replyingTo = {
          threadId: thread.id,
          msgId: "",
          senderUid: uid,
          senderName: friend.displayName,
          text: `Note: ${note.text}`
        };
        renderChatThread();
        $("#chatInput")?.focus();
      }
    }
  });

  const toggleChatDetails = () => {
    if (!state.activeThreadId) return;
    state.chatDetailsOpen = !state.chatDetailsOpen;
    renderChatThread();
  };
  $("#chatThreadProfileBtn")?.addEventListener("click", toggleChatDetails);
  $("#chatDetailsToggleBtn")?.addEventListener("click", toggleChatDetails);
  $("#closeChatDetailsBtn")?.addEventListener("click", () => {
    state.chatDetailsOpen = false;
    renderChatThread();
  });

  $("#chatVoiceCallBtn")?.addEventListener("click", () => startCallForActiveThread("audio"));
  $("#chatVideoCallBtn")?.addEventListener("click", () => startCallForActiveThread("video"));
  $("#incomingCallAcceptBtn")?.addEventListener("click", () => callCtrl.acceptIncomingCall());
  $("#incomingCallDeclineBtn")?.addEventListener("click", () => callCtrl.declineIncomingCall());
  $("#callMuteBtn")?.addEventListener("click", () => callCtrl.toggleMute());
  $("#callCameraBtn")?.addEventListener("click", () => callCtrl.toggleCamera());
  $("#callFlipBtn")?.addEventListener("click", () => callCtrl.switchCamera());
  $("#callHangupBtn")?.addEventListener("click", () => callCtrl.hangUp());

  $("#noteForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const noteText = $("#noteInput").value.trim();
    if (state.mode === "firebase" && state.firebase && state.user) {
      try {
        const { db, mods } = state.firebase;
        await mods.setDoc(mods.doc(db, "notes", state.user.uid), {
          uid: state.user.uid,
          text: noteText,
          updatedAt: mods.serverTimestamp()
        });
      } catch (err) {
        showToast(err?.message || "Could not save note.");
        return;
      }
    }
    state.myNote = noteText;
    if (state.user?.uid) {
      state.notesByUid[state.user.uid] = { uid: state.user.uid, text: noteText, updatedAt: Date.now() };
    }
    saveUserExtras();
    closeModal("noteModal");
    renderMessagesView();
    showToast("Note saved.");
  });

  $("#clearNoteBtn")?.addEventListener("click", async () => {
    if (state.mode === "firebase" && state.firebase && state.user) {
      try {
        await state.firebase.mods.deleteDoc(state.firebase.mods.doc(state.firebase.db, "notes", state.user.uid));
      } catch {
        // Ignore if doc absent
      }
    }
    state.myNote = "";
    if (state.user?.uid) delete state.notesByUid[state.user.uid];
    saveUserExtras();
    closeModal("noteModal");
    renderMessagesView();
    showToast("Note cleared.");
  });

  function renderMemberPickList(queryTerm = "") {
    const clean = queryTerm.trim().replace(/^@/, "").toLowerCase();
    const friends = getFriendsList().filter((f) => {
      if (!clean) return true;
      return `${f.displayName || ""} ${f.username || ""}`.toLowerCase().includes(clean);
    });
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
      : `<p style="color:var(--ink-muted);font-size:13px;margin:4px 0">${
          clean
            ? "No matching registered friends found."
            : state.mode === "firebase"
              ? "No other registered friends found yet."
              : "Enter a friend's name or username above to start chatting."
        }</p>`;
  }

  ["#newMessageBtn", "#chatEmptyNewBtn"].forEach((sel) => {
    $(sel)?.addEventListener("click", () => {
      if (state.mode === "firebase" && !state.user) {
        openAuth("login");
        showToast("Sign in first to start a conversation.");
        return;
      }
      $("#customChatInput").value = "";
      $("#newMessageError").textContent = "";
      renderMemberPickList("");
      openModal("newMessageModal");
    });
  });

  $("#customChatInput")?.addEventListener("input", () => {
    $("#newMessageError").textContent = "";
    renderMemberPickList($("#customChatInput").value);
  });

  $("#customChatForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const raw = $("#customChatInput").value.trim();
    if (!raw) return;
    const clean = raw.replace(/^@/, "");
    const normalized = clean.toLowerCase();
    const matched = getFriendsList().find(
      (f) =>
        (f.username && f.username.toLowerCase() === normalized) ||
        (f.displayName && f.displayName.toLowerCase() === normalized)
    );

    if (matched) {
      closeModal("newMessageModal");
      await startOrOpenThread(matched);
      return;
    }

    if (state.mode === "firebase") {
      $("#newMessageError").textContent = `No SaySeone user found matching "@${clean}". Choose a friend below.`;
      return;
    }

    closeModal("newMessageModal");
    await startOrOpenThread({ displayName: clean, username: sanitizeUsername(clean) || "friend" });
  });

  $("#memberPickList")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-pick-friend]");
    if (!btn) return;
    const friend = getFriendsList().find((f) => f.uid === btn.dataset.pickFriend);
    if (!friend) return;
    closeModal("newMessageModal");
    await startOrOpenThread(friend);
  });

  async function clearThreadForCurrentUser(targetThreadId) {
    if (!targetThreadId) return;
    if (state.mode === "firebase" && state.firebase && state.user) {
      try {
        const { db, mods } = state.firebase;
        await mods.updateDoc(mods.doc(db, "conversations", targetThreadId), {
          [`hiddenFor.${state.user.uid}`]: Date.now(),
          [`unreadCounts.${state.user.uid}`]: 0
        });
      } catch (err) {
        showToast(err?.message || "Could not clear conversation.");
        return;
      }
    }
    state.threads = state.threads.filter((t) => t.id !== targetThreadId);
    state.chatDetailsOpen = false;
    state.pendingChatAttachment = null;
    state.activeThreadId = state.threads[0]?.id || null;
    if (state.activeThreadId && state.mode === "firebase" && state.firebase) {
      subscribeActiveThreadMessages(state.firebase.db, state.firebase.mods, state.activeThreadId);
    }
    $("#messageLayout").dataset.mobilePane = "inbox";
    syncShellState();
    saveUserExtras();
    renderUnreadCounts();
    renderMessagesView();
    showToast("Chat cleared.");
  }

  $("#inboxList")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-thread-id]");
    if (!row) return;
    if (state.activeThreadId && state.activeThreadId !== row.dataset.threadId) {
      const prev = state.threads.find((t) => t.id === state.activeThreadId);
      if (prev) signalTyping(prev, false);
      state.pendingChatAttachment = null;
    }
    state.activeThreadId = row.dataset.threadId;
    saveUserExtras();
    if (state.mode === "firebase" && state.firebase) {
      subscribeActiveThreadMessages(state.firebase.db, state.firebase.mods, state.activeThreadId);
    }
    $("#messageLayout").dataset.mobilePane = "chat";
    syncShellState();
    renderMessagesView();
  });

  $("#chatBackBtn")?.addEventListener("click", () => {
    const currentThread = state.threads.find((t) => t.id === state.activeThreadId);
    if (currentThread) signalTyping(currentThread, false);
    state.replyingTo = null;
    state.chatDetailsOpen = false;
    $("#messageLayout").dataset.mobilePane = "inbox";
    syncShellState();
    renderChatThread();
  });

  $("#chatDetailsBody")?.addEventListener("click", async (e) => {
    const tabBtn = e.target.closest("[data-details-tab]");
    if (tabBtn) {
      state.chatDetailsTab = tabBtn.dataset.detailsTab;
      renderChatThread();
      return;
    }

    const previewBtn = e.target.closest("[data-preview-image-url]");
    if (previewBtn) {
      const thread = state.threads.find((t) => t.id === state.activeThreadId);
      openMediaPreviewModal({
        imageURL: previewBtn.dataset.previewImageUrl,
        title: thread?.name || "Shared photo",
        caption: previewBtn.dataset.previewCaption || ""
      });
      return;
    }

    const voiceBtn = e.target.closest("[data-play-voice]");
    if (voiceBtn) {
      toggleVoicePlayback(voiceBtn.dataset.playVoice, voiceBtn.dataset.voiceUrl);
      return;
    }

    const sharedBtn = e.target.closest("[data-open-shared-post]");
    if (sharedBtn) {
      const postId = sharedBtn.dataset.openSharedPost;
      if (state.posts.some((p) => p.id === postId)) {
        openLightbox(postId);
      } else {
        showToast("This post is no longer available.");
      }
      return;
    }

    const actionBtn = e.target.closest("[data-details-action]");
    if (!actionBtn) return;
    const action = actionBtn.dataset.detailsAction;
    const thread = state.threads.find((t) => t.id === state.activeThreadId);
    if (!thread) return;
    const myUid = state.user?.uid || "local-you";
    const partnerUid = getPartnerUidFromThread(thread, myUid);

    if (action === "call-audio") {
      startCallForActiveThread("audio");
    } else if (action === "call-video") {
      startCallForActiveThread("video");
    } else if (action === "view-profile") {
      if (partnerUid) {
        state.chatDetailsOpen = false;
        openProfile(partnerUid);
      }
    } else if (action === "unpin") {
      if (state.mode === "firebase" && state.firebase) {
        try {
          await state.firebase.mods.updateDoc(
            state.firebase.mods.doc(state.firebase.db, "conversations", thread.id),
            { pinnedMessageId: null }
          );
        } catch (err) {
          showToast(err?.message || "Could not unpin message.");
          return;
        }
      }
      thread.pinnedMessageId = null;
      saveUserExtras();
      renderChatThread();
    } else if (action === "toggle-mute") {
      const nextMuted = !Boolean(thread.mutedBy?.[myUid]);
      if (state.mode === "firebase" && state.firebase) {
        try {
          await state.firebase.mods.updateDoc(
            state.firebase.mods.doc(state.firebase.db, "conversations", thread.id),
            { [`mutedBy.${myUid}`]: nextMuted }
          );
        } catch (err) {
          showToast(err?.message || "Could not update alerts.");
          return;
        }
      }
      thread.mutedBy = { ...(thread.mutedBy || {}), [myUid]: nextMuted };
      saveUserExtras();
      renderInboxList();
      renderChatThread();
      showToast(nextMuted ? "Chat alerts muted." : "Chat alerts unmuted.");
    } else if (action === "clear-chat") {
      openConfirm({
        title: "Clear chat?",
        message:
          state.mode === "firebase"
            ? "This conversation will be cleared from your inbox until new messages arrive."
            : "This chat history will be removed from this device.",
        confirmLabel: "Clear",
        onConfirm: () => clearThreadForCurrentUser(thread.id)
      });
    } else if (action === "friend-action" && partnerUid) {
      const rel = getFriendshipStatus(state.friendships, state.user?.uid, partnerUid);
      if (rel.status === "pending_received") {
        await acceptFriendRequest(partnerUid);
      } else if (rel.status === "pending_sent") {
        declineOrRemoveFriend(partnerUid);
      } else if (rel.status === "accepted") {
        declineOrRemoveFriend(partnerUid, {
          confirmRemove: true,
          label: thread.name || "this friend"
        });
      } else {
        await sendFriendRequest(partnerUid);
      }
    }
  });

  $("#chatInput")?.addEventListener("input", () => {
    const hasText = Boolean($("#chatInput").value.trim());
    $("#chatForm")?.classList.toggle("has-text", hasText);
    const thread = state.threads.find((t) => t.id === state.activeThreadId);
    if (!thread) return;
    signalTyping(thread, hasText);
  });

  $("#chatInput")?.addEventListener("blur", () => {
    const thread = state.threads.find((t) => t.id === state.activeThreadId);
    if (thread) signalTyping(thread, false);
  });

  $("#chatForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("#chatInput");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    $("#chatForm")?.classList.remove("has-text");
    const res = await sendChatMessage({ text });
    if (!res.ok && !input.value) {
      input.value = text;
      $("#chatForm")?.classList.add("has-text");
    }
  });

  $("#chatHeartBtn")?.addEventListener("click", async () => {
    await sendChatMessage({ text: "❤️" });
  });

  $("#chatPhotoInput")?.addEventListener("change", () => {
    const file = $("#chatPhotoInput").files[0];
    $("#chatPhotoInput").value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      showToast("Choose a JPG, PNG, or WebP photo.");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      showToast("Photo must be 8 MB or smaller.");
      return;
    }
    state.pendingChatAttachment = {
      type: "photo",
      file,
      previewUrl: URL.createObjectURL(file),
      fileName: file.name || "photo.jpg",
      fileSizeBytes: file.size || 0,
      mimeType: file.type
    };
    renderPendingAttachmentBar();
    $("#chatAttachmentCaption")?.focus();
  });

  $("#chatFileInput")?.addEventListener("change", () => {
    const file = $("#chatFileInput").files[0];
    $("#chatFileInput").value = "";
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      showToast("Files can be up to 10 MB.");
      return;
    }
    const isPhoto = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
    state.pendingChatAttachment = {
      type: isPhoto ? "photo" : "file",
      file,
      previewUrl: isPhoto ? URL.createObjectURL(file) : "",
      fileName: file.name || "attachment",
      fileSizeBytes: file.size || 0,
      mimeType: file.type || "application/octet-stream"
    };
    renderPendingAttachmentBar();
    $("#chatAttachmentCaption")?.focus();
  });

  $("#chatAttachmentCancelBtn")?.addEventListener("click", () => {
    if (state.pendingChatAttachment?.previewUrl) {
      URL.revokeObjectURL(state.pendingChatAttachment.previewUrl);
    }
    state.pendingChatAttachment = null;
    renderPendingAttachmentBar();
  });

  $("#chatAttachmentCaption")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      $("#chatAttachmentSendBtn")?.click();
    }
  });

  $("#chatAttachmentSendBtn")?.addEventListener("click", async () => {
    const att = state.pendingChatAttachment;
    if (!att) return;
    const btn = $("#chatAttachmentSendBtn");
    const caption = ($("#chatAttachmentCaption")?.value || "").trim();
    setBusy(btn, true, "Sending…");
    try {
      if (att.type === "photo") {
        let imageURL;
        if (state.mode === "firebase") {
          const uploaded = await uploadToCloudinary(att.file, "image");
          imageURL = uploaded.secure_url;
        } else {
          imageURL = await compressImageToDataUrl(att.file, "none", 720);
        }
        const res = await sendChatMessage({ kind: "photo", imageURL, text: caption });
        if (!res.ok) return;
      } else {
        let fileURL;
        if (state.mode === "firebase") {
          const uploaded = await uploadToCloudinary(att.file, "auto");
          fileURL = uploaded.secure_url;
        } else {
          if (att.fileSizeBytes > 2 * 1024 * 1024) {
            showToast("In offline demo mode, files can be up to 2 MB.");
            return;
          }
          fileURL = await readFileAsDataUrl(att.file);
        }
        const res = await sendChatMessage({
          kind: "file",
          text: caption,
          fileURL,
          fileName: att.fileName,
          fileSizeBytes: att.fileSizeBytes,
          mimeType: att.mimeType
        });
        if (!res.ok) return;
      }
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      state.pendingChatAttachment = null;
      renderPendingAttachmentBar();
    } catch (err) {
      showToast(err?.message || "Could not send attachment.");
    } finally {
      setBusy(btn, false);
    }
  });

  function stopVoiceRecorderUi() {
    clearInterval(state.voiceNote.timer);
    state.voiceNote.timer = null;
    if (state.voiceNote.stream) {
      state.voiceNote.stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore track stop failure
        }
      });
      state.voiceNote.stream = null;
    }
    state.voiceNote.recorder = null;
    if ($("#voiceRecordBar")) $("#voiceRecordBar").hidden = true;
    if ($("#chatForm")) $("#chatForm").hidden = false;
    if ($("#voiceRecordTimer")) $("#voiceRecordTimer").textContent = "0:00";
  }

  $("#chatMicBtn")?.addEventListener("click", async () => {
    if (!state.activeThreadId) {
      showToast("Open a conversation first.");
      return;
    }
    if (state.voiceNote.recorder) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      showToast("Voice recording is not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeCandidate = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) =>
        MediaRecorder.isTypeSupported?.(m)
      );
      const recorder = mimeCandidate ? new MediaRecorder(stream, { mimeType: mimeCandidate }) : new MediaRecorder(stream);
      state.voiceNote = {
        recorder,
        stream,
        chunks: [],
        startedAt: Date.now(),
        timer: null,
        cancelled: false
      };
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) state.voiceNote.chunks.push(ev.data);
      };
      recorder.onstop = async () => {
        const wasCancelled = state.voiceNote.cancelled;
        const durationSec = Math.max(1, Math.round((Date.now() - state.voiceNote.startedAt) / 1000));
        const chunks = [...state.voiceNote.chunks];
        const recMime = recorder.mimeType || "audio/webm";
        stopVoiceRecorderUi();
        if (wasCancelled || !chunks.length) return;
        const blob = new Blob(chunks, { type: recMime });
        const ext = recMime.includes("mp4") ? "m4a" : "webm";
        const voiceFile = new File([blob], `voice-${Date.now()}.${ext}`, { type: recMime });
        try {
          let audioURL;
          if (state.mode === "firebase") {
            const uploaded = await uploadToCloudinary(voiceFile, "auto");
            audioURL = uploaded.secure_url;
          } else {
            audioURL = await readFileAsDataUrl(voiceFile);
          }
          await sendChatMessage({
            kind: "audio",
            text: "",
            audioURL,
            audioDurationSec: durationSec,
            mimeType: recMime
          });
        } catch (err) {
          showToast(err?.message || "Could not send voice note.");
        }
      };

      if ($("#voiceRecordBar")) $("#voiceRecordBar").hidden = false;
      if ($("#chatForm")) $("#chatForm").hidden = true;
      if ($("#voiceRecordTimer")) $("#voiceRecordTimer").textContent = "0:00";
      state.voiceNote.timer = setInterval(() => {
        const sec = Math.max(0, Math.floor((Date.now() - state.voiceNote.startedAt) / 1000));
        if ($("#voiceRecordTimer")) $("#voiceRecordTimer").textContent = formatDurationClock(sec);
      }, 400);
      recorder.start();
    } catch {
      stopVoiceRecorderUi();
      showToast("Allow microphone permission to record voice notes.");
    }
  });

  $("#voiceCancelBtn")?.addEventListener("click", () => {
    if (!state.voiceNote.recorder) return;
    state.voiceNote.cancelled = true;
    try {
      state.voiceNote.recorder.stop();
    } catch {
      stopVoiceRecorderUi();
    }
  });

  $("#voiceSendBtn")?.addEventListener("click", () => {
    if (!state.voiceNote.recorder) return;
    state.voiceNote.cancelled = false;
    try {
      state.voiceNote.recorder.stop();
    } catch {
      stopVoiceRecorderUi();
    }
  });

  $("#cancelReplyBtn")?.addEventListener("click", () => {
    state.replyingTo = null;
    renderChatThread();
  });

  $("#unpinBannerBtn")?.addEventListener("click", async () => {
    const thread = state.threads.find((t) => t.id === state.activeThreadId);
    if (!thread) return;
    if (state.mode === "firebase" && state.firebase) {
      try {
        await state.firebase.mods.updateDoc(state.firebase.mods.doc(state.firebase.db, "conversations", thread.id), {
          pinnedMessageId: null
        });
      } catch (err) {
        showToast(err?.message || "Could not unpin message.");
        return;
      }
    }
    thread.pinnedMessageId = null;
    saveUserExtras();
    renderChatThread();
  });

  async function applyMessageReaction(thread, msg, emoji) {
    const myUid = state.user?.uid || "local-you";
    const nextReactions = toggleReactionOnList(msg.reactions, emoji, myUid);
    if (state.mode === "firebase" && state.firebase) {
      try {
        await state.firebase.mods.updateDoc(
          state.firebase.mods.doc(state.firebase.db, "conversations", thread.id, "messages", msg.id),
          { reactions: nextReactions }
        );
      } catch (err) {
        showToast(err?.message || "Could not update reaction.");
        return;
      }
    }
    msg.reactions = nextReactions;
    saveUserExtras();
    renderChatThread();
  }

  $("#chatMessages")?.addEventListener("scroll", updateChatScrollBottomButton, { passive: true });

  $("#chatScrollBottomBtn")?.addEventListener("click", () => {
    const container = $("#chatMessages");
    if (!container) return;
    container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
  });

  $("#chatMessages")?.addEventListener("dblclick", async (e) => {
    if (e.target.closest("a, button, input")) return;
    const bubble = e.target.closest("[data-bubble-msg-id]");
    if (!bubble) return;
    const thread = state.threads.find((t) => t.id === state.activeThreadId);
    const msg = thread?.messages.find((m) => m.id === bubble.dataset.bubbleMsgId);
    if (!thread || !msg) return;
    await applyMessageReaction(thread, msg, "❤️");
  });

  $("#chatMessages")?.addEventListener("click", async (e) => {
    const previewImg = e.target.closest("[data-preview-image-url]");
    if (previewImg) {
      const thread = state.threads.find((t) => t.id === state.activeThreadId);
      openMediaPreviewModal({
        imageURL: previewImg.dataset.previewImageUrl,
        title: thread?.name || "Shared photo",
        caption: previewImg.dataset.previewCaption || ""
      });
      return;
    }

    const voiceBtn = e.target.closest("[data-play-voice]");
    if (voiceBtn) {
      toggleVoicePlayback(voiceBtn.dataset.playVoice, voiceBtn.dataset.voiceUrl);
      return;
    }

    const sharedCard = e.target.closest("[data-open-shared-post]");
    if (sharedCard) {
      const targetPostId = sharedCard.dataset.openSharedPost;
      if (state.posts.some((p) => p.id === targetPostId)) {
        openLightbox(targetPostId);
      } else {
        showToast("This post is no longer available.");
      }
      return;
    }

    const quickHeart = e.target.closest("[data-quick-heart-msg]");
    if (quickHeart) {
      const thread = state.threads.find((t) => t.id === state.activeThreadId);
      const msg = thread?.messages.find((m) => m.id === quickHeart.dataset.quickHeartMsg);
      if (!thread || !msg) return;
      await applyMessageReaction(thread, msg, "❤️");
      return;
    }

    const reactBtn = e.target.closest("[data-toggle-react]");
    if (reactBtn) {
      const thread = state.threads.find((t) => t.id === state.activeThreadId);
      const msg = thread?.messages.find((m) => m.id === reactBtn.dataset.msgId);
      if (!thread || !msg) return;
      await applyMessageReaction(thread, msg, reactBtn.dataset.toggleReact);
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

  $("#msgPopover")?.addEventListener("click", async (e) => {
    const target = state.popoverTarget;
    if (!target) return;
    const thread = state.threads.find((t) => t.id === target.threadId);
    const msg = thread?.messages.find((m) => m.id === target.msgId);
    if (!thread || !msg) return;

    const reactBtn = e.target.closest("[data-react]");
    if (reactBtn) {
      $("#msgPopover").hidden = true;
      await applyMessageReaction(thread, msg, reactBtn.dataset.react);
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
        text: formatThreadSnippet(msg, "Attachment")
      };
      renderChatThread();
      $("#chatInput")?.focus();
    } else if (action === "pin") {
      const nextPinned = thread.pinnedMessageId === msg.id ? null : msg.id;
      if (state.mode === "firebase" && state.firebase) {
        try {
          await state.firebase.mods.updateDoc(state.firebase.mods.doc(state.firebase.db, "conversations", thread.id), {
            pinnedMessageId: nextPinned
          });
        } catch (err) {
          showToast(err?.message || "Could not pin message.");
          return;
        }
      }
      thread.pinnedMessageId = nextPinned;
      saveUserExtras();
      renderChatThread();
      showToast(thread.pinnedMessageId ? "Message pinned." : "Message unpinned.");
    } else if (action === "save") {
      if (msg.text) navigator.clipboard?.writeText(msg.text).catch(() => {});
      showToast("Copied.");
    } else if (action === "delete") {
      if (state.mode === "firebase" && state.firebase) {
        if (msg.senderUid && msg.senderUid !== state.user?.uid) {
          showToast("You can only delete your own messages.");
          return;
        }
        try {
          await state.firebase.mods.deleteDoc(
            state.firebase.mods.doc(state.firebase.db, "conversations", thread.id, "messages", msg.id)
          );
          if (thread.pinnedMessageId === msg.id) {
            await state.firebase.mods.updateDoc(state.firebase.mods.doc(state.firebase.db, "conversations", thread.id), {
              pinnedMessageId: null
            });
          }
        } catch (err) {
          showToast(err?.message || "Could not delete message.");
          return;
        }
      }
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
      return;
    }
    const storyOpen = $("#storyModal") && !$("#storyModal").hidden;
    const confirmOpen = $("#confirmModal") && !$("#confirmModal").hidden;
    if (storyOpen && !confirmOpen) {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        nextStorySlide();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        prevStorySlide();
      } else if (e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        toggleStoryPause();
      }
    }
  });

  $("#confirmAcceptBtn")?.addEventListener("click", async () => {
    const cb = state.confirmCallback;
    state.confirmCallback = null;
    closeModal("confirmModal");
    if (cb) await cb();
  });
}

async function sendChatMessage(
  {
    kind = "",
    text = "",
    imageURL = "",
    audioURL = "",
    audioDurationSec = 0,
    fileURL = "",
    fileName = "",
    fileSizeBytes = 0,
    mimeType = "",
    callType = "",
    callStatus = "",
    callDurationSec = 0
  } = {},
  { partner = null, threadId = null } = {}
) {
  let thread = null;
  if (threadId) {
    thread = state.threads.find((t) => t.id === threadId);
  }
  if (!thread && partner) {
    thread = await startOrOpenThread(partner, { switchView: false });
  }
  if (!thread && !threadId && !partner) {
    thread = state.threads.find((t) => t.id === state.activeThreadId);
  }
  if (!thread) return { ok: false, error: "Select a conversation first." };

  const cleanText = String(text || "");
  const cleanImage = String(imageURL || "");
  const cleanAudio = String(audioURL || "");
  const cleanFile = String(fileURL || "");
  const resolvedKind =
    kind ||
    (callType ? "call" : cleanAudio ? "audio" : cleanFile ? "file" : cleanImage ? "photo" : "text");

  if (!cleanText && !cleanImage && !cleanAudio && !cleanFile && resolvedKind !== "call") {
    return { ok: false };
  }

  const myUid = state.user?.uid || "local-you";
  const myName = state.profile?.displayName || state.user?.displayName || "You";
  const partnerUid = getPartnerUidFromThread(thread, myUid);
  const replyPayload =
    state.replyingTo?.threadId === thread.id && resolvedKind !== "call"
      ? {
          msgId: state.replyingTo.msgId || "",
          senderUid: state.replyingTo.senderUid || "",
          senderName: state.replyingTo.senderName || "",
          text: state.replyingTo.text || ""
        }
      : null;

  const docPayload = {
    senderUid: myUid,
    senderName: myName,
    kind: resolvedKind,
    text: cleanText,
    imageURL: cleanImage,
    audioURL: cleanAudio,
    audioDurationSec: Number(audioDurationSec) || 0,
    fileURL: cleanFile,
    fileName: String(fileName || ""),
    fileSizeBytes: Number(fileSizeBytes) || 0,
    mimeType: String(mimeType || ""),
    replyTo: replyPayload,
    reactions: []
  };
  if (resolvedKind === "call" && callType) {
    docPayload.callType = callType;
    docPayload.callStatus = callStatus || "ended";
    docPayload.callDurationSec = Number(callDurationSec) || 0;
  }

  const snippet = formatThreadSnippet(docPayload, "Sent a message");

  if (state.mode === "firebase" && state.firebase) {
    if (!state.user) {
      openAuth("login");
      return { ok: false, error: "Sign in first to send messages." };
    }
    const { db, mods } = state.firebase;
    const now = Date.now();
    const msgRef = mods.doc(mods.collection(db, "conversations", thread.id, "messages"));
    const msgId = msgRef.id;
    const prevReplyingTo = state.replyingTo;
    const optimisticMsg = {
      id: msgId,
      ...docPayload,
      from: "outgoing",
      createdAt: now,
      clientCreatedAt: now,
      _optimistic: true
    };

    clearTimeout(state.typingMeta.clearTimer);
    state.typingMeta.clearTimer = null;
    state.typingMeta.lastSentAt = 0;
    thread.typing = { ...(thread.typing || {}), [myUid]: 0 };
    thread.hiddenFor = { ...(thread.hiddenFor || {}), [myUid]: 0 };
    thread.lastReadAt = { ...(thread.lastReadAt || {}), [myUid]: now };
    thread.unreadCounts = { ...(thread.unreadCounts || {}), [myUid]: 0 };
    thread.lastMessage = snippet;
    thread.lastSenderUid = myUid;
    thread.lastAt = now;
    thread.messages = mergeRealtimeMessages(thread.messages || [], [optimisticMsg], myUid, now);
    state.messagesByThreadId[thread.id] = thread.messages;
    if (resolvedKind !== "call") state.replyingTo = null;
    state.forceScrollChatToBottom = true;
    saveUserExtras();
    renderUnreadCounts();
    if (state.view === "messages") renderMessagesView();

    const convUpdates = {
      lastMessage: snippet,
      lastSenderUid: myUid,
      lastAt: mods.serverTimestamp(),
      [`lastReadAt.${myUid}`]: mods.serverTimestamp(),
      [`unreadCounts.${myUid}`]: 0,
      [`hiddenFor.${myUid}`]: 0,
      [`typing.${myUid}`]: 0
    };
    if (partnerUid && partnerUid !== myUid) {
      convUpdates[`hiddenFor.${partnerUid}`] = 0;
      convUpdates[`unreadCounts.${partnerUid}`] = mods.increment(1);
    }

    try {
      const convRef = mods.doc(db, "conversations", thread.id);
      try {
        await mods.setDoc(msgRef, {
          ...docPayload,
          createdAt: mods.serverTimestamp()
        });
      } catch (writeErr) {
        if (partnerUid && partnerUid !== myUid && (writeErr?.code === "permission-denied" || writeErr?.code === "not-found")) {
          const convSnap = await mods.getDoc(convRef).catch(() => null);
          if (convSnap && !convSnap.exists()) {
            await mods.setDoc(convRef, {
              participants: [myUid, partnerUid].sort(),
              lastMessage: snippet,
              lastSenderUid: myUid,
              lastAt: mods.serverTimestamp(),
              pinnedMessageId: null,
              lastReadAt: { [myUid]: mods.serverTimestamp() },
              unreadCounts: { [myUid]: 0, [partnerUid]: 1 },
              mutedBy: {},
              hiddenFor: {},
              typing: {}
            });
            await mods.setDoc(msgRef, {
              ...docPayload,
              createdAt: mods.serverTimestamp()
            });
            subscribeActiveThreadMessages(db, mods, thread.id);
            return { ok: true };
          }
        }
        throw writeErr;
      }

      await mods.updateDoc(convRef, convUpdates);
      subscribeActiveThreadMessages(db, mods, thread.id);
      return { ok: true };
    } catch (err) {
      thread.messages = (thread.messages || []).filter((m) => m.id !== msgId);
      state.messagesByThreadId[thread.id] = thread.messages;
      if (resolvedKind !== "call" && !state.replyingTo) state.replyingTo = prevReplyingTo;
      saveUserExtras();
      renderUnreadCounts();
      if (state.view === "messages") renderMessagesView();
      const msg =
        err?.code === "permission-denied"
          ? "Message blocked by Firestore rules. Publish the updated firestore.rules in Firebase Console."
          : err?.message || "Could not send message.";
      showToast(msg);
      return { ok: false, error: msg };
    }
  }

  clearTimeout(state.typingMeta.clearTimer);
  state.typingMeta.clearTimer = null;
  state.typingMeta.lastSentAt = 0;
  const now = Date.now();
  thread.typing = { ...(thread.typing || {}), [myUid]: 0 };
  thread.hiddenFor = { ...(thread.hiddenFor || {}), [myUid]: 0 };
  thread.lastReadAt = { ...(thread.lastReadAt || {}), [myUid]: now };
  thread.unreadCounts = { ...(thread.unreadCounts || {}), [myUid]: 0 };
  state.forceScrollChatToBottom = true;
  thread.messages.push({
    id: `m-${now}-${Math.random().toString(36).slice(2, 6)}`,
    ...docPayload,
    from: "outgoing",
    createdAt: now
  });
  thread.lastMessage = snippet;
  thread.lastSenderUid = myUid;
  thread.lastAt = now;
  if (resolvedKind !== "call") state.replyingTo = null;
  saveUserExtras();
  renderUnreadCounts();
  if (state.view === "messages") renderMessagesView();
  return { ok: true };
}

// ---------- PWA Lifecycle & Offline Status ----------
function setupPwaSupport() {
  state.pwa.isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  state.pwa.isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent || "");

  const syncOfflineBanner = () => {
    const banner = $("#offlineBanner");
    if (banner) banner.hidden = navigator.onLine !== false;
  };
  syncOfflineBanner();
  window.addEventListener("online", syncOfflineBanner);
  window.addEventListener("offline", syncOfflineBanner);

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.pwa.deferredPrompt = e;
    syncPwaInstallButtons();
  });

  window.addEventListener("appinstalled", () => {
    state.pwa.isStandalone = true;
    state.pwa.deferredPrompt = null;
    syncPwaInstallButtons();
    showToast("SaySeone installed.");
  });

  const handleInstallClick = async () => {
    if (state.pwa.deferredPrompt) {
      await state.pwa.deferredPrompt.prompt();
      const choice = await state.pwa.deferredPrompt.userChoice;
      if (choice?.outcome === "accepted") {
        state.pwa.isStandalone = true;
        state.pwa.deferredPrompt = null;
        syncPwaInstallButtons();
      }
      return;
    }

    const stepsEl = $("#installModalSteps");
    const descEl = $("#installModalDescription");
    if (state.pwa.isIOS) {
      descEl.textContent = "Install SaySeone on iPhone or iPad in two quick steps:";
      stepsEl.innerHTML = `
        <div class="install-step-row"><span class="install-step-num">1</span><span>Tap the <strong>Share</strong> icon in Safari's toolbar.</span></div>
        <div class="install-step-row"><span class="install-step-num">2</span><span>Scroll down and tap <strong>Add to Home Screen</strong>.</span></div>
      `;
    } else {
      descEl.textContent = "Install SaySeone directly from your browser:";
      stepsEl.innerHTML = `
        <div class="install-step-row"><span class="install-step-num">1</span><span>Open your browser menu or click the <strong>Install</strong> icon in the address bar.</span></div>
        <div class="install-step-row"><span class="install-step-num">2</span><span>Confirm <strong>Install SaySeone</strong> for full-screen app mode.</span></div>
      `;
    }
    openModal("installModal");
  };

  ["#installAppSidebarBtn", "#installAppProfileBtn"].forEach((sel) => {
    $(sel)?.addEventListener("click", handleInstallClick);
  });

  syncPwaInstallButtons();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "SAYSEONE_NAVIGATE") {
        navigateFromAppUrl(event.data.url || "/");
      }
    });
  }
}

// ---------- Bootstrap ----------
async function bootstrap() {
  loadAlertsPreference();
  loadLogoPreference();
  applyBrandLogo();
  bindEvents();
  setupPwaSupport();
  syncAlertsUi();
  window.addEventListener("hashchange", () => {
    navigateFromAppUrl(window.location.hash);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.view === "messages" && state.activeThreadId) {
      const active = state.threads.find((t) => t.id === state.activeThreadId);
      if (active) markThreadAsRead(active);
    }
  });
  window.addEventListener("pagehide", (e) => {
    if (!e.persisted && callCtrl.isActive()) {
      callCtrl.hangUp();
    }
  });
  syncShellState();
  if (window.location.hash === "#messages" || window.location.hash === "#activity") {
    navigateFromAppUrl(window.location.hash);
  }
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
  consumePendingHashPost();
}

bootstrap();