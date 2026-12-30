// Listen Together: keeps every player in a room on the same track, position
// and play/pause state. Everyone in the room can control playback when the
// host supports shared control. The screen for it is in listen_ui.js.
(() => {
  if (window.top !== window || location.hostname !== "music.youtube.com" || window.__ytmListen) return;

  const POLL_ROOM_FAST = 1000;
  const POLL_ROOM_PLAYING = 2000;
  const POLL_ROOM_PAUSED = 2000;
  const POLL_IDLE = 20000;
  const POLL_HIDDEN = 30000;
  const FAST_POLL_MS = 10000; // poll faster for 10 s after any control is sent or seen
  const CONTROL_DEBOUNCE_MS = 300; // coalesce rapid seeks or skips into one control
  const USER_TRACK_WAIT_MS = 10000; // wait for a guest-selected track to load before forcing/sending
  const STALE_META_WAIT_MS = 700; // wait briefly for fresh title/artist after track switch
  const RATE_LIMIT_RETRY_MS = 1100; // retry a rate-limited control once
  const HOST_APPLY_TIMEOUT_MS = 12000; // fallback to host's own player state if target cannot be reached
  const HOST_APPLY_AD_MAX_MS = 90000; // upper cap while waiting out an ad during host apply
  const NAV_WAIT_MS = 6000; // time a track gets to open before the next attempt
  const NAV_TRIES = 3; // the last attempt is a full page load
  const APP_VERSION = String(window.__ytmAppVersion || "");
  const SEEK_DRIFT = 1; // seconds; smaller differences are closed by playing slightly faster or slower
  const NUDGE_DRIFT = 0.12;
  const STALE_MS = 10000; // without news from the host for this long, stop steering the player
  const RELOAD_KEY = "ytm_listen_reload";
  const HOST_APPLY_KEY = "ytm_listen_host_apply";
  const GUEST_NAME_KEY = "ytm_listen_guest_name";
  const GUEST_SESSION_KEY = "ytm_listen_guest_session";
  const GUEST_SECRET_KEY = "ytm_listen_guest_secret";
  const REF_DISMISSED_KEY = "ytm_listen_ref_dismissed";
  const HOST_REF_COUNT_KEY = "ytm_listen_host_ref_count";

  let role = "none";
  let room = null;
  let members = [];
  let guests = [];
  let invites = [];
  let joinCode = "";
  let syncStatus = "idle";
  let pausedByGuest = false;
  let pending = 0;
  let lastEvent = null;
  let eventId = 0;
  let leaving = false;
  let lastNick = ""; // init.js forgets the nick as soon as the license is gone
  let guestSession = loadGuestSession();

  // Referral reward state (shown only when the server sends referral fields)
  let refReady = false;
  let refDismissed = loadRefDismissed();
  let refClaiming = false;
  let refClaimGen = -1;
  let refClaimTimer = null;
  let refResult = "";
  let refError = "";
  let refSupported = false;
  let refCount = 0;
  let refCap = 3;
  let refPaid = false;
  let hostRefSeen = loadHostRefCount(); // null when never saved yet
  let hostRefTrialEnds = 0;

  // Shared-control tracking
  let sessionGen = 0; // bumped on leave / join / room switch to ignore stale RPC answers
  let lastSeenSeq = 0;
  let fastPollUntil = 0;
  let controlEpoch = 0;
  let controlInFlight = false;
  let controlPendingState = null; // { kind, explicitState? }
  let controlTimer = null;
  let rateLimitRetryTimer = null;
  let rateLimitRetried = false;
  let pendingControlTarget = null;
  let userTrackChange = null; // { id, prevTitle, startedAt, pausedByUser }
  let guestReady = false;
  let sleepPaused = false;
  let endedVideoId = "";
  let autoAdvanceVideoId = "";
  let lastObs = { id: "", pos: 0, dur: 0 };
  let lastKnownRoomId = "";
  let hostAckSeq = null; // null until first sync answer adopts the room's control_seq
  let hostApply = null; // { seq, room, base, startedAt, adStartedAt, adElapsedMs, seekPendingUntil }
  let restoredHostApply = loadHostApply();
  let lastKnownVideoId = "";

  const dismissed = new Set();
  const listeners = new Set();
  let lastSnapshot = "";

  const now = () => performance.now();
  const player = () => document.querySelector("#movie_player");
  const video = () => document.querySelector("#movie_player video") || document.querySelector("video");
  const adShowing = () => Boolean(document.querySelector("#movie_player.ad-showing"));
  const enabled = () => Boolean(window.__ytmFriendsReady && window.__ytmFriendsReady());

  function youThereVisible() {
    try {
      const dlg = document.querySelector("ytmusic-you-there-renderer");
      if (!dlg || dlg.hidden) return false;
      const st = window.getComputedStyle ? window.getComputedStyle(dlg) : null;
      if (st && (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0)) return false;
      return typeof dlg.getClientRects === "function" && dlg.getClientRects().length > 0;
    } catch (_) {
      return false;
    }
  }

  function loadGuestSession() {
    try {
      const raw = localStorage.getItem(GUEST_SESSION_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (s && typeof s.guestId === "string" && s.guestId && typeof s.secret === "string" && s.secret.length >= 12) {
        return { guestId: s.guestId, host: String(s.host || ""), secret: s.secret };
      }
    } catch (_) {}
    return null;
  }

  function resetRefState() {
    refReady = false;
    refClaiming = false;
    refClaimGen = -1;
    refResult = "";
    refError = "";
    if (refClaimTimer) {
      clearTimeout(refClaimTimer);
      refClaimTimer = null;
    }
  }

  function saveGuestSession(s) {
    guestSession = s;
    if (!s) resetRefState();
    try {
      if (s) localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify(s));
      else localStorage.removeItem(GUEST_SESSION_KEY);
    } catch (_) {}
  }

  function loadHostApply() {
    try {
      const raw = sessionStorage.getItem(HOST_APPLY_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (s && typeof s.roomId === "string" && typeof s.seq === "number" && s.room && Date.now() - (s.savedAt || 0) < 20000) {
        return s;
      }
      sessionStorage.removeItem(HOST_APPLY_KEY);
    } catch (_) {}
    return null;
  }

  function saveHostApply(applyObj) {
    try {
      if (!applyObj) {
        sessionStorage.removeItem(HOST_APPLY_KEY);
        return;
      }
      sessionStorage.setItem(HOST_APPLY_KEY, JSON.stringify({
        roomId: room ? room.id : "",
        seq: applyObj.seq,
        ackSeq: hostAckSeq === null ? 0 : hostAckSeq,
        room: applyObj.room,
        basePos: applyObj.base.pos,
        basePlaying: applyObj.base.playing,
        elapsedMs: Math.max(0, now() - applyObj.startedAt),
        savedAt: Date.now(),
      }));
    } catch (_) {}
  }

  function getGuestName() {
    try { return localStorage.getItem(GUEST_NAME_KEY) || ""; } catch (_) { return ""; }
  }

  function setGuestName(name) {
    try { localStorage.setItem(GUEST_NAME_KEY, String(name || "")); } catch (_) {}
  }

  function loadRefDismissed() {
    try { return localStorage.getItem(REF_DISMISSED_KEY) === "1"; } catch (_) { return false; }
  }

  function setRefDismissed() {
    refDismissed = true;
    try { localStorage.setItem(REF_DISMISSED_KEY, "1"); } catch (_) {}
  }

  function loadHostRefCount() {
    try {
      const raw = localStorage.getItem(HOST_REF_COUNT_KEY);
      if (raw === null || raw === "") return null;
      const n = parseInt(raw, 10);
      return Number.isFinite(n) && n >= 0 ? n : null;
    } catch (_) {
      return null;
    }
  }

  function saveHostRefCount(n) {
    hostRefSeen = Math.max(0, Number(n) || 0);
    try { localStorage.setItem(HOST_REF_COUNT_KEY, String(hostRefSeen)); } catch (_) {}
  }

  function getGuestSecret() {
    try {
      let s = localStorage.getItem(GUEST_SECRET_KEY) || "";
      if (s.length >= 12) return s;
      s = (typeof crypto !== "undefined" && crypto.randomUUID)
        ? crypto.randomUUID()
        : (Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + "-" + Math.random().toString(36).slice(2));
      localStorage.setItem(GUEST_SECRET_KEY, s);
      return s;
    } catch (_) {
      return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + "-" + Math.random().toString(36).slice(2);
    }
  }

  function publicRpc(fn, args) {
    if (window.__ytmPublicRpc) return window.__ytmPublicRpc(fn, args);
    return Promise.resolve(null);
  }

  function playerVideoId() {
    try {
      const d = player().getVideoData();
      return (d && d.video_id) || "";
    } catch (_) {
      return "";
    }
  }

  function getState() {
    const isCodeGuest = Boolean(guestSession);
    return {
      enabled: enabled(),
      isCodeGuest,
      myNick: (window.__ytmMyNick && window.__ytmMyNick()) || "",
      guestName: getGuestName(),
      myGuestId: isCodeGuest ? guestSession.guestId : "",
      joinCode: role === "host" ? joinCode : "",
      role: isCodeGuest ? "guest" : role,
      room: room && {
        id: room.id, host: room.host, videoId: room.video_id, title: room.title,
        artist: room.artist, art: room.art, isPlaying: room.is_playing,
      },
      sharedControl: Boolean(room && room.shared_control),
      lastControlBy: (room && typeof room.control_by === "string") ? room.control_by : "",
      members,
      guests,
      invites: invites.filter((i) => !dismissed.has(i.room)),
      allInvites: invites, // with the ones whose pop-up was closed
      friends: window.__ytmFriendList || [],
      syncStatus,
      pausedByGuest,
      pending: pending > 0,
      lastEvent,
      refReady,
      refDismissed,
      refClaiming,
      refResult,
      refError,
      refSupported,
      refCount,
      refCap,
      refPaid,
    };
  }

  function notify(force) {
    const s = getState();
    const snap = JSON.stringify(s);
    if (!force && snap === lastSnapshot) return;
    lastSnapshot = snap;
    for (const fn of [...listeners]) {
      try { fn(s); } catch (_) {}
    }
  }

  function setStatus(s) {
    if (s !== syncStatus) {
      syncStatus = s;
      notify();
    }
  }

  // --- Shared player state helpers --------------------------------------------

  function readPlayerState() {
    const v = video();
    const id = playerVideoId();
    if (!v || !id) return null;
    if (adShowing()) return null;
    const m = window.__ytmMediaState ? window.__ytmMediaState() : {};
    if (role === "guest" && room && nav.id === room.video_id && nav.mapped && id === nav.mapped) {
      return {
        video_id: room.video_id,
        title: String(room.title || "").slice(0, 300),
        artist: String(room.artist || "").slice(0, 300),
        art: String(room.art || ""),
        position_sec: Number((Number(v.currentTime) || 0).toFixed(2)) || 0,
        is_playing: !v.paused && !v.ended && v.readyState >= 2,
      };
    }
    return {
      video_id: id,
      title: String(m.title || "").slice(0, 300),
      artist: String(m.artist || "").slice(0, 300),
      art: String(m.thumbnail || ""),
      position_sec: Number((Number(v.currentTime) || 0).toFixed(2)) || 0,
      is_playing: !v.paused && !v.ended && v.readyState >= 2,
    };
  }

  function hostState() {
    const v = video();
    const id = playerVideoId();
    if (!v || !id) return null;
    // During an ad the video element plays the ad, not the track
    if (adShowing()) {
      return lastHostState && lastHostState.video_id === id && room && room.video_id === id
        ? { ...lastHostState, is_playing: false }
        : null;
    }
    const m = window.__ytmMediaState ? window.__ytmMediaState() : {};
    return {
      video_id: id,
      title: m.title || "",
      artist: m.artist || "",
      art: m.thumbnail || "",
      position_sec: Number((Number(v.currentTime) || 0).toFixed(2)) || 0,
      is_playing: !v.paused && !v.ended && v.readyState >= 2,
    };
  }
  let lastHostState = {};

  // --- Playback follower (shared between guests and host-applying-control) ----

  let base = null; // { pos, at, playing }: the room position when the answer arrived
  let nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0, reached: false };
  let quietUntil = 0; // all player events until then come from this script (e.g. track navigation)
  let quietPlayUntil = 0;
  let quietPauseUntil = 0;
  let quietSeekUntil = 0;
  let lastSeek = -1e9;
  let seekLead = 0.3; // how long a jump takes on this PC, learned from the previous ones
  let measureSeek = false;
  let expectedTarget = null; // { videoId, pos, playing, at } last state expected from the script/room

  const posFromBase = (b) => (b.playing ? b.pos + (now() - b.at) / 1000 : b.pos);
  const quiet = (ms) => { quietUntil = Math.max(quietUntil, now() + ms); };
  const quietPlay = (ms) => { quietPlayUntil = Math.max(quietPlayUntil, now() + ms); };
  const quietPause = (ms) => { quietPauseUntil = Math.max(quietPauseUntil, now() + ms); };
  const quietSeek = (ms) => { quietSeekUntil = Math.max(quietSeekUntil, now() + ms); };

  function expectedPosNow() {
    if (!expectedTarget) return null;
    if (!expectedTarget.playing) return expectedTarget.pos;
    return expectedTarget.pos + (now() - expectedTarget.at) / 1000;
  }

  function setExpected(videoId, pos, playing) {
    expectedTarget = { videoId: String(videoId || ""), pos: Number(pos) || 0, playing: Boolean(playing), at: now() };
  }

  function matchesExpected(cand, checkSeek) {
    if (!cand) return true;
    const targetRoom = pendingControlTarget || room;
    const wantId = (expectedTarget && expectedTarget.videoId) || (targetRoom && targetRoom.video_id) || "";
    const sameTrack = cand.video_id === wantId || Boolean(nav.mapped && cand.video_id === nav.mapped);
    if (!sameTrack) return false;
    const wantPlaying = pendingControlTarget
      ? Boolean(pendingControlTarget.is_playing)
      : (base ? Boolean(base.playing) : Boolean(targetRoom && targetRoom.is_playing));
    if (cand.is_playing !== wantPlaying) return false;
    if (checkSeek) {
      const refPos = pendingControlTarget
        ? (pendingControlTarget.is_playing
          ? pendingControlTarget.position_sec + (now() - pendingControlTarget.at) / 1000
          : pendingControlTarget.position_sec)
        : (base ? posFromBase(base) : expectedPosNow());
      if (refPos !== null && Math.abs(cand.position_sec - refPos) > 1.5) return false;
    }
    return true;
  }

  function isAutoAdvanced(vid) {
    if (!vid) return false;
    if (autoAdvanceVideoId && vid === autoAdvanceVideoId) return true;
    return false;
  }

  function beginUserTrackChange(vid) {
    if (!userTrackChange || userTrackChange.id !== vid) {
      userTrackChange = {
        id: vid,
        prevTitle: room ? String(room.title || "") : "",
        startedAt: now(),
        pausedByUser: false,
      };
    }
  }

  // One full page load per track at most, or a track that cannot play here would reload forever
  function mayReload(id) {
    try {
      if (sessionStorage.getItem(RELOAD_KEY) === id) return false;
      sessionStorage.setItem(RELOAD_KEY, id);
      return true;
    } catch (_) {
      return false;
    }
  }

  const plain = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  function sameTitle(targetTitle) {
    const m = window.__ytmMediaState ? window.__ytmMediaState() : {};
    const a = plain(m.title);
    const b = plain(targetTitle);
    if (!a || !b) return false;
    // A very short title ("Go") is part of too many others
    return a === b || (Math.min(a.length, b.length) >= 5 && (a.includes(b) || b.includes(a)));
  }

  function openTrack(id, sec, reload) {
    const app = document.querySelector("ytmusic-app");
    const t = Math.max(0, Math.floor(sec || 0));
    if (app && !reload) {
      // YouTube Music's own navigation: changes the track without reloading the page
      app.dispatchEvent(new CustomEvent("yt-navigate", {
        bubbles: true,
        composed: true,
        detail: { endpoint: { watchEndpoint: { videoId: id, startTimeSeconds: t } } },
      }));
    } else {
      location.href = `/watch?v=${encodeURIComponent(id)}&t=${t}s`;
    }
  }
  window.__ytmOpenTrack = (id, sec) => {
    nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0, reached: false };
    openTrack(id, sec);
  };

  function setRate(v, rate) {
    if (v && Math.abs(v.playbackRate - rate) > 0.001) v.playbackRate = rate;
  }

  // Applies targetRoom/targetBase to the local player. Used by both guests and
  // the host when applying a remote control command.
  function applyPlaybackTarget(targetRoom, targetBase, opts) {
    const v = video();
    const p = player();
    if (!targetRoom.video_id) return "syncing";
    if (adShowing()) {
      setRate(v, 1);
      return "ad";
    }

    const want = targetRoom.video_id;
    if (nav.id !== want) nav = { id: want, tries: 0, at: -1e9, mapped: "", dur: 0, reached: false, from: "" };
    const mine = playerVideoId();
    const target = posFromBase(targetBase);

    if (mine !== want && (!nav.mapped || mine !== nav.mapped)) {
      // This track just ended here; the room is about to move on as well
      if (opts.allowEndHold && nav.dur && target > nav.dur - 4 && target < nav.dur + 10) return "syncing";
      setRate(v, 1);
      // YouTube may play another version of the same track (song / video) under its own id
      const waited = now() - nav.at;
      const alternative = nav.tries > 0 && mine && mine !== nav.from && waited > 1500 &&
        v && v.readyState >= 2 && sameTitle(targetRoom.title);
      if (!alternative && waited < NAV_WAIT_MS) return "syncing";
      if (alternative || nav.tries >= NAV_TRIES) {
        if (mine && sameTitle(targetRoom.title)) nav.mapped = mine;
        else return "unavailable";
      } else {
        nav.tries++;
        nav.at = now();
        nav.from = mine;
        quiet(NAV_WAIT_MS);
        setExpected(want, target, targetBase.playing);
        const doReload = nav.tries === NAV_TRIES && mayReload(want);
        if (doReload && opts.beforeReload) opts.beforeReload();
        openTrack(want, target, doReload);
        return "syncing";
      }
    }

    if (!v || !p || v.readyState < 2) {
      // Removed, age-limited or blocked in this country: the page opens but nothing ever loads
      return nav.at > 0 && now() - nav.at > 15000 ? "unavailable" : "syncing";
    }
    if (isFinite(v.duration) && v.duration > 0) nav.dur = v.duration;

    if (nav.at > 0 && !nav.reached) {
      // Arrived on the track: shorten the navigation quiet window so the user can act right away
      nav.reached = true;
      quietUntil = now() + 1500;
    }

    const drift = target - v.currentTime;
    if (measureSeek && !v.paused && !v.seeking && now() - lastSeek > 1500) {
      measureSeek = false;
      if (Math.abs(drift) < 3) seekLead = Math.max(0, Math.min(2, seekLead + drift));
    }

    let status = "synced";
    const inRange = !nav.dur || target < nav.dur - 1;
    if (Math.abs(drift) > SEEK_DRIFT && inRange && now() - lastSeek > 3000) {
      lastSeek = now();
      quietSeek(1500);
      setRate(v, 1);
      measureSeek = targetBase.playing;
      if (opts.onSeek) opts.onSeek(now() + 1500);
      p.seekTo(target + (targetBase.playing ? seekLead : 0), true);
      status = "syncing";
    } else if (Math.abs(drift) <= SEEK_DRIFT) {
      if (opts.useNudge) {
        const nudge = Math.max(-0.08, Math.min(0.08, drift * 0.2));
        setRate(v, targetBase.playing && Math.abs(drift) > NUDGE_DRIFT ? 1 + nudge : 1);
      } else {
        setRate(v, 1);
      }
      status = "synced";
    } else {
      status = "syncing";
    }

    if (targetBase.playing && v.paused && !v.ended) {
      quietPlay(1500);
      p.playVideo();
      if (opts.requirePlayMatch) status = "syncing";
    } else if (!targetBase.playing && !v.paused) {
      quietPause(1500);
      p.pauseVideo();
      if (opts.requirePlayMatch) status = "syncing";
    }

    setExpected(nav.mapped || want, target, targetBase.playing);
    return status;
  }

  function follow() {
    if (role !== "guest" || !room || !base) return;
    const v = video();
    if (now() - base.at > STALE_MS) {
      setRate(v, 1);
      return setStatus("offline");
    }
    if (pausedByGuest) return setStatus("paused");
    // Do not revert the guest's deliberate action while waiting for debounce/RPC
    if (controlPendingState || controlInFlight || pendingControlTarget) {
      return;
    }

    // Recognise a guest-initiated track change while the new track is still loading
    // Only when the guest's own player moved off lastKnownVideoId, never when the room moved on
    const mine = playerVideoId();
    if (mine && isAutomaticTrackChange(v, mine)) {
      // Automatic advance after natural end: never treat as a user track choice
    } else if (
      guestReady && room.shared_control && mine &&
      mine !== lastKnownVideoId && mine !== room.video_id && (!nav.mapped || mine !== nav.mapped) &&
      now() >= quietUntil && !adShowing()
    ) {
      beginUserTrackChange(mine);
      if (now() - userTrackChange.startedAt < USER_TRACK_WAIT_MS) {
        if (v && v.readyState >= 2) {
          queueGuestControl("track");
        }
        return setStatus("syncing");
      }
      // Loading timed out: let follow() bring the guest back to the room's track
      userTrackChange = null;
    }

    const status = applyPlaybackTarget(room, base, {
      useNudge: true,
      allowEndHold: true,
      requirePlayMatch: false,
    });
    setStatus(status);

    if (status === "synced") {
      const syncedId = playerVideoId();
      lastKnownVideoId = syncedId;
      // Arrived: leaving this track again later starts with fresh attempts, not with a page load
      if (nav.reached || syncedId === room.video_id) nav.tries = 0;
      // Clear ended/auto-advance tracking only after really reaching the room's track
      // (or when synced on the same track and no longer near its end).
      if (endedVideoId || autoAdvanceVideoId) {
        const noLongerNearEnd = Boolean(v && !v.ended && (!isFinite(v.duration) || v.duration <= 0 || v.duration - v.currentTime >= 4));
        if (syncedId !== endedVideoId || noLongerNearEnd) {
          endedVideoId = "";
          autoAdvanceVideoId = "";
        }
      }
      if (!guestReady) {
        guestReady = true;
        quietUntil = now() + 1000;
      }
    }
  }

  function finishHostApply(sendNow) {
    if (!hostApply) return;
    hostAckSeq = Math.max(hostAckSeq === null ? 0 : hostAckSeq, hostApply.seq);
    hostApply = null;
    saveHostApply(null);
    setRate(video(), 1);
    if (sendNow) again = true;
    if (sendNow && !running) schedule(1);
  }

  function stepHostApply() {
    if (role !== "host" || !hostApply) return;
    const t = now();
    if (adShowing()) {
      // Do not count ad playback time toward the normal 12 s apply timeout
      if (hostApply.adStartedAt === null) hostApply.adStartedAt = t;
      const totalElapsed = t - hostApply.startedAt;
      if (totalElapsed >= HOST_APPLY_AD_MAX_MS) {
        finishHostApply(true);
      }
      return;
    }
    if (hostApply.adStartedAt !== null) {
      hostApply.adElapsedMs += t - hostApply.adStartedAt;
      hostApply.adStartedAt = null;
    }
    const effectiveElapsed = (t - hostApply.startedAt) - hostApply.adElapsedMs;
    if (effectiveElapsed >= HOST_APPLY_TIMEOUT_MS) {
      finishHostApply(true);
      return;
    }
    const status = applyPlaybackTarget(hostApply.room, hostApply.base, {
      useNudge: false,
      allowEndHold: false,
      requirePlayMatch: true,
      onSeek: (until) => { hostApply.seekPendingUntil = Math.max(hostApply.seekPendingUntil || 0, until); },
      beforeReload: () => saveHostApply(hostApply),
    });
    if (status === "unavailable") {
      finishHostApply(true);
      return;
    }
    if (status === "synced") {
      const v = video();
      const target = posFromBase(hostApply.base);
      const mine = playerVideoId();
      const onTrack = mine === hostApply.room.video_id || (nav.mapped && mine === nav.mapped);
      const playMatch = v && (hostApply.base.playing ? (!v.paused && !v.ended) : v.paused);
      const posMatch = v && Math.abs(v.currentTime - target) <= SEEK_DRIFT;
      if (onTrack && playMatch && posMatch) {
        finishHostApply(true);
      }
    }
  }

  function holdPause() {
    pausedByGuest = true;
    setRate(video(), 1);
    setStatus("paused");
    notify();
  }

  function stopFollowing(bumpGen) {
    if (bumpGen) {
      sessionGen++;
      controlInFlight = false;
    }
    base = null;
    pausedByGuest = false;
    sleepPaused = false;
    guestReady = false;
    endedVideoId = "";
    autoAdvanceVideoId = "";
    lastObs = { id: "", pos: 0, dur: 0 };
    userTrackChange = null;
    pendingControlTarget = null;
    controlPendingState = null;
    rateLimitRetried = false;
    if (controlTimer) {
      clearTimeout(controlTimer);
      controlTimer = null;
    }
    if (rateLimitRetryTimer) {
      clearTimeout(rateLimitRetryTimer);
      rateLimitRetryTimer = null;
    }
    expectedTarget = null;
    nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0, reached: false };
    setRate(video(), 1);
    syncStatus = "idle";
  }

  // --- Guest control sending --------------------------------------------------

  function queueGuestControl(kind, explicitState) {
    if (role !== "guest" || !room) return;
    if (!room.shared_control) {
      // Old host: keep previous local-only behaviour
      if (kind === "pause") holdPause();
      else if (kind === "play" && pausedByGuest) window.__ytmListen.resumeSync();
      return;
    }
    if (rateLimitRetryTimer) {
      clearTimeout(rateLimitRetryTimer);
      rateLimitRetryTimer = null;
    }
    rateLimitRetried = false;

    const preview = explicitState || readPlayerState();
    if (preview && preview.is_playing) {
      pausedByGuest = false;
      sleepPaused = false;
    }
    fastPollUntil = Math.max(fastPollUntil, now() + FAST_POLL_MS);
    controlEpoch++;
    controlPendingState = { kind, explicitState: explicitState || null };
    if (preview) pendingControlTarget = { ...preview, at: now() };
    clearTimeout(controlTimer);
    controlTimer = setTimeout(flushGuestControl, CONTROL_DEBOUNCE_MS);
  }

  async function flushGuestControl() {
    controlTimer = null;
    if (!controlPendingState) return;
    if (role !== "guest" || !room) {
      controlPendingState = null;
      pendingControlTarget = null;
      return;
    }
    if (controlInFlight) return; // current call will flush the newer state when it finishes

    const pendingReq = controlPendingState;
    let toSend = pendingReq.explicitState;

    if (!toSend) {
      const v = video();
      const vid = playerVideoId();
      if (!v || !vid || adShowing()) {
        controlPendingState = null;
        pendingControlTarget = null;
        return;
      }
      const isTrackSwitch = pendingReq.kind === "track" || Boolean(userTrackChange && userTrackChange.id === vid);
      if (isTrackSwitch) {
        beginUserTrackChange(vid);
        const elapsed = now() - userTrackChange.startedAt;
        if (v.readyState < 2 && elapsed < USER_TRACK_WAIT_MS) {
          // Wait for the newly selected track to finish loading
          controlTimer = setTimeout(flushGuestControl, 200);
          return;
        }
        if (v.readyState < 2 && elapsed >= USER_TRACK_WAIT_MS) {
          // Track never loaded: do not send it; let follow() bring the guest back
          userTrackChange = null;
          controlPendingState = null;
          pendingControlTarget = null;
          return;
        }
        const m = window.__ytmMediaState ? window.__ytmMediaState() : {};
        const curTitle = String(m.title || "");
        if (userTrackChange.prevTitle && curTitle === userTrackChange.prevTitle && elapsed < STALE_META_WAIT_MS) {
          // Wait briefly for __ytmMediaState title/artist to catch up
          controlTimer = setTimeout(flushGuestControl, 150);
          return;
        }
      }
      toSend = readPlayerState();
      if (!toSend) {
        controlPendingState = null;
        pendingControlTarget = null;
        return;
      }
      if (isTrackSwitch && userTrackChange && userTrackChange.id === toSend.video_id) {
        toSend.is_playing = !userTrackChange.pausedByUser;
      }
    }

    controlPendingState = null;
    controlInFlight = true;
    const myGen = sessionGen;
    const sentAt = now();
    const sendRoomId = room.id;

    let r = null;
    try {
      if (guestSession) {
        r = await publicRpc("listen_guest_control", {
          p_guest: guestSession.guestId,
          p_secret: guestSession.secret,
          p_state: toSend,
        });
      } else {
        r = await window.__ytmFriendRpc("listen_control", { p_state: toSend });
      }
    } catch (_) {
      r = null;
    }
    if (myGen !== sessionGen) {
      // Do NOT clear the new session's controlInFlight flag
      return;
    }
    controlInFlight = false;

    if (role !== "guest" || !room || room.id !== sendRoomId) {
      pendingControlTarget = null;
      return;
    }

    if (r && r.ok && r.room) {
      rateLimitRetried = false;
      userTrackChange = null;
      autoAdvanceVideoId = "";
      endedVideoId = "";
      const seq = Math.max(Number(r.room.control_seq) || 0, Number(r.seq) || 0);
      fastPollUntil = Math.max(fastPollUntil, now() + FAST_POLL_MS);
      if (seq >= lastSeenSeq) {
        lastSeenSeq = seq;
        room = { ...room, ...r.room, control_seq: seq };
        const age = room.is_playing ? (Number(room.age_ms) || 0) + (now() - sentAt) / 2 : 0;
        base = { pos: (Number(room.position_sec) || 0) + age / 1000, at: now(), playing: Boolean(room.is_playing) };
        if (nav.id !== room.video_id) {
          nav = { id: room.video_id, tries: 0, at: -1e9, mapped: "", dur: 0, reached: true };
        }
        lastKnownVideoId = room.video_id;
        setExpected(room.video_id, posFromBase(base), base.playing);
        setStatus("synced");
      }
      if (!controlPendingState) pendingControlTarget = null;
      notify();
      schedule(nextPollMs());
    } else if (r && r.error === "unsupported") {
      room = { ...room, shared_control: false };
      userTrackChange = null;
      controlPendingState = null;
      pendingControlTarget = null;
      if (!toSend.is_playing) holdPause();
      notify();
    } else if (r && (r.error === "ended" || r.error === "unauthorized")) {
      userTrackChange = null;
      controlPendingState = null;
      pendingControlTarget = null;
      if (guestSession) {
        saveGuestSession(null);
        stopFollowing(true);
        role = "none";
        room = null;
        members = [];
        guests = [];
        if (!leaving) lastEvent = { id: ++eventId, type: "host_left" };
        notify();
      } else {
        schedule(1);
      }
    } else if (!r || r.error === "rate_limited") {
      // Too many at once, or the connection dropped for a moment: try the same action once more
      fastPollUntil = Math.max(fastPollUntil, now() + FAST_POLL_MS);
      if (!rateLimitRetried && !controlPendingState) {
        rateLimitRetried = true;
        controlPendingState = { kind: pendingReq.kind, explicitState: toSend };
        rateLimitRetryTimer = setTimeout(() => {
          rateLimitRetryTimer = null;
          flushGuestControl();
        }, RATE_LIMIT_RETRY_MS);
      } else {
        if (!r && !controlPendingState) {
          userTrackChange = null;
          if (!toSend.is_playing) holdPause();
        }
        if (!controlPendingState) pendingControlTarget = null;
        schedule(nextPollMs());
      }
    } else {
      // Refused: fall back to local-only behaviour, and let follow() bring the room's track back
      userTrackChange = null;
      lastKnownVideoId = playerVideoId();
      controlPendingState = null;
      pendingControlTarget = null;
      if (!toSend.is_playing) holdPause();
      notify();
    }

    if (controlPendingState && !controlTimer && !rateLimitRetryTimer) {
      flushGuestControl();
    }
  }

  // --- Heartbeat --------------------------------------------------------------

  let timer = null;
  let running = false;
  let again = false;

  function nextPollMs() {
    if (role !== "none") {
      if (now() < fastPollUntil) return POLL_ROOM_FAST;
      if (role === "host") {
        const v = video();
        const playing = v ? (!v.paused && !v.ended) : Boolean(lastHostState && lastHostState.is_playing);
        return playing ? POLL_ROOM_PLAYING : POLL_ROOM_PAUSED;
      }
      const playing = Boolean(room && room.is_playing && !pausedByGuest);
      return playing ? POLL_ROOM_PLAYING : POLL_ROOM_PAUSED;
    }
    if (!enabled() && !guestSession) return 0; // no listen polling for free users not in a room
    return document.hidden ? POLL_HIDDEN : POLL_IDLE;
  }

  function schedule(ms) {
    clearTimeout(timer);
    timer = null;
    if (ms > 0) timer = setTimeout(tick, ms);
  }

  // One request at a time, so an old answer can never overwrite a newer one
  async function tick() {
    clearTimeout(timer);
    timer = null;
    if (running) {
      again = true;
      return;
    }
    running = true;
    let staleGen = false;
    const myGen = sessionGen;
    const tickEpoch = controlEpoch;
    const tickRoomId = (room && room.id) || "";
    try {
      if (guestSession) {
        // Code-guest session stays alive even if the user had Pro and lost it
        const sent = now();
        const data = await publicRpc("listen_guest_sync", {
          p_guest: guestSession.guestId,
          p_secret: guestSession.secret,
          p_client: APP_VERSION,
        });
        if (myGen !== sessionGen) {
          staleGen = true;
        } else if (data && data.ok) {
          apply(data, (now() - sent) / 2, tickEpoch, tickRoomId);
        } else if (data && (data.error === "ended" || data.error === "unauthorized")) {
          saveGuestSession(null);
          stopFollowing(true);
          role = "none";
          room = null;
          members = [];
          guests = [];
          if (!leaving) lastEvent = { id: ++eventId, type: "host_left" };
        }
      } else if (!enabled()) {
        if (role !== "none") {
          stopFollowing(true);
          // The license was removed: do not leave an empty seat (or a silent host) behind
          window.__ytmFriendRpc("listen_leave", { p_nick: lastNick }).catch(() => {});
        }
        role = "none";
        room = null;
        members = [];
        guests = [];
        invites = [];
        joinCode = "";
        hostAckSeq = null;
        hostApply = null;
        saveHostApply(null);
      } else {
        lastNick = window.__ytmMyNick();
        // Tells the room which version this is; versions before 4.2.0 cannot control it
        let state = APP_VERSION ? { client: APP_VERSION } : null;
        if (role === "host") {
          if (hostApply || hostAckSeq === null) {
            state = { ack: hostAckSeq === null ? 0 : hostAckSeq };
          } else {
            const hs = hostState();
            if (hs) {
              lastHostState = hs;
              state = { ...hs, ack: hostAckSeq };
            } else {
              state = { ack: hostAckSeq };
            }
          }
        }
        const sent = now();
        const data = await window.__ytmFriendRpc("listen_sync", { p_state: state });
        if (myGen !== sessionGen) {
          staleGen = true;
        } else if (data && data.ok) {
          apply(data, (now() - sent) / 2, tickEpoch, tickRoomId);
        } else if (role === "host") {
          syncStatus = "offline";
        }
      }
    } catch (_) {
      if (myGen !== sessionGen) staleGen = true;
      // A guest goes offline in follow(), once the last answer is too old to rely on
      else if (role === "host") syncStatus = "offline";
    } finally {
      running = false;
    }
    if (!staleGen) {
      notify();
      if (role === "host") stepHostApply();
      else follow();
    }
    if (again) {
      again = false;
      schedule(1);
    } else {
      schedule(nextPollMs());
    }
  }

  function apply(d, latency, tickEpoch, tickRoomId) {
    const before = role;
    const beforeId = room && room.id;
    const nextRole = d.role || "none";
    const nextRoom = d.room || null;
    const nextMembers = Array.isArray(d.members) ? d.members : [];
    const nextGuests = Array.isArray(d.guests) ? d.guests : [];
    const nextInvites = Array.isArray(d.invites) ? d.invites : [];

    members = nextMembers;
    guests = nextGuests;
    invites = nextInvites;

    if (nextRole === "host") {
      role = "host";
      room = nextRoom;
      if (typeof d.code === "string" && d.code) joinCode = d.code;
      else if (d.code === null) joinCode = "";

      if (typeof d.ref_count === "number") {
        refSupported = true;
        refCount = Math.max(0, d.ref_count);
        refCap = typeof d.ref_cap === "number" && d.ref_cap > 0 ? d.ref_cap : 3;
        refPaid = Boolean(d.ref_paid);
        const incomingEnds = typeof d.ref_trial_ends === "number" ? d.ref_trial_ends : 0;
        if (hostRefSeen === null) {
          saveHostRefCount(refCount);
        } else if (refCount > hostRefSeen) {
          saveHostRefCount(refCount);
          if (!refPaid) {
            lastEvent = { id: ++eventId, type: "ref_host_awarded" };
            if (window.__ytmRefreshPro) window.__ytmRefreshPro();
          }
        } else if (!refPaid && hostRefTrialEnds > 0 && incomingEnds > hostRefTrialEnds) {
          lastEvent = { id: ++eventId, type: "ref_host_awarded" };
          if (window.__ytmRefreshPro) window.__ytmRefreshPro();
        }
        if (incomingEnds > 0) hostRefTrialEnds = incomingEnds;
      } else {
        refSupported = false;
      }

      if (before !== "host" || beforeId !== (room && room.id)) {
        stopFollowing(false);
        hostAckSeq = null;
        hostApply = null;
      }
      syncStatus = "synced";

      if (room) {
        const roomSeq = Number(room.control_seq) || 0;
        if (hostAckSeq === null) {
          if (restoredHostApply && restoredHostApply.roomId === room.id && restoredHostApply.seq === roomSeq) {
            const ra = restoredHostApply;
            restoredHostApply = null;
            saveHostApply(null);
            hostAckSeq = ra.ackSeq;
            const age = ra.basePlaying ? (Date.now() - (ra.savedAt || Date.now())) / 1000 : 0;
            hostApply = {
              seq: ra.seq,
              room: ra.room,
              base: { pos: (Number(ra.basePos) || 0) + age, at: now(), playing: Boolean(ra.basePlaying) },
              startedAt: now() - Math.max(0, Number(ra.elapsedMs) || 0),
              adStartedAt: null,
              adElapsedMs: 0,
              seekPendingUntil: 0,
            };
            fastPollUntil = Math.max(fastPollUntil, now() + FAST_POLL_MS);
          } else {
            restoredHostApply = null;
            saveHostApply(null);
            hostAckSeq = roomSeq;
            if (hostState()) again = true;
          }
        } else if (roomSeq > hostAckSeq) {
          if (!hostApply || hostApply.seq < roomSeq) {
            fastPollUntil = Math.max(fastPollUntil, now() + FAST_POLL_MS);
            nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0, reached: false };
            const age = room.is_playing ? (Number(room.age_ms) || 0) + latency : 0;
            hostApply = {
              seq: roomSeq,
              room: { ...room },
              base: { pos: (Number(room.position_sec) || 0) + age / 1000, at: now(), playing: Boolean(room.is_playing) },
              startedAt: now(),
              adStartedAt: null,
              adElapsedMs: 0,
              seekPendingUntil: 0,
            };
          }
        }
      }
      return;
    }

    joinCode = "";
    hostAckSeq = null;
    hostApply = null;
    saveHostApply(null);

    if (before === "guest" && nextRole !== "guest" && !leaving) {
      lastEvent = { id: ++eventId, type: "host_left" };
    }
    if (nextRole === "guest" && !nextRoom) {
      role = "none";
      room = null;
      lastKnownRoomId = "";
      lastSeenSeq = 0;
      stopFollowing(false);
      return;
    }

    role = nextRole;
    if (role !== "guest") {
      room = null;
      lastKnownRoomId = "";
      lastSeenSeq = 0;
      resetRefState();
      stopFollowing(false);
      return;
    }

    const sameRoom = Boolean(lastKnownRoomId && lastKnownRoomId === nextRoom.id);
    if (!sameRoom) {
      lastKnownRoomId = nextRoom.id;
      lastSeenSeq = Number(nextRoom.control_seq) || 0;
      resetRefState();
      stopFollowing(false);
    }

    if (typeof d.ref_ready === "boolean") {
      refReady = d.ref_ready;
    } else {
      refReady = false;
    }

    if (sameRoom) {
      const incomingSeq = Number(nextRoom.control_seq) || 0;
      const staleByControl = controlInFlight || Boolean(controlPendingState) || (tickRoomId === nextRoom.id && tickEpoch !== controlEpoch);
      if (incomingSeq < lastSeenSeq || staleByControl) {
        // Ignore older playback state that left before a newer control
        return;
      }
      if (incomingSeq > lastSeenSeq) {
        lastSeenSeq = incomingSeq;
        fastPollUntil = Math.max(fastPollUntil, now() + FAST_POLL_MS);
        pendingControlTarget = null;
        userTrackChange = null;
        controlPendingState = null;
        rateLimitRetried = false;
        // Let follow() navigate to the newer remote control instead of re-starting a stale local choice
        lastKnownVideoId = playerVideoId();
        if (controlTimer) {
          clearTimeout(controlTimer);
          controlTimer = null;
        }
        if (rateLimitRetryTimer) {
          clearTimeout(rateLimitRetryTimer);
          rateLimitRetryTimer = null;
        }
      }
    }

    room = nextRoom;
    const age = room.is_playing ? (Number(room.age_ms) || 0) + latency : 0;
    base = { pos: (Number(room.position_sec) || 0) + age / 1000, at: now(), playing: Boolean(room.is_playing) };
    if (syncStatus === "idle" || syncStatus === "offline") syncStatus = "syncing";
  }

  async function call(fn, args) {
    pending++;
    notify();
    let r = null;
    try { r = await window.__ytmFriendRpc(fn, args || {}); } catch (_) {}
    pending--;
    notify();
    tick();
    return r && typeof r.ok === "boolean" ? r : { ok: false, error: "net_error" };
  }

  window.__ytmListen = {
    getState,
    subscribe(fn) {
      listeners.add(fn);
      try { fn(getState()); } catch (_) {}
      return () => listeners.delete(fn);
    },
    invite: (nick) => call("listen_invite", { p_target: nick }),
    respond: (roomId, accept) => call("listen_respond", { p_room: roomId, p_accept: Boolean(accept) }),
    kick: (nick) => call("listen_kick", { p_target: nick }),
    kickGuest: (guestId) => call("listen_guest_kick", { p_guest: guestId }),
    async getRoomCode() {
      pending++;
      notify();
      let r = null;
      try { r = await window.__ytmFriendRpc("listen_code", {}); } catch (_) {}
      pending--;
      if (r && r.ok && typeof r.code === "string") {
        joinCode = r.code;
        role = "host";
      }
      notify();
      tick();
      return r && typeof r.ok === "boolean" ? r : { ok: false, error: "net_error" };
    },
    async joinByCode(code, name) {
      const cleanName = String(name || "").replace(/[\u0000-\u001F\u007F]/g, "").trim();
      const cleanCode = String(code || "").replace(/[\s-]+/g, "").toUpperCase();
      setGuestName(cleanName);
      if (role === "host" || (role === "guest" && !guestSession)) {
        return { ok: false, error: "in_room" };
      }
      if (cleanName.length < 1 || cleanName.length > 24) {
        return { ok: false, error: "invalid_name" };
      }
      if (!/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(cleanCode)) {
        return { ok: false, error: "invalid_code" };
      }
      pending++;
      notify();
      let r = null;
      const secret = getGuestSecret();
      try {
        r = await publicRpc("listen_guest_join", {
          p_code: cleanCode,
          p_name: cleanName,
          p_secret: secret,
        });
      } catch (_) {}
      pending--;
      if (r && r.ok && r.guest) {
        sessionGen++;
        controlInFlight = false;
        resetRefState();
        saveGuestSession({ guestId: r.guest, host: String(r.host || ""), secret });
        role = "guest";
        room = {
          id: "", host: String(r.host || ""), video_id: "", title: "", artist: "", art: "",
          position_sec: 0, is_playing: false, control_seq: 0, control_by: "", shared_control: false,
        };
        lastKnownRoomId = "";
        lastSeenSeq = 0;
        members = [];
        guests = [];
        invites = [];
        syncStatus = "syncing";
        stopFollowing(false);
        notify();
        tick();
      } else {
        notify();
      }
      return r && typeof r.ok === "boolean" ? r : { ok: false, error: "net_error" };
    },
    async leave() {
      leaving = true;
      sessionGen++;
      let r = null;
      if (guestSession) {
        const gs = guestSession;
        pending++;
        notify();
        try {
          r = await publicRpc("listen_guest_leave", { p_guest: gs.guestId, p_secret: gs.secret });
        } catch (_) {}
        pending--;
        r = r && typeof r.ok === "boolean" ? r : { ok: false, error: "net_error" };
        if (r.ok || r.error === "unauthorized" || r.error === "ended") {
          saveGuestSession(null);
          role = "none";
          room = null;
          lastKnownRoomId = "";
          lastSeenSeq = 0;
          members = [];
          guests = [];
          stopFollowing(true);
          notify();
          r = { ok: true };
        } else {
          notify();
        }
      } else {
        r = await call("listen_leave");
        if (r.ok) {
          role = "none";
          room = null;
          lastKnownRoomId = "";
          lastSeenSeq = 0;
          hostAckSeq = null;
          hostApply = null;
          saveHostApply(null);
          members = [];
          guests = [];
          joinCode = "";
          stopFollowing(true);
          notify();
        }
      }
      setTimeout(() => { leaving = false; }, 5000);
      return r;
    },
    resumeSync() {
      const wasPaused = pausedByGuest;
      pausedByGuest = false;
      sleepPaused = false;
      if (role === "guest" && room && room.shared_control && wasPaused && !room.is_playing) {
        // Room is paused: resume at the ROOM's track and position, never the guest's stale position
        const targetPos = base ? posFromBase(base) : (Number(room.position_sec) || 0);
        queueGuestControl("play", {
          video_id: room.video_id,
          title: room.title || "",
          artist: room.artist || "",
          art: room.art || "",
          position_sec: Number(targetPos.toFixed(2)) || 0,
          is_playing: true,
        });
        return;
      }
      // Room is already playing (or old host): just rejoin locally, send nothing
      follow();
      notify();
      tick();
    },
    dismissInvite(roomId) {
      dismissed.add(roomId);
      notify();
    },
    claimReferral() {
      if (!guestSession || refClaiming || refResult || !refReady || refDismissed) return;
      refClaiming = true;
      refError = "";
      refClaimGen = sessionGen;
      if (refClaimTimer) clearTimeout(refClaimTimer);
      const myGen = sessionGen;
      refClaimTimer = setTimeout(() => {
        refClaimTimer = null;
        if (myGen === sessionGen && refClaiming) {
          refClaiming = false;
          refError = "error";
          notify();
        }
      }, 30000);
      notify();
      try {
        if (window.ipc && typeof window.ipc.postMessage === "function") {
          window.ipc.postMessage(JSON.stringify({
            type: "listen_ref_claim",
            guest: guestSession.guestId,
            secret: guestSession.secret,
          }));
        } else {
          if (refClaimTimer) { clearTimeout(refClaimTimer); refClaimTimer = null; }
          refClaiming = false;
          refError = "error";
          notify();
        }
      } catch (_) {
        if (refClaimTimer) { clearTimeout(refClaimTimer); refClaimTimer = null; }
        refClaiming = false;
        refError = "error";
        notify();
      }
    },
    dismissReferral() {
      setRefDismissed();
      refError = "";
      notify();
    },
    // The sleep timer paused the music: pause only this PC and never pause the whole room
    sleepPause() {
      if (role === "guest") {
        sleepPaused = true;
        holdPause();
      }
    },
    // Called by init.js when the language, nick, license or friend list changed
    refresh(poll) {
      notify(true);
      if (poll && (enabled() || guestSession)) tick();
    },
    // Exposed for diagnostics/tests
    getPollMs: nextPollMs,
  };

  // --- Player events ----------------------------------------------------------

  function observeTrackEnd(v, vid) {
    if (!v || !vid) return;
    if (vid !== lastObs.id && lastObs.id && lastObs.dur > 0 && lastObs.dur - lastObs.pos < 2) {
      endedVideoId = lastObs.id;
    }
    const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    const pos = Number(v.currentTime) || 0;
    if (v.ended || (dur > 0 && dur - pos < 2)) {
      endedVideoId = vid;
    }
    lastObs = { id: vid, pos, dur };
  }

  function isAutomaticTrackChange(v, vid) {
    if (!v) return false;
    observeTrackEnd(v, vid);
    if (v.ended) return true;
    if (isFinite(v.duration) && v.duration > 0 && v.duration - v.currentTime < 2) return true;
    if (endedVideoId && vid && vid !== endedVideoId && vid !== (room && room.video_id)) {
      // YouTube auto-advanced after the previous track ended; remember this id even past 8 s
      autoAdvanceVideoId = vid;
      return true;
    }
    return isAutoAdvanced(vid);
  }

  function handlePlayerEvent(evName) {
    const v = video();
    if (!v) return;
    const vid = playerVideoId();

    if (role === "host") {
      if (hostApply) {
        if (adShowing() || v.readyState < 2 || v.ended || now() < quietUntil) {
          stepHostApply();
          return;
        }
        const target = posFromBase(hostApply.base);
        const sameTrack = vid === hostApply.room.video_id || (nav.mapped && vid === nav.mapped);
        const playSuppressed = (evName === "play" || evName === "playing") && now() < quietPlayUntil;
        const pauseSuppressed = evName === "pause" && now() < quietPauseUntil;
        const seekSuppressed = evName === "seeked" && now() < quietSeekUntil;
        if (playSuppressed || pauseSuppressed || seekSuppressed) {
          stepHostApply();
          return;
        }
        const playMatch = hostApply.base.playing ? !v.paused : v.paused;
        const seekPending = v.seeking || now() < (hostApply.seekPendingUntil || 0);
        const posMatch = seekPending || Math.abs(v.currentTime - target) <= 1.5;
        if (!sameTrack || (!playMatch && (evName === "pause" || evName === "play" || evName === "playing")) || (!posMatch && evName === "seeked")) {
          // Host acted personally while applying a guest control: host wins
          finishHostApply(true);
          return;
        }
        stepHostApply();
        return;
      }
      tick();
      return;
    }

    if (role !== "guest" || !room || !base) return;
    if (evName === "ended") {
      endedVideoId = vid;
      return;
    }
    // Observe track ends and auto-advance even inside quiet windows
    const isAuto = isAutomaticTrackChange(v, vid);
    if (sleepPaused && evName === "pause") return;
    if (now() < quietUntil) return;
    if (adShowing()) return;
    if (!guestReady) return;

    // "Still listening?" dialog pauses only this PC
    if (evName === "pause" && youThereVisible()) {
      holdPause();
      return;
    }

    if (isAuto) return;

    const trackChanged = Boolean(vid && lastKnownVideoId && vid !== lastKnownVideoId && vid !== room.video_id && (!nav.mapped || vid !== nav.mapped));
    if (trackChanged) {
      lastKnownVideoId = vid;
      beginUserTrackChange(vid);
      if (room.shared_control) {
        queueGuestControl("track");
      }
      return;
    }

    // Ignore transient loading events while a user-initiated track change is loading
    if (userTrackChange && vid === userTrackChange.id && v.readyState < 2) {
      return;
    }

    if (v.readyState < 2) return;

    if (userTrackChange && vid === userTrackChange.id) {
      if (evName === "pause" && now() >= quietPauseUntil) {
        userTrackChange.pausedByUser = true;
      } else if ((evName === "play" || evName === "playing") && now() >= quietPlayUntil) {
        userTrackChange.pausedByUser = false;
      }
      queueGuestControl("track");
      return;
    }

    const cand = readPlayerState();
    if (!cand) return;

    if (evName === "pause") {
      if (now() < quietPauseUntil) return;
      if (!pausedByGuest && !matchesExpected(cand, false)) {
        queueGuestControl("pause");
      }
    } else if (evName === "play" || evName === "playing") {
      if (now() < quietPlayUntil) return;
      if (pausedByGuest) {
        window.__ytmListen.resumeSync();
      } else if (!matchesExpected(cand, false)) {
        queueGuestControl("play");
      }
    } else if (evName === "seeked") {
      if (now() < quietSeekUntil) return;
      if (!matchesExpected(cand, true)) {
        queueGuestControl("seek");
      }
    }
  }

  let attached = null;
  function attach() {
    const v = video();
    if (!v || v === attached) return;
    attached = v;
    for (const ev of ["play", "playing", "pause", "seeked", "loadedmetadata", "ended"]) {
      v.addEventListener(ev, () => handlePlayerEvent(ev));
    }
  }

  window.__ytmListenRefResult = (res) => {
    // Ignore stale response from a previous room/session
    if (refClaimGen !== sessionGen) return;
    if (refClaimTimer) {
      clearTimeout(refClaimTimer);
      refClaimTimer = null;
    }
    refClaiming = false;
    if (res && res.ok) {
      const st = String(res.status || "");
      if (st === "awarded" || st === "pending_trial" || st === "already" || st === "not_new" || st === "self") {
        refResult = st;
        refError = "";
        refReady = false;
        setRefDismissed();
      } else if (st === "not_ready") {
        refResult = "";
        refError = "";
      }
    } else {
      refError = "error";
    }
    notify();
  };

  setInterval(() => {
    attach();
    if (role === "guest") {
      observeTrackEnd(video(), playerVideoId());
      follow();
    } else if (role === "host") {
      stepHostApply();
    }
  }, 1000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && (enabled() || guestSession)) tick();
  });
  if (guestSession) schedule(100);
  else if (enabled()) schedule(3000);
  else {
    // Wait briefly for init.js to finish loading Pro state; do NOT poll if still free
    setTimeout(() => {
      if (enabled() || guestSession) tick();
    }, 3000);
  }
})();
