import { formatDurationClock } from "/lib/sayseone-core.js";

const RTC_ICE_CONFIG = {
  iceServers: [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }
  ]
};

export function createCallController({
  getState,
  showToast,
  resolveAuthor,
  setAvatar,
  writeCallLog,
  $
}) {
  const callState = {
    activeCallId: null,
    threadId: null,
    partner: null,
    type: "audio",
    direction: "outgoing",
    status: "idle",
    pc: null,
    localStream: null,
    remoteStream: null,
    muted: false,
    cameraOff: false,
    facingMode: "user",
    connectedAt: 0,
    timerHandle: null,
    ringTimerHandle: null,
    ringAudioCtx: null,
    unsubCallDoc: null,
    unsubRemoteIce: null,
    unsubIncomingCalls: null,
    pendingIncoming: null,
    loggedCallIds: new Set()
  };

  function stopRingTone() {
    if (callState.ringTimerHandle) {
      clearInterval(callState.ringTimerHandle);
      callState.ringTimerHandle = null;
    }
    if (callState.ringAudioCtx) {
      try {
        callState.ringAudioCtx.close();
      } catch {
        // Ignore AudioContext close error
      }
      callState.ringAudioCtx = null;
    }
  }

  function playSoftChime() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!callState.ringAudioCtx) callState.ringAudioCtx = new Ctx();
      const ctx = callState.ringAudioCtx;
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      const now = ctx.currentTime;
      const playNote = (freq, offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.06, now + offset + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.34);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.36);
      };
      playNote(523.25, 0);
      playNote(659.25, 0.16);
    } catch {
      // Ignore autoplay restrictions
    }
  }

  function startRingTone() {
    stopRingTone();
    playSoftChime();
    callState.ringTimerHandle = setInterval(playSoftChime, 2600);
  }

  function updateCallUi() {
    const overlay = $("#callOverlay");
    const banner = $("#incomingCallBanner");
    if (!overlay || !banner) return;

    if (callState.pendingIncoming && callState.status === "idle") {
      const inc = callState.pendingIncoming;
      const caller = resolveAuthor(inc.callerUid, {
        displayName: inc.callerName,
        photoURL: inc.callerPhotoURL
      });
      setAvatar($("#incomingCallAvatar"), caller.displayName, caller.photoURL);
      $("#incomingCallName").textContent = caller.displayName;
      $("#incomingCallType").textContent =
        inc.type === "video" ? "Incoming video call…" : "Incoming voice call…";
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }

    const isActive = callState.status !== "idle";
    overlay.hidden = !isActive;
    if (!isActive) return;

    const partner = callState.partner || { displayName: "Friend", photoURL: "" };
    const isVideo = callState.type === "video";
    const hasRemoteVideo =
      isVideo &&
      Boolean(callState.remoteStream?.getVideoTracks().some((t) => t.readyState === "live" && t.enabled));

    setAvatar($("#callStageAvatar"), partner.displayName, partner.photoURL);
    $("#callStageName").textContent = partner.displayName || "Friend";
    $("#callTopLabel").textContent = isVideo ? "Video call" : "Voice call";

    const statusText =
      callState.status === "connected"
        ? "Connected"
        : callState.status === "ringing"
          ? callState.direction === "outgoing"
            ? "Ringing…"
            : "Connecting…"
          : "Connecting…";
    $("#callStageStatus").textContent = statusText;
    $("#callAudioFallback").hidden = hasRemoteVideo;

    const localVideo = $("#callLocalVideo");
    if (localVideo) {
      localVideo.hidden = !isVideo || callState.cameraOff || !callState.localStream;
    }

    const muteBtn = $("#callMuteBtn");
    if (muteBtn) {
      muteBtn.classList.toggle("active", callState.muted);
      muteBtn.innerHTML = `<i class="fa-solid ${callState.muted ? "fa-microphone-slash" : "fa-microphone"}" aria-hidden="true"></i>`;
      muteBtn.setAttribute("aria-label", callState.muted ? "Unmute microphone" : "Mute microphone");
    }

    const camBtn = $("#callCameraBtn");
    if (camBtn) {
      camBtn.hidden = !isVideo;
      camBtn.classList.toggle("active", callState.cameraOff);
      camBtn.innerHTML = `<i class="fa-solid ${callState.cameraOff ? "fa-video-slash" : "fa-video"}" aria-hidden="true"></i>`;
    }

    const flipBtn = $("#callFlipBtn");
    if (flipBtn) {
      flipBtn.hidden = !isVideo;
    }

    const elapsedSec = callState.connectedAt
      ? Math.max(0, Math.floor((Date.now() - callState.connectedAt) / 1000))
      : 0;
    const formatted = formatDurationClock(elapsedSec);
    $("#callTopTimer").textContent = callState.connectedAt ? formatted : statusText;
    if ($("#callTimer")) {
      $("#callTimer").hidden = !callState.connectedAt;
      $("#callTimer").textContent = formatted;
    }
  }

  function startCallTimer() {
    if (callState.timerHandle) clearInterval(callState.timerHandle);
    if (!callState.connectedAt) callState.connectedAt = Date.now();
    callState.timerHandle = setInterval(() => {
      updateCallUi();
    }, 1000);
    updateCallUi();
  }

  function cleanupCall() {
    stopRingTone();
    if (callState.timerHandle) {
      clearInterval(callState.timerHandle);
      callState.timerHandle = null;
    }
    if (callState.unsubCallDoc) {
      callState.unsubCallDoc();
      callState.unsubCallDoc = null;
    }
    if (callState.unsubRemoteIce) {
      callState.unsubRemoteIce();
      callState.unsubRemoteIce = null;
    }
    if (callState.pc) {
      try {
        callState.pc.ontrack = null;
        callState.pc.onicecandidate = null;
        callState.pc.onconnectionstatechange = null;
        callState.pc.close();
      } catch {
        // Ignore close error
      }
      callState.pc = null;
    }
    if (callState.localStream) {
      callState.localStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore stop error
        }
      });
      callState.localStream = null;
    }
    callState.remoteStream = null;
    const localVideo = $("#callLocalVideo");
    const remoteVideo = $("#callRemoteVideo");
    if (localVideo) localVideo.srcObject = null;
    if (remoteVideo) remoteVideo.srcObject = null;

    callState.activeCallId = null;
    callState.threadId = null;
    callState.partner = null;
    callState.status = "idle";
    callState.muted = false;
    callState.cameraOff = false;
    callState.connectedAt = 0;
    updateCallUi();
  }

  async function finalizeAndLogCall({ outcome = "ended", shouldWriteDoc = true } = {}) {
    const appState = getState();
    const callId = callState.activeCallId;
    const threadId = callState.threadId;
    const partner = callState.partner;
    const type = callState.type;
    const durationSec = callState.connectedAt
      ? Math.max(1, Math.floor((Date.now() - callState.connectedAt) / 1000))
      : 0;
    const finalStatus =
      outcome === "declined"
        ? "declined"
        : callState.connectedAt > 0
          ? "ended"
          : "missed";

    if (shouldWriteDoc && callId && appState.mode === "firebase" && appState.firebase) {
      try {
        const { db, mods } = appState.firebase;
        await mods.updateDoc(mods.doc(db, "calls", callId), {
          status: finalStatus,
          endedAt: mods.serverTimestamp()
        });
      } catch {
        // Ignore update error if already closed
      }
    }

    const logKey = callId || `${threadId}:${Date.now()}`;
    if (threadId && !callState.loggedCallIds.has(logKey)) {
      callState.loggedCallIds.add(logKey);
      await writeCallLog({
        threadId,
        partner,
        callType: type,
        callStatus: finalStatus,
        callDurationSec: durationSec
      });
    }

    cleanupCall();
  }

  async function acquireMedia(isVideo) {
    if (!navigator.mediaDevices?.getUserMedia) {
      return { stream: null, error: "Camera and microphone are unavailable in this browser." };
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: isVideo ? { facingMode: callState.facingMode } : false
      });
      return { stream, error: "" };
    } catch (err) {
      const msg =
        err?.name === "NotAllowedError"
          ? "Allow microphone/camera permissions in browser settings to place calls."
          : err?.name === "NotFoundError"
            ? "No microphone or camera device found."
            : err?.message || "Could not access microphone or camera.";
      return { stream: null, error: msg };
    }
  }

  async function startCall({ thread, partner, type = "audio" }) {
    const appState = getState();
    if (!thread || !partner) return;
    if (callState.status !== "idle") {
      showToast("A call is already in progress.");
      return;
    }

    callState.type = type === "video" ? "video" : "audio";
    callState.direction = "outgoing";
    callState.threadId = thread.id;
    callState.partner = partner;
    callState.muted = false;
    callState.cameraOff = false;
    callState.connectedAt = 0;

    if (appState.mode !== "firebase" || !appState.firebase || !appState.user) {
      const { stream } = await acquireMedia(callState.type === "video");
      callState.localStream = stream;
      callState.activeCallId = `local-call-${Date.now()}`;
      callState.status = "ringing";
      if ($("#callLocalVideo") && stream) $("#callLocalVideo").srcObject = stream;
      updateCallUi();
      return;
    }

    const media = await acquireMedia(callState.type === "video");
    if (!media.stream) {
      showToast(media.error);
      cleanupCall();
      return;
    }

    try {
      const { db, mods } = appState.firebase;
      const myUid = appState.user.uid;
      const myAuthor = resolveAuthor(myUid, {});
      const callDocRef = mods.doc(mods.collection(db, "calls"));
      callState.activeCallId = callDocRef.id;
      callState.localStream = media.stream;
      callState.status = "ringing";
      if ($("#callLocalVideo")) $("#callLocalVideo").srcObject = media.stream;
      updateCallUi();

      const pc = new RTCPeerConnection(RTC_ICE_CONFIG);
      callState.pc = pc;
      const remoteStream = new MediaStream();
      callState.remoteStream = remoteStream;
      if ($("#callRemoteVideo")) $("#callRemoteVideo").srcObject = remoteStream;

      media.stream.getTracks().forEach((track) => pc.addTrack(track, media.stream));

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((track) => remoteStream.addTrack(track));
        updateCallUi();
      };

      const callerCandCol = mods.collection(db, "calls", callDocRef.id, "callerCandidates");
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          mods.addDoc(callerCandCol, event.candidate.toJSON()).catch(() => {});
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          callState.status = "connected";
          stopRingTone();
          startCallTimer();
        } else if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          showToast("Call connection lost.");
          finalizeAndLogCall({ outcome: "ended" });
        }
      };

      const offerDesc = await pc.createOffer();
      await pc.setLocalDescription(offerDesc);

      await mods.setDoc(callDocRef, {
        threadId: thread.id,
        participants: [myUid, partner.uid].sort(),
        callerUid: myUid,
        calleeUid: partner.uid,
        callerName: myAuthor.displayName,
        callerPhotoURL: myAuthor.photoURL || "",
        type: callState.type,
        status: "ringing",
        offer: { type: offerDesc.type, sdp: offerDesc.sdp },
        answer: null,
        createdAt: mods.serverTimestamp(),
        endedAt: null
      });

      callState.unsubCallDoc = mods.onSnapshot(callDocRef, async (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        if (data.answer && !pc.currentRemoteDescription) {
          await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
          callState.status = "connected";
          stopRingTone();
          startCallTimer();
        }
        if (data.status === "declined") {
          showToast(`${partner.displayName} declined the call.`);
          await finalizeAndLogCall({ outcome: "declined", shouldWriteDoc: false });
        } else if (data.status === "ended" || data.status === "missed") {
          await finalizeAndLogCall({ outcome: data.status, shouldWriteDoc: false });
        }
      });

      const calleeCandCol = mods.collection(db, "calls", callDocRef.id, "calleeCandidates");
      callState.unsubRemoteIce = mods.onSnapshot(calleeCandCol, (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type === "added") {
            pc.addIceCandidate(new RTCIceCandidate(change.doc.data())).catch(() => {});
          }
        });
      });
    } catch (err) {
      const msg =
        err?.code === "permission-denied"
          ? "Calls require publishing the updated firestore.rules in Firebase Console."
          : err?.message || "Could not start call.";
      showToast(msg);
      cleanupCall();
    }
  }

  async function acceptIncomingCall() {
    const inc = callState.pendingIncoming;
    const appState = getState();
    if (!inc || appState.mode !== "firebase" || !appState.firebase || !appState.user) return;
    stopRingTone();
    callState.pendingIncoming = null;
    callState.type = inc.type === "video" ? "video" : "audio";
    callState.direction = "incoming";
    callState.activeCallId = inc.id;
    callState.threadId = inc.threadId;
    callState.partner = resolveAuthor(inc.callerUid, {
      uid: inc.callerUid,
      displayName: inc.callerName,
      photoURL: inc.callerPhotoURL
    });
    callState.partner.uid = inc.callerUid;

    const media = await acquireMedia(callState.type === "video");
    if (!media.stream) {
      showToast(media.error);
      await declineIncomingCall(inc);
      return;
    }

    try {
      const { db, mods } = appState.firebase;
      const callDocRef = mods.doc(db, "calls", inc.id);
      callState.localStream = media.stream;
      callState.status = "connected";
      if ($("#callLocalVideo")) $("#callLocalVideo").srcObject = media.stream;

      const pc = new RTCPeerConnection(RTC_ICE_CONFIG);
      callState.pc = pc;
      const remoteStream = new MediaStream();
      callState.remoteStream = remoteStream;
      if ($("#callRemoteVideo")) $("#callRemoteVideo").srcObject = remoteStream;

      media.stream.getTracks().forEach((track) => pc.addTrack(track, media.stream));

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((track) => remoteStream.addTrack(track));
        updateCallUi();
      };

      const calleeCandCol = mods.collection(db, "calls", inc.id, "calleeCandidates");
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          mods.addDoc(calleeCandCol, event.candidate.toJSON()).catch(() => {});
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          finalizeAndLogCall({ outcome: "ended" });
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription(inc.offer));
      const answerDesc = await pc.createAnswer();
      await pc.setLocalDescription(answerDesc);

      await mods.updateDoc(callDocRef, {
        status: "connected",
        answer: { type: answerDesc.type, sdp: answerDesc.sdp }
      });

      startCallTimer();

      callState.unsubCallDoc = mods.onSnapshot(callDocRef, (snap) => {
        const data = snap.data();
        if (!data) return;
        if (data.status === "ended" || data.status === "missed") {
          finalizeAndLogCall({ outcome: data.status, shouldWriteDoc: false });
        }
      });

      const callerCandCol = mods.collection(db, "calls", inc.id, "callerCandidates");
      callState.unsubRemoteIce = mods.onSnapshot(callerCandCol, (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type === "added") {
            pc.addIceCandidate(new RTCIceCandidate(change.doc.data())).catch(() => {});
          }
        });
      });
    } catch (err) {
      showToast(err?.message || "Could not connect call.");
      cleanupCall();
    }
  }

  async function declineIncomingCall(targetInc = null) {
    const inc = targetInc || callState.pendingIncoming;
    stopRingTone();
    callState.pendingIncoming = null;
    updateCallUi();
    const appState = getState();
    if (!inc || appState.mode !== "firebase" || !appState.firebase) return;
    try {
      const { db, mods } = appState.firebase;
      await mods.updateDoc(mods.doc(db, "calls", inc.id), {
        status: "declined",
        endedAt: mods.serverTimestamp()
      });
    } catch {
      // Ignore error
    }
  }

  function toggleMute() {
    callState.muted = !callState.muted;
    callState.localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !callState.muted;
    });
    updateCallUi();
  }

  function toggleCamera() {
    callState.cameraOff = !callState.cameraOff;
    callState.localStream?.getVideoTracks().forEach((t) => {
      t.enabled = !callState.cameraOff;
    });
    updateCallUi();
  }

  async function switchCamera() {
    if (callState.type !== "video" || !navigator.mediaDevices?.getUserMedia) return;
    callState.facingMode = callState.facingMode === "user" ? "environment" : "user";
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: callState.facingMode }
      });
      const newTrack = newStream.getVideoTracks()[0];
      if (!newTrack) return;
      const oldTracks = callState.localStream?.getVideoTracks() || [];
      oldTracks.forEach((t) => {
        t.stop();
        callState.localStream.removeTrack(t);
      });
      callState.localStream?.addTrack(newTrack);
      const sender = callState.pc?.getSenders().find((s) => s.track?.kind === "video");
      if (sender) await sender.replaceTrack(newTrack);
      if ($("#callLocalVideo") && callState.localStream) {
        $("#callLocalVideo").srcObject = callState.localStream;
      }
      updateCallUi();
    } catch {
      showToast("Could not switch camera on this device.");
    }
  }

  function subscribeIncomingCalls(db, fsMod, myUid) {
    if (callState.unsubIncomingCalls) {
      callState.unsubIncomingCalls();
      callState.unsubIncomingCalls = null;
    }
    if (!myUid) return;
    const callsQuery = fsMod.query(
      fsMod.collection(db, "calls"),
      fsMod.where("participants", "array-contains", myUid)
    );
    callState.unsubIncomingCalls = fsMod.onSnapshot(
      callsQuery,
      (snap) => {
        const ringingForMe = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .find(
            (c) =>
              c.calleeUid === myUid &&
              c.status === "ringing" &&
              c.offer &&
              c.id !== callState.activeCallId
          );

        if (ringingForMe && callState.status === "idle") {
          const isNew = callState.pendingIncoming?.id !== ringingForMe.id;
          callState.pendingIncoming = ringingForMe;
          if (isNew) startRingTone();
          updateCallUi();
        } else if (!ringingForMe && callState.pendingIncoming) {
          callState.pendingIncoming = null;
          stopRingTone();
          updateCallUi();
        }
      },
      () => {}
    );
  }

  function clearCallSubscriptions() {
    if (callState.unsubIncomingCalls) {
      callState.unsubIncomingCalls();
      callState.unsubIncomingCalls = null;
    }
    callState.pendingIncoming = null;
    cleanupCall();
  }

  return {
    startCall,
    acceptIncomingCall,
    declineIncomingCall,
    hangUp: () => finalizeAndLogCall({ outcome: "ended" }),
    toggleMute,
    toggleCamera,
    switchCamera,
    subscribeIncomingCalls,
    clearCallSubscriptions,
    isActive: () => callState.status !== "idle"
  };
}
