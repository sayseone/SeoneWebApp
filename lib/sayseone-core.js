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
