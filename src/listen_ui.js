(function () {
  if (window.top !== window || location.hostname !== "music.youtube.com" || window.__ytmListenUi) return;
  window.__ytmListenUi = true;

  let subscribed = false;
  let cardEl = null;
  let toastEl = null;
  let lastCardKey = "";
  let lastToastKey = "";
  let lastShownEventId = null;
  let lastRoomHost = "";
  let notice = null; // { kind: "info"|"error", key: string, host?: string }
  let noticeTimer = null;
  let draftGuestName = null;
  let draftJoinCode = "";
  let copiedUntil = 0;
  let copiedKind = "";
  let lastRole = "none";

  function getLang() {
    try {
      const mod = window.__ytmI18n;
      const raw = typeof window.__ytmLang === "function" ? window.__ytmLang() : "en";
      return mod ? mod.normalize(raw) : "en";
    } catch (_) {}
    return "en";
  }

  function getDir(lang) {
    const mod = window.__ytmI18n;
    return mod ? mod.dir(lang) : "ltr";
  }

  function t(key, vars) {
    const mod = window.__ytmI18n;
    if (mod) return mod.t(getLang(), "lt_" + key, vars);
    return key;
  }

  function isSafeHttps(url) {
    return typeof url === "string" && /^https:\/\//i.test(url.trim());
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "disabled") node.disabled = Boolean(v);
        else if (k === "hidden") node.hidden = Boolean(v);
        else node.setAttribute(k, v === true ? "" : String(v));
      }
    }
    if (children) {
      for (const c of children) {
        if (typeof c === "string") node.appendChild(document.createTextNode(c));
        else if (c) node.appendChild(c);
      }
    }
    return node;
  }

  function clearChildren(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function getState() {
    try {
      if (window.__ytmListen && typeof window.__ytmListen.getState === "function") {
        const s = window.__ytmListen.getState();
        if (s && typeof s === "object") return s;
      }
    } catch (_) {}
    return null;
  }

  function showNotice(kind, key, host) {
    notice = { kind, key, host: host || "" };
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      notice = null;
      renderAll();
    }, 6000);
    renderAll();
  }

  function handleActionResult(res) {
    if (!res || res.ok) return;
    const code = typeof res.error === "string" ? res.error : "generic";
    const key = "err_" + code;
    const en = window.__ytmI18n && window.__ytmI18n.strings && window.__ytmI18n.strings.en;
    showNotice("error", en && en["lt_" + key] ? key : "err_generic");
  }
  window.__ytmHandleListenResult = handleActionResult;

  function callApi(method, args) {
    const api = window.__ytmListen;
    if (!api || typeof api[method] !== "function") return;
    try {
      const p = api[method].apply(api, args || []);
      if (p && typeof p.then === "function") {
        p.then(handleActionResult, () => showNotice("error", "err_net_error"));
      }
    } catch (_) {
      showNotice("error", "err_generic");
    }
  }

  function sortFriends(list) {
    return list.slice().sort((a, b) => {
      const ao = a && a.online ? 1 : 0;
      const bo = b && b.online ? 1 : 0;
      if (ao !== bo) return bo - ao;
      return String((a && a.nick) || "").localeCompare(String((b && b.nick) || ""));
    });
  }

  function buildAvatar(nick, extraClass) {
    const letter = (nick && String(nick).trim().charAt(0).toUpperCase()) || "?";
    return el("div", {
      class: "ytm-fr-avatar" + (extraClass ? " " + extraClass : ""),
      text: letter,
      "aria-hidden": "true",
    });
  }

  function buildCover(art, fallbackLabel) {
    if (isSafeHttps(art)) {
      return el("img", {
        class: "ytm-fr-art",
        src: art.trim(),
        alt: "",
        decoding: "async",
        loading: "lazy",
        referrerpolicy: "no-referrer",
      });
    }
    return buildAvatar(fallbackLabel || "♪");
  }

  function buildTrackRow(room) {
    const title = (room && room.title) || t("noTrack");
    const artist = (room && room.artist) || "";
    const meta = el("div", { class: "ytm-lt-now-meta" }, [
      el("div", { class: "ytm-lt-track", text: title, title: title }),
      artist ? el("div", { class: "ytm-lt-artist", text: artist, title: artist }) : null,
    ]);
    return el("div", { class: "ytm-lt-now" }, [
      buildCover(room && room.art, title),
      meta,
    ]);
  }

  function buildFriendInviteRow(friend, pending) {
    const nick = String((friend && friend.nick) || "");
    const online = Boolean(friend && friend.online);
    const btn = el("button", {
      type: "button",
      class: "ytm-fr-btn ytm-lt-btn-sm",
      text: t("invite"),
      disabled: pending,
    });
    btn.addEventListener("click", () => callApi("invite", [nick]));

    return el("div", { class: "ytm-fr-item" + (online ? "" : " offline") }, [
      buildAvatar(nick, "ytm-lt-avatar"),
      el("div", { class: "ytm-lt-meta" }, [
        el("div", { class: "ytm-lt-nick", text: "@" + nick, title: "@" + nick }),
        el("div", { class: "ytm-lt-sub" + (online ? " live" : ""), text: online ? t("online") : t("offline") }),
      ]),
      btn,
    ]);
  }

  // Versions before 4.2 follow the room but cannot control it, and say nothing about it themselves
  const isOldClient = (m) => Boolean(m && m.client === "");

  function buildMemberRow(member, canKick, pending) {
    const nick = String((member && member.nick) || "");
    const joined = member && member.status === "joined";
    const statusText = joined ? t("listening") : t("invited");

    let kickBtn = null;
    if (canKick) {
      kickBtn = el("button", {
        type: "button",
        class: "ytm-fr-btn ghost ytm-lt-btn-sm",
        text: t("kick"),
        disabled: pending,
      });
      kickBtn.addEventListener("click", () => callApi("kick", [nick]));
    }

    return el("div", { class: "ytm-fr-item" + (member && member.online === false ? " offline" : "") }, [
      buildAvatar(nick, "ytm-lt-avatar"),
      el("div", { class: "ytm-lt-meta" }, [
        el("div", { class: "ytm-lt-nick", text: "@" + nick, title: "@" + nick }),
        el("div", { class: "ytm-lt-sub" + (joined ? " live" : ""), text: statusText }),
        joined && isOldClient(member) ? el("div", { class: "ytm-lt-sub ytm-lt-old", text: t("oldMemberNote") }) : null,
      ]),
      kickBtn,
    ]);
  }

  function buildGuestRow(guest, canKick, pending) {
    const id = String((guest && guest.id) || "");
    const name = String((guest && guest.name) || "");

    let kickBtn = null;
    if (canKick) {
      kickBtn = el("button", {
        type: "button",
        class: "ytm-fr-btn ghost ytm-lt-btn-sm",
        text: t("kick"),
        disabled: pending,
      });
      kickBtn.addEventListener("click", () => callApi("kickGuest", [id]));
    }

    return el("div", { class: "ytm-fr-item" + (guest && guest.online === false ? " offline" : "") }, [
      buildAvatar(name, "ytm-lt-avatar"),
      el("div", { class: "ytm-lt-meta" }, [
        el("div", { class: "ytm-lt-nick", text: name, title: name }),
        el("div", { class: "ytm-lt-sub live", text: t("guestBadge") }),
        isOldClient(guest) ? el("div", { class: "ytm-lt-sub ytm-lt-old", text: t("oldMemberNote") }) : null,
      ]),
      kickBtn,
    ]);
  }

  function buildJoinByCodeForm(state, pending) {
    if (draftGuestName === null) {
      draftGuestName = String((state && state.guestName) || "");
    }
    const nameInput = el("input", {
      type: "text",
      class: "ytm-input ytm-lt-join-name",
      placeholder: t("joinNamePlaceholder"),
      maxlength: "24",
      "aria-label": t("joinNamePlaceholder"),
    });
    nameInput.value = draftGuestName;
    nameInput.addEventListener("input", () => { draftGuestName = nameInput.value; });

    const codeInput = el("input", {
      type: "text",
      class: "ytm-input ytm-lt-join-code",
      placeholder: t("joinCodePlaceholder"),
      maxlength: "12",
      "aria-label": t("joinCodePlaceholder"),
    });
    codeInput.value = draftJoinCode;
    codeInput.addEventListener("input", () => { draftJoinCode = codeInput.value; });

    const joinBtn = el("button", {
      type: "button",
      class: "ytm-fr-btn ytm-lt-btn-sm ytm-lt-join-btn",
      text: t("join"),
      disabled: pending,
    });
    const submit = () => {
      const n = nameInput.value;
      const c = codeInput.value;
      draftGuestName = n;
      draftJoinCode = c;
      callApi("joinByCode", [c, n]);
    };
    joinBtn.addEventListener("click", submit);
    codeInput.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
    nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") codeInput.focus(); });

    return el("div", { class: "ytm-lt-join-box" }, [
      el("div", { class: "ytm-fr-label ytm-lt-section-label", text: t("joinByCode") }),
      el("div", { class: "ytm-lt-join-fields" }, [nameInput]),
      el("div", { class: "ytm-lt-join-row" }, [codeInput, joinBtn]),
      el("div", { class: "ytm-lt-free-note", text: t("joinFreeNote") }),
    ]);
  }

  function copyText(text) {
    const fallback = () => {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-9999px";
        ta.style.left = "-9999px";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return Boolean(ok);
      } catch (_) {
        return false;
      }
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).then(() => true, () => fallback());
    }
    return Promise.resolve(fallback());
  }

  function buildHostCodeSection(joinCode, pending) {
    if (!joinCode) {
      const getBtn = el("button", {
        type: "button",
        class: "ytm-fr-btn ghost ytm-lt-btn-sm ytm-lt-get-code-btn",
        text: t("getCode"),
        disabled: pending,
      });
      getBtn.addEventListener("click", () => callApi("getRoomCode"));
      return el("div", { class: "ytm-lt-code-actions" }, [getBtn]);
    }
    const isInviteCopied = Date.now() < copiedUntil && copiedKind === "invite";
    const isCodeCopied = Date.now() < copiedUntil && copiedKind === "code";
    const doCopy = (text, kind) => {
      copyText(text).then((ok) => {
        if (!ok) {
          copiedUntil = 0;
          copiedKind = "";
          showNotice("error", "err_copy_failed");
          return;
        }
        copiedUntil = Date.now() + 2500;
        copiedKind = kind;
        renderAll();
        setTimeout(() => renderAll(), 2600);
      });
    };
    const copyBtn = el("button", {
      type: "button",
      class: "ytm-fr-btn ytm-lt-btn-sm ytm-lt-copy-btn",
      text: isInviteCopied ? t("copied") : t("copyInvite"),
      disabled: pending,
    });
    copyBtn.addEventListener("click", () => doCopy(t("inviteCopyText", { code: joinCode }), "invite"));

    const copyCodeBtn = el("button", {
      type: "button",
      class: "ytm-fr-btn ghost ytm-lt-btn-sm ytm-lt-copy-code-btn",
      text: isCodeCopied ? t("copied") : t("copyCode"),
      disabled: pending,
    });
    copyCodeBtn.addEventListener("click", () => doCopy(joinCode, "code"));

    return el("div", { class: "ytm-lt-code-box" }, [
      el("div", { class: "ytm-lt-code-value", text: joinCode }),
      el("div", { class: "ytm-lt-code-btns" }, [copyBtn, copyCodeBtn]),
    ]);
  }

  function getSyncStatusInfo(syncStatus) {
    switch (syncStatus) {
      case "synced":
        return { text: t("syncSynced"), cls: "synced" };
      case "syncing":
        return { text: t("syncSyncing"), cls: "" };
      case "ad":
        return { text: t("syncAd"), cls: "warn" };
      case "paused":
        return { text: t("syncPaused"), cls: "warn" };
      case "offline":
        return { text: t("syncOffline"), cls: "warn" };
      case "unavailable":
        return { text: t("syncUnavailable"), cls: "warn" };
      default:
        return { text: t("syncIdle"), cls: "" };
    }
  }

  function ensureCard() {
    const panel = document.getElementById("ytm-friends-panel");
    if (!panel) return null;
    const head = panel.querySelector(".ytm-fr-head");
    if (!head) return null;

    if (!cardEl) {
      cardEl = el("div", {
        id: "ytm-listen-card",
        class: "ytm-fr-card",
        hidden: true,
      });
    }

    if (cardEl.parentElement !== panel || head.nextSibling !== cardEl) {
      panel.insertBefore(cardEl, head.nextSibling);
    }
    return cardEl;
  }

  function ensureToast() {
    if (!document.body) return null;
    if (!toastEl) {
      toastEl = el("div", {
        id: "ytm-listen-toast",
        role: "status",
        "aria-live": "polite",
        hidden: true,
      });
    }
    if (toastEl.parentElement !== document.body) {
      document.body.appendChild(toastEl);
    }
    return toastEl;
  }

  function updateFriendsButton(state) {
    const btn = document.getElementById("ytm-friends-btn");
    if (!btn) return;
    const inRoom = Boolean(state && (state.role === "host" || state.role === "guest"));
    if (btn.classList.contains("co-listening") !== inRoom) {
      btn.classList.toggle("co-listening", inRoom);
    }
    if (window.__ytmSetWaiting) {
      const all = state && state.enabled && Array.isArray(state.allInvites) ? state.allInvites : [];
      window.__ytmSetWaiting("listen", all.map((i) => ({ id: i.room, nick: String(i.host || "") })));
    }
  }

  function renderCard(state, lang) {
    const card = ensureCard();
    if (!card) return;

    const enabled = Boolean(state && state.enabled);
    const isCodeGuest = Boolean(state && state.isCodeGuest);
    const role = (state && state.role) || "none";
    const joinCode = String((state && state.joinCode) || "");
    const copied = Date.now() < copiedUntil ? copiedKind : "";
    const snapshot = JSON.stringify({
      lang,
      enabled,
      isCodeGuest,
      role,
      joinCode,
      copied,
      myNick: (state && state.myNick) || "",
      room: (state && state.room) || null,
      members: (state && state.members) || [],
      guests: (state && state.guests) || [],
      friends: (state && state.friends) || [],
      invites: (state && state.allInvites) || [],
      syncStatus: (state && state.syncStatus) || "idle",
      sharedControl: Boolean(state && state.sharedControl),
      lastControlBy: (state && state.lastControlBy) || "",
      lastAction: (state && state.lastAction) || null,
      pending: Boolean(state && state.pending),
      notice,
      refReady: Boolean(state && state.refReady),
      refDismissed: Boolean(state && state.refDismissed),
      refClaiming: Boolean(state && state.refClaiming),
      refResult: (state && state.refResult) || "",
      refError: (state && state.refError) || "",
      refSupported: Boolean(state && state.refSupported),
      refCount: Number((state && state.refCount) || 0),
      refCap: Number((state && state.refCap) || 3),
      refPaid: Boolean(state && state.refPaid),
    });

    if (snapshot === lastCardKey) return;
    lastCardKey = snapshot;

    // Never wipe an input the user is actively typing into
    const activeEl = document.activeElement;
    const typingInJoin = activeEl && card.contains(activeEl) &&
      (activeEl.classList.contains("ytm-lt-join-name") || activeEl.classList.contains("ytm-lt-join-code"));
    if (typingInJoin && role === "none" && !notice) {
      lastCardKey = "";
      return;
    }

    card.hidden = false;
    card.setAttribute("dir", getDir(lang));
    clearChildren(card);

    const pending = Boolean(state && state.pending);
    const friends = state && Array.isArray(state.friends) ? state.friends : [];
    const members = state && Array.isArray(state.members) ? state.members : [];
    const guests = (state && Array.isArray(state.guests) ? state.guests : [])
      .filter((g) => !(isCodeGuest && g && g.id === state.myGuestId));
    const myNick = String((state && state.myNick) || "").toLowerCase();

    const header = el("div", { class: "ytm-lt-head" }, [
      el("span", { class: "ytm-fr-label ytm-lt-title", text: t("title") }),
      role === "host" || role === "guest"
        ? el("span", { class: "ytm-lt-pill", text: t("liveBadge") })
        : null,
    ]);
    card.appendChild(header);

    if (notice) {
      const msg = t(notice.key, notice.host ? { host: notice.host } : undefined);
      card.appendChild(
        el("div", {
          class: "ytm-lt-notice" + (notice.kind === "info" ? " info" : ""),
          text: msg,
          title: msg,
        })
      );
    }

    if (enabled) {
      for (const inv of Array.isArray(state.allInvites) ? state.allInvites : []) {
        const host = String(inv.host || "");
        const no = el("button", {
          type: "button", class: "ytm-fr-btn ghost ytm-lt-btn-sm", text: t("decline"), disabled: pending,
        });
        no.addEventListener("click", () => callApi("respond", [inv.room, false]));
        const yes = el("button", {
          type: "button", class: "ytm-fr-btn ytm-lt-btn-sm", text: t("join"), disabled: pending,
        });
        yes.addEventListener("click", () => callApi("respond", [inv.room, true]));
        card.appendChild(
          el("div", { class: "ytm-lt-invite" }, [
            el("div", { class: "ytm-lt-desc", text: t("toastMsg", { host }) }),
            el("div", { class: "ytm-lt-actions" }, [no, yes]),
          ])
        );
      }
    }

    if (role === "host") {
      card.appendChild(el("div", { class: "ytm-lt-desc", text: t("hostLine") }));
      card.appendChild(buildHostCodeSection(joinCode, pending));
      if (state.refSupported) {
        const hostRefText = state.refPaid
          ? t("refHostNotePaid")
          : state.refCount < state.refCap
            ? t("refHostNoteTrial", { left: state.refCap - state.refCount, cap: state.refCap })
            : t("refHostCapReached");
        card.appendChild(el("div", { class: "ytm-lt-ref-note", text: hostRefText }));
      }
      if (state.room) card.appendChild(buildTrackRow(state.room));
      const hostActText = formatLastAction(state.lastAction);
      if (hostActText) {
        card.appendChild(el("div", { class: "ytm-lt-last-action", text: hostActText, title: hostActText }));
      }

      card.appendChild(el("div", { class: "ytm-fr-label ytm-lt-section-label", text: t("members") }));
      const memberList = el("div", { class: "ytm-lt-list" });
      if (members.length === 0 && guests.length === 0) {
        memberList.appendChild(el("div", { class: "ytm-lt-empty", text: t("noMembers") }));
      } else {
        for (const m of members) {
          memberList.appendChild(buildMemberRow(m, true, pending));
        }
        for (const g of guests) {
          memberList.appendChild(buildGuestRow(g, true, pending));
        }
      }
      card.appendChild(memberList);

      const memberSet = new Set(members.map((m) => String((m && m.nick) || "").toLowerCase()));
      const invitable = sortFriends(
        friends.filter((f) => {
          const n = String((f && f.nick) || "").toLowerCase();
          return n && n !== myNick && !memberSet.has(n);
        })
      );
      if (invitable.length > 0) {
        card.appendChild(el("div", { class: "ytm-fr-label ytm-lt-section-label", text: t("inviteSection") }));
        const invList = el("div", { class: "ytm-lt-list" });
        for (const f of invitable) {
          invList.appendChild(buildFriendInviteRow(f, pending));
        }
        card.appendChild(invList);
      }

      const endBtn = el("button", {
        type: "button",
        class: "ytm-fr-btn ytm-lt-btn-sm ytm-lt-btn-danger",
        text: t("end"),
        disabled: pending,
      });
      endBtn.addEventListener("click", () => callApi("leave"));
      card.appendChild(el("div", { class: "ytm-lt-actions" }, [endBtn]));
    } else if (role === "guest") {
      const hostNick = (state.room && state.room.host) || "";
      card.appendChild(
        el("div", { class: "ytm-lt-desc", text: hostNick ? t("guestLine", { host: hostNick }) : t("title") })
      );
      if (state.room && state.room.id) {
        card.appendChild(
          el("div", {
            class: "ytm-lt-sub" + (state.sharedControl ? " live" : ""),
            text: state.sharedControl ? t("sharedControlNote") : t("oldHostNote"),
          })
        );
      }
      if (state.room) card.appendChild(buildTrackRow(state.room));

      const guestActText = formatLastAction(state.lastAction);
      if (guestActText) {
        card.appendChild(el("div", { class: "ytm-lt-last-action", text: guestActText, title: guestActText }));
      }

      const syncInfo = getSyncStatusInfo(state.syncStatus);
      const statusRow = el("div", { class: "ytm-lt-status-row" }, [
        el("span", { class: "ytm-fr-status" + (syncInfo.cls ? " " + syncInfo.cls : ""), text: syncInfo.text }),
      ]);
      if (state.syncStatus === "paused") {
        const resumeBtn = el("button", {
          type: "button",
          class: "ytm-fr-btn ytm-lt-btn-sm",
          text: t("resume"),
          disabled: pending,
        });
        resumeBtn.addEventListener("click", () => callApi("resumeSync"));
        statusRow.appendChild(resumeBtn);
      }
      card.appendChild(statusRow);

      const others = members.filter((m) => String((m && m.nick) || "").toLowerCase() !== myNick);
      if (others.length > 0 || guests.length > 0) {
        card.appendChild(el("div", { class: "ytm-fr-label ytm-lt-section-label", text: t("otherMembers") }));
        const otherList = el("div", { class: "ytm-lt-list" });
        for (const m of others) {
          otherList.appendChild(buildMemberRow(m, false, pending));
        }
        for (const g of guests) {
          otherList.appendChild(buildGuestRow(g, false, pending));
        }
        card.appendChild(otherList);
      }

      const leaveBtn = el("button", {
        type: "button",
        class: "ytm-fr-btn ghost ytm-lt-btn-sm",
        text: t("leave"),
        disabled: pending,
      });
      leaveBtn.addEventListener("click", () => callApi("leave"));
      if (state.isCodeGuest) {
        if (state.refResult) {
          const msgKey =
            state.refResult === "awarded" ? "refAwarded"
            : state.refResult === "pending_trial" ? "refPendingTrial"
            : state.refResult === "already" ? "refAlready"
            : state.refResult === "not_new" ? "refNotNew"
            : "refSelf";
          card.appendChild(el("div", { class: "ytm-lt-ref-note", text: t(msgKey) }));
        } else if (state.refReady && !state.refDismissed) {
          const claimBtn = el("button", {
            type: "button",
            class: "ytm-fr-btn ytm-lt-btn-sm ytm-lt-ref-btn",
            text: state.refClaiming ? t("refClaiming") : t("refClaimBtn"),
            disabled: Boolean(state.refClaiming),
          });
          claimBtn.addEventListener("click", () => callApi("claimReferral"));
          const closeRefBtn = el("button", {
            type: "button",
            class: "ytm-lt-ref-close",
            "aria-label": t("close"),
            title: t("close"),
            text: "×",
          });
          closeRefBtn.addEventListener("click", () => callApi("dismissReferral"));
          card.appendChild(el("div", { class: "ytm-lt-ref-bar" }, [claimBtn, closeRefBtn]));
          if (state.refError) {
            card.appendChild(el("div", { class: "ytm-lt-ref-note", text: t("refError") }));
          }
        }
      }
      card.appendChild(el("div", { class: "ytm-lt-actions" }, [leaveBtn]));
    } else if (enabled) {
      card.appendChild(buildJoinByCodeForm(state, pending));
      card.appendChild(el("div", { class: "ytm-lt-divider" }));
      card.appendChild(el("div", { class: "ytm-lt-desc", text: t("noneDesc") }));
      card.appendChild(buildHostCodeSection("", pending));
      const list = sortFriends(
        friends.filter((f) => {
          const n = String((f && f.nick) || "").toLowerCase();
          return n && n !== myNick;
        })
      );
      const friendList = el("div", { class: "ytm-lt-list" });
      if (list.length === 0) {
        friendList.appendChild(el("div", { class: "ytm-lt-empty", text: t("noFriends") }));
      } else {
        for (const f of list) {
          friendList.appendChild(buildFriendInviteRow(f, pending));
        }
      }
      card.appendChild(friendList);
    } else {
      card.appendChild(buildJoinByCodeForm(state, pending));
    }
  }

  function renderToast(state, lang) {
    const toast = ensureToast();
    if (!toast) return;

    const enabled = Boolean(state && state.enabled);
    const invites = enabled && state && Array.isArray(state.invites) ? state.invites : [];
    const first = invites.length > 0 ? invites[0] : null;
    const pending = Boolean(state && state.pending);

    const snapshot = JSON.stringify({
      lang,
      pending,
      invite: first || null,
    });

    if (snapshot === lastToastKey) return;
    lastToastKey = snapshot;

    if (!first) {
      toast.hidden = true;
      clearChildren(toast);
      return;
    }

    toast.hidden = false;
    toast.setAttribute("dir", getDir(lang));
    clearChildren(toast);

    const roomId = first.room;
    const host = String(first.host || "");

    const closeBtn = el("button", {
      type: "button",
      class: "ytm-lt-toast-close",
      "aria-label": t("close"),
      title: t("close"),
      text: "×",
    });
    closeBtn.addEventListener("click", () => callApi("dismissInvite", [roomId]));

    toast.appendChild(
      el("div", { class: "ytm-lt-toast-head" }, [
        el("div", { class: "ytm-lt-toast-msg", text: t("toastMsg", { host }) }),
        closeBtn,
      ])
    );

    if (first.title) {
      const meta = el("div", { class: "ytm-lt-now-meta" }, [
        el("div", { class: "ytm-lt-track", text: first.title, title: first.title }),
        first.artist ? el("div", { class: "ytm-lt-artist", text: first.artist, title: first.artist }) : null,
      ]);
      toast.appendChild(
        el("div", { class: "ytm-lt-toast-track" }, [
          buildCover(first.art, first.title),
          meta,
        ])
      );
    }

    const declineBtn = el("button", {
      type: "button",
      class: "ytm-fr-btn ghost ytm-lt-btn-sm",
      text: t("decline"),
      disabled: pending,
    });
    declineBtn.addEventListener("click", () => callApi("respond", [roomId, false]));

    const joinBtn = el("button", {
      type: "button",
      class: "ytm-fr-btn ytm-lt-btn-sm",
      text: t("join"),
      disabled: pending,
    });
    joinBtn.addEventListener("click", () => callApi("respond", [roomId, true]));

    toast.appendChild(el("div", { class: "ytm-lt-toast-actions" }, [declineBtn, joinBtn]));
  }

  function formatLastAction(act) {
    if (!act || typeof act !== "object") return "";
    const k = act.kind;
    if (act.mine) {
      const key =
        k === "track" ? "actYouTrack"
        : k === "pause" ? "actYouPause"
        : k === "play" ? "actYouPlay"
        : "actYouSeek";
      return t(key);
    }
    const by = String(act.by || "").trim();
    if (!by) return "";
    const key =
      k === "track" ? "actTrack"
      : k === "pause" ? "actPause"
      : k === "play" ? "actPlay"
      : "actSeek";
    return t(key, { by });
  }

  function processEvent(state) {
    if (!state) return;
    if (state.room && state.room.host) {
      lastRoomHost = String(state.room.host);
    }
    const ev = state.lastEvent;
    if (!ev || typeof ev.id !== "number") return;
    if (ev.id === lastShownEventId) return;
    lastShownEventId = ev.id;

    if (ev.type === "host_left") {
      if (lastRoomHost) {
        showNotice("info", "evHostLeftNamed", lastRoomHost);
      } else {
        showNotice("info", "evHostLeft");
      }
      lastRoomHost = "";
    } else if (ev.type === "removed") {
      lastRoomHost = "";
      showNotice("info", "evRemoved");
    } else if (ev.type === "ref_host_awarded") {
      showNotice("info", "refHostAwarded");
    }
  }

  function renderAll(incomingState) {
    const state = incomingState || getState();
    const lang = getLang();
    // An error from before entering or leaving a room no longer applies
    const roleNow = (state && state.role) || "none";
    if (roleNow !== lastRole) {
      lastRole = roleNow;
      if (notice && notice.kind === "error") notice = null;
    }
    processEvent(state);
    updateFriendsButton(state);
    renderCard(state, lang);
    renderToast(state, lang);
  }

  function trySubscribe() {
    if (subscribed) return;
    if (window.__ytmListen && typeof window.__ytmListen.subscribe === "function") {
      subscribed = true;
      window.__ytmListen.subscribe((st) => renderAll(st));
    }
  }

  function tick() {
    trySubscribe();
    // Re-attach if SPA rebuilt panel/body, and update button class if recreated
    const panel = document.getElementById("ytm-friends-panel");
    const head = panel ? panel.querySelector(".ytm-fr-head") : null;
    if (panel && head && (!cardEl || cardEl.parentElement !== panel || head.nextSibling !== cardEl)) {
      lastCardKey = "";
    }
    if (document.body && toastEl && toastEl.parentElement !== document.body) {
      lastToastKey = "";
    }
    renderAll();
  }

  tick();
  setInterval(() => {
    if (!document.hidden) tick();
  }, 1000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) tick();
  });
})();
