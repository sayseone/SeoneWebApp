// SaySeone — Firebase-powered starter app.
// 1) Paste your Firebase web-app config below.
// 2) Enable Email/Password Authentication, create Firestore and Storage, then publish the rules.
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  onAuthStateChanged, signOut, updateProfile
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  getFirestore, collection, doc, setDoc, addDoc, getDoc, getDocs, query,
  orderBy, limit, where, serverTimestamp, onSnapshot, runTransaction, deleteDoc
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBFemBOFJj9UORCz1d0_y90UXedGxDS6gg",
  authDomain: "seone-cd996.firebaseapp.com",
  projectId: "seone-cd996",
  storageBucket: "seone-cd996.firebasestorage.app",
  messagingSenderId: "692744840858",
  appId: "1:692744840858:web:15c0754971727de349a123"
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const state = { user: null, profile: null, posts: [], saved: new Set(), view: "home", authMode: "login", unsubscribe: null, busy: false, toastTimer: null, objectUrl: null };
const configured = true;
let auth, db;

const feed = $("#feed");
const emptyState = $("#emptyState");

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}
function setBusy(button, busy, label) {
  if (!button) return;
  button.disabled = busy;
  if (busy) { button.dataset.originalText = button.innerHTML; button.textContent = label || "Please wait…"; }
  else if (button.dataset.originalText) { button.innerHTML = button.dataset.originalText; delete button.dataset.originalText; }
}
function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
}
function initials(name = "Y") { return (name.trim().split(/\s+/).slice(0, 2).map(s => s[0]).join("") || "Y").toUpperCase(); }
function formatTime(timestamp) {
  if (!timestamp) return "JUST NOW";
  const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
  const seconds = Math.max(0, (Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return "JUST NOW";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} MIN AGO`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} HR AGO`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)} DAYS AGO`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" }).toUpperCase();
}
function setAvatar(el, name, photoURL) {
  if (!el) return;
  if (photoURL) el.innerHTML = `<img src="${escapeHtml(photoURL)}" alt="">`;
  else el.textContent = initials(name);
}
function openModal(id) {
  if (id === "postModal" && !state.user) { openAuth("login"); showToast("Sign in first to share a moment."); return; }
  $(`#${id}`).hidden = false;
  document.body.style.overflow = "hidden";
}
function closeModal(id) {
  $(`#${id}`).hidden = true;
  if ($$(".modal-backdrop:not([hidden])").length === 0) document.body.style.overflow = "";
}
function openAuth(mode = "login") {
  state.authMode = mode;
  updateAuthMode();
  $("#authError").textContent = "";
  openModal("authModal");
}
function updateAuthMode() {
  const signup = state.authMode === "signup";
  $("#authTitle").textContent = signup ? "Make yourself at home." : "Your people are here.";
  $("#nameLabel").hidden = !signup;
  $("#displayName").required = signup;
  $("#password").autocomplete = signup ? "new-password" : "current-password";
  $("#authSubmit").innerHTML = signup ? 'Create account <span>→</span>' : 'Sign in <span>→</span>';
  $$("[data-auth-mode]").forEach(btn => btn.classList.toggle("active", btn.dataset.authMode === state.authMode));
}
function renderProfile() {
  const user = state.user;
  const profile = state.profile || {};
  const name = profile.displayName || user?.displayName || "Welcome!";
  $("#profileName").textContent = name;
  $("#profileHandle").textContent = user ? `@${profile.username || (user.email || "member").split("@")[0]}` : "Sign in to get started";
  $("#profileBio").textContent = profile.bio || (user ? "A new face in SaySeone. Add your story soon." : "Your profile is your little corner of SaySeone.");
  setAvatar($("#profileAvatar"), name, profile.photoURL || user?.photoURL);
  setAvatar($("#topAvatar"), name, profile.photoURL || user?.photoURL);
  $("#postCount").textContent = state.posts.filter(p => p.uid === user?.uid).length;
  $("#profileAction").innerHTML = user ? '<i class="fa-regular fa-pen-to-square" aria-hidden="true"></i> Edit profile' : 'Sign in / Create account';
  $("#signoutBtn").hidden = !user;
}
function postMatchesSearch(post, term) {
  if (!term) return true;
  return `${post.caption || ""} ${post.displayName || ""} ${post.username || ""}`.toLowerCase().includes(term.toLowerCase());
}
function renderPosts() {
  const term = $("#searchInput").value.trim();
  let posts = [...state.posts];
  if (state.view === "profile") posts = posts.filter(p => p.uid === state.user?.uid);
  const messages = state.view === "messages";
  document.body.dataset.view = state.view;
  $("#messagesView").hidden = !messages;
  if (state.view === "saved") posts = posts.filter(p => state.saved.has(p.id));
  if (state.view === "explore") posts = posts.filter(p => postMatchesSearch(p, term));
  else if (term) posts = posts.filter(p => postMatchesSearch(p, term));
  $("#feedTitle").textContent = ({ home: "Your feed", explore: "Explore moments", saved: "Saved moments", profile: "Your posts" })[state.view] || "Your feed";
  $("#feedSubtitle").textContent = ({ home: "Fresh moments from the community", explore: "Find a moment that speaks to you", saved: "The moments you kept close", profile: "Everything you've shared" })[state.view] || "";
  feed.innerHTML = "";
  emptyState.hidden = posts.length !== 0;
  feed.hidden = messages || posts.length === 0;
  $("#emptyState").hidden = messages || posts.length !== 0;
  posts.forEach(post => feed.appendChild(createPostElement(post)));
  renderProfile();
}
function createPostElement(post) {
  const article = document.createElement("article");
  article.className = "post-card";
  const liked = !!(state.user && post.likes?.includes(state.user.uid));
  const saved = state.saved.has(post.id);
  const safeName = escapeHtml(post.displayName || post.username || "Community member");
  const safeCaption = escapeHtml(post.caption || "");
  const avatar = post.photoURL
    ? `<span class="post-user-avatar"><img src="${escapeHtml(post.photoURL)}" alt=""></span>`
    : `<span class="post-user-avatar">${escapeHtml(initials(post.displayName || post.username || "Y"))}</span>`;
  const likesCount = Number(post.likeCount ?? post.likes?.length ?? 0);
  article.innerHTML = `
    <div class="post-header">${avatar}<div class="post-user-info"><strong>${safeName}</strong><span>@${escapeHtml(post.username || "community")} · ${formatTime(post.createdAt)}</span></div>${state.user?.uid === post.uid ? `<button class="post-menu" data-action="delete" data-id="${post.id}" aria-label="Delete post" title="Delete post">×</button>` : ""}</div>
    <img class="post-image" src="${escapeHtml(post.imageURL || "")}" alt="Photo shared by ${safeName}" loading="lazy">
    <div class="post-actions">
      <button class="action-button ${liked ? "liked" : ""}" data-action="like" data-id="${post.id}" aria-label="${liked ? "Unlike" : "Like"} post" title="Like">${liked ? "♥" : "♡"}</button>
      <button class="action-button" data-action="focus-comment" data-id="${post.id}" aria-label="Comment" title="Comment">◯</button>
      <button class="action-button action-spacer" data-action="share" data-id="${post.id}" aria-label="Share post" title="Share">↗</button>
      <button class="action-button ${saved ? "saved" : ""}" data-action="save" data-id="${post.id}" aria-label="${saved ? "Unsave" : "Save"} post" title="Save">${saved ? "▣" : "♧"}</button>
    </div>
    <div class="post-likes">${likesCount.toLocaleString()} ${likesCount === 1 ? "like" : "likes"}</div>
    ${safeCaption ? `<div class="post-caption"><strong>${safeName}</strong><span class="caption-text">${safeCaption}</span></div>` : ""}
    <div class="comment-list" id="comments-${post.id}"></div>
    <div class="post-time">${formatTime(post.createdAt)}</div>
    <form class="comment-area" data-comment-form="${post.id}"><input name="comment" maxlength="500" placeholder="${state.user ? "Add a kind comment…" : "Sign in to comment"}" aria-label="Add a comment" ${state.user ? "" : "readonly"}><button type="submit">Post</button></form>`;
  return article;
}
async function loadSaved() {
  state.saved = new Set();
  if (!state.user || !db) return;
  try {
    const snap = await getDocs(collection(db, "users", state.user.uid, "savedPosts"));
    snap.forEach(item => state.saved.add(item.id));
  } catch (error) { console.warn("Saved posts could not be loaded:", error.code || error.message); }
}
async function startFeed() {
  if (!db) {
    feed.innerHTML = `<div class="loading-card"><p>Connect Firebase to load your community feed. Follow the setup guide in README.md.</p></div>`;
    emptyState.hidden = true; feed.hidden = false; return;
  }
  if (state.unsubscribe) state.unsubscribe();
  feed.innerHTML = `<div class="loading-card"><span class="loader"></span><p>Getting your feed ready…</p></div>`;
  try {
    const postsQuery = query(collection(db, "posts"), orderBy("createdAt", "desc"), limit(50));
    state.unsubscribe = onSnapshot(postsQuery, async (snapshot) => {
      state.posts = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
      await loadSaved();
      renderPosts();
    }, error => {
      console.error("Feed subscription failed:", error);
      feed.innerHTML = `<div class="loading-card"><p>Could not load the feed. Check Firestore setup and security rules.</p></div>`;
      showToast("Feed couldn't load. Check Firebase setup.");
    });
  } catch (error) {
    console.error(error);
    feed.innerHTML = `<div class="loading-card"><p>Unable to start the feed.</p></div>`;
  }
}
async function loadProfile(user) {
  if (!user || !db) { state.profile = null; renderProfile(); return; }
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    state.profile = snap.exists() ? snap.data() : { displayName: user.displayName || "Member" };
  } catch (error) {
    console.warn("Profile load failed:", error.code || error.message);
    state.profile = { displayName: user.displayName || "Member" };
  }
  renderProfile();
}
async function handleAuthSubmit(event) {
  event.preventDefault();
  if (!auth) { $("#authError").textContent = "Firebase is not configured yet. Add your project config to app.js."; return; }
  const button = $("#authSubmit");
  const email = $("#email").value.trim();
  const password = $("#password").value;
  const displayName = $("#displayName").value.trim();
  $("#authError").textContent = "";
  setBusy(button, true, state.authMode === "signup" ? "Creating account…" : "Signing in…");
  try {
    if (state.authMode === "signup") {
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      if (displayName) await updateProfile(credential.user, { displayName });
      await setDoc(doc(db, "users", credential.user.uid), {
        uid: credential.user.uid, displayName: displayName || "Member",
        username: email.split("@")[0].toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 24) || "member",
        email, bio: "", photoURL: "", createdAt: serverTimestamp()
      });
      showToast("Welcome to SaySeone ✨");
    } else {
      await signInWithEmailAndPassword(auth, email, password);
      showToast("You're back in SaySeone.");
    }
    closeModal("authModal");
    $("#authForm").reset();
  } catch (error) {
    $("#authError").textContent = friendlyAuthError(error);
  } finally { setBusy(button, false); }
}
function friendlyAuthError(error) {
  const messages = {
    "auth/email-already-in-use": "An account already exists with this email. Try signing in.",
    "auth/invalid-email": "That email address doesn't look right.",
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/user-not-found": "No account found. Try creating one.",
    "auth/wrong-password": "Email or password is incorrect.",
    "auth/weak-password": "Use a stronger password with at least 6 characters.",
    "auth/too-many-requests": "Too many attempts. Please wait a little and try again.",
    "auth/network-request-failed": "Network error. Check your connection and try again.",
    "auth/operation-not-allowed": "Enable Email/Password sign-in in Firebase Authentication."
  };
  return messages[error.code] || error.message || "Something went wrong. Please try again.";
}
async function handlePostSubmit(event) {
  event.preventDefault();
  if (!state.user || !db) { showToast("Sign in first to share a moment."); return; }
  const file = $("#postImage").files[0];
  const caption = $("#caption").value.trim();
  const errorEl = $("#postError"); errorEl.textContent = "";
  if (!file) { errorEl.textContent = "Choose a photo to share."; return; }
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) { errorEl.textContent = "Please choose a JPG, PNG, or WebP image."; return; }
  if (file.size > 8 * 1024 * 1024) { errorEl.textContent = "This photo is over 8 MB. Choose a smaller image."; return; }
  const button = $("#publishBtn"); setBusy(button, true, "Uploading your moment…");
  try {
    const token = await state.user.getIdToken();
    const signatureResponse = await fetch("/api/cloudinary-signature", { method:"POST", headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`}, body:JSON.stringify({}) });
    if (!signatureResponse.ok) throw new Error("Could not prepare a secure upload. Try again.");
    const signed = await signatureResponse.json();
    const form = new FormData(); form.append("file",file); form.append("api_key",signed.apiKey); form.append("timestamp",signed.timestamp); form.append("folder",signed.folder); form.append("signature",signed.signature);
    const uploadResponse = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`,{method:"POST",body:form});
    const uploaded = await uploadResponse.json(); if (!uploadResponse.ok) throw new Error(uploaded.error?.message || "Cloudinary upload failed.");
    const postRef = doc(collection(db,"posts")); const profile = state.profile || {};
    await setDoc(postRef,{uid:state.user.uid,displayName:profile.displayName || state.user.displayName || "Member",username:profile.username || (state.user.email || "member").split("@")[0],photoURL:profile.photoURL || state.user.photoURL || "",imageURL:uploaded.secure_url,cloudinaryPublicId:uploaded.public_id,caption,likes:[],likeCount:0,commentCount:0,createdAt:serverTimestamp()});
    $("#postForm").reset(); $("#imagePreview").hidden=true; closeModal("postModal"); showToast("Your photo is live."); state.view="home"; updateNav();
  } catch(error) { console.error("Post upload failed:",error); errorEl.textContent = error.code === "permission-denied" ? "Cloudinary upload succeeded, but Firestore blocked saving the post. Update the posts create rule to allow imageURL and cloudinaryPublicId (remove the required storagePath field), then try again." : (error.message || "Couldn't publish this post. Try again."); }
  finally { setBusy(button,false); }
}
async function toggleLike(postId) {
  if (!state.user) { openAuth("login"); return; }
  const postRef = doc(db, "posts", postId);
  const likeRef = doc(db, "posts", postId, "likes", state.user.uid);
  try {
    await runTransaction(db, async transaction => {
      const snap = await transaction.get(postRef);
      if (!snap.exists()) throw new Error("This post no longer exists.");
      const current = snap.data();
      const liked = !!current.likes?.includes(state.user.uid);
      const likes = liked ? current.likes.filter(uid => uid !== state.user.uid) : [...(current.likes || []), state.user.uid];
      transaction.update(postRef, { likes, likeCount: likes.length });
      if (liked) transaction.delete(likeRef);
      else transaction.set(likeRef, { uid: state.user.uid, createdAt: serverTimestamp() });
    });
  } catch (error) {
    console.error(error);
    showToast("Couldn't update like. Check Firestore rules.");
  }
}
async function toggleSave(postId) {
  if (!state.user) { openAuth("login"); return; }
  const savedRef = doc(db, "users", state.user.uid, "savedPosts", postId);
  try {
    if (state.saved.has(postId)) {
      await import("https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js").then(({ deleteDoc }) => deleteDoc(savedRef));
      state.saved.delete(postId); showToast("Removed from saved moments.");
    } else {
      await setDoc(savedRef, { postId, createdAt: serverTimestamp() });
      state.saved.add(postId); showToast("Saved for later ♡");
    }
    renderPosts();
  } catch (error) { console.error(error); showToast("Couldn't save this post. Check Firestore rules."); }
}
async function submitComment(event, postId) {
  event.preventDefault();
  if (!state.user) { openAuth("login"); return; }
  const input = event.currentTarget.elements.comment;
  const text = input.value.trim();
  if (!text) return;
  if (text.length > 500) { showToast("Comments can be up to 500 characters."); return; }
  try {
    await addDoc(collection(db, "posts", postId, "comments"), {
      uid: state.user.uid, displayName: state.profile?.displayName || state.user.displayName || "Member",
      text, createdAt: serverTimestamp()
    });
    input.value = "";
    showToast("Comment added.");
    await loadComments(postId);
  } catch (error) { console.error(error); showToast("Couldn't add comment. Check Firestore rules."); }
}
async function loadComments(postId) {
  const container = $(`#comments-${CSS.escape(postId)}`);
  if (!container || !db) return;
  try {
    const snap = await getDocs(query(collection(db, "posts", postId, "comments"), orderBy("createdAt", "asc"), limit(8)));
    container.innerHTML = snap.docs.map(d => {
      const c = d.data();
      return `<div class="comment-item"><strong>${escapeHtml(c.displayName || "Member")}</strong>${escapeHtml(c.text || "")}</div>`;
    }).join("");
  } catch (error) { console.warn("Comments not available:", error.code || error.message); }
}
function updateNav() {
  $$("[data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === state.view));
  renderPosts();
}
async function handlePostAction(button) {
  const { action, id } = button.dataset;
  if (action === "like") return toggleLike(id);
  if (action === "delete") { const post=state.posts.find(item=>item.id===id); if(!post || post.uid!==state.user?.uid)return; if(!confirm("Delete this post? This cannot be undone."))return; try{await deleteDoc(doc(db,"posts",id));showToast("Post deleted.");}catch(error){console.error(error);showToast("Could not delete this post.");} return; }
  if (action === "save") return toggleSave(id);
  if (action === "focus-comment") {
    const input = $(`[data-comment-form="${CSS.escape(id)}"] input`);
    if (!state.user) { openAuth("login"); return; }
    input?.focus(); return;
  }
  if (action === "share") {
    const url = `${location.origin}${location.pathname}#post-${id}`;
    try {
      if (navigator.share) await navigator.share({ title: "A moment from SaySeone", url });
      else { await navigator.clipboard.writeText(url); showToast("Post link copied."); }
    } catch (error) { if (error.name !== "AbortError") showToast("Couldn't share this post."); }
  }
}
const chatStoreKey = "sayseone.messages.v1";
function restoreChat() {
  try {
    const messages = JSON.parse(localStorage.getItem(chatStoreKey) || "[]");
    if (messages.length) $("#chatMessages").insertAdjacentHTML("beforeend", messages.map(m => `<div class="bubble ${m.from === "me" ? "outgoing" : "incoming"}">${escapeHtml(m.text)}</div>`).join(""));
  } catch {}
}
$("#chatForm")?.addEventListener("submit", event => {
  event.preventDefault();
  const input = $("#chatInput"); const value = input.value.trim(); if (!value) return;
  const bubble = document.createElement("div"); bubble.className = "bubble outgoing"; bubble.textContent = value;
  $("#chatMessages").appendChild(bubble);
  const items = JSON.parse(localStorage.getItem(chatStoreKey) || "[]"); items.push({from:"me",text:value,at:Date.now()}); localStorage.setItem(chatStoreKey, JSON.stringify(items));
  input.value = ""; $("#chatMessages").scrollTop = $("#chatMessages").scrollHeight;
});
restoreChat();
$("#newMessage")?.addEventListener("click", () => $("#chatInput")?.focus());

function initFirebase() {
  if (!configured) {
    feed.innerHTML = `<div class="loading-card"><div><strong>One quick setup step</strong><p>Add your Firebase web config in <code>app.js</code>, then refresh.</p></div></div>`;
    feed.hidden = false; emptyState.hidden = true;
    return;
  }
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app); db = getFirestore(app);
    onAuthStateChanged(auth, async user => {
      state.user = user;
      await loadProfile(user);
      await loadSaved();
      renderProfile();
      if (user) closeModal("authModal");
      renderPosts();
    });
    startFeed();
  } catch (error) {
    console.error("Firebase initialization failed:", error);
    feed.innerHTML = `<div class="loading-card"><p>Firebase could not start. Verify the config in app.js.</p></div>`;
  }
}

// Navigation and general controls
$$("[data-view]").forEach(button => button.addEventListener("click", () => {
  state.view = button.dataset.view;
  updateNav();
  if (state.view === "profile" && !state.user) openAuth("login");
  window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}));
$("#profileAction").addEventListener("click", () => {
  if (!state.user) { openAuth("login"); return; }
  $("#editDisplayName").value=state.profile?.displayName || state.user.displayName || "";
  $("#editUsername").value=state.profile?.username || (state.user.email || "member").split("@")[0];
  $("#editBio").value=state.profile?.bio || ""; $("#profileError").textContent=""; openModal("profileModal");
});
$("#profileForm").addEventListener("submit",async event=>{
  event.preventDefault(); const button=$("#saveProfile"); setBusy(button,true,"Saving…");
  const displayName=$("#editDisplayName").value.trim(); const username=$("#editUsername").value.trim().toLowerCase().replace(/[^a-z0-9_.]/g,""); const bio=$("#editBio").value.trim();
  if(!displayName || username.length<3){$("#profileError").textContent="Add a name and a username with at least 3 characters.";setBusy(button,false);return;}
  try{
    const userRef = doc(db,"users",state.user.uid);
    const existing = await getDoc(userRef);
    const profileFields = {displayName, username, bio};
    if (existing.exists()) {
      // Keep the write limited to fields allowed by the current Firestore rules.
      await setDoc(userRef, profileFields, {merge:true});
    } else {
      await setDoc(userRef, {
        uid: state.user.uid, ...profileFields,
        email: state.user.email || "", photoURL: state.user.photoURL || "",
        createdAt: serverTimestamp()
      });
    }
    await updateProfile(state.user,{displayName});
    state.profile={...(state.profile||{}),...profileFields,uid:state.user.uid};
    renderProfile();closeModal("profileModal");showToast("Profile updated.");
  } catch(error) {
    console.error("Profile update failed:", error);
    $("#profileError").textContent = error.code === "permission-denied"
      ? "Firebase blocked this profile update. Check the users/{uid} Firestore rule and allow the signed-in owner to update displayName, username and bio."
      : error.message || "Could not save your profile.";
  } finally {setBusy(button,false);}
});
$("#topAvatar").addEventListener("click", () => { state.view = "profile"; updateNav(); if (!state.user) openAuth("login"); });
$("#newPostTop").addEventListener("click", () => openModal("postModal"));
$("#newPostMobile").addEventListener("click", () => openModal("postModal"));
$("#emptyCreate").addEventListener("click", () => openModal("postModal"));
$("#storyAdd").addEventListener("click", () => openModal("postModal"));
$("#refreshBtn").addEventListener("click", () => { if (db) startFeed(); else showToast("Connect Firebase first."); });
$("#searchInput").addEventListener("input", () => { if (state.view !== "explore" && $("#searchInput").value.trim()) state.view = "explore"; updateNav(); });
$("#signoutBtn").addEventListener("click", async () => { try { await signOut(auth); showToast("Signed out. See you soon!"); } catch (error) { showToast("Couldn't sign out. Try again."); } });
$$("[data-close]").forEach(button => button.addEventListener("click", () => closeModal(button.dataset.close)));
$$(".modal-backdrop").forEach(backdrop => backdrop.addEventListener("click", event => { if (event.target === backdrop) closeModal(backdrop.id); }));
document.addEventListener("keydown", event => { if (event.key === "Escape") $$(".modal-backdrop:not([hidden])").forEach(modal => closeModal(modal.id)); });
$$("[data-auth-mode]").forEach(button => button.addEventListener("click", () => { state.authMode = button.dataset.authMode; updateAuthMode(); $("#authError").textContent = ""; }));
$("#authForm").addEventListener("submit", handleAuthSubmit);
$("#postForm").addEventListener("submit", handlePostSubmit);
$("#postImage").addEventListener("change", () => {
  const file = $("#postImage").files[0];
  $("#postError").textContent = "";
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
  if (!file) { $("#imagePreview").hidden = true; return; }
  if (!file.type.startsWith("image/")) { $("#postError").textContent = "Please choose an image file."; $("#postImage").value = ""; return; }
  state.objectUrl = URL.createObjectURL(file);
  $("#previewImage").src = state.objectUrl;
  $("#imagePreview").hidden = false;
});
$("#removeImage").addEventListener("click", () => { $("#postImage").value = ""; $("#imagePreview").hidden = true; if (state.objectUrl) URL.revokeObjectURL(state.objectUrl); state.objectUrl = null; });
feed.addEventListener("click", event => {
  const button = event.target.closest("[data-action]");
  if (button) handlePostAction(button);
});
feed.addEventListener("submit", event => {
  const form = event.target.closest("[data-comment-form]");
  if (form) submitComment(event, form.dataset.commentForm);
});
feed.addEventListener("load", event => {
  if (event.target.matches(".post-image") && event.target.naturalWidth === 0) event.target.style.display = "none";
}, true);
feed.addEventListener("click", event => {
  const card = event.target.closest(".post-card");
  const image = card?.querySelector(".post-image");
  const id = card?.querySelector("[data-id]")?.dataset.id;
  if (image && id) loadComments(id);
});

if (!configured) {
  feed.innerHTML = `<div class="loading-card"><div><strong>Welcome to SaySeone</strong><p>To turn on sign-in, posts and uploads, follow the Firebase setup in README.md.</p></div></div>`;
  feed.hidden = false;
  emptyState.hidden = true;
} else {
  initFirebase();
}