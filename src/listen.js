// Listen Together: keeps the player of every guest on the host's track, position
// and play/pause state. The screen for it is in listen_ui.js.
(() => {
  if (window.top !== window || location.hostname !== "music.youtube.com" || window.__ytmListen) return;

  const POLL_ROOM_PLAYING = 2000;
  const POLL_ROOM_PAUSED = 4000;
  const POLL_IDLE = 20000;
  const POLL_HIDDEN = 30000;
  const SEEK_DRIFT = 1; // seconds; smaller differences are closed by playing slightly faster or slower
  const NUDGE_DRIFT = 0.12;
  const STALE_MS = 10000; // without news from the host for this long, stop steering the player
  const RELOAD_KEY = "ytm_listen_reload";
  const GUEST_NAME_KEY = "ytm_listen_guest_name";
  const GUEST_SESSION_KEY = "ytm_listen_guest_session";
  const GUEST_SECRET_KEY = "ytm_listen_guest_secret";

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

  const dismissed = new Set();
  const listeners = new Set();
  let lastSnapshot = "";

  const now = () => performance.now();
  const player = () => document.querySelector("#movie_player");
  const video = () => document.querySelector("#movie_player video") || document.querySelector("video");
  const adShowing = () => Boolean(document.querySelector("#movie_player.ad-showing"));
  const enabled = () => Boolean(window.__ytmFriendsReady && window.__ytmFriendsReady());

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

  function saveGuestSession(s) {
    guestSession = s;
    try {
      if (s) localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify(s));
      else localStorage.removeItem(GUEST_SESSION_KEY);
    } catch (_) {}
  }

  function getGuestName() {
    try { return localStorage.getItem(GUEST_NAME_KEY) || ""; } catch (_) { return ""; }
  }

  function setGuestName(name) {
    try { localStorage.setItem(GUEST_NAME_KEY, String(name || "")); } catch (_) {}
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
      members,
      guests,
      invites: invites.filter((i) => !dismissed.has(i.room)),
      allInvites: invites, // with the ones whose pop-up was closed
      friends: window.__ytmFriendList || [],
      syncStatus,
      pausedByGuest,
      pending: pending > 0,
      lastEvent,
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

  // --- Host -------------------------------------------------------------------

  function hostState() {
    const v = video();
    const id = playerVideoId();
    if (!v || !id) return null;
    // During an ad the video element plays the ad, not the track
    if (adShowing()) {
      return room && room.video_id === id
        ? { ...lastHostState, is_playing: false }
        : null;
    }
    const m = window.__ytmMediaState ? window.__ytmMediaState() : {};
    return {
      video_id: id,
      title: m.title || "",
      artist: m.artist || "",
      art: m.thumbnail || "",
      position_sec: Number(v.currentTime.toFixed(2)) || 0,
      is_playing: !v.paused && !v.ended && v.readyState >= 2,
    };
  }
  let lastHostState = {};

  // --- Guest ------------------------------------------------------------------

  let base = null; // { pos, at, playing }: the host position when the answer arrived
  let nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0 };
  let quietUntil = 0; // player events until then come from this script, not the user
  let lastSeek = -1e9;
  let seekLead = 0.3; // how long a jump takes on this PC, learned from the previous ones
  let measureSeek = false;

  const hostPos = () => (base.playing ? base.pos + (now() - base.at) / 1000 : base.pos);
  const quiet = (ms) => { quietUntil = Math.max(quietUntil, now() + ms); };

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
  function sameTitle() {
    const m = window.__ytmMediaState ? window.__ytmMediaState() : {};
    const a = plain(m.title);
    const b = plain(room.title);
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
    nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0 };
    openTrack(id, sec);
  };

  function setRate(v, rate) {
    if (v && Math.abs(v.playbackRate - rate) > 0.001) v.playbackRate = rate;
  }

  function follow() {
    if (role !== "guest" || !room || !base) return;
    const v = video();
    const p = player();
    if (now() - base.at > STALE_MS) {
      setRate(v, 1);
      return setStatus("offline");
    }
    if (!room.video_id) return setStatus("syncing");
    if (adShowing()) {
      setRate(v, 1);
      return setStatus("ad");
    }
    if (pausedByGuest) return setStatus("paused");

    const want = room.video_id;
    if (nav.id !== want) nav = { id: want, tries: 0, at: -1e9, mapped: "", dur: 0 };
    const mine = playerVideoId();
    const target = hostPos();

    if (mine !== want && (!nav.mapped || mine !== nav.mapped)) {
      // This track just ended here; the host is about to move on as well
      if (nav.dur && target > nav.dur - 4) return setStatus("syncing");
      setRate(v, 1);
      if (now() - nav.at < 8000) return setStatus("syncing");
      if (nav.tries >= 2) {
        // YouTube plays another version of the same track (song / video) under its own id
        if (mine && sameTitle()) nav.mapped = mine;
        else setStatus("unavailable");
        return;
      }
      setStatus("syncing");
      nav.tries++;
      nav.at = now();
      quiet(8000);
      openTrack(want, target, nav.tries === 2 && mayReload(want));
      return;
    }
    if (!v || !p || v.readyState < 2) {
      // Removed, age-limited or blocked in this country: the page opens but nothing ever loads
      return setStatus(nav.at > 0 && now() - nav.at > 15000 ? "unavailable" : "syncing");
    }
    if (isFinite(v.duration) && v.duration > 0) nav.dur = v.duration;

    if (nav.at > 0 && !nav.reached) {
      // Arrived on the track: from here on a pause is the guest's own again
      nav.reached = true;
      quietUntil = now() + 1500;
    }

    const drift = target - v.currentTime;
    if (measureSeek && !v.paused && !v.seeking && now() - lastSeek > 1500) {
      measureSeek = false;
      if (Math.abs(drift) < 3) seekLead = Math.max(0, Math.min(2, seekLead + drift));
    }
    const inRange = !nav.dur || target < nav.dur - 1;
    if (Math.abs(drift) > SEEK_DRIFT && inRange && now() - lastSeek > 3000) {
      lastSeek = now();
      quiet(1500);
      setRate(v, 1);
      measureSeek = base.playing;
      p.seekTo(target + (base.playing ? seekLead : 0), true);
      setStatus("syncing");
    } else if (Math.abs(drift) <= SEEK_DRIFT) {
      const nudge = Math.max(-0.08, Math.min(0.08, drift * 0.2));
      setRate(v, base.playing && Math.abs(drift) > NUDGE_DRIFT ? 1 + nudge : 1);
      setStatus("synced");
    }

    if (base.playing && v.paused && !v.ended) {
      quiet(1500);
      p.playVideo();
    } else if (!base.playing && !v.paused) {
      quiet(1500);
      p.pauseVideo();
    }
  }

  function holdPause() {
    pausedByGuest = true;
    setRate(video(), 1);
    setStatus("paused");
    notify();
  }

  function stopFollowing() {
    base = null;
    pausedByGuest = false;
    nav = { id: "", tries: 0, at: -1e9, mapped: "", dur: 0 };
    setRate(video(), 1);
    syncStatus = "idle";
  }

  // --- Heartbeat --------------------------------------------------------------

  let timer = null;
  let running = false;
  let again = false;

  function nextPollMs() {
    if (role !== "none") {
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
    try {
      if (guestSession) {
        // Code-guest session stays alive even if the user had Pro and lost it
        const sent = now();
        const data = await publicRpc("listen_guest_sync", {
          p_guest: guestSession.guestId,
          p_secret: guestSession.secret,
        });
        if (data && data.ok) {
          apply(data, (now() - sent) / 2);
        } else if (data && (data.error === "ended" || data.error === "unauthorized")) {
          saveGuestSession(null);
          stopFollowing();
          role = "none";
          room = null;
          members = [];
          guests = [];
          if (!leaving) lastEvent = { id: ++eventId, type: "host_left" };
        }
      } else if (!enabled()) {
        if (role !== "none") {
          stopFollowing();
          // The license was removed: do not leave an empty seat (or a silent host) behind
          window.__ytmFriendRpc("listen_leave", { p_nick: lastNick }).catch(() => {});
        }
        role = "none";
        room = null;
        members = [];
        guests = [];
        invites = [];
        joinCode = "";
      } else {
        lastNick = window.__ytmMyNick();
        const state = role === "host" ? hostState() : null;
        if (state) lastHostState = state;
        const sent = now();
        const data = await window.__ytmFriendRpc("listen_sync", { p_state: state });
        if (data && data.ok) apply(data, (now() - sent) / 2);
        else if (role === "host") syncStatus = "offline";
      }
    } catch (_) {
      // A guest goes offline in follow(), once the last answer is too old to rely on
      if (role === "host") syncStatus = "offline";
    } finally {
      running = false;
    }
    notify();
    follow();
    if (again) {
      again = false;
      schedule(1);
    } else {
      schedule(nextPollMs());
    }
  }

  function apply(d, latency) {
    const before = role;
    const beforeId = room && room.id;
    role = d.role || "none";
    room = d.room || null;
    members = Array.isArray(d.members) ? d.members : [];
    guests = Array.isArray(d.guests) ? d.guests : [];
    invites = Array.isArray(d.invites) ? d.invites : [];
    if (role === "host") {
      if (typeof d.code === "string" && d.code) joinCode = d.code;
      else if (d.code === null) joinCode = "";
    } else {
      joinCode = "";
    }

    if (before === "guest" && role !== "guest" && !leaving) {
      lastEvent = { id: ++eventId, type: "host_left" };
    }
    if (role === "guest" && !room) role = "none";
    if (role !== "guest" || beforeId !== room.id) stopFollowing();
    if (role === "host") syncStatus = "synced";
    if (role === "guest") {
      const age = room.is_playing ? (Number(room.age_ms) || 0) + latency : 0;
      base = { pos: (Number(room.position_sec) || 0) + age / 1000, at: now(), playing: Boolean(room.is_playing) };
      if (syncStatus === "idle" || syncStatus === "offline") syncStatus = "syncing";
    }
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
        saveGuestSession({ guestId: r.guest, host: String(r.host || ""), secret });
        role = "guest";
        room = {
          id: "", host: String(r.host || ""), video_id: "", title: "", artist: "", art: "",
          position_sec: 0, is_playing: false,
        };
        members = [];
        guests = [];
        invites = [];
        syncStatus = "syncing";
        notify();
        tick();
      } else {
        notify();
      }
      return r && typeof r.ok === "boolean" ? r : { ok: false, error: "net_error" };
    },
    async leave() {
      leaving = true;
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
          members = [];
          guests = [];
          stopFollowing();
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
          members = [];
          guests = [];
          joinCode = "";
          stopFollowing();
          notify();
        }
      }
      setTimeout(() => { leaving = false; }, 5000);
      return r;
    },
    resumeSync() {
      pausedByGuest = false;
      quiet(1500);
      follow();
      notify();
      tick();
    },
    dismissInvite(roomId) {
      dismissed.add(roomId);
      notify();
    },
    // The sleep timer paused the music: the host must not start it again
    sleepPause() {
      if (role === "guest") holdPause();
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

  let attached = null;
  function attach() {
    const v = video();
    if (!v || v === attached) return;
    attached = v;
    const changed = () => { if (role === "host") tick(); };
    for (const ev of ["play", "playing", "pause", "seeked", "loadedmetadata"]) v.addEventListener(ev, changed);
    v.addEventListener("pause", () => {
      if (role !== "guest" || pausedByGuest || !base || !base.playing || now() < quietUntil) return;
      // (a pause at the very end is just the track finishing; duration is infinite for live streams)
      if (v.ended || adShowing() || !v.duration || v.duration - v.currentTime < 2) return;
      // The guest paused: do not start the music again until they want it
      holdPause();
    });
    v.addEventListener("play", () => {
      if (role === "guest" && pausedByGuest && now() >= quietUntil) window.__ytmListen.resumeSync();
    });
  }

  setInterval(() => {
    attach();
    if (role === "guest") follow();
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
