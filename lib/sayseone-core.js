export function initials(name = "Y") {
  return (
    String(name)
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] || "")
      .join("") || "Y"
  ).toUpperCase();
}

export function sanitizeUsername(raw = "") {
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, "")
    .slice(0, 24);
}

export function formatTime(timestamp, nowMs = Date.now()) {
  if (!timestamp) return "Just now";
  const date = typeof timestamp?.toDate === "function" ? timestamp.toDate() : new Date(timestamp);
  const timeMs = date.getTime();
  if (Number.isNaN(timeMs)) return "Just now";
  const seconds = Math.max(0, (nowMs - timeMs) / 1000);
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function validatePostInput({ fileType, fileSizeBytes, caption = "", hasMedia = false }) {
  if (!hasMedia) {
    return { valid: false, error: "Choose a photo to share." };
  }
  if (fileType && !["image/jpeg", "image/png", "image/webp"].includes(fileType)) {
    return { valid: false, error: "Please choose a JPG, PNG, or WebP image." };
  }
  if (typeof fileSizeBytes === "number" && fileSizeBytes > 8 * 1024 * 1024) {
    return { valid: false, error: "This photo is over 8 MB. Choose a smaller image." };
  }
  if (String(caption).length > 1000) {
    return { valid: false, error: "Captions can be up to 1000 characters." };
  }
  return { valid: true, error: "" };
}

export function validateProfileInput({ displayName = "", username = "", bio = "" }) {
  const cleanName = String(displayName).trim();
  const cleanUsername = sanitizeUsername(username);
  const cleanBio = String(bio).trim();
  if (!cleanName) {
    return { valid: false, error: "Add a display name." };
  }
  if (cleanUsername.length < 3) {
    return { valid: false, error: "Username needs at least 3 letters, numbers, dots, or underscores." };
  }
  if (cleanBio.length > 160) {
    return { valid: false, error: "Bio can be up to 160 characters." };
  }
  return {
    valid: true,
    error: "",
    data: { displayName: cleanName, username: cleanUsername, bio: cleanBio }
  };
}

export function toggleLikeState(likes = [], uid) {
  if (!uid) return { likes: [...likes], likeCount: likes.length, liked: false };
  const list = Array.isArray(likes) ? likes : [];
  const exists = list.includes(uid);
  const nextLikes = exists ? list.filter((id) => id !== uid) : [...list, uid];
  return {
    likes: nextLikes,
    likeCount: nextLikes.length,
    liked: !exists
  };
}

export function toggleReactionOnList(reactions = [], emoji, uid) {
  if (!emoji || !uid) return Array.isArray(reactions) ? [...reactions] : [];
  const current = Array.isArray(reactions)
    ? reactions.map((r) => ({ ...r, users: [...(r.users || [])] }))
    : [];
  const existing = current.find((r) => r.emoji === emoji);
  if (existing) {
    if (existing.users.includes(uid)) {
      existing.users = existing.users.filter((u) => u !== uid);
    } else {
      existing.users.push(uid);
    }
    return current.filter((r) => r.users.length > 0);
  }
  return [...current, { emoji, users: [uid] }];
}

export function resolveAuthorProfile(
  uid,
  fallback = {},
  { currentUser = null, currentProfile = null, usersByUid = {} } = {}
) {
  const fbName = fallback?.displayName || fallback?.name || "";
  const fbUsername = fallback?.username || "";
  const fbPhoto = fallback?.photoURL || "";

  if (currentUser && uid && uid === currentUser.uid) {
    return {
      displayName: currentProfile?.displayName || currentUser.displayName || fbName || fbUsername || "Friend",
      username: currentProfile?.username || currentUser.username || fbUsername || "friend",
      photoURL:
        currentProfile && currentProfile.photoURL !== undefined
          ? currentProfile.photoURL
          : currentUser.photoURL ?? fbPhoto
    };
  }

  const liveUser = uid && usersByUid ? usersByUid[uid] : null;
  if (liveUser) {
    return {
      displayName: liveUser.displayName || fbName || fbUsername || "Friend",
      username: liveUser.username || fbUsername || "friend",
      photoURL: liveUser.photoURL !== undefined ? liveUser.photoURL : fbPhoto
    };
  }

  return {
    displayName: fbName || fbUsername || "Friend",
    username: fbUsername || "friend",
    photoURL: fbPhoto
  };
}

export function postMatchesFilter(
  post,
  { term = "", view = "home", profileTab = "posts", savedIds = new Set(), currentUid = null } = {}
) {
  if (view === "profile") {
    if (profileTab === "saved") return savedIds.has(post.id);
    if (profileTab === "posts") return post.uid === currentUid;
  }
  const cleanTerm = String(term).trim().toLowerCase();
  if (!cleanTerm) return true;
  const haystack = `${post.caption || ""} ${post.displayName || ""} ${post.username || ""}`.toLowerCase();
  return haystack.includes(cleanTerm);
}

export function timestampToMs(ts) {
  if (!ts) return 0;
  if (typeof ts === "number") return Number.isFinite(ts) ? ts : 0;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (typeof ts.toDate === "function") return ts.toDate().getTime();
  const parsed = new Date(ts).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function buildThreadId(uidA, uidB) {
  const a = String(uidA || "").trim();
  const b = String(uidB || "").trim();
  if (!a || !b || a === b) return "";
  return [a, b].sort().join("__");
}

export function getPartnerUidFromThread(thread, currentUid) {
  if (!thread) return "";
  if (Array.isArray(thread.participants)) {
    const other = thread.participants.find((uid) => uid && uid !== currentUid);
    if (other) return other;
  }
  return thread.uid || "";
}

export function shouldHideThreadForUser(thread, currentUid) {
  if (!thread || !currentUid) return false;
  const hiddenAt = timestampToMs(thread.hiddenFor?.[currentUid]);
  if (!hiddenAt) return false;
  const lastAtMs = timestampToMs(thread.lastAt);
  // Never hide a thread whose serverTimestamp() is still pending (0)
  if (!lastAtMs) return false;
  return hiddenAt >= lastAtMs;
}

export function isThreadUnread(thread, currentUid) {
  if (!thread || !currentUid) return false;
  if (shouldHideThreadForUser(thread, currentUid)) return false;
  if (thread.lastSenderUid && thread.lastSenderUid === currentUid) return false;

  const lastAtMs = timestampToMs(thread.lastAt);
  const readAtMs = timestampToMs(thread.lastReadAt?.[currentUid]);
  if (lastAtMs > 0 && readAtMs > 0 && readAtMs >= lastAtMs) {
    return false;
  }

  if (typeof thread.unreadCounts?.[currentUid] === "number") {
    return thread.unreadCounts[currentUid] > 0;
  }
  if (typeof thread.unread === "number" && !thread.lastSenderUid) {
    return thread.unread > 0;
  }
  return lastAtMs > readAtMs;
}

export function getThreadUnreadCount(thread, currentUid) {
  if (!isThreadUnread(thread, currentUid)) return 0;
  const explicit = Number(thread.unreadCounts?.[currentUid]);
  if (Number.isFinite(explicit) && explicit > 0) {
    return Math.floor(explicit);
  }
  const localCount = Number(thread.unread);
  if (Number.isFinite(localCount) && localCount > 0) {
    return Math.floor(localCount);
  }
  return 1;
}

export function computeTotalUnreadMessages(threads = [], currentUid = null) {
  if (!currentUid || !Array.isArray(threads)) return 0;
  return threads.reduce((sum, thread) => sum + getThreadUnreadCount(thread, currentUid), 0);
}

export function computeActivityBadgeCount({
  incomingRequests = [],
  activityItems = [],
  lastSeenActivityAt = 0
} = {}) {
  const reqCount = Array.isArray(incomingRequests) ? incomingRequests.length : 0;
  const seenMs = Number(lastSeenActivityAt) || 0;
  const unseenActivity = (Array.isArray(activityItems) ? activityItems : []).filter(
    (item) => (Number(item?.timestampMs) || 0) > seenMs
  ).length;
  return reqCount + unseenActivity;
}

export function mergeHydratedThreads(primaryThreads = [], fallbackThreads = [], currentUid = null) {
  const byId = new Map();
  const upsert = (thread) => {
    if (!thread || !thread.id) return;
    if (currentUid && shouldHideThreadForUser(thread, currentUid)) return;
    const prev = byId.get(thread.id);
    if (!prev) {
      byId.set(thread.id, thread);
      return;
    }
    const prevMsgs = Array.isArray(prev.messages) ? prev.messages : [];
    const nextMsgs = Array.isArray(thread.messages) ? thread.messages : [];
    byId.set(thread.id, {
      ...prev,
      ...thread,
      messages: nextMsgs.length >= prevMsgs.length ? nextMsgs : prevMsgs
    });
  };
  (Array.isArray(fallbackThreads) ? fallbackThreads : []).forEach(upsert);
  (Array.isArray(primaryThreads) ? primaryThreads : []).forEach(upsert);
  return [...byId.values()].sort((a, b) => timestampToMs(b.lastAt) - timestampToMs(a.lastAt));
}

export function activeStoriesFilter(stories = [], nowMs = Date.now()) {
  const DAY_MS = 24 * 60 * 60 * 1000;
  return (Array.isArray(stories) ? stories : []).filter((story) => {
    if (!story || !story.imageURL) return false;
    const exp = timestampToMs(story.expiresAt);
    if (exp > 0) return exp > nowMs;
    const created = timestampToMs(story.createdAt);
    if (created > 0) return created + DAY_MS > nowMs;
    return true;
  });
}

export function groupStoriesByAuthor(
  stories = [],
  currentUid = null,
  seenIds = new Set(),
  { includeOwn = false, nowMs = Date.now() } = {}
) {
  const active = activeStoriesFilter(stories, nowMs);
  const byAuthor = new Map();

  active.forEach((story) => {
    if (!story.uid) return;
    if (!includeOwn && story.uid === currentUid) return;
    if (!byAuthor.has(story.uid)) byAuthor.set(story.uid, []);
    byAuthor.get(story.uid).push(story);
  });

  const groups = [...byAuthor.entries()].map(([uid, items]) => {
    const sorted = [...items].sort((a, b) => timestampToMs(a.createdAt) - timestampToMs(b.createdAt));
    const latestAt = sorted.reduce((max, item) => Math.max(max, timestampToMs(item.createdAt)), 0);
    const allSeen = sorted.every((item) => item.seen || seenIds.has(item.id));
    return {
      uid,
      isOwn: uid === currentUid,
      stories: sorted,
      latestAt,
      allSeen
    };
  });

  // Unseen groups first, then newest first
  groups.sort((a, b) => {
    if (a.isOwn !== b.isOwn) return a.isOwn ? -1 : 1;
    if (a.allSeen !== b.allSeen) return a.allSeen ? 1 : -1;
    return b.latestAt - a.latestAt;
  });

  return groups;
}

const VALID_VIEWS = new Set(["home", "messages", "activity", "profile"]);

export function computeShellState({ view = "home", mobilePane = "inbox", hasActiveThread = false } = {}) {
  const normalizedView = VALID_VIEWS.has(view) ? view : "home";
  const isMessagesView = normalizedView === "messages";
  const isMobileChatActive = isMessagesView && mobilePane === "chat" && Boolean(hasActiveThread);
  return {
    view: normalizedView,
    isMessagesView,
    isMobileChatActive,
    showGlobalTopbar: normalizedView === "home",
    showMobileNav: !isMobileChatActive
  };
}

export function formatUnreadBadge(count = 0) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n <= 0) return "";
  if (n > 99) return "99+";
  return String(n);
}

export function buildOwnPostActivity(posts = [], currentUid = null, resolveAuthorFn = null) {
  if (!currentUid || !Array.isArray(posts)) return [];
  const resolve =
    typeof resolveAuthorFn === "function"
      ? resolveAuthorFn
      : (_uid, fb = {}) => ({
          displayName: fb.displayName || fb.username || "Friend",
          username: fb.username || "friend",
          photoURL: fb.photoURL || ""
        });

  const items = [];
  posts.forEach((post) => {
    if (!post || post.uid !== currentUid) return;
    const postTs = timestampToMs(post.createdAt);

    (Array.isArray(post.likes) ? post.likes : []).forEach((uid) => {
      if (!uid || uid === currentUid) return;
      const author = resolve(uid, {});
      items.push({
        type: "like",
        postId: post.id,
        actorUid: uid,
        name: author.displayName || "Friend",
        photoURL: author.photoURL || "",
        text: "liked your post",
        createdAt: post.createdAt,
        timestampMs: postTs,
        thumb: post.imageURL || ""
      });
    });

    (Array.isArray(post.comments) ? post.comments : []).forEach((comment) => {
      if (!comment || comment.uid === currentUid) return;
      const author = resolve(comment.uid, comment);
      const commentTs = timestampToMs(comment.createdAt) || postTs;
      items.push({
        type: "comment",
        postId: post.id,
        actorUid: comment.uid || "",
        name: author.displayName || "Friend",
        photoURL: author.photoURL || "",
        text: `commented: "${comment.text || ""}"`,
        createdAt: comment.createdAt || post.createdAt,
        timestampMs: commentTs,
        thumb: post.imageURL || ""
      });
    });
  });

  items.sort((a, b) => b.timestampMs - a.timestampMs);
  return items;
}

export function parsePostHash(hash = "") {
  const match = String(hash || "").trim().match(/^#?post-([A-Za-z0-9_-]+)$/);
  return match ? match[1] : "";
}

export function formatSharedPostMessage({ postId, authorUsername = "friend", caption = "" } = {}) {
  const cleanId = String(postId || "").trim();
  if (!cleanId) return "";
  const cleanHandle = sanitizeUsername(authorUsername || "friend") || "friend";
  const snippet = String(caption || "").trim().replace(/\s+/g, " ").slice(0, 140);
  const header = `Shared @${cleanHandle}'s post · #post-${cleanId}`;
  return snippet ? `${header}\n${snippet}` : header;
}

export function parseSharedPostMessage(text = "") {
  const match = String(text || "").match(
    /^Shared @([a-z0-9_.]+)'s post · #post-([A-Za-z0-9_-]+)(?:\n([\s\S]*))?$/i
  );
  if (!match) return null;
  return {
    isSharedPost: true,
    authorUsername: match[1],
    postId: match[2],
    caption: (match[3] || "").trim()
  };
}

export function formatDurationClock(totalSeconds = 0) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

export function formatFileSize(bytes = 0) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace(/\.0$/, "")} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

export function formatCallLogText({ callType = "audio", callStatus = "ended", callDurationSec = 0 } = {}) {
  const label = callType === "video" ? "Video call" : "Voice call";
  if (callStatus === "missed") return `Missed ${label.toLowerCase()}`;
  if (callStatus === "declined") return `Declined ${label.toLowerCase()}`;
  if (callDurationSec > 0) return `${label} · ${formatDurationClock(callDurationSec)}`;
  return label;
}

export function formatThreadSnippet(msg, fallbackText = "No messages yet") {
  if (!msg) return fallbackText;
  if (msg.kind === "call" || msg.callType) {
    return formatCallLogText(msg);
  }
  if (msg.kind === "audio" || msg.audioURL) {
    return msg.audioDurationSec
      ? `Voice note · ${formatDurationClock(msg.audioDurationSec)}`
      : "Voice note";
  }
  if (msg.kind === "file" || msg.fileURL) {
    return msg.fileName ? `File: ${msg.fileName}` : "Sent a file";
  }
  const shared = parseSharedPostMessage(msg.text || "");
  if (shared) {
    return `Shared @${shared.authorUsername}'s post`;
  }
  if (msg.imageURL) {
    return msg.text ? `Photo: ${msg.text}` : "Sent a photo";
  }
  return msg.text || fallbackText;
}

export function buildNotesStripItems(
  notesByUid = {},
  currentUid = null,
  usersByUid = {},
  { nowMs = Date.now(), maxAgeMs = 24 * 60 * 60 * 1000, resolveAuthorFn = null } = {}
) {
  if (!notesByUid || typeof notesByUid !== "object") return [];
  const resolve =
    typeof resolveAuthorFn === "function"
      ? resolveAuthorFn
      : (uid, fb = {}) => {
          const user = usersByUid?.[uid] || fb;
          return {
            displayName: user?.displayName || user?.username || "Friend",
            username: user?.username || "friend",
            photoURL: user?.photoURL || ""
          };
        };

  const items = [];
  Object.entries(notesByUid).forEach(([uid, note]) => {
    if (!uid || uid === currentUid || !note) return;
    const text = String(note.text || "").trim();
    if (!text) return;
    const updatedMs = timestampToMs(note.updatedAt);
    if (updatedMs > 0 && nowMs - updatedMs > maxAgeMs) return;
    const author = resolve(uid, usersByUid?.[uid] || {});
    items.push({
      uid,
      text,
      updatedAt: note.updatedAt || null,
      updatedMs,
      displayName: author.displayName || "Friend",
      username: author.username || "friend",
      photoURL: author.photoURL || ""
    });
  });

  items.sort((a, b) => b.updatedMs - a.updatedMs);
  return items;
}

export function buildFriendshipId(uidA, uidB) {
  const a = String(uidA || "").trim();
  const b = String(uidB || "").trim();
  if (!a || !b || a === b) return "";
  return [a, b].sort().join("__");
}

export function getFriendshipStatus(friendships = [], currentUid = null, targetUid = null) {
  if (!currentUid || !targetUid || currentUid === targetUid) {
    return { id: "", status: "none", record: null };
  }
  const id = buildFriendshipId(currentUid, targetUid);
  const record = (Array.isArray(friendships) ? friendships : []).find(
    (f) => f && (f.id === id || (Array.isArray(f.users) && f.users.includes(currentUid) && f.users.includes(targetUid)))
  );
  if (!record) return { id, status: "none", record: null };
  if (record.status === "accepted") return { id: record.id || id, status: "accepted", record };
  if (record.status === "pending") {
    return {
      id: record.id || id,
      status: record.requesterUid === currentUid ? "pending_sent" : "pending_received",
      record
    };
  }
  return { id, status: "none", record: null };
}

export function partitionFriendships(friendships = [], currentUid = null) {
  const acceptedUids = new Set();
  const incomingRequests = [];
  const outgoingRequests = [];
  if (!currentUid || !Array.isArray(friendships)) {
    return { acceptedUids, incomingRequests, outgoingRequests };
  }

  friendships.forEach((doc) => {
    if (!doc || !Array.isArray(doc.users) || !doc.users.includes(currentUid)) return;
    const otherUid = doc.users.find((u) => u && u !== currentUid);
    if (!otherUid) return;
    const ts = timestampToMs(doc.updatedAt) || timestampToMs(doc.createdAt);
    if (doc.status === "accepted") {
      acceptedUids.add(otherUid);
    } else if (doc.status === "pending") {
      if (doc.recipientUid === currentUid) {
        incomingRequests.push({ ...doc, otherUid, timestampMs: ts });
      } else if (doc.requesterUid === currentUid) {
        outgoingRequests.push({ ...doc, otherUid, timestampMs: ts });
      }
    }
  });

  incomingRequests.sort((a, b) => b.timestampMs - a.timestampMs);
  outgoingRequests.sort((a, b) => b.timestampMs - a.timestampMs);
  return { acceptedUids, incomingRequests, outgoingRequests };
}

export function rankFeedPosts(posts = [], currentUid = null, acceptedFriendUids = new Set()) {
  if (!Array.isArray(posts)) return [];
  const friendSet = acceptedFriendUids instanceof Set ? acceptedFriendUids : new Set(acceptedFriendUids || []);
  return [...posts].sort((a, b) => {
    const aPriority = Boolean(currentUid && (a.uid === currentUid || friendSet.has(a.uid)));
    const bPriority = Boolean(currentUid && (b.uid === currentUid || friendSet.has(b.uid)));
    if (aPriority !== bPriority) return aPriority ? -1 : 1;
    return timestampToMs(b.createdAt) - timestampToMs(a.createdAt);
  });
}

export function isPartnerTyping(thread, partnerUid, nowMs = Date.now(), maxAgeMs = 5000) {
  if (!thread || !partnerUid) return false;
  const typingMs = timestampToMs(thread.typing?.[partnerUid]);
  if (!typingMs) return false;
  return nowMs - typingMs >= -2000 && nowMs - typingMs <= maxAgeMs;
}

export function getLastOutgoingReadStatus(thread, currentUid, partnerUid) {
  if (!thread || !currentUid || !partnerUid) return "";
  const msgs = Array.isArray(thread.messages) ? thread.messages : [];
  let lastOutgoing = null;
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (m && (m.senderUid === currentUid || (!m.senderUid && m.from === "outgoing"))) {
      lastOutgoing = m;
      break;
    }
  }
  if (!lastOutgoing) return "";
  const msgMs = timestampToMs(lastOutgoing.createdAt);
  const readMs = timestampToMs(thread.lastReadAt?.[partnerUid]);
  if (readMs > 0 && msgMs > 0 && readMs >= msgMs) {
    return "seen";
  }
  return "sent";
}

export function getAspectRatioNumeric(preset = "original", naturalWidth = 1, naturalHeight = 1) {
  const safeW = Math.max(1, Number(naturalWidth) || 1);
  const safeH = Math.max(1, Number(naturalHeight) || 1);
  if (preset === "1:1") return 1;
  if (preset === "4:5") return 4 / 5;
  if (preset === "16:9") return 16 / 9;
  if (preset === "9:16") return 9 / 16;
  return safeW / safeH;
}

export function computeCropGeometry({
  naturalWidth = 1,
  naturalHeight = 1,
  frameWidth = 320,
  frameHeight = 320,
  zoom = 1,
  panX = 0,
  panY = 0
} = {}) {
  const nw = Math.max(1, Number(naturalWidth) || 1);
  const nh = Math.max(1, Number(naturalHeight) || 1);
  const fw = Math.max(1, Number(frameWidth) || 1);
  const fh = Math.max(1, Number(frameHeight) || 1);
  const clampedZoom = Math.min(3, Math.max(1, Number(zoom) || 1));

  const baseScale = Math.max(fw / nw, fh / nh);
  const scale = baseScale * clampedZoom;
  const drawW = nw * scale;
  const drawH = nh * scale;
  const maxPanX = Math.max(0, (drawW - fw) / 2);
  const maxPanY = Math.max(0, (drawH - fh) / 2);
  const clampedPanX = Math.max(-maxPanX, Math.min(maxPanX, Number(panX) || 0));
  const clampedPanY = Math.max(-maxPanY, Math.min(maxPanY, Number(panY) || 0));

  const left = (fw - drawW) / 2 + clampedPanX;
  const top = (fh - drawH) / 2 + clampedPanY;

  const sx = Math.max(0, Math.min(nw, -left / scale));
  const sy = Math.max(0, Math.min(nh, -top / scale));
  const sw = Math.max(1, Math.min(nw - sx, fw / scale));
  const sh = Math.max(1, Math.min(nh - sy, fh / scale));

  return {
    drawW,
    drawH,
    left,
    top,
    maxPanX,
    maxPanY,
    panX: clampedPanX,
    panY: clampedPanY,
    zoom: clampedZoom,
    sx,
    sy,
    sw,
    sh
  };
}

export function extractUrlsFromText(text = "") {
  const raw = String(text || "");
  const matches = raw.match(/https?:\/\/[^\s<>"']+/gi) || [];
  const cleaned = [];
  const seen = new Set();
  matches.forEach((candidate) => {
    const trimmed = candidate.replace(/[),.;!?]+$/, "");
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    cleaned.push(trimmed);
  });
  return cleaned;
}

export function extractThreadDetails(messages = [], pinnedMessageId = null) {
  const list = Array.isArray(messages) ? messages : [];
  const photos = [];
  const voiceNotes = [];
  const files = [];
  const sharedPosts = [];
  const links = [];
  const seenUrls = new Set();

  for (let i = list.length - 1; i >= 0; i -= 1) {
    const m = list[i];
    if (!m) continue;
    const shared = parseSharedPostMessage(m.text || "");
    if (shared) {
      sharedPosts.push({
        id: m.id,
        postId: shared.postId,
        authorUsername: shared.authorUsername,
        caption: shared.caption,
        imageURL: m.imageURL || "",
        createdAt: m.createdAt
      });
    } else if (m.imageURL) {
      photos.push({
        id: m.id,
        url: m.imageURL,
        caption: m.text || "",
        senderName: m.senderName || "",
        createdAt: m.createdAt
      });
    }
    if (m.audioURL || m.kind === "audio") {
      voiceNotes.push({
        id: m.id,
        url: m.audioURL || "",
        durationSec: Number(m.audioDurationSec) || 0,
        senderName: m.senderName || "",
        createdAt: m.createdAt
      });
    }
    if (m.fileURL || m.kind === "file") {
      files.push({
        id: m.id,
        url: m.fileURL || "",
        fileName: m.fileName || "Attachment",
        fileSizeBytes: Number(m.fileSizeBytes) || 0,
        mimeType: m.mimeType || "",
        senderName: m.senderName || "",
        createdAt: m.createdAt
      });
    }
    if (!shared && m.text) {
      extractUrlsFromText(m.text).forEach((url) => {
        if (seenUrls.has(url)) return;
        seenUrls.add(url);
        links.push({
          id: m.id,
          url,
          senderName: m.senderName || "",
          createdAt: m.createdAt
        });
      });
    }
  }

  const pinnedMessage = pinnedMessageId
    ? list.find((m) => m && m.id === pinnedMessageId) || null
    : null;

  return {
    photos,
    voiceNotes,
    files,
    sharedPosts,
    links,
    pinnedMessage
  };
}

export function formatClockTime(timestamp) {
  const ms = timestampToMs(timestamp);
  if (!ms) return "";
  const date = new Date(ms);
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatChatDayLabel(timestamp, nowMs = Date.now()) {
  const ms = timestampToMs(timestamp);
  if (!ms) return "";
  const target = new Date(ms);
  const now = new Date(nowMs);
  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const startOfNow = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diffDays = Math.round((startOfNow - startOfTarget) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (target.getFullYear() === now.getFullYear()) {
    return target.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  }
  return target.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

export function isSameMessageGroup(prevMsg, currMsg, prevMine, currMine, maxGapMs = 120000) {
  if (!prevMsg || !currMsg) return false;
  if (Boolean(prevMine) !== Boolean(currMine)) return false;
  if (prevMsg.senderUid && currMsg.senderUid && prevMsg.senderUid !== currMsg.senderUid) {
    return false;
  }
  const prevMs = timestampToMs(prevMsg.createdAt);
  const currMs = timestampToMs(currMsg.createdAt);
  if (!prevMs || !currMs) return false;
  const prevDate = new Date(prevMs);
  const currDate = new Date(currMs);
  if (
    prevDate.getFullYear() !== currDate.getFullYear() ||
    prevDate.getMonth() !== currDate.getMonth() ||
    prevDate.getDate() !== currDate.getDate()
  ) {
    return false;
  }
  return currMs - prevMs >= 0 && currMs - prevMs <= maxGapMs;
}

export function isSingleEmojiMessage(text = "") {
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed.length > 16) return false;
  if (/[A-Za-z0-9]/.test(trimmed) || /https?:\/\//i.test(trimmed)) return false;
  const segments =
    typeof Intl !== "undefined" && Intl.Segmenter
      ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed)].map((s) => s.segment)
      : [...trimmed];
  if (!segments.length || segments.length > 3) return false;
  return segments.every((seg) => /\p{Extended_Pictographic}/u.test(seg));
}

export function linkifyTextSegments(text = "") {
  const raw = String(text || "");
  if (!raw) return [];
  const regex = /https?:\/\/[^\s<>"']+/gi;
  const segments = [];
  const pushText = (val) => {
    if (!val) return;
    const last = segments[segments.length - 1];
    if (last && last.type === "text") {
      last.value += val;
    } else {
      segments.push({ type: "text", value: val });
    }
  };
  let lastIndex = 0;
  let match;
  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      pushText(raw.slice(lastIndex, match.index));
    }
    const rawUrl = match[0];
    const cleanUrl = rawUrl.replace(/[),.;!?]+$/, "");
    const trailing = rawUrl.slice(cleanUrl.length);
    if (cleanUrl) {
      segments.push({ type: "url", value: cleanUrl, href: cleanUrl });
    } else {
      pushText(rawUrl);
    }
    if (trailing) {
      pushText(trailing);
    }
    lastIndex = match.index + rawUrl.length;
  }
  if (lastIndex < raw.length) {
    pushText(raw.slice(lastIndex));
  }
  return segments;
}

export function computeVoiceWaveformBars(seedId = "", count = 18) {
  const total = Math.max(6, Math.min(36, Math.floor(Number(count) || 18)));
  const str = String(seedId || "voice");
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars = [];
  for (let i = 0; i < total; i += 1) {
    hash ^= (i + 1) * 0x9e3779b1;
    hash = Math.imul(hash, 16777619);
    const normalized = ((hash >>> 0) % 100) / 100;
    const envelope = Math.sin(((i + 0.5) / total) * Math.PI);
    const height = Math.round((0.28 + normalized * 0.45 + envelope * 0.27) * 100) / 100;
    bars.push(Math.min(1, Math.max(0.24, height)));
  }
  return bars;
}

export function mergeRealtimeMessages(
  serverMessages = [],
  existingMessages = [],
  currentUid = null,
  nowMs = Date.now()
) {
  const byId = new Map();
  const orderIndex = new Map();
  let seq = 0;

  const normalize = (raw, fromExisting = false) => {
    if (!raw || !raw.id) return null;
    const rawTsMs = timestampToMs(raw.createdAt);
    const clientTs = Number(raw.clientCreatedAt) || 0;
    const effectiveCreatedAt = rawTsMs > 0 ? raw.createdAt : clientTs || nowMs;
    const resolvedFrom =
      currentUid && raw.senderUid
        ? raw.senderUid === currentUid
          ? "outgoing"
          : "incoming"
        : raw.from || "incoming";

    return {
      ...raw,
      createdAt: effectiveCreatedAt,
      clientCreatedAt: clientTs || rawTsMs || nowMs,
      from: resolvedFrom,
      _optimistic: fromExisting ? Boolean(raw._optimistic) : false
    };
  };

  (Array.isArray(serverMessages) ? serverMessages : []).forEach((msg) => {
    const norm = normalize(msg, false);
    if (!norm) return;
    if (!orderIndex.has(norm.id)) orderIndex.set(norm.id, seq++);
    byId.set(norm.id, norm);
  });

  (Array.isArray(existingMessages) ? existingMessages : []).forEach((msg) => {
    if (!msg || !msg.id) return;
    if (byId.has(msg.id)) {
      const existingServer = byId.get(msg.id);
      if (!timestampToMs(existingServer.createdAt) && (msg.clientCreatedAt || timestampToMs(msg.createdAt))) {
        byId.set(msg.id, {
          ...existingServer,
          createdAt: msg.clientCreatedAt || timestampToMs(msg.createdAt)
        });
      }
      return;
    }
    if (!msg._optimistic) return;
    const ageMs = nowMs - (Number(msg.clientCreatedAt) || timestampToMs(msg.createdAt) || nowMs);
    if (ageMs > 60_000) return;
    const norm = normalize(msg, true);
    if (!norm) return;
    if (!orderIndex.has(norm.id)) orderIndex.set(norm.id, seq++);
    byId.set(norm.id, norm);
  });

  return [...byId.values()].sort((a, b) => {
    const aMs = timestampToMs(a.createdAt) || Number(a.clientCreatedAt) || 0;
    const bMs = timestampToMs(b.createdAt) || Number(b.clientCreatedAt) || 0;
    if (aMs !== bMs) return aMs - bMs;
    return (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0);
  });
}

export function reconcileThreadsWithCache({
  primaryThreads = [],
  prevThreads = [],
  messagesByThreadId = {},
  activeThreadId = null,
  currentUid = null,
  nowMs = Date.now()
} = {}) {
  const prevMap = new Map((Array.isArray(prevThreads) ? prevThreads : []).map((t) => [t.id, t]));
  const primaryIds = new Set();
  const nextList = [];

  (Array.isArray(primaryThreads) ? primaryThreads : []).forEach((thread) => {
    if (!thread || !thread.id) return;
    primaryIds.add(thread.id);
    if (currentUid && shouldHideThreadForUser(thread, currentUid)) return;
    const prev = prevMap.get(thread.id);
    const cachedMsgs = Array.isArray(messagesByThreadId?.[thread.id]) ? messagesByThreadId[thread.id] : [];
    const prevMsgs = Array.isArray(prev?.messages) ? prev.messages : [];
    const incomingMsgs = Array.isArray(thread.messages) ? thread.messages : [];
    const baseMsgs = incomingMsgs.length
      ? incomingMsgs
      : cachedMsgs.length >= prevMsgs.length
        ? cachedMsgs
        : prevMsgs;

    const merged = {
      ...thread,
      _hydratedFallback: false,
      messages: mergeRealtimeMessages(baseMsgs, prevMsgs, currentUid, nowMs)
    };
    if (prev?._markingRead && currentUid) {
      merged._markingRead = true;
      merged.unreadCounts = { ...(merged.unreadCounts || {}), [currentUid]: 0 };
      if (timestampToMs(prev.lastReadAt?.[currentUid]) > timestampToMs(merged.lastReadAt?.[currentUid])) {
        merged.lastReadAt = {
          ...(merged.lastReadAt || {}),
          [currentUid]: prev.lastReadAt[currentUid]
        };
      }
    }
    nextList.push(merged);
  });

  // Keep open active thread or hydrated fallback threads until fallback check finishes
  (Array.isArray(prevThreads) ? prevThreads : []).forEach((prev) => {
    if (!prev || !prev.id || primaryIds.has(prev.id)) return;
    if (currentUid && shouldHideThreadForUser(prev, currentUid)) return;
    if (!prev._hydratedFallback && prev.id !== activeThreadId) return;
    const cachedMsgs = Array.isArray(messagesByThreadId?.[prev.id]) ? messagesByThreadId[prev.id] : [];
    const prevMsgs = Array.isArray(prev.messages) ? prev.messages : [];
    nextList.push({
      ...prev,
      messages: mergeRealtimeMessages(cachedMsgs.length ? cachedMsgs : prevMsgs, prevMsgs, currentUid, nowMs)
    });
  });

  nextList.sort((a, b) => timestampToMs(b.lastAt) - timestampToMs(a.lastAt));
  return nextList;
}

export function shouldAutoScrollChat({
  isThreadChanged = false,
  wasNearBottom = true,
  forceScroll = false
} = {}) {
  return Boolean(isThreadChanged || wasNearBottom || forceScroll);
}

export function selectActiveIncomingCall(
  calls = [],
  myUid = null,
  activeCallId = null,
  nowMs = Date.now(),
  maxAgeMs = 180_000
) {
  if (!myUid || !Array.isArray(calls) || !calls.length) return null;
  const candidates = calls
    .filter((c) => {
      if (!c || !c.id || c.id === activeCallId) return false;
      if (c.calleeUid !== myUid) return false;
      if (!c.callerUid || c.callerUid === myUid) return false;
      if (c.status !== "ringing" || !c.offer) return false;
      const createdMs = timestampToMs(c.createdAt);
      if (createdMs > 0 && nowMs - createdMs > maxAgeMs) return false;
      return true;
    })
    .sort((a, b) => timestampToMs(b.createdAt) - timestampToMs(a.createdAt));

  return candidates[0] || null;
}

export function extractThreadCallSignal(
  thread,
  myUid = null,
  activeCallId = null,
  nowMs = Date.now(),
  maxAgeMs = 90_000
) {
  if (!thread || !myUid) return null;
  const sig = thread.typing?.__activeCall;
  if (!sig || typeof sig !== "object") return null;
  const callId = String(sig.callId || "").trim();
  const callerUid = String(sig.callerUid || "").trim();
  const calleeUid = String(sig.calleeUid || "").trim();
  if (!callId || callId === activeCallId) return null;
  if (!callerUid || callerUid === myUid || calleeUid !== myUid) return null;
  if (sig.status !== "ringing") return null;
  const atMs = timestampToMs(sig.at);
  if (atMs > 0 && nowMs - atMs > maxAgeMs) return null;
  return {
    callId,
    threadId: thread.id || "",
    callerUid,
    calleeUid,
    type: sig.type === "video" ? "video" : "audio",
    status: "ringing",
    at: atMs
  };
}

export function classifyCallConnectionState({ connectionState = "", iceConnectionState = "" } = {}) {
  if (
    connectionState === "failed" ||
    connectionState === "closed" ||
    iceConnectionState === "failed" ||
    iceConnectionState === "closed"
  ) {
    return "failed";
  }
  if (
    connectionState === "connected" ||
    iceConnectionState === "connected" ||
    iceConnectionState === "completed"
  ) {
    return "connected";
  }
  if (connectionState === "disconnected" || iceConnectionState === "disconnected") {
    return "grace";
  }
  return "pending";
}

export function upsertFriendshipRecord(friendships = [], record = null) {
  const list = Array.isArray(friendships) ? friendships : [];
  if (!record || (!record.id && !Array.isArray(record.users))) return [...list];
  const recordId =
    record.id ||
    (Array.isArray(record.users) && record.users.length === 2
      ? buildFriendshipId(record.users[0], record.users[1])
      : "");
  const normalized = recordId && !record.id ? { ...record, id: recordId } : { ...record };

  const filtered = list.filter((item) => {
    if (!item) return false;
    if (recordId && item.id === recordId) return false;
    if (
      Array.isArray(normalized.users) &&
      normalized.users.length === 2 &&
      Array.isArray(item.users) &&
      normalized.users.every((u) => item.users.includes(u))
    ) {
      return false;
    }
    return true;
  });

  return [...filtered, normalized];
}


