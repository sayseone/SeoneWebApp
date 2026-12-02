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
  postMatchesFilter
} from "./sayseone-core.js";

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
