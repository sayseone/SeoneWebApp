import test from "node:test";
import assert from "node:assert/strict";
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
  buildThreadId,
  getPartnerUidFromThread,
  isThreadUnread,
  activeStoriesFilter,
  groupStoriesByAuthor,
  computeShellState,
  formatUnreadBadge,
  buildOwnPostActivity,
  parsePostHash,
  formatSharedPostMessage,
  parseSharedPostMessage,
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
  shouldHideThreadForUser,
  getThreadUnreadCount,
  computeTotalUnreadMessages,
  computeActivityBadgeCount,
  mergeHydratedThreads,
  formatDurationClock,
  formatFileSize,
  formatCallLogText,
  extractUrlsFromText,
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
  selectActiveIncomingCall,
  extractThreadCallSignal,
  classifyCallConnectionState,
  upsertFriendshipRecord
} from "./sayseone-core.js";
import {
  DEFAULT_LOGO_ID,
  getLogoOptions,
  getLogoOption,
  normalizeLogoId,
  buildBrandLogoSvg,
  buildLogoDataUri
} from "./sayseone-logos.js";

test("initials builds clean two-letter monogram", () => {
  assert.equal(initials("Ananya Rao"), "AR");
  assert.equal(initials("Meera"), "M");
  assert.equal(initials(""), "Y");
});

test("sanitizeUsername strips unsupported characters and lowercases", () => {
  assert.equal(sanitizeUsername("  Riya.Kapoor! "), "riya.kapoor");
  assert.equal(sanitizeUsername("Kunal_07"), "kunal_07");
});

test("formatTime formats relative ages cleanly", () => {
  const now = 1_700_000_000_000;
  assert.equal(formatTime(now - 20_000, now), "Just now");
  assert.equal(formatTime(now - 5 * 60_000, now), "5m ago");
  assert.equal(formatTime(now - 3 * 3600_000, now), "3h ago");
  assert.equal(formatTime(now - 2 * 86400_000, now), "2d ago");
});

test("validatePostInput enforces photo presence, type, and 8 MB limit", () => {
  assert.equal(validatePostInput({ hasMedia: false }).valid, false);
  assert.equal(
    validatePostInput({ hasMedia: true, fileType: "image/gif", fileSizeBytes: 1000 }).valid,
    false
  );
  assert.equal(
    validatePostInput({ hasMedia: true, fileType: "image/jpeg", fileSizeBytes: 9 * 1024 * 1024 }).valid,
    false
  );
  assert.equal(
    validatePostInput({ hasMedia: true, fileType: "image/webp", fileSizeBytes: 1024, caption: "Evening sky" }).valid,
    true
  );
});

test("validateProfileInput validates name, username length, and bio length", () => {
  assert.equal(validateProfileInput({ displayName: "", username: "abc" }).valid, false);
  assert.equal(validateProfileInput({ displayName: "Aarav", username: "ab" }).valid, false);
  const res = validateProfileInput({ displayName: "Aarav", username: "Aarav_99", bio: "Hello friends" });
  assert.equal(res.valid, true);
  assert.equal(res.data.username, "aarav_99");
});

test("toggleLikeState toggles uid membership and recalculates likeCount", () => {
  const added = toggleLikeState(["u1"], "u2");
  assert.deepEqual(added, { likes: ["u1", "u2"], likeCount: 2, liked: true });
  const removed = toggleLikeState(added.likes, "u2");
  assert.deepEqual(removed, { likes: ["u1"], likeCount: 1, liked: false });
});

test("toggleReactionOnList adds and removes emoji reactions per user", () => {
  const step1 = toggleReactionOnList([], "❤️", "u1");
  assert.deepEqual(step1, [{ emoji: "❤️", users: ["u1"] }]);
  const step2 = toggleReactionOnList(step1, "❤️", "u2");
  assert.deepEqual(step2, [{ emoji: "❤️", users: ["u1", "u2"] }]);
  const step3 = toggleReactionOnList(step2, "❤️", "u1");
  assert.deepEqual(step3, [{ emoji: "❤️", users: ["u2"] }]);
  const step4 = toggleReactionOnList(step3, "❤️", "u2");
  assert.deepEqual(step4, []);
});

test("resolveAuthorProfile prefers live profile fields for current user and friends", () => {
  const stalePost = {
    uid: "u1",
    displayName: "Old Name",
    username: "oldhandle",
    photoURL: "https://example.com/old.jpg"
  };

  const resolvedSelf = resolveAuthorProfile("u1", stalePost, {
    currentUser: { uid: "u1", photoURL: "https://example.com/old.jpg" },
    currentProfile: { displayName: "New Name", username: "newhandle", photoURL: "" }
  });
  assert.deepEqual(resolvedSelf, {
    displayName: "New Name",
    username: "newhandle",
    photoURL: ""
  });

  const resolvedFriend = resolveAuthorProfile("u2", { displayName: "Old Alex", username: "oldalex" }, {
    currentUser: { uid: "u1" },
    usersByUid: {
      u2: { displayName: "Alex Rivera", username: "alex.r", photoURL: "https://example.com/alex.jpg" }
    }
  });
  assert.deepEqual(resolvedFriend, {
    displayName: "Alex Rivera",
    username: "alex.r",
    photoURL: "https://example.com/alex.jpg"
  });
});

test("postMatchesFilter filters by home search and profile posts/saved tabs", () => {
  const posts = [
    { id: "p1", uid: "u1", displayName: "Himanshu", username: "himanshu", caption: "Sunset walk" },
    { id: "p2", uid: "u2", displayName: "Alex", username: "alex", caption: "Morning coffee" }
  ];
  const savedIds = new Set(["p2"]);

  assert.equal(postMatchesFilter(posts[0], { view: "home", term: "sunset" }), true);
  assert.equal(postMatchesFilter(posts[1], { view: "home", term: "sunset" }), false);
  assert.equal(postMatchesFilter(posts[0], { view: "profile", profileTab: "posts", currentUid: "u1" }), true);
  assert.equal(postMatchesFilter(posts[1], { view: "profile", profileTab: "posts", currentUid: "u1" }), false);
  assert.equal(postMatchesFilter(posts[1], { view: "profile", profileTab: "saved", savedIds }), true);
});

test("buildThreadId and getPartnerUidFromThread resolve deterministic pairs symmetrically", () => {
  assert.equal(buildThreadId("uB", "uA"), "uA__uB");
  assert.equal(buildThreadId("uA", "uB"), "uA__uB");
  assert.equal(buildThreadId("uA", "uA"), "");
  assert.equal(buildThreadId("uA", ""), "");

  const thread = { participants: ["uA", "uB"] };
  assert.equal(getPartnerUidFromThread(thread, "uA"), "uB");
  assert.equal(getPartnerUidFromThread(thread, "uB"), "uA");
});

test("isThreadUnread checks lastSenderUid and lastReadAt timestamps", () => {
  const thread = {
    participants: ["uA", "uB"],
    lastSenderUid: "uB",
    lastAt: 2000,
    lastReadAt: { uA: 1000, uB: 2000 }
  };
  assert.equal(isThreadUnread(thread, "uA"), true);
  assert.equal(isThreadUnread(thread, "uB"), false);
  assert.equal(isThreadUnread({ ...thread, lastReadAt: { uA: 2000 } }, "uA"), false);
});

test("activeStoriesFilter and groupStoriesByAuthor filter expired stories and order chronologically", () => {
  const now = 1_700_000_000_000;
  const stories = [
    { id: "expired", uid: "u2", imageURL: "https://x/0.jpg", createdAt: now - 90_000_000, expiresAt: now - 1000 },
    { id: "u2_b", uid: "u2", imageURL: "https://x/2.jpg", createdAt: now - 1000, expiresAt: now + 50_000 },
    { id: "u2_a", uid: "u2", imageURL: "https://x/1.jpg", createdAt: now - 5000, expiresAt: now + 50_000 },
    { id: "u3_a", uid: "u3", imageURL: "https://x/3.jpg", createdAt: now - 2000, expiresAt: now + 50_000 },
    { id: "self", uid: "u1", imageURL: "https://x/s.jpg", createdAt: now - 3000, expiresAt: now + 50_000 }
  ];

  const active = activeStoriesFilter(stories, now);
  assert.equal(active.length, 4);

  const friendGroups = groupStoriesByAuthor(stories, "u1", new Set(["u2_a", "u2_b"]), { nowMs: now });
  assert.equal(friendGroups.length, 2);
  // u3 is unseen so it comes before seen u2
  assert.equal(friendGroups[0].uid, "u3");
  assert.equal(friendGroups[1].uid, "u2");
  // Chronological order within u2
  assert.deepEqual(friendGroups[1].stories.map((s) => s.id), ["u2_a", "u2_b"]);
});

test("computeShellState enforces Home-only global topbar and hides mobile nav inside active chats", () => {
  assert.deepEqual(
    computeShellState({ view: "home", mobilePane: "chat", hasActiveThread: true }),
    {
      view: "home",
      isMessagesView: false,
      isMobileChatActive: false,
      showGlobalTopbar: true,
      showMobileNav: true
    }
  );

  assert.deepEqual(
    computeShellState({ view: "messages", mobilePane: "inbox", hasActiveThread: true }),
    {
      view: "messages",
      isMessagesView: true,
      isMobileChatActive: false,
      showGlobalTopbar: false,
      showMobileNav: true
    }
  );

  assert.deepEqual(
    computeShellState({ view: "messages", mobilePane: "chat", hasActiveThread: true }),
    {
      view: "messages",
      isMessagesView: true,
      isMobileChatActive: true,
      showGlobalTopbar: false,
      showMobileNav: false
    }
  );

  assert.deepEqual(
    computeShellState({ view: "messages", mobilePane: "chat", hasActiveThread: false }),
    {
      view: "messages",
      isMessagesView: true,
      isMobileChatActive: false,
      showGlobalTopbar: false,
      showMobileNav: true
    }
  );

  assert.deepEqual(
    computeShellState({ view: "profile", mobilePane: "inbox", hasActiveThread: false }),
    {
      view: "profile",
      isMessagesView: false,
      isMobileChatActive: false,
      showGlobalTopbar: false,
      showMobileNav: true
    }
  );
});

test("formatUnreadBadge formats unread counts cleanly", () => {
  assert.equal(formatUnreadBadge(0), "");
  assert.equal(formatUnreadBadge(-2), "");
  assert.equal(formatUnreadBadge(3), "3");
  assert.equal(formatUnreadBadge(99), "99");
  assert.equal(formatUnreadBadge(142), "99+");
});

test("buildOwnPostActivity scopes strictly to current user's posts, excludes self-actions, and sorts newest first", () => {
  const posts = [
    {
      id: "own-old",
      uid: "u1",
      imageURL: "https://example.com/1.jpg",
      createdAt: 1000,
      likes: ["u1", "u2"],
      comments: [
        { id: "c1", uid: "u1", displayName: "Me", text: "Self comment", createdAt: 1200 },
        { id: "c2", uid: "u3", displayName: "Maya", text: "Lovely shot!", createdAt: 3000 }
      ]
    },
    {
      id: "friend-post",
      uid: "u2",
      imageURL: "https://example.com/2.jpg",
      createdAt: 5000,
      likes: ["u3"],
      comments: [{ id: "c3", uid: "u3", displayName: "Maya", text: "Friend comment", createdAt: 6000 }]
    },
    {
      id: "own-new",
      uid: "u1",
      imageURL: "https://example.com/3.jpg",
      createdAt: 4000,
      likes: ["u2"],
      comments: []
    }
  ];

  const items = buildOwnPostActivity(posts, "u1", (uid, fb) => ({
    displayName: uid === "u2" ? "Alex" : fb.displayName || "Maya",
    photoURL: ""
  }));

  assert.equal(items.length, 3);
  assert.deepEqual(
    items.map((i) => `${i.postId}:${i.type}:${i.actorUid}`),
    ["own-new:like:u2", "own-old:comment:u3", "own-old:like:u2"]
  );
  assert.equal(buildOwnPostActivity(posts, null).length, 0);
});

test("parsePostHash extracts post IDs safely", () => {
  assert.equal(parsePostHash("#post-abc_123"), "abc_123");
  assert.equal(parsePostHash("post-p99"), "p99");
  assert.equal(parsePostHash("#home"), "");
  assert.equal(parsePostHash(""), "");
});

test("formatSharedPostMessage and parseSharedPostMessage round-trip shared post cards", () => {
  const formatted = formatSharedPostMessage({
    postId: "post42",
    authorUsername: "Riya.K",
    caption: "Golden hour by the lake"
  });
  assert.equal(formatted, "Shared @riya.k's post · #post-post42\nGolden hour by the lake");

  const parsed = parseSharedPostMessage(formatted);
  assert.deepEqual(parsed, {
    isSharedPost: true,
    authorUsername: "riya.k",
    postId: "post42",
    caption: "Golden hour by the lake"
  });

  assert.equal(parseSharedPostMessage("Just saying hi!"), null);
  assert.equal(formatThreadSnippet({ text: formatted, imageURL: "https://x/1.jpg" }), "Shared @riya.k's post");
  assert.equal(formatThreadSnippet({ text: "", imageURL: "https://x/1.jpg" }), "Sent a photo");
});

test("buildNotesStripItems excludes self, expired, and blank notes and sorts newest first", () => {
  const now = 1_700_000_000_000;
  const notesByUid = {
    u1: { uid: "u1", text: "My own note", updatedAt: now - 1000 },
    u2: { uid: "u2", text: "Grabbing coffee", updatedAt: now - 30_000 },
    u3: { uid: "u3", text: "Out for a run", updatedAt: now - 5_000 },
    u4: { uid: "u4", text: "Old expired note", updatedAt: now - 25 * 3600_000 },
    u5: { uid: "u5", text: "   ", updatedAt: now - 1000 }
  };
  const usersByUid = {
    u2: { displayName: "Alex", username: "alex", photoURL: "" },
    u3: { displayName: "Meera", username: "meera", photoURL: "https://x/m.jpg" }
  };

  const items = buildNotesStripItems(notesByUid, "u1", usersByUid, { nowMs: now });
  assert.equal(items.length, 2);
  assert.deepEqual(items.map((n) => n.uid), ["u3", "u2"]);
  assert.equal(items[0].displayName, "Meera");
  assert.equal(items[0].text, "Out for a run");
});

test("friendship helpers compute deterministic pair IDs, status, and partitions", () => {
  assert.equal(buildFriendshipId("uB", "uA"), "uA__uB");
  assert.equal(buildFriendshipId("uA", "uA"), "");

  const friendships = [
    { id: "u1__u2", users: ["u1", "u2"], requesterUid: "u1", recipientUid: "u2", status: "accepted", updatedAt: 200 },
    { id: "u1__u3", users: ["u1", "u3"], requesterUid: "u3", recipientUid: "u1", status: "pending", updatedAt: 500 },
    { id: "u1__u4", users: ["u1", "u4"], requesterUid: "u1", recipientUid: "u4", status: "pending", updatedAt: 300 }
  ];

  assert.equal(getFriendshipStatus(friendships, "u1", "u2").status, "accepted");
  assert.equal(getFriendshipStatus(friendships, "u1", "u3").status, "pending_received");
  assert.equal(getFriendshipStatus(friendships, "u1", "u4").status, "pending_sent");
  assert.equal(getFriendshipStatus(friendships, "u1", "u5").status, "none");

  const part = partitionFriendships(friendships, "u1");
  assert.deepEqual([...part.acceptedUids], ["u2"]);
  assert.deepEqual(part.incomingRequests.map((r) => r.otherUid), ["u3"]);
  assert.deepEqual(part.outgoingRequests.map((r) => r.otherUid), ["u4"]);
});

test("rankFeedPosts keeps Home open while prioritizing connected friends and own posts first", () => {
  const posts = [
    { id: "stranger-new", uid: "u9", createdAt: 9000 },
    { id: "friend-old", uid: "u2", createdAt: 3000 },
    { id: "own-mid", uid: "u1", createdAt: 5000 },
    { id: "stranger-old", uid: "u8", createdAt: 1000 }
  ];
  const ranked = rankFeedPosts(posts, "u1", new Set(["u2"]));
  assert.deepEqual(
    ranked.map((p) => p.id),
    ["own-mid", "friend-old", "stranger-new", "stranger-old"]
  );
});

test("isPartnerTyping and getLastOutgoingReadStatus reflect active typing and seen timestamps", () => {
  const now = 1_700_000_000_000;
  assert.equal(isPartnerTyping({ typing: { u2: now - 2000 } }, "u2", now), true);
  assert.equal(isPartnerTyping({ typing: { u2: now - 7000 } }, "u2", now), false);

  const thread = {
    lastReadAt: { u2: 5000 },
    messages: [
      { id: "m1", senderUid: "u1", createdAt: 4000 },
      { id: "m2", senderUid: "u2", createdAt: 4500 }
    ]
  };
  assert.equal(getLastOutgoingReadStatus(thread, "u1", "u2"), "seen");
  assert.equal(
    getLastOutgoingReadStatus({ ...thread, messages: [...thread.messages, { id: "m3", senderUid: "u1", createdAt: 6000 }] }, "u1", "u2"),
    "sent"
  );
});

test("crop geometry clamps pan bounds and computes accurate source crop rect", () => {
  assert.equal(getAspectRatioNumeric("1:1", 800, 600), 1);
  assert.equal(getAspectRatioNumeric("4:5", 800, 600), 0.8);
  assert.equal(getAspectRatioNumeric("original", 800, 400), 2);

  // Landscape 1000x500 cropped to square 200x200 at zoom=1 -> baseScale=200/500=0.4 -> drawW=400, drawH=200
  const centered = computeCropGeometry({
    naturalWidth: 1000,
    naturalHeight: 500,
    frameWidth: 200,
    frameHeight: 200,
    zoom: 1,
    panX: 0,
    panY: 0
  });
  assert.equal(centered.maxPanX, 100);
  assert.equal(centered.maxPanY, 0);
  assert.equal(Math.round(centered.sx), 250);
  assert.equal(Math.round(centered.sy), 0);
  assert.equal(Math.round(centered.sw), 500);
  assert.equal(Math.round(centered.sh), 500);

  // Over-pan gets clamped to maxPanX=100
  const panned = computeCropGeometry({
    naturalWidth: 1000,
    naturalHeight: 500,
    frameWidth: 200,
    frameHeight: 200,
    zoom: 1,
    panX: 999,
    panY: 999
  });
  assert.equal(panned.panX, 100);
  assert.equal(panned.panY, 0);
  assert.equal(Math.round(panned.sx), 0);
});

test("shouldHideThreadForUser never drops pending serverTimestamp threads and respects cleared timestamps", () => {
  assert.equal(
    shouldHideThreadForUser({ id: "t1", hiddenFor: { u1: 5000 }, lastAt: null }, "u1"),
    false
  );
  assert.equal(
    shouldHideThreadForUser({ id: "t1", hiddenFor: { u1: 5000 }, lastAt: 4000 }, "u1"),
    true
  );
  assert.equal(
    shouldHideThreadForUser({ id: "t1", hiddenFor: { u1: 5000 }, lastAt: 6000 }, "u1"),
    false
  );
  assert.equal(
    shouldHideThreadForUser({ id: "t1", hiddenFor: { u1: 0 }, lastAt: 6000 }, "u1"),
    false
  );
});

test("getThreadUnreadCount, computeTotalUnreadMessages, and computeActivityBadgeCount track accurate counts", () => {
  const threads = [
    {
      id: "t1",
      lastSenderUid: "u2",
      lastAt: 3000,
      lastReadAt: { u1: 1000 },
      unreadCounts: { u1: 4 }
    },
    {
      id: "t2",
      lastSenderUid: "u3",
      lastAt: 5000,
      lastReadAt: { u1: 5000 },
      unreadCounts: { u1: 2 }
    },
    {
      id: "t3",
      lastSenderUid: "u1",
      lastAt: 6000,
      lastReadAt: { u1: 2000 },
      unreadCounts: { u1: 3 }
    },
    {
      id: "t4",
      lastSenderUid: "u4",
      lastAt: 7000,
      lastReadAt: {}
    }
  ];

  assert.equal(getThreadUnreadCount(threads[0], "u1"), 4);
  assert.equal(getThreadUnreadCount(threads[1], "u1"), 0);
  assert.equal(getThreadUnreadCount(threads[2], "u1"), 0);
  assert.equal(getThreadUnreadCount(threads[3], "u1"), 1);
  assert.equal(computeTotalUnreadMessages(threads, "u1"), 5);

  const actCount = computeActivityBadgeCount({
    incomingRequests: [{ id: "r1" }],
    activityItems: [
      { timestampMs: 1000 },
      { timestampMs: 3000 },
      { timestampMs: 4000 }
    ],
    lastSeenActivityAt: 2500
  });
  assert.equal(actCount, 3);
});

test("mergeHydratedThreads deduplicates fallback and primary threads while preserving loaded messages", () => {
  const merged = mergeHydratedThreads(
    [{ id: "t1", lastAt: 2000, messages: [] }],
    [
      { id: "t1", lastAt: 1500, messages: [{ id: "m1", text: "Hello" }] },
      { id: "t2", lastAt: 5000, messages: [] },
      { id: "t3", lastAt: 4000, hiddenFor: { u1: 4500 } }
    ],
    "u1"
  );
  assert.deepEqual(merged.map((t) => t.id), ["t2", "t1"]);
  assert.equal(merged[1].messages.length, 1);
  assert.equal(merged[1].lastAt, 2000);
});

test("formatDurationClock, formatFileSize, formatCallLogText, and snippet helpers format rich chat messages", () => {
  assert.equal(formatDurationClock(5), "0:05");
  assert.equal(formatDurationClock(125), "2:05");
  assert.equal(formatFileSize(1536), "1.5 KB");
  assert.equal(formatCallLogText({ callType: "video", callStatus: "ended", callDurationSec: 84 }), "Video call · 1:24");
  assert.equal(formatCallLogText({ callType: "audio", callStatus: "missed" }), "Missed voice call");
  assert.equal(formatThreadSnippet({ kind: "audio", audioDurationSec: 12 }), "Voice note · 0:12");
  assert.equal(formatThreadSnippet({ kind: "file", fileName: "notes.pdf" }), "File: notes.pdf");
  assert.equal(formatThreadSnippet({ imageURL: "https://x/1.jpg", text: "Beach!" }), "Photo: Beach!");
});

test("extractUrlsFromText and extractThreadDetails collect media grids, voice notes, files, links, and pinned messages", () => {
  assert.deepEqual(
    extractUrlsFromText("Check https://sayseone.app/docs, and http://example.org/test!"),
    ["https://sayseone.app/docs", "http://example.org/test"]
  );

  const details = extractThreadDetails(
    [
      { id: "m1", text: "Look at https://example.com/photo", createdAt: 100 },
      { id: "m2", imageURL: "https://res.cloudinary.com/llgo3roe/image/upload/p1.jpg", text: "Sunset", createdAt: 200 },
      { id: "m3", kind: "audio", audioURL: "https://res.cloudinary.com/llgo3roe/video/upload/v1.webm", audioDurationSec: 9, createdAt: 300 },
      { id: "m4", kind: "file", fileURL: "https://res.cloudinary.com/llgo3roe/raw/upload/doc.pdf", fileName: "doc.pdf", fileSizeBytes: 4096, createdAt: 400 },
      { id: "m5", text: "Shared @alex's post · #post-p42\nNice!", imageURL: "https://res.cloudinary.com/llgo3roe/image/upload/p42.jpg", createdAt: 500 }
    ],
    "m2"
  );

  assert.equal(details.photos.length, 1);
  assert.equal(details.sharedPosts.length, 1);
  assert.equal(details.voiceNotes.length, 1);
  assert.equal(details.files.length, 1);
  assert.equal(details.links.length, 1);
  assert.equal(details.pinnedMessage?.id, "m2");
});

test("chat formatting helpers format day labels, group messages, detect standalone emojis, linkify text, and generate waveforms", () => {
  const now = new Date(2026, 2, 15, 14, 30, 0).getTime();
  const sameDayEarlier = new Date(2026, 2, 15, 9, 15, 0).getTime();
  const yesterday = new Date(2026, 2, 14, 18, 0, 0).getTime();
  const olderSameYear = new Date(2026, 1, 10, 12, 0, 0).getTime();

  assert.equal(formatChatDayLabel(sameDayEarlier, now), "Today");
  assert.equal(formatChatDayLabel(yesterday, now), "Yesterday");
  assert.ok(formatChatDayLabel(olderSameYear, now).length > 3);
  assert.ok(formatClockTime(sameDayEarlier).length >= 4);

  const m1 = { id: "1", senderUid: "u1", createdAt: now - 30_000 };
  const m2 = { id: "2", senderUid: "u1", createdAt: now - 10_000 };
  const m3 = { id: "3", senderUid: "u1", createdAt: now + 300_000 };
  const m4 = { id: "4", senderUid: "u2", createdAt: now - 5_000 };
  assert.equal(isSameMessageGroup(m1, m2, true, true), true);
  assert.equal(isSameMessageGroup(m2, m3, true, true), false);
  assert.equal(isSameMessageGroup(m2, m4, true, false), false);

  assert.equal(isSingleEmojiMessage("❤️"), true);
  assert.equal(isSingleEmojiMessage("🔥✨"), true);
  assert.equal(isSingleEmojiMessage("Hello ❤️"), false);
  assert.equal(isSingleEmojiMessage("https://example.com"), false);
  assert.equal(isSingleEmojiMessage("123"), false);

  assert.deepEqual(linkifyTextSegments("See https://sayseone.app/hi! Nice."), [
    { type: "text", value: "See " },
    { type: "url", value: "https://sayseone.app/hi", href: "https://sayseone.app/hi" },
    { type: "text", value: "! Nice." }
  ]);

  const bars = computeVoiceWaveformBars("voice-msg-1", 18);
  assert.equal(bars.length, 18);
  assert.ok(bars.every((h) => h >= 0.24 && h <= 1));
  assert.deepEqual(bars, computeVoiceWaveformBars("voice-msg-1", 18));
});

test("mergeRealtimeMessages normalizes desc snapshots, preserves optimistic sends, and handles pending serverTimestamp", () => {
  const now = 1_700_000_050_000;
  // Server returns descending order (e.g. latest 150 after reversing or raw desc) + pending null createdAt
  const server = [
    { id: "m3", senderUid: "u2", text: "Latest", createdAt: now - 1000 },
    { id: "m2", senderUid: "u1", text: "Pending ack", createdAt: null, clientCreatedAt: now - 2000 },
    { id: "m1", senderUid: "u2", text: "Older", createdAt: now - 5000 }
  ];
  const existing = [
    { id: "m2", senderUid: "u1", text: "Pending ack", createdAt: now - 2000, _optimistic: true },
    { id: "m4", senderUid: "u1", text: "Brand new local", createdAt: now - 200, clientCreatedAt: now - 200, _optimistic: true },
    { id: "stale", senderUid: "u1", text: "Old failed", createdAt: now - 120_000, clientCreatedAt: now - 120_000, _optimistic: true }
  ];

  const merged = mergeRealtimeMessages(server, existing, "u1", now);
  assert.deepEqual(merged.map((m) => m.id), ["m1", "m2", "m3", "m4"]);
  assert.equal(merged[0].from, "incoming");
  assert.equal(merged[1].from, "outgoing");
  assert.equal(merged[1]._optimistic, false);
  assert.equal(merged[1].createdAt, now - 2000);
  assert.equal(merged[3]._optimistic, true);
});

test("reconcileThreadsWithCache preserves hydrated fallback threads, buffered messages, and read-marking state", () => {
  const now = 1_700_000_100_000;
  const reconciled = reconcileThreadsWithCache({
    primaryThreads: [
      { id: "t1", lastAt: 2000, unreadCounts: { u1: 1 }, lastReadAt: { u1: 1000 }, messages: [] }
    ],
    prevThreads: [
      {
        id: "t1",
        lastAt: 1500,
        _markingRead: true,
        unreadCounts: { u1: 0 },
        lastReadAt: { u1: 3000 },
        messages: [{ id: "m1", senderUid: "u2", text: "Hi", createdAt: 1500 }]
      },
      {
        id: "t2",
        _hydratedFallback: true,
        lastAt: 5000,
        messages: [{ id: "m2", senderUid: "u3", text: "Fallback chat", createdAt: 5000 }]
      },
      {
        id: "t3",
        _hydratedFallback: true,
        lastAt: 4000,
        hiddenFor: { u1: 4500 },
        messages: []
      }
    ],
    messagesByThreadId: {
      t1: [
        { id: "m1", senderUid: "u2", text: "Hi", createdAt: 1500 },
        { id: "m1b", senderUid: "u2", text: "Real-time buffered", createdAt: 2000 }
      ]
    },
    activeThreadId: "t2",
    currentUid: "u1",
    nowMs: now
  });

  assert.deepEqual(reconciled.map((t) => t.id), ["t2", "t1"]);
  assert.equal(reconciled[0].messages.length, 1);
  assert.equal(reconciled[1].messages.length, 2);
  assert.equal(reconciled[1].unreadCounts.u1, 0);
  assert.equal(reconciled[1].lastReadAt.u1, 3000);
});

test("shouldAutoScrollChat respects scrolled-up reading unless forced or thread changed", () => {
  assert.equal(shouldAutoScrollChat({ isThreadChanged: true, wasNearBottom: false, forceScroll: false }), true);
  assert.equal(shouldAutoScrollChat({ isThreadChanged: false, wasNearBottom: true, forceScroll: false }), true);
  assert.equal(shouldAutoScrollChat({ isThreadChanged: false, wasNearBottom: false, forceScroll: true }), true);
  assert.equal(shouldAutoScrollChat({ isThreadChanged: false, wasNearBottom: false, forceScroll: false }), false);
});

test("selectActiveIncomingCall ignores stale or self calls and picks newest ringing offer", () => {
  const now = 1_700_000_500_000;
  const calls = [
    { id: "stale", callerUid: "u2", calleeUid: "u1", status: "ringing", offer: { sdp: "x" }, createdAt: now - 300_000 },
    { id: "older", callerUid: "u2", calleeUid: "u1", status: "ringing", offer: { sdp: "x" }, createdAt: now - 20_000 },
    { id: "newest", callerUid: "u3", calleeUid: "u1", status: "ringing", offer: { sdp: "y" }, createdAt: now - 3_000 },
    { id: "self", callerUid: "u1", calleeUid: "u1", status: "ringing", offer: { sdp: "z" }, createdAt: now - 1_000 },
    { id: "ended", callerUid: "u2", calleeUid: "u1", status: "ended", offer: { sdp: "e" }, createdAt: now - 500 }
  ];

  assert.equal(selectActiveIncomingCall(calls, "u1", null, now)?.id, "newest");
  assert.equal(selectActiveIncomingCall(calls, "u1", "newest", now)?.id, "older");
  assert.equal(selectActiveIncomingCall([calls[0], calls[3], calls[4]], "u1", null, now), null);
});

test("extractThreadCallSignal extracts valid incoming call signal and ignores stale or self signals", () => {
  const now = 1_700_000_500_000;
  const validThread = {
    id: "u1__u2",
    typing: {
      __activeCall: {
        callId: "call-1",
        callerUid: "u2",
        calleeUid: "u1",
        type: "video",
        status: "ringing",
        at: now - 5_000
      }
    }
  };
  const extracted = extractThreadCallSignal(validThread, "u1", null, now);
  assert.equal(extracted?.callId, "call-1");
  assert.equal(extracted?.type, "video");
  assert.equal(extractThreadCallSignal(validThread, "u1", "call-1", now), null);
  assert.equal(extractThreadCallSignal(validThread, "u2", null, now), null);

  const staleThread = {
    id: "u1__u2",
    typing: {
      __activeCall: {
        callId: "call-old",
        callerUid: "u2",
        calleeUid: "u1",
        type: "audio",
        status: "ringing",
        at: now - 120_000
      }
    }
  };
  assert.equal(extractThreadCallSignal(staleThread, "u1", null, now), null);
});

test("classifyCallConnectionState distinguishes connected, transient grace, and failed states", () => {
  assert.equal(classifyCallConnectionState({ connectionState: "connected", iceConnectionState: "checking" }), "connected");
  assert.equal(classifyCallConnectionState({ connectionState: "connecting", iceConnectionState: "completed" }), "connected");
  assert.equal(classifyCallConnectionState({ connectionState: "disconnected", iceConnectionState: "disconnected" }), "grace");
  assert.equal(classifyCallConnectionState({ connectionState: "failed", iceConnectionState: "disconnected" }), "failed");
  assert.equal(classifyCallConnectionState({ connectionState: "new", iceConnectionState: "checking" }), "pending");
});

test("upsertFriendshipRecord inserts and replaces friendship records deterministically", () => {
  const initial = [
    { id: "u1__u2", users: ["u1", "u2"], requesterUid: "u1", recipientUid: "u2", status: "pending" }
  ];
  const accepted = upsertFriendshipRecord(initial, {
    id: "u1__u2",
    users: ["u1", "u2"],
    requesterUid: "u1",
    recipientUid: "u2",
    status: "accepted"
  });
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].status, "accepted");

  const added = upsertFriendshipRecord(accepted, {
    users: ["u3", "u1"],
    requesterUid: "u3",
    recipientUid: "u1",
    status: "pending"
  });
  assert.equal(added.length, 2);
  assert.equal(added[1].id, "u1__u3");
});

test("logo registry provides 4 geometric options with scoped gradient IDs and favicon data URIs", () => {
  const options = getLogoOptions();
  assert.equal(options.length, 4);
  assert.equal(options[0].id, DEFAULT_LOGO_ID);
  assert.equal(normalizeLogoId("unknown-id"), DEFAULT_LOGO_ID);
  assert.equal(getLogoOption("shutter-prism").name, "Shutter Prism");

  const svgA = buildBrandLogoSvg("aperture-spark", "sidebar");
  const svgB = buildBrandLogoSvg("lens-bubble", "modal-2");
  assert.ok(svgA.includes("<svg") && svgA.includes("ss-sidebar-bg"));
  assert.ok(svgB.includes("ss-modal-2-bg"));
  assert.ok(!svgB.includes("ss-sidebar-bg"));

  const maskableSvg = buildBrandLogoSvg("aperture-spark", "pwa", { maskable: true });
  assert.ok(maskableSvg.includes('x="0" y="0" width="40" height="40"'));

  const uri = buildLogoDataUri("focus-frame");
  assert.ok(uri.startsWith("data:image/svg+xml;utf8,"));
});



