import {
  formatDurationClock,
  selectActiveIncomingCall,
  extractThreadCallSignal,
  classifyCallConnectionState
} from "/lib/sayseone-core.js";

const DEFAULT_ICE_SERVERS = [
  {
    urls: [
      "stun:stun.l.google.com:19302",
      "stun:stun1.l.google.com:19302",
      "stun:stun2.l.google.com:19302",
      "stun:stun.cloudflare.com:3478"
    ]
  }
];

const RING_TIMEOUT_MS = 45_000;
const CONNECT_TIMEOUT_MS = 20_000;
const DISCONNECT_GRACE_MS = 6_000;
const ICE_GATHER_WAIT_MS = 750;

function readSnapData(snapDoc) {
  if (!snapDoc || typeof snapDoc.data !== "function") return {};
  try {
    return snapDoc.data({ serverTimestamps: "estimate" }) || {};
  } catch {
    return snapDoc.data() || {};
  }
}

function buildIceConfig(appState) {
  const custom = Array.isArray(appState?.firebase?.iceServers)
    ? appState.firebase.iceServers
    : [];
  return {
    iceServers: [...DEFAULT_ICE_SERVERS, ...custom],
    iceCandidatePoolSize: 6
  };
}

function waitForInitialIceGathering(pc, maxMs = ICE_GATHER_WAIT_MS) {
  if (!pc || pc.iceGatheringState === "complete") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let finished = false;
    let softTimer = null;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(hardTimer);
      clearTimeout(softTimer);
      pc.removeEventListener?.("icegatheringstatechange", onState);
      pc.removeEventListener?.("icecandidate", onCand);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const onCand = (ev) => {
      const cand = ev?.candidate?.candidate || "";
      if (!cand) {
        finish();
        return;
      }
      const isReflexiveOrRelay = cand.includes("typ srflx") || cand.includes("typ relay");
      if (!softTimer) {
        softTimer = setTimeout(finish, isReflexiveOrRelay ? 140 : 320);
      } else if (isReflexiveOrRelay) {
        clearTimeout(softTimer);
        softTimer = setTimeout(finish, 140);
      }
    };
    const hardTimer = setTimeout(finish, maxMs);
    pc.addEventListener?.("icegatheringstatechange", onState);
    pc.addEventListener?.("icecandidate", onCand);
  });
}

export function createCallController({
  getState,
  showToast,
  resolveAuthor,
  setAvatar,
  writeCallLog,
  dispatchNotification,
  $
}) {
  const callState = {
    activeCallId: null,
    threadId: null,
    partner: null,
    type: "audio",
    direction: "outgoing",
    status: "idle", // "idle" | "ringing" | "connecting" | "connected" | "preview"
    pc: null,
    localStream: null,
    remoteStream: null,
    muted: false,
    cameraOff: false,
    facingMode: "user",
    connectedAt: 0,
    timerHandle: null,
    ringTimerHandle: null,
    ringTimeoutHandle: null,
    connectTimeoutHandle: null,
    disconnectGraceHandle: null,
    ringAudioCtx: null,
    unsubCallDoc: null,
    unsubRemoteIce: null,
    unsubIncomingCalls: null,
    callsListBlocked: false,
    pendingIncoming: null,
    loggedCallIds: new Set(),
    notifiedCallIds: new Set(),
    fetchedSignalIds: new Set()
  };

  function clearRingTimeout() {
    if (callState.ringTimeoutHandle) {
      clearTimeout(callState.ringTimeoutHandle);
      callState.ringTimeoutHandle = null;
    }
  }

  function clearConnectTimeout() {
    if (callState.connectTimeoutHandle) {
      clearTimeout(callState.connectTimeoutHandle);
      callState.connectTimeoutHandle = null;
    }
  }

  function clearDisconnectGrace() {
    if (callState.disconnectGraceHandle) {
      clearTimeout(callState.disconnectGraceHandle);
      callState.disconnectGraceHandle = null;
    }
  }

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

  function playSoftChime(variant = "incoming") {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!callState.ringAudioCtx) callState.ringAudioCtx = new Ctx();
      const ctx = callState.ringAudioCtx;
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      const now = ctx.currentTime;
      const playNote = (freq, offset, duration = 0.34, peakGain = 0.06) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(peakGain, now + offset + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + duration + 0.02);
      };
      if (variant === "outgoing") {
        playNote(440, 0, 0.42, 0.028);
        playNote(480, 0, 0.42, 0.022);
      } else {
        playNote(523.25, 0, 0.34, 0.06);
        playNote(659.25, 0.16, 0.34, 0.06);
      }
    } catch {
      // Ignore autoplay restrictions
    }
  }

  function startRingTone(variant = "incoming") {
    stopRingTone();
    playSoftChime(variant);
    callState.ringTimerHandle = setInterval(
      () => playSoftChime(variant),
      variant === "outgoing" ? 3000 : 2600
    );
  }

  function mirrorThreadCallSignal(appState, threadId, signalPayload) {
    if (!threadId || appState?.mode !== "firebase" || !appState?.firebase) return;
    const { db, mods } = appState.firebase;
    const convRef = mods.doc(db, "conversations", threadId);
    mods
      .updateDoc(convRef, {
        "typing.__activeCall": signalPayload
      })
      .catch(() => {});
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
      Boolean(
        callState.remoteStream
          ?.getVideoTracks()
          .some((t) => t.readyState === "live" && t.enabled)
      );

    setAvatar($("#callStageAvatar"), partner.displayName, partner.photoURL);
    $("#callStageName").textContent = partner.displayName || "Friend";
    $("#callTopLabel").textContent = isVideo ? "Video call" : "Voice call";

    const statusText =
      callState.status === "connected"
        ? "Connected"
        : callState.status === "preview"
          ? "Preview mode (Firebase required)"
          : callState.status === "ringing"
            ? callState.direction === "outgoing"
              ? "Ringing…"
              : "Connecting…"
            : "Connecting…";
    $("#callStageStatus").textContent = statusText;
    $("#callAudioFallback").hidden = hasRemoteVideo;

    const localVideo = $("#callLocalVideo");
    if (localVideo) {
      const hasLocalVideo = Boolean(
        callState.localStream?.getVideoTracks().some((t) => t.readyState === "live")
      );
      localVideo.hidden = !isVideo || callState.cameraOff || !hasLocalVideo;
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

  function startConnectWatchdog(callId) {
    clearConnectTimeout();
    callState.connectTimeoutHandle = setTimeout(() => {
      callState.connectTimeoutHandle = null;
      if (callState.activeCallId === callId && callState.status === "connecting") {
        showToast("Could not connect peer audio/video. Check network and try again.");
        finalizeAndLogCall({ outcome: "ended" });
      }
    }, CONNECT_TIMEOUT_MS);
  }

  function cleanupCall() {
    stopRingTone();
    clearRingTimeout();
    clearConnectTimeout();
    clearDisconnectGrace();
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
        callState.pc.oniceconnectionstatechange = null;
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
    const remoteAudio = $("#callRemoteAudio");
    if (localVideo) localVideo.srcObject = null;
    if (remoteVideo) remoteVideo.srcObject = null;
    if (remoteAudio) remoteAudio.srcObject = null;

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
    if (callState.status === "idle" && !callState.activeCallId) return;
    const appState = getState();
    const callId = callState.activeCallId;
    const threadId = callState.threadId;
    const partner = callState.partner;
    const type = callState.type;
    const wasPreview = callState.status === "preview";
    const durationSec = callState.connectedAt
      ? Math.max(1, Math.floor((Date.now() - callState.connectedAt) / 1000))
      : 0;
    const finalStatus =
      outcome === "declined"
        ? "declined"
        : callState.connectedAt > 0
          ? "ended"
          : outcome === "missed" || callState.direction === "outgoing"
            ? "missed"
            : "ended";

    cleanupCall();

    if (threadId && !wasPreview) {
      mirrorThreadCallSignal(appState, threadId, null);
    }

    if (shouldWriteDoc && !wasPreview && callId && appState.mode === "firebase" && appState.firebase) {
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
    if (!wasPreview && threadId && !callState.loggedCallIds.has(logKey)) {
      callState.loggedCallIds.add(logKey);
      await writeCallLog({
        threadId,
        partner,
        callType: type,
        callStatus: finalStatus,
        callDurationSec: durationSec
      });
    }
  }

  async function acquireMedia(isVideo) {
    if (!navigator.mediaDevices?.getUserMedia) {
      return {
        stream: null,
        videoFallback: false,
        error: "Camera and microphone are unavailable in this browser."
      };
    }

    if (isVideo) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: { facingMode: callState.facingMode }
        });
        return { stream, videoFallback: false, error: "" };
      } catch (err) {
        const retryableVideo = [
          "NotFoundError",
          "OverconstrainedError",
          "NotReadableError",
          "AbortError"
        ].includes(err?.name);
        if (retryableVideo) {
          try {
            const genericStream = await navigator.mediaDevices.getUserMedia({
              audio: true,
              video: true
            });
            return { stream: genericStream, videoFallback: false, error: "" };
          } catch {
            try {
              const audioOnly = await navigator.mediaDevices.getUserMedia({
                audio: true,
                video: false
              });
              return { stream: audioOnly, videoFallback: true, error: "" };
            } catch (audioErr) {
              err = audioErr;
            }
          }
        }
        const msg =
          err?.name === "NotAllowedError"
            ? "Allow microphone/camera permissions in browser settings to place calls."
            : err?.name === "NotFoundError"
              ? "No microphone or camera device found."
              : err?.name === "NotReadableError"
                ? "Microphone or camera is busy in another app."
                : err?.message || "Could not access microphone or camera.";
        return { stream: null, videoFallback: false, error: msg };
      }
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false
      });
      return { stream, videoFallback: false, error: "" };
    } catch (err) {
      const msg =
        err?.name === "NotAllowedError"
          ? "Allow microphone permission in browser settings to place calls."
          : err?.name === "NotFoundError"
            ? "No microphone device found."
            : err?.name === "NotReadableError"
              ? "Microphone is busy in another app."
              : err?.message || "Could not access microphone.";
      return { stream: null, videoFallback: false, error: msg };
    }
  }

  function playRemoteElements(remoteStream) {
    const remoteAudio = $("#callRemoteAudio");
    const remoteVideo = $("#callRemoteVideo");
    if (remoteAudio) {
      if (remoteAudio.srcObject !== remoteStream) {
        remoteAudio.srcObject = remoteStream;
      }
      remoteAudio.muted = false;
      remoteAudio.play().catch(() => {});
    }
    if (remoteVideo) {
      if (remoteVideo.srcObject !== remoteStream) {
        remoteVideo.srcObject = remoteStream;
      }
      remoteVideo.muted = Boolean(remoteAudio);
      remoteVideo.play().catch(() => {});
    }
  }

  function attachRemoteTrackHandlers(pc, remoteStream) {
    pc.ontrack = (event) => {
      const tracks = event.streams?.[0]?.getTracks()?.length
        ? event.streams[0].getTracks()
        : event.track
          ? [event.track]
          : [];
      tracks.forEach((track) => {
        if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
          remoteStream.addTrack(track);
        }
        if (track.kind === "video") {
          track.onunmute = () => updateCallUi();
          track.onended = () => updateCallUi();
        }
      });
      playRemoteElements(remoteStream);
      updateCallUi();
    };
  }

  function attachConnectionMonitor(pc, callId) {
    const syncConn = () => {
      if (callState.pc !== pc || callState.activeCallId !== callId) return;
      const verdict = classifyCallConnectionState({
        connectionState: pc.connectionState,
        iceConnectionState: pc.iceConnectionState
      });
      if (verdict === "connected") {
        clearDisconnectGrace();
        clearConnectTimeout();
        clearRingTimeout();
        stopRingTone();
        callState.status = "connected";
        startCallTimer();
        if (callState.remoteStream) playRemoteElements(callState.remoteStream);
      } else if (verdict === "grace") {
        if (!callState.disconnectGraceHandle) {
          callState.disconnectGraceHandle = setTimeout(() => {
            callState.disconnectGraceHandle = null;
            if (callState.pc !== pc || callState.activeCallId !== callId) return;
            const retryVerdict = classifyCallConnectionState({
              connectionState: pc.connectionState,
              iceConnectionState: pc.iceConnectionState
            });
            if (retryVerdict === "grace" || retryVerdict === "failed") {
              showToast("Call connection lost.");
              finalizeAndLogCall({ outcome: "ended" });
            }
          }, DISCONNECT_GRACE_MS);
        }
      } else if (verdict === "failed") {
        clearDisconnectGrace();
        clearConnectTimeout();
        showToast("Call connection lost.");
        finalizeAndLogCall({ outcome: "ended" });
      }
    };
    pc.onconnectionstatechange = syncConn;
    pc.oniceconnectionstatechange = syncConn;
  }

  async function startCall({ thread, partner, type = "audio" }) {
    const appState = getState();
    if (!thread || !partner) return;
    if (callState.status !== "idle") {
      showToast("A call is already in progress.");
      return;
    }

    const normalizedType = type === "video" ? "video" : "audio";

    if (appState.mode === "firebase") {
      if (!appState.firebase || !appState.user) {
        showToast("Sign in first to place calls.");
        return;
      }
      if (!partner.uid || partner.uid === appState.user.uid || partner.uid === "local-you") {
        showToast("Select a registered friend to place a call.");
        return;
      }
    }

    callState.type = normalizedType;
    callState.direction = "outgoing";
    callState.threadId = thread.id;
    callState.partner = partner;
    callState.muted = false;
    callState.cameraOff = false;
    callState.connectedAt = 0;

    if (appState.mode !== "firebase" || !appState.firebase || !appState.user) {
      const { stream, videoFallback } = await acquireMedia(normalizedType === "video");
      callState.localStream = stream;
      callState.cameraOff = videoFallback;
      callState.activeCallId = `local-call-${Date.now()}`;
      callState.status = "preview";
      if ($("#callLocalVideo") && stream) $("#callLocalVideo").srcObject = stream;
      updateCallUi();
      showToast("Live peer calling requires Firebase sync.");
      return;
    }

    const media = await acquireMedia(normalizedType === "video");
    if (!media.stream) {
      showToast(media.error);
      cleanupCall();
      return;
    }
    if (media.videoFallback) {
      callState.cameraOff = true;
      showToast("Camera unavailable — continuing with voice.");
    }

    try {
      const { db, mods } = appState.firebase;
      const myUid = appState.user.uid;
      const myAuthor = resolveAuthor(myUid, {});
      const callDocRef = mods.doc(mods.collection(db, "calls"));
      const callId = callDocRef.id;

      callState.activeCallId = callId;
      callState.localStream = media.stream;
      callState.status = "ringing";
      if ($("#callLocalVideo")) $("#callLocalVideo").srcObject = media.stream;
      updateCallUi();
      startRingTone("outgoing");

      callState.ringTimeoutHandle = setTimeout(() => {
        if (callState.activeCallId === callId && callState.status === "ringing") {
          showToast(`${partner.displayName || "Friend"} did not answer.`);
          finalizeAndLogCall({ outcome: "missed" });
        }
      }, RING_TIMEOUT_MS);

      const pc = new RTCPeerConnection(buildIceConfig(appState));
      callState.pc = pc;
      const remoteStream = new MediaStream();
      callState.remoteStream = remoteStream;
      playRemoteElements(remoteStream);

      media.stream.getTracks().forEach((track) => pc.addTrack(track, media.stream));
      attachRemoteTrackHandlers(pc, remoteStream);
      attachConnectionMonitor(pc, callId);

      // Buffer local ICE candidates until the parent calls/{callId} document exists
      // so Firestore security rules (parentCallParticipant) never reject early candidates.
      let callDocPersisted = false;
      const pendingLocalCandidates = [];
      const callerCandCol = mods.collection(db, "calls", callId, "callerCandidates");
      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const json = event.candidate.toJSON();
        if (callDocPersisted) {
          mods.addDoc(callerCandCol, json).catch((err) => {
            console.warn("Caller ICE candidate write failed:", err?.message || err);
          });
        } else {
          pendingLocalCandidates.push(json);
        }
      };

      const offerDesc = await pc.createOffer();
      await pc.setLocalDescription(offerDesc);
      await waitForInitialIceGathering(pc, ICE_GATHER_WAIT_MS);
      if (callState.activeCallId !== callId) return;

      const finalOffer = pc.localDescription || offerDesc;
      await mods.setDoc(callDocRef, {
        threadId: thread.id,
        participants: [myUid, partner.uid].sort(),
        callerUid: myUid,
        calleeUid: partner.uid,
        callerName: myAuthor.displayName,
        callerPhotoURL: myAuthor.photoURL || "",
        type: callState.type,
        status: "ringing",
        offer: { type: finalOffer.type, sdp: finalOffer.sdp },
        answer: null,
        createdAt: mods.serverTimestamp(),
        endedAt: null
      });

      if (callState.activeCallId !== callId) return;
      callDocPersisted = true;

      // Mirror ringing call metadata onto the shared conversation thread so incoming calls
      // still reach the callee immediately even if collection list queries are restricted.
      mirrorThreadCallSignal(appState, thread.id, {
        callId,
        callerUid: myUid,
        calleeUid: partner.uid,
        type: callState.type,
        status: "ringing",
        at: Date.now()
      });

      if (pendingLocalCandidates.length) {
        const toFlush = pendingLocalCandidates.splice(0);
        await Promise.allSettled(toFlush.map((cand) => mods.addDoc(callerCandCol, cand)));
      }

      const pendingRemoteCandidates = [];
      const flushRemoteCandidates = async () => {
        if (!pc.currentRemoteDescription || !pendingRemoteCandidates.length) return;
        const toAdd = pendingRemoteCandidates.splice(0);
        for (const cand of toAdd) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
      };

      callState.unsubCallDoc = mods.onSnapshot(
        callDocRef,
        async (snap) => {
          if (!snap.exists() || callState.activeCallId !== callId) return;
          const data = readSnapData(snap);
          if (data.answer && !pc.currentRemoteDescription) {
            try {
              await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
              await flushRemoteCandidates();
              clearRingTimeout();
              stopRingTone();
              if (callState.status === "ringing") {
                callState.status = "connecting";
                updateCallUi();
                startConnectWatchdog(callId);
              }
              const verdict = classifyCallConnectionState({
                connectionState: pc.connectionState,
                iceConnectionState: pc.iceConnectionState
              });
              if (verdict === "connected") {
                clearConnectTimeout();
                callState.status = "connected";
                startCallTimer();
              }
            } catch (err) {
              console.warn("Failed to apply remote answer:", err?.message || err);
            }
          }
          if (data.status === "declined") {
            showToast(`${partner.displayName} declined the call.`);
            await finalizeAndLogCall({ outcome: "declined", shouldWriteDoc: false });
          } else if (data.status === "ended" || data.status === "missed") {
            await finalizeAndLogCall({ outcome: data.status, shouldWriteDoc: false });
          }
        },
        (err) => {
          console.warn("Call doc listener error:", err?.message || err);
        }
      );

      const calleeCandCol = mods.collection(db, "calls", callId, "calleeCandidates");
      callState.unsubRemoteIce = mods.onSnapshot(
        calleeCandCol,
        (snap) => {
          snap.docChanges().forEach((change) => {
            if (change.type !== "added") return;
            const candData = change.doc.data();
            if (pc.currentRemoteDescription) {
              pc.addIceCandidate(new RTCIceCandidate(candData)).catch(() => {});
            } else {
              pendingRemoteCandidates.push(candData);
            }
          });
        },
        (err) => {
          console.warn("Callee ICE listener error:", err?.message || err);
        }
      );
    } catch (err) {
      console.warn("Call start error:", err?.code, err?.message || err);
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
    if (!inc || callState.status !== "idle") return;
    if (appState.mode !== "firebase" || !appState.firebase || !appState.user) return;

    stopRingTone();
    clearRingTimeout();
    callState.pendingIncoming = null;
    callState.type = inc.type === "video" ? "video" : "audio";
    callState.direction = "incoming";
    callState.activeCallId = inc.id;
    callState.threadId = inc.threadId;
    callState.connectedAt = 0;
    callState.muted = false;
    callState.cameraOff = false;
    callState.partner = resolveAuthor(inc.callerUid, {
      uid: inc.callerUid,
      displayName: inc.callerName,
      photoURL: inc.callerPhotoURL
    });
    callState.partner.uid = inc.callerUid;
    callState.status = "connecting";
    updateCallUi();

    const remoteStream = new MediaStream();
    callState.remoteStream = remoteStream;
    playRemoteElements(remoteStream);

    const media = await acquireMedia(callState.type === "video");
    if (!media.stream) {
      showToast(media.error);
      cleanupCall();
      await declineIncomingCall(inc);
      return;
    }
    if (media.videoFallback) {
      callState.cameraOff = true;
      showToast("Camera unavailable — answering with voice.");
    }

    try {
      const { db, mods } = appState.firebase;
      const callDocRef = mods.doc(db, "calls", inc.id);
      const latestSnap = await mods.getDoc(callDocRef);
      if (!latestSnap.exists() || readSnapData(latestSnap).status !== "ringing") {
        media.stream.getTracks().forEach((t) => t.stop());
        showToast("Call is no longer active.");
        cleanupCall();
        return;
      }

      if (callState.activeCallId !== inc.id) {
        media.stream.getTracks().forEach((t) => t.stop());
        return;
      }

      callState.localStream = media.stream;
      if ($("#callLocalVideo")) $("#callLocalVideo").srcObject = media.stream;

      const pc = new RTCPeerConnection(buildIceConfig(appState));
      callState.pc = pc;
      media.stream.getTracks().forEach((track) => pc.addTrack(track, media.stream));
      attachRemoteTrackHandlers(pc, remoteStream);
      attachConnectionMonitor(pc, inc.id);
      startConnectWatchdog(inc.id);

      let answerPersisted = false;
      const pendingLocalCandidates = [];
      const calleeCandCol = mods.collection(db, "calls", inc.id, "calleeCandidates");
      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const json = event.candidate.toJSON();
        if (answerPersisted) {
          mods.addDoc(calleeCandCol, json).catch((err) => {
            console.warn("Callee ICE candidate write failed:", err?.message || err);
          });
        } else {
          pendingLocalCandidates.push(json);
        }
      };

      const offer = readSnapData(latestSnap).offer || inc.offer;
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answerDesc = await pc.createAnswer();
      await pc.setLocalDescription(answerDesc);
      await waitForInitialIceGathering(pc, ICE_GATHER_WAIT_MS);
      if (callState.activeCallId !== inc.id) return;

      const finalAnswer = pc.localDescription || answerDesc;
      await mods.updateDoc(callDocRef, {
        status: "connected",
        answer: { type: finalAnswer.type, sdp: finalAnswer.sdp }
      });

      if (callState.activeCallId !== inc.id) return;
      answerPersisted = true;
      mirrorThreadCallSignal(appState, inc.threadId, null);

      if (pendingLocalCandidates.length) {
        const toFlush = pendingLocalCandidates.splice(0);
        await Promise.allSettled(toFlush.map((cand) => mods.addDoc(calleeCandCol, cand)));
      }

      updateCallUi();

      callState.unsubCallDoc = mods.onSnapshot(
        callDocRef,
        (snap) => {
          const data = readSnapData(snap);
          if (!snap.exists()) return;
          if (data.status === "ended" || data.status === "missed" || data.status === "declined") {
            finalizeAndLogCall({ outcome: data.status, shouldWriteDoc: false });
          }
        },
        (err) => {
          console.warn("Incoming call doc listener error:", err?.message || err);
        }
      );

      const callerCandCol = mods.collection(db, "calls", inc.id, "callerCandidates");
      callState.unsubRemoteIce = mods.onSnapshot(
        callerCandCol,
        (snap) => {
          snap.docChanges().forEach((change) => {
            if (change.type === "added") {
              pc.addIceCandidate(new RTCIceCandidate(change.doc.data())).catch(() => {});
            }
          });
        },
        (err) => {
          console.warn("Caller ICE listener error:", err?.message || err);
        }
      );
    } catch (err) {
      console.warn("Accept call error:", err?.code, err?.message || err);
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
    if (inc.threadId) {
      mirrorThreadCallSignal(appState, inc.threadId, null);
    }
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

  function presentIncomingCall(ringingCall) {
    if (!ringingCall || callState.status !== "idle") return;
    const isNew = callState.pendingIncoming?.id !== ringingCall.id;
    callState.pendingIncoming = ringingCall;
    if (isNew) {
      startRingTone("incoming");
      if (
        document.hidden &&
        typeof dispatchNotification === "function" &&
        !callState.notifiedCallIds.has(ringingCall.id)
      ) {
        callState.notifiedCallIds.add(ringingCall.id);
        const caller = resolveAuthor(ringingCall.callerUid, {
          displayName: ringingCall.callerName,
          photoURL: ringingCall.callerPhotoURL
        });
        dispatchNotification({
          key: `call:${ringingCall.id}`,
          title: caller.displayName || "Incoming call",
          body: ringingCall.type === "video" ? "Incoming video call" : "Incoming voice call",
          url: "/#messages",
          icon: caller.photoURL
        });
      }
    }
    updateCallUi();
  }

  async function syncIncomingCallFromThread(thread) {
    const appState = getState();
    const myUid = appState?.user?.uid;
    if (!myUid || appState.mode !== "firebase" || !appState.firebase || !thread) return;

    const sig = extractThreadCallSignal(thread, myUid, callState.activeCallId);
    if (!sig) {
      if (
        callState.callsListBlocked &&
        callState.pendingIncoming?.threadId === thread.id &&
        !thread.typing?.__activeCall
      ) {
        callState.pendingIncoming = null;
        stopRingTone();
        updateCallUi();
      }
      return;
    }

    if (callState.status !== "idle" || callState.pendingIncoming?.id === sig.callId) return;
    if (callState.fetchedSignalIds.has(sig.callId)) return;
    callState.fetchedSignalIds.add(sig.callId);

    try {
      const { db, mods } = appState.firebase;
      const snap = await mods.getDoc(mods.doc(db, "calls", sig.callId));
      if (!snap.exists()) return;
      const docData = { id: snap.id, ...readSnapData(snap) };
      const valid = selectActiveIncomingCall([docData], myUid, callState.activeCallId);
      if (valid) {
        presentIncomingCall(valid);
      }
    } catch (err) {
      console.warn("Fallback call doc fetch warning:", err?.code, err?.message || err);
    }
  }

  function subscribeIncomingCalls(db, fsMod, myUid) {
    if (callState.unsubIncomingCalls) {
      callState.unsubIncomingCalls();
      callState.unsubIncomingCalls = null;
    }
    callState.callsListBlocked = false;
    if (!myUid) return;
    const callsQuery = fsMod.query(
      fsMod.collection(db, "calls"),
      fsMod.where("participants", "array-contains", myUid)
    );
    callState.unsubIncomingCalls = fsMod.onSnapshot(
      callsQuery,
      (snap) => {
        callState.callsListBlocked = false;
        const docs = snap.docs.map((d) => ({ id: d.id, ...readSnapData(d) }));
        const ringingForMe = selectActiveIncomingCall(docs, myUid, callState.activeCallId);

        if (ringingForMe && callState.status === "idle") {
          presentIncomingCall(ringingForMe);
        } else if (!ringingForMe && callState.pendingIncoming) {
          callState.pendingIncoming = null;
          stopRingTone();
          updateCallUi();
        }
      },
      (err) => {
        console.warn("Incoming calls listener warning:", err?.code, err?.message || err);
        if (err?.code === "permission-denied") {
          callState.callsListBlocked = true;
        }
      }
    );
  }

  function clearCallSubscriptions() {
    if (callState.unsubIncomingCalls) {
      callState.unsubIncomingCalls();
      callState.unsubIncomingCalls = null;
    }
    callState.callsListBlocked = false;
    callState.pendingIncoming = null;
    callState.fetchedSignalIds.clear();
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
    syncIncomingCallFromThread,
    clearCallSubscriptions,
    isActive: () => callState.status !== "idle"
  };
}
