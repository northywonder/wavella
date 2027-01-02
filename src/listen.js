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
  const HOST_APPLY_TIMEOUT_MS = 20000; // exceed NAV_TRIES * NAV_WAIT_MS so the reload attempt can run
  const HOST_APPLY_AD_MAX_MS = 90000; // upper cap while waiting out an ad during host apply
  const NAV_WAIT_MS = 6000; // time a track gets to open before the next attempt
  const NAV_TRIES = 3; // the last attempt is a full page load
  const UNAVAIL_RETRY_MS = 30000; // retry unavailable tracks periodically without reloading
  const END_HOLD_PAUSE_MS = 2000; // pause auto-advanced track locally while holding a shorter guest version
  const INTENT_PLAYPAUSE_MS = 2500; // max age of human action for play/pause/seek events
  const INTENT_SEEK_MS = 6000; // a jump can buffer for seconds before "seeked" fires
  const INTENT_TRACK_MS = 10000; // max age of human action to start a track change
  const STALE_HOST_POS_MS = 3000; // skip stale old-track currentTime right after host video id changes
  const SEEK_BACKOFF_WINDOW_MS = 30000;
  const SEEK_BACKOFF_COUNT = 3;
  const SEEK_BACKOFF_DRIFT = 3.5; // larger drift tolerance when repeated seeks keep buffering
  const SEEK_BACKOFF_COOLDOWN_MS = 10000;
  const SEEK_COOLDOWN_MS = 3000;
  const NOT_PLAYBACK_SEL = [
    "#volume-slider", "#expand-volume-slider", "ytmusic-miniplayer input#slider",
    ".volume", ".volume-button", ".expand-volume-slider",
    ".shuffle", ".repeat", ".expand-shuffle", ".expand-repeat",
    "ytmusic-like-button-renderer", "like-button-view-model", "dislike-button-view-model",
    // Not ytmusic-tab-renderer: the play queue lives inside it
    "tp-yt-paper-tab", "ytmusic-guide-entry-renderer", ".toggle-player-page-button",
    "ytmusic-menu-renderer", ".menu-button", ".dropdown-trigger",
  ].join(", ");
  const TRACK_MENU_ITEM_SEL = "ytmusic-menu-service-item-renderer, ytmusic-menu-navigation-item-renderer, ytmusic-menu-popup-renderer tp-yt-paper-item, ytmusic-menu-renderer yt-button-renderer"; // the last one: Shuffle on album pages
  const PLAY_TRACK_SEL = "ytmusic-play-button-renderer, .play-button";
  const PLAY_SURFACE_SEL = "video, #movie_player, ytmusic-player, .html5-video-player, .html5-video-container, #song-media-window";
  const TRACK_SEL = [
    ".next-button", ".previous-button", "a[href]",
    "ytmusic-responsive-list-item-renderer", "ytmusic-two-row-item-renderer",
    "ytmusic-player-queue-item", "ytmusic-list-item-renderer",
    "ytmusic-card-shelf-renderer",
    "ytmusic-header-renderer yt-button-renderer",
    "ytmusic-detail-header-renderer yt-button-renderer",
    "ytmusic-responsive-header-renderer yt-button-renderer",
    "ytmusic-music-detail-header-renderer yt-button-renderer",
    // Any other button may start music (artist Shuffle / Radio, Play all); losing a real click is worse
    "yt-button-renderer", "yt-button-shape", "button", "[role='button']",
  ].join(", ");
  const WAVELLA_UI_SEL = [
    "#ytm-settings-overlay", "#ytm-settings-modal", "#ytm-settings-btn",
    "#ytm-update-overlay", "#ytm-update-modal", "#ytm-update-btn",
    "#ytm-friends-panel", "#ytm-friends-btn",
    "#ytm-join-confirm-overlay", "#ytm-join-confirm-modal",
    "#ytm-audio-popover", "#ytm-audio-btn",
    "#ytm-listen-card", "#ytm-listen-toast",
    "#ytm-battery-pill", "#ytm-offline-banner",
  ].join(",");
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
  let youThereActive = false; // dialog currently visible while in a room
  let youTherePaused = false; // pausedByGuest was caused by the "still listening?" dialog
  let hostWasPlayingBeforeYouThere = false;
  let hostAutoPauseAt = -1e9; // the host's player paused without a human action
  let endedVideoId = "";
  let autoAdvanceVideoId = "";
  let lastObs = { id: "", pos: 0, dur: 0 };
  let lastKnownRoomId = "";
  let hostAckSeq = null; // null until first sync answer adopts the room's control_seq
  let hostApply = null; // { seq, room, base, startedAt, adStartedAt, adElapsedMs, seekPendingUntil }
  let restoredHostApply = loadHostApply();
  let lastKnownVideoId = "";
  let lastAction = null; // { by, kind, mine }

  function deriveControlAction(prevRoom, nextRoom, actorName, forceMine) {
    if (!nextRoom) return null;
    const prevVid = prevRoom ? String(prevRoom.video_id || "") : "";
    const nextVid = String(nextRoom.video_id || "");
    let kind = "seek";
    if (prevRoom && nextVid && prevVid && nextVid !== prevVid) {
      kind = "track";
    } else if (prevRoom && Boolean(prevRoom.is_playing) !== Boolean(nextRoom.is_playing)) {
      kind = nextRoom.is_playing ? "play" : "pause";
    }
    const by = String(actorName || "").trim();
    // Names are not unique (two guests can both be "Ali"): only our own accepted request is "You"
    const mine = forceMine === true;
    return { by, kind, mine };
  }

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
        basePos: posFromBase(applyObj.base),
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
      lastAction,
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
    const pos = Number((Number(v.currentTime) || 0).toFixed(2)) || 0;
    if (id !== lastHostVid) {
      prevHostPos = lastHostState && lastHostState.video_id ? Number(lastHostState.position_sec) || 0 : -1;
      lastHostVid = id;
      hostVidChangedAt = now();
    }
    // Right after a track change YouTube can briefly report the new id with the old track's currentTime
    if (now() - hostVidChangedAt < STALE_HOST_POS_MS && prevHostPos > 10 && pos > prevHostPos - 3 && pos < prevHostPos + 5) {
      return null;
    }
    const m = window.__ytmMediaState ? window.__ytmMediaState() : {};
    return {
      video_id: id,
      title: m.title || "",
      artist: m.artist || "",
      art: m.thumbnail || "",
      position_sec: pos,
      is_playing: !v.paused && !v.ended && v.readyState >= 2,
    };
  }
  let lastHostState = {};
  let lastHostVid = "";
  let hostVidChangedAt = -1e9;
  let prevHostPos = -1;

  // --- Playback follower (shared between guests and host-applying-control) ----

  let base = null; // { pos, at, playing }: the room position when the answer arrived
  let nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0, reached: false, unavailAt: -1e9, endHoldAt: -1e9 };
  let quietUntil = 0; // all player events until then come from this script (e.g. track navigation)
  let quietPlayUntil = 0;
  let quietPauseUntil = 0;
  let quietSeekUntil = 0;
  let lastSeek = -1e9;
  let seekHistory = []; // timestamps of recent corrective seeks for buffering backoff
  let seekLead = 0.3; // how long a jump takes on this PC, learned from the previous ones
  let measureSeek = false;
  let expectedTarget = null; // { videoId, pos, playing, at } last state expected from the script/room

  // User-intent gate: prevents player quirks (auto-skip, slow seeks, dialogs) from sending room controls
  const intentAt = { playpause: -1e9, seek: -1e9, track: -1e9, any: -1e9 };
  const lastScriptAt = { playpause: -1e9, seek: -1e9, track: -1e9 };

  function markUserIntent(kind) {
    const t = now();
    if (kind === "playpause" || kind === "seek" || kind === "track" || kind === "any") {
      intentAt[kind] = t;
    }
  }

  function hasUserIntent(kind) {
    const win = kind === "track" ? INTENT_TRACK_MS : (kind === "seek" ? INTENT_SEEK_MS : INTENT_PLAYPAUSE_MS);
    const cutoff = kind === "track"
      ? lastScriptAt.track
      : Math.max(lastScriptAt[kind] || -1e9, lastScriptAt.track);
    const t = Math.max(intentAt[kind] || -1e9, intentAt.any || -1e9);
    return t > 0 && now() - t <= win && t >= cutoff;
  }

  const isTextField = (el) => {
    if (!el) return false;
    if (el.isContentEditable) return true;
    const tag = String(el.tagName || "").toUpperCase();
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    if (tag === "INPUT") {
      const ty = String(el.type || "text").toLowerCase();
      return ty !== "range" && ty !== "button" && ty !== "submit" && ty !== "checkbox" && ty !== "radio";
    }
    return false;
  };

  function eventRealTarget(ev) {
    try {
      if (ev && typeof ev.composedPath === "function") {
        const path = ev.composedPath();
        if (Array.isArray(path) && path.length && path[0]) return path[0];
      }
    } catch (_) {}
    return ev ? ev.target : null;
  }

  function eventPathClosest(ev, sel) {
    try {
      if (ev && typeof ev.composedPath === "function") {
        const path = ev.composedPath();
        if (Array.isArray(path) && path.length) {
          for (const node of path) {
            if (node && typeof node.matches === "function" && node.matches(sel)) return node;
          }
          return null;
        }
      }
    } catch (_) {}
    const t = ev && ev.target;
    return t && typeof t.closest === "function" ? t.closest(sel) : null;
  }

  function onDomIntent(ev) {
    if (!ev || !ev.isTrusted) return;
    if (eventPathClosest(ev, WAVELLA_UI_SEL)) return;
    const target = eventRealTarget(ev);

    const ty = ev.type;
    if (ty === "keydown") {
      const key = String(ev.key || "");
      // Bare modifier keys never count as playback intent
      if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta" ||
          key === "CapsLock" || key === "NumLock" || key === "ScrollLock") return;
      if (isTextField(target)) {
        if (key === "Enter") markUserIntent("track");
        return;
      }
      if (key === " " || key === "k" || key === "K" ||
          key === "MediaPlayPause" || key === "MediaPlay" || key === "MediaPause") {
        markUserIntent("playpause");
      } else if (key === "ArrowLeft" || key === "ArrowRight" || key === "j" || key === "J" ||
                 key === "l" || key === "L" || key === "Home" || key === "End" ||
                 (key.length === 1 && key >= "0" && key <= "9")) {
        markUserIntent("seek");
      } else if (key === "n" || key === "N" || key === "p" || key === "P" ||
                 key === "MediaTrackNext" || key === "MediaTrackPrevious" || key === "Enter") {
        markUserIntent("track");
      }
      return;
    }

    if (ty === "change" || ty === "input") {
      if (eventPathClosest(ev, NOT_PLAYBACK_SEL)) return;
      if (target && String(target.tagName || "").toUpperCase() === "INPUT" &&
          String(target.type || "").toLowerCase() === "range") {
        markUserIntent("seek");
      }
      return;
    }

    // pointerdown / pointerup / click
    if (isTextField(target)) return;
    if (eventPathClosest(ev, "ytmusic-you-there-renderer")) return;
    // Menu items (start radio, play next) must be checked before menu openers in NOT_PLAYBACK_SEL
    if (eventPathClosest(ev, TRACK_MENU_ITEM_SEL)) {
      markUserIntent("track");
      return;
    }
    // Volume, mute, shuffle, repeat, likes, tabs and menu openers never change playback
    if (eventPathClosest(ev, NOT_PLAYBACK_SEL)) return;
    if (eventPathClosest(ev, "#progress-bar, tp-yt-paper-slider, input[type='range']")) {
      markUserIntent("seek");
      return;
    }
    if (eventPathClosest(ev, "#play-pause-button, .play-pause-button")) {
      markUserIntent("playpause");
      return;
    }
    // Card/album/playlist play buttons may either resume the current track or start another
    if (eventPathClosest(ev, PLAY_TRACK_SEL)) {
      markUserIntent("playpause");
      markUserIntent("track");
      return;
    }
    // The newer player design may name its play button differently: accept either meaning there
    if (eventPathClosest(ev, "ytmusic-miniplayer") && !eventPathClosest(ev, ".next-button, .previous-button")) {
      markUserIntent("playpause");
      markUserIntent("track");
      return;
    }
    if (eventPathClosest(ev, TRACK_SEL)) {
      markUserIntent("track");
      return;
    }
    if (eventPathClosest(ev, PLAY_SURFACE_SEL)) {
      markUserIntent("playpause");
    }
  }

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
  function stripTitleNoise(s) {
    let t = String(s || "").toLowerCase();
    // Strip common version tags so Official Video / Audio / Remastered / feat. still match
    t = t.replace(/\([^)]*(official|music\s+video|lyric|audio|video|remaster|hd|4k|visualizer|explicit|clean|version|feat\.?|ft\.?)[^)]*\)/g, " ");
    t = t.replace(/\[[^\]]*(official|music\s+video|lyric|audio|video|remaster|hd|4k|visualizer|explicit|clean|version|feat\.?|ft\.?)[^\]]*\]/g, " ");
    t = t.replace(/\b(feat\.?|ft\.?)\s+.*$/g, " ");
    t = t.replace(/\b(official\s+video|official\s+audio|official\s+music\s+video|lyric\s+video|remastered(?:\s+\d{4})?)\b/g, " ");
    return plain(t);
  }

  function titleMatches(rawCur, rawTarget) {
    const a = stripTitleNoise(rawCur) || plain(rawCur);
    const b = stripTitleNoise(rawTarget) || plain(rawTarget);
    if (!a || !b) return false;
    if (a === b) return true;
    const tokA = a.split(/\s+/).filter(Boolean);
    const tokB = b.split(/\s+/).filter(Boolean);
    if (!tokA.length || !tokB.length) return false;
    const setA = new Set(tokA);
    const setB = new Set(tokB);
    let shared = 0;
    for (const w of setA) if (setB.has(w)) shared++;
    const union = setA.size + setB.size - shared;
    // Strong overlap only: prevents matching a different song that shares one common word
    return shared > 0 && (shared / union) >= 0.8;
  }

  function artistMatches(rawCur, rawTarget) {
    const a = plain(rawCur);
    const b = plain(rawTarget);
    if (!a || !b) return true; // if either side omits artist metadata, rely on stricter title match
    if (a === b) return true;
    const primA = plain(String(rawCur || "").split(/[,&]|feat\.?|ft\.?|\bx\b|-/i)[0]);
    const primB = plain(String(rawTarget || "").split(/[,&]|feat\.?|ft\.?|\bx\b|-/i)[0]);
    if (primA && primB && primA === primB) return true;
    return Math.min(a.length, b.length) >= 3 && (a.includes(b) || b.includes(a));
  }

  function sameTrackVersion(targetRoom) {
    const m = window.__ytmMediaState ? window.__ytmMediaState() : {};
    const curTitle = stripTitleNoise(m.title) || plain(m.title);
    const tgtTitle = stripTitleNoise(targetRoom && targetRoom.title) || plain(targetRoom && targetRoom.title);
    if (!curTitle || !tgtTitle) return false;
    // Exact normalized title match (>= 5 chars) covers Topic/VEVO/alt-uploader channels
    if (curTitle === tgtTitle && curTitle.length >= 5) return true;
    // Otherwise require both strong title overlap and matching artist
    return titleMatches(m.title, targetRoom && targetRoom.title) &&
      artistMatches(m.artist, targetRoom && targetRoom.artist);
  }

  function openTrack(id, sec, reload) {
    lastScriptAt.track = now();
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
    nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0, reached: false, unavailAt: -1e9, endHoldAt: -1e9 };
    openTrack(id, sec);
    markUserIntent("track"); // only called when the user picks a friend's track
  };

  function setRate(v, rate) {
    if (v && Math.abs(v.playbackRate - rate) > 0.001) v.playbackRate = rate;
  }

  function pruneSeekHistory(t) {
    while (seekHistory.length && t - seekHistory[0] > SEEK_BACKOFF_WINDOW_MS) {
      seekHistory.shift();
    }
  }

  function pauseLocally(p) {
    const v = video();
    if (v && !v.paused && p && typeof p.pauseVideo === "function") {
      quietPause(1500);
      lastScriptAt.playpause = now();
      p.pauseVideo();
    }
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
    if (nav.id !== want) {
      nav = { id: want, tries: 0, at: -1e9, mapped: "", dur: 0, reached: false, from: "", unavailAt: -1e9, endHoldAt: -1e9 };
      seekHistory = [];
      if (seekLead >= 1.8) seekLead = 0.3;
    }
    const mine = playerVideoId();
    const target = posFromBase(targetBase);

    if (mine !== want && (!nav.mapped || mine !== nav.mapped)) {
      // Guest version ended (or is shorter than the room's version): hold until the room
      // moves to a new track or seeks back in range, instead of reopening past the end.
      if (opts.allowEndHold && nav.dur && target > nav.dur - 4) {
        if (nav.endHoldAt < 0) nav.endHoldAt = now();
        if (now() - nav.endHoldAt >= END_HOLD_PAUSE_MS) {
          pauseLocally(p);
        }
        setRate(v, 1);
        return "syncing";
      }
      nav.endHoldAt = -1e9;
      setRate(v, 1);
      // Periodically retry unavailable tracks with fresh attempts (mayReload still caps full reloads to 1)
      if (nav.unavailAt > 0 && now() - nav.unavailAt >= UNAVAIL_RETRY_MS) {
        nav.tries = NAV_TRIES - 1; // one attempt per retry, so a wrong song is not heard for long
        nav.at = -1e9;
        nav.unavailAt = -1e9;
      }
      // YouTube may play another version of the same track (song / video) under its own id
      const waited = now() - nav.at;
      const alternative = nav.tries > 0 && mine && mine !== nav.from && waited > 1500 &&
        v && v.readyState >= 2 && sameTrackVersion(targetRoom);
      if (!alternative && waited < NAV_WAIT_MS) return "syncing";
      if (alternative || nav.tries >= NAV_TRIES) {
        if (mine && sameTrackVersion(targetRoom)) {
          nav.mapped = mine;
          nav.unavailAt = -1e9;
        } else {
          if (nav.unavailAt < 0) nav.unavailAt = now();
          return "unavailable";
        }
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
      // (a track that did load once is only buffering)
      if (nav.at < 0 && !nav.reached) nav.at = now(); // joined while already on this track
      if (nav.at > 0 && !nav.reached && now() - nav.at > 15000) {
        if (nav.unavailAt < 0) nav.unavailAt = now();
        if (now() - nav.unavailAt >= UNAVAIL_RETRY_MS) {
          nav.unavailAt = -1e9;
          nav.at = now();
          quiet(NAV_WAIT_MS);
          openTrack(want, target, false);
          return "syncing";
        }
        return "unavailable";
      }
      return "syncing";
    }
    // Only record duration when we are actually on the target (or its mapped version)
    if (isFinite(v.duration) && v.duration > 0) nav.dur = v.duration;
    nav.endHoldAt = -1e9;
    nav.unavailAt = -1e9;

    if (nav.at > 0 && !nav.reached) {
      // Arrived on the track: shorten the navigation quiet window so the user can act right away
      nav.reached = true;
      quietUntil = now() + 1500;
    }

    const drift = target - v.currentTime;
    const tNow = now();
    if (measureSeek && !v.paused && !v.seeking && tNow - lastSeek > 1500) {
      measureSeek = false;
      if (Math.abs(drift) < 3) seekLead = Math.max(0, Math.min(2, seekLead + drift));
    }

    pruneSeekHistory(tNow);
    const backingOff = opts.useNudge && seekHistory.length >= SEEK_BACKOFF_COUNT;
    const effectiveSeekDrift = backingOff ? SEEK_BACKOFF_DRIFT : SEEK_DRIFT;
    const effectiveCooldown = backingOff ? SEEK_BACKOFF_COOLDOWN_MS : SEEK_COOLDOWN_MS;

    let status = "synced";
    const inRange = !nav.dur || target < nav.dur - 1;
    if (Math.abs(drift) > effectiveSeekDrift && inRange && tNow - lastSeek > effectiveCooldown) {
      lastSeek = tNow;
      seekHistory.push(tNow);
      lastScriptAt.seek = tNow;
      quietSeek(1500);
      setRate(v, 1);
      measureSeek = targetBase.playing;
      if (opts.onSeek) opts.onSeek(tNow + 1500);
      p.seekTo(target + (targetBase.playing ? seekLead : 0), true);
      status = "syncing";
    } else if (Math.abs(drift) <= effectiveSeekDrift) {
      if (opts.useNudge) {
        const nudge = Math.max(-0.08, Math.min(0.08, drift * 0.2));
        setRate(v, targetBase.playing && Math.abs(drift) > NUDGE_DRIFT ? 1 + nudge : 1);
      } else {
        setRate(v, 1);
      }
      status = "synced";
    } else {
      if (opts.useNudge && backingOff) {
        const nudge = Math.max(-0.08, Math.min(0.08, drift * 0.2));
        setRate(v, targetBase.playing ? 1 + nudge : 1);
      }
      status = "syncing";
    }

    if (targetBase.playing && v.paused && !v.ended) {
      lastScriptAt.playpause = now();
      quietPlay(1500);
      p.playVideo();
      if (opts.requirePlayMatch) status = "syncing";
    } else if (!targetBase.playing && !v.paused) {
      lastScriptAt.playpause = now();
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

    // Recognise a guest-initiated track change while the new track is still loading.
    // Only when a real human action preceded it (or it already began with intent).
    const mine = playerVideoId();
    if (mine && isAutomaticTrackChange(v, mine) && !(userTrackChange && userTrackChange.id === mine)) {
      // Automatic advance after natural end: never treat as a user track choice
    } else if (
      guestReady && room.shared_control && mine &&
      mine !== lastKnownVideoId && mine !== room.video_id && (!nav.mapped || mine !== nav.mapped) &&
      now() >= quietUntil && !adShowing() &&
      ((userTrackChange && userTrackChange.id === mine) || hasUserIntent("track"))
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

    // The guest's own jump is still buffering: do not seek back before it can be sent
    if (v && v.seeking && room.shared_control && guestReady && hasUserIntent("seek")) return;

    const status = applyPlaybackTarget(room, base, {
      useNudge: true,
      allowEndHold: true,
      requirePlayMatch: false,
    });
    if (status === "unavailable") {
      // Pause the wrong auto-skipped track locally; never send to the room
      pauseLocally(player());
    }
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
    youThereActive = false;
    youTherePaused = false;
    hostWasPlayingBeforeYouThere = false;
    hostAutoPauseAt = -1e9;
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
    nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0, reached: false, unavailAt: -1e9, endHoldAt: -1e9 };
    seekHistory = [];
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
        const prevRoom = room;
        const isNewSeq = seq > lastSeenSeq;
        lastSeenSeq = seq;
        room = { ...room, ...r.room, control_seq: seq };
        if (isNewSeq) {
          lastAction = deriveControlAction(prevRoom, room, room.control_by || getGuestName(), true);
        }
        const age = room.is_playing ? (Number(room.age_ms) || 0) + (now() - sentAt) / 2 : 0;
        base = { pos: (Number(room.position_sec) || 0) + age / 1000, at: now(), playing: Boolean(room.is_playing) };
        if (nav.id !== room.video_id) {
          nav = { id: room.video_id, tries: 0, at: -1e9, mapped: "", dur: 0, reached: true, unavailAt: -1e9, endHoldAt: -1e9 };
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
        lastKnownRoomId = "";
        lastSeenSeq = 0;
        lastAction = null;
        members = [];
        guests = [];
        if (!leaving) lastEvent = { id: ++eventId, type: r.removed === true ? "removed" : "host_left" };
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
          lastKnownRoomId = "";
          lastSeenSeq = 0;
          lastAction = null;
          members = [];
          guests = [];
          if (!leaving) lastEvent = { id: ++eventId, type: data.removed === true ? "removed" : "host_left" };
        }
      } else if (!enabled()) {
        if (role !== "none") {
          stopFollowing(true);
          // The license was removed: do not leave an empty seat (or a silent host) behind
          window.__ytmFriendRpc("listen_leave", { p_nick: lastNick }).catch(() => {});
        }
        role = "none";
        room = null;
        lastKnownRoomId = "";
        lastSeenSeq = 0;
        lastAction = null;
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
      const prevRoom = room;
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
        lastAction = null;
      }
      syncStatus = "synced";

      if (room) {
        const roomSeq = Number(room.control_seq) || 0;
        if (hostAckSeq === null) {
          lastAction = null;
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
            lastAction = deriveControlAction(prevRoom, room, room.control_by);
            fastPollUntil = Math.max(fastPollUntil, now() + FAST_POLL_MS);
            nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0, reached: false, unavailAt: -1e9, endHoldAt: -1e9 };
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
        } else if (
          prevRoom &&
          (String(prevRoom.video_id || "") !== String(room.video_id || "") ||
            Boolean(prevRoom.is_playing) !== Boolean(room.is_playing))
        ) {
          lastAction = null;
        }
      }
      return;
    }

    joinCode = "";
    hostAckSeq = null;
    hostApply = null;
    saveHostApply(null);

    if (before === "guest" && nextRole !== "guest" && !leaving) {
      lastEvent = { id: ++eventId, type: d.removed === true ? "removed" : "host_left" };
    }
    if (nextRole === "guest" && !nextRoom) {
      role = "none";
      room = null;
      lastKnownRoomId = "";
      lastSeenSeq = 0;
      lastAction = null;
      stopFollowing(false);
      return;
    }

    role = nextRole;
    if (role !== "guest") {
      room = null;
      lastKnownRoomId = "";
      lastSeenSeq = 0;
      lastAction = null;
      resetRefState();
      stopFollowing(false);
      return;
    }

    const sameRoom = Boolean(lastKnownRoomId && lastKnownRoomId === nextRoom.id);
    if (!sameRoom) {
      lastKnownRoomId = nextRoom.id;
      lastSeenSeq = Number(nextRoom.control_seq) || 0;
      lastAction = null;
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
        lastAction = deriveControlAction(room, nextRoom, nextRoom.control_by);
        lastSeenSeq = incomingSeq;
        fastPollUntil = Math.max(fastPollUntil, now() + FAST_POLL_MS);
        pendingControlTarget = null;
        userTrackChange = null;
        controlPendingState = null;
        rateLimitRetried = false;
        // Let follow() navigate to the newer remote control instead of re-starting a stale local choice
        lastKnownVideoId = playerVideoId();
        // Clear stale local intent so v.seeking in follow() cannot delay the newer remote command
        intentAt.playpause = -1e9;
        intentAt.seek = -1e9;
        intentAt.track = -1e9;
        intentAt.any = -1e9;
        if (controlTimer) {
          clearTimeout(controlTimer);
          controlTimer = null;
        }
        if (rateLimitRetryTimer) {
          clearTimeout(rateLimitRetryTimer);
          rateLimitRetryTimer = null;
        }
      } else if (
        room &&
        (String(room.video_id || "") !== String(nextRoom.video_id || "") ||
          Boolean(room.is_playing) !== Boolean(nextRoom.is_playing))
      ) {
        // The host acted or the song ended without a new control_seq
        lastAction = null;
      }
    }

    room = nextRoom;
    const age = room.is_playing ? (Number(room.age_ms) || 0) + latency : 0;
    const nextBase = { pos: (Number(room.position_sec) || 0) + age / 1000, at: now(), playing: Boolean(room.is_playing) };
    // Someone jumped in the track: those seeks are wanted and must not trigger the buffering backoff
    if (base && Math.abs(posFromBase(base) - nextBase.pos) > 3) {
      seekHistory = [];
      lastSeek = -1e9;
    }
    base = nextBase;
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
        lastAction = null;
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
          lastAction = null;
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
          lastAction = null;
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
      youTherePaused = false;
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
    // Marks a real human action (DOM events, media keys, hotkeys, mini player)
    userIntent: markUserIntent,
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
    const prevEnded = endedVideoId;
    const trackChangedFromPrev = Boolean(lastObs.id && vid && vid !== lastObs.id);
    const freshTrackIntent = now() - intentAt.track < 3000 && intentAt.track >= lastScriptAt.track;
    const staleNearEnd = Boolean(v.ended || (lastObs.dur > 0 && lastObs.dur - lastObs.pos < 2) ||
      (isFinite(v.duration) && v.duration > 0 && v.duration - v.currentTime < 2));
    if (vid && vid !== autoAdvanceVideoId && freshTrackIntent &&
        ((prevEnded && vid !== prevEnded) || (trackChangedFromPrev && staleNearEnd))) {
      // Deliberate pick near the end or while stale near-end time/duration is still reported
      endedVideoId = "";
      autoAdvanceVideoId = "";
      lastObs = { id: vid, pos: 0, dur: 0 };
      return false;
    }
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
        if (adShowing() || v.ended) {
          stepHostApply();
          return;
        }
        const target = posFromBase(hostApply.base);
        const sameTrack = vid === hostApply.room.video_id || (nav.mapped && vid === nav.mapped);
        if (!sameTrack && hasUserIntent("track")) {
          // Deliberate host track pick wins even inside quiet windows; lastScriptAt filters script calls
          finishHostApply(true);
          return;
        }
        if (v.readyState < 2) {
          stepHostApply();
          return;
        }
        const playMatch = hostApply.base.playing ? !v.paused : v.paused;
        const hasSeekIntent = hasUserIntent("seek");
        const seekPending = !hasSeekIntent && (v.seeking || now() < (hostApply.seekPendingUntil || 0));
        const posMatch = seekPending || Math.abs(v.currentTime - target) <= 1.5;
        const playOverride = !playMatch && (evName === "pause" || evName === "play" || evName === "playing") && hasUserIntent("playpause");
        const seekOverride = !posMatch && evName === "seeked" && hasSeekIntent;
        if (playOverride || seekOverride) {
          // Deliberate host action wins even inside quiet windows; lastScriptAt filters script calls
          finishHostApply(true);
          return;
        }
        stepHostApply();
        return;
      }
      if (evName === "pause" && youThereVisible() && !youThereActive) {
        // Capture playing state before tick() overwrites lastHostState with paused
        youThereActive = true;
        hostWasPlayingBeforeYouThere = Boolean(lastHostState && lastHostState.is_playing);
        return;
      }
      // The dialog can appear just after the pause it causes
      if (evName === "pause" && !v.ended && lastHostState && lastHostState.is_playing && !hasUserIntent("playpause")) {
        hostAutoPauseAt = now();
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

    // "Still listening?" dialog pauses only this PC and auto-recovers once confirmed
    if (evName === "pause" && youThereVisible()) {
      youThereActive = true;
      youTherePaused = true;
      holdPause();
      return;
    }

    const sameTrackAsCurrent = Boolean(vid && (vid === room.video_id || (nav.mapped && vid === nav.mapped)));
    // Allow deliberate pause/play/seek with matching intent on the same track near its end
    const allowNearEndUserAction = sameTrackAsCurrent && !v.ended && (
      ((evName === "pause" || evName === "play" || evName === "playing") && hasUserIntent("playpause")) ||
      (evName === "seeked" && hasUserIntent("seek"))
    );
    if (isAuto && !allowNearEndUserAction && !(userTrackChange && vid === userTrackChange.id)) return;

    const trackChanged = Boolean(vid && lastKnownVideoId && vid !== lastKnownVideoId && vid !== room.video_id && (!nav.mapped || vid !== nav.mapped));
    if (trackChanged) {
      if (!hasUserIntent("track") && !(userTrackChange && userTrackChange.id === vid)) {
        // Player jumped without human action (e.g. unavailable track auto-skip): let follow() restore
        return;
      }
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
      if (evName === "pause" && now() >= quietPauseUntil && hasUserIntent("playpause")) {
        userTrackChange.pausedByUser = true;
      } else if ((evName === "play" || evName === "playing") && now() >= quietPlayUntil && hasUserIntent("playpause")) {
        userTrackChange.pausedByUser = false;
      }
      queueGuestControl("track");
      return;
    }

    const cand = readPlayerState();
    if (!cand) return;

    if (evName === "pause") {
      if (now() < quietPauseUntil) return;
      if (!pausedByGuest && !matchesExpected(cand, false) && hasUserIntent("playpause")) {
        queueGuestControl("pause");
      }
    } else if (evName === "play" || evName === "playing") {
      if (now() < quietPlayUntil) return;
      if (pausedByGuest) {
        if (hasUserIntent("playpause")) window.__ytmListen.resumeSync();
      } else if (!matchesExpected(cand, false) && hasUserIntent("playpause")) {
        queueGuestControl("play");
      }
    } else if (evName === "seeked") {
      if (now() < quietSeekUntil) return;
      if (!matchesExpected(cand, true) && hasUserIntent("seek")) {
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

  function handleYouThereInRoom() {
    if (role !== "guest" && role !== "host") return;
    if (youThereVisible()) {
      if (!youThereActive) {
        youThereActive = true;
        if (role === "host") {
          hostWasPlayingBeforeYouThere = Boolean(lastHostState && lastHostState.is_playing) || now() - hostAutoPauseAt < 5000;
        } else if (role === "guest" && !pausedByGuest) {
          youTherePaused = true;
        }
      }
      try {
        const dlg = document.querySelector("ytmusic-you-there-renderer");
        const btn = dlg && typeof dlg.querySelector === "function" &&
          dlg.querySelector("yt-button-renderer button, tp-yt-paper-button, button");
        if (btn && typeof btn.click === "function") btn.click();
      } catch (_) {}
      return;
    }
    if (youThereActive) {
      youThereActive = false;
      if (role === "guest" && youTherePaused && !sleepPaused) {
        youTherePaused = false;
        pausedByGuest = false;
        follow();
        notify();
      } else if (role === "host" && hostWasPlayingBeforeYouThere && !sleepPaused) {
        hostWasPlayingBeforeYouThere = false;
        const v = video();
        const p = player();
        if (v && v.paused && !v.ended && p && typeof p.playVideo === "function") {
          p.playVideo();
        }
      } else {
        youTherePaused = false;
        hostWasPlayingBeforeYouThere = false;
      }
    }
  }

  for (const ev of ["pointerdown", "pointerup", "click", "keydown", "change", "input"]) {
    document.addEventListener(ev, onDomIntent, { capture: true, passive: true });
  }

  setInterval(() => {
    attach();
    handleYouThereInRoom();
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
