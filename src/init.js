(function () {
  // The script is injected into every frame and page (sign-in, embedded frames)
  if (window.top !== window || location.hostname !== "music.youtube.com") return;

  const CSS_CONTENT = __THEME_CSS__;
  const SETTINGS_KEY = "ytm_desktop_settings_v1";
  let lastPayload = "";

  const defaultHotkeys = {
    play_pause: "Ctrl+Alt+Space",
    next: "Ctrl+Alt+Right",
    prev: "Ctrl+Alt+Left",
    mute: "Ctrl+Alt+M",
    mini: "Ctrl+Alt+Y",
    vol_up: "Ctrl+Alt+Up",
    vol_down: "Ctrl+Alt+Down",
  };

  const I18N = {
    tr: {
      gearTitle: "Wavella Ayarları (Ctrl + ,)",
      settingsTitleSub: "Ayarlar",
      langLabel: "Dil / Language",
      minTray: "Küçültünce sistem tepsisine gizle",
      minTraySub: "Alta alındığında sağ alt bildirim alanına iner",
      closeTray: "Kapatınca arka planda çalmaya devam et",
      closeTraySub: "X tuşu uygulamayı kapatmak yerine tepsiye gizler",
      notify: "Şarkı değişince 3 sn bildirim göster",
      notifySub: "Arka plandayken sağ altta kısa önizleme açılır",
      eq: "Canlı ekolayzer",
      eqSub: "Oynatıcıda şarkı adının yanında gösterilir",
      accentTitle: "Vurgu Teması",
      accentWave: "Wave",
      accentGreen: "Yeşil",
      accentOrange: "Turuncu",
      hkTitle: "Global Kısayollar",
      hkSub: "Tıkla → Tuşa Bas → Kaydet",
      hkPlayPause: "Oynat / Duraklat",
      hkNext: "Sonraki Şarkı",
      hkPrev: "Önceki Şarkı",
      hkMute: "Sessiz",
      hkMini: "Mini Oynatıcı Aç/Kapat",
      hkVolUp: "Sesi Aç",
      hkVolDown: "Sesi Kıs",
      hkUnbound: "Atanmadı",
      hkPressKey: "Tuşa basın…",
      hkSave: "Kısayolları Kaydet",
      hkReset: "Sıfırla",
      hkSaved: "Kaydedildi ✓ (Tepsideyken de çalışır)",
      hkResetDone: "Varsayılana sıfırlandı ✓",
      updateBadge: "Güncelleme mevcut",
      updateTitle: "Güncelleme Mevcut",
      updateConfirm: "Yeni sürüm ({v}) mevcut. Şimdi güncellemek istediğinizden emin misiniz?",
      updateYes: "Evet, Güncelle",
      updateCancel: "Vazgeç",
      updateDownloading: "İndiriliyor… Uygulama otomatik yeniden başlatılacak.",
      updateFailed: "Güncelleme indirilemedi. İnternet bağlantınızı kontrol edip tekrar deneyin.",
      sleepTimer: "Uyku zamanlayıcısı",
      sleepTimerSub: "Süre dolunca müziği duraklatır",
      sleepOff: "Kapalı",
      sleepMin: "{n} dakika",
      sleepEnd: "Şarkı bitince",
      sleepLeft: "Kalan süre: {t}",
      sleepEndActive: "Bu şarkı bitince duracak",
      hkNeedMod: "Ctrl, Alt, Shift veya Win ile birlikte basın",
      ambient: "Dinamik albüm kapağı rengi",
      ambientSub: "Arka plan ve mini oynatıcı kapak rengine uyar",
      autoConfirm: "\"Hâlâ dinliyor musunuz?\" otomatik geç",
      autoConfirmSub: "Uzun listelerde duraklatma uyarısını kapatır",
      startWin: "Windows açılışında başlat",
      startWinSub: "Bilgisayar açıldığında otomatik başlar",
      compressor: "Ses dengeleyici",
      compressorSub: "Çok yüksek ve kısık şarkıları dengeler",
      checkUpd: "Güncelleme Kontrol Et",
      updChecking: "Kontrol ediliyor…",
      updLatest: "Güncelsiniz ✓",
      updErr: "Kontrol edilemedi",
      proFeature: "PRO Özellik 🔒",
      audioBtnTitle: "Ses Çıkış Cihazı",
      audioPopTitle: "Ses Çıkışı",
      closeLabel: "Kapat",
      discordRpc: "Discord Rich Presence",
      discordRpcSub: "Dinlediğin şarkıyı Discord profilinde göster",
      friendsBtnTitle: "Arkadaşlar (Canlı Dinleme)",
      frTitle: "Arkadaşlar",
      frNickLabel: "Benzersiz Kullanıcı Adın (@nick)",
      frNickSave: "Kaydet",
      frAddLabel: "Arkadaş Ekle (@nick)",
      frAddBtn: "İstek Gönder",
      frShare: "Dinlediğimi arkadaşlarla paylaş",
      frPending: "Bekleyen İstekler",
      frList: "Şimdi Dinleyenler",
      frAccept: "Kabul",
      frDecline: "Red",
      frSent: "Davet gönderildi",
      frCancel: "İptal",
      frRemove: "Arkadaşlıktan çıkar",
      frRemoveSure: "Sil?",
      frWaitingForYou: "bekleyen davet",
      frNotifyRequest: "sana arkadaşlık isteği gönderdi",
      frNotifyListen: "seni ortak dinlemeye davet ediyor",
      frWaiting: "Onay bekleniyor…",
      frNeedServer: "Bir @nick belirleyin. Pro lisansınıza bağlanır; format atsanız bile lisansı girince geri gelir.",
      frNickTaken: "alınmış, başka bir nick deneyin.",
      frAddFailed: "bulunamadı ya da zaten ekli.",
      frPlayTrack: "Bu şarkıyı aç",
      frNickRules: "3-24 karakter: a-z, 0-9 ve _ (Türkçe harf olmaz).",
      frNickNoLicense: "Pro lisansı bu cihazda doğrulanamadı.",
      frEmpty: "Henüz ekli arkadaş yok.",
      frOffline: "Çevrimdışı",
      frPaused: "Duraklatıldı",
    },
    en: {
      gearTitle: "Wavella Settings (Ctrl + ,)",
      settingsTitleSub: "Settings",
      langLabel: "Language / Dil",
      minTray: "Minimize to system tray",
      minTraySub: "Minimizing sends the app to the notification area",
      closeTray: "Keep playing in background on close",
      closeTraySub: "Clicking X hides to tray instead of quitting",
      notify: "Show 3s track-change notification",
      notifySub: "Brief preview appears in the bottom-right corner",
      eq: "Live equalizer",
      eqSub: "Shown next to the track title in the player bar",
      accentTitle: "Accent Theme",
      accentWave: "Wave",
      accentGreen: "Green",
      accentOrange: "Orange",
      hkTitle: "Global Hotkeys",
      hkSub: "Click → Press Key → Save",
      hkPlayPause: "Play / Pause",
      hkNext: "Next Track",
      hkPrev: "Previous Track",
      hkMute: "Mute",
      hkMini: "Toggle Mini-Player",
      hkVolUp: "Volume Up",
      hkVolDown: "Volume Down",
      hkUnbound: "Unbound",
      hkPressKey: "Press a key…",
      hkSave: "Save Hotkeys",
      hkReset: "Reset",
      hkSaved: "Saved ✓ (Works in tray too)",
      hkResetDone: "Reset to defaults ✓",
      updateBadge: "Update available",
      updateTitle: "Update Available",
      updateConfirm: "A new version ({v}) is available. Are you sure you want to update now?",
      updateYes: "Yes, Update",
      updateCancel: "Cancel",
      updateDownloading: "Downloading… The app will restart automatically.",
      updateFailed: "The update could not be downloaded. Check your connection and try again.",
      sleepTimer: "Sleep timer",
      sleepTimerSub: "Pauses the music when time is up",
      sleepOff: "Off",
      sleepMin: "{n} minutes",
      sleepEnd: "End of track",
      sleepLeft: "Time left: {t}",
      sleepEndActive: "Stops when this track ends",
      hkNeedMod: "Combine it with Ctrl, Alt, Shift or Win",
      ambient: "Dynamic album-art ambient color",
      ambientSub: "Subtly tints background & mini-player to match artwork",
      autoConfirm: "Auto-dismiss \"Still listening?\" prompt",
      autoConfirmSub: "Prevents playback from pausing during long sessions",
      startWin: "Start with Windows",
      startWinSub: "Launch automatically on system sign-in",
      compressor: "Audio compressor",
      compressorSub: "Smooths out loud peaks and quiet tracks",
      checkUpd: "Check for Updates",
      updChecking: "Checking…",
      updLatest: "Up to date ✓",
      updErr: "Check failed",
      proFeature: "PRO Feature 🔒",
      audioBtnTitle: "Audio Output Device",
      audioPopTitle: "Audio Output",
      closeLabel: "Close",
      discordRpc: "Discord Rich Presence",
      discordRpcSub: "Show your current track on your Discord profile",
      friendsBtnTitle: "Friends (Live Activity)",
      frTitle: "Friends",
      frNickLabel: "Your Unique Handle (@nick)",
      frNickSave: "Save",
      frAddLabel: "Add Friend (@nick)",
      frAddBtn: "Send Request",
      frShare: "Share what I'm listening to",
      frPending: "Pending Requests",
      frList: "Listening Now",
      frAccept: "Accept",
      frDecline: "Decline",
      frSent: "Invite sent",
      frCancel: "Cancel",
      frRemove: "Remove friend",
      frRemoveSure: "Remove?",
      frWaitingForYou: "waiting for you",
      frNotifyRequest: "sent you a friend request",
      frNotifyListen: "invited you to listen together",
      frWaiting: "Waiting for approval…",
      frNeedServer: "Choose a @nick. It is linked to your Pro license and comes back when you enter the license on a new PC.",
      frNickTaken: "is taken, please try another one.",
      frAddFailed: "was not found or is already added.",
      frPlayTrack: "Play this track",
      frNickRules: "3-24 characters: a-z, 0-9 and _",
      frNickNoLicense: "The Pro license could not be verified on this device.",
      frEmpty: "No friends added yet.",
      frOffline: "Offline",
      frPaused: "Paused",
    },
  };

  function getT(lang) {
    return I18N[lang === "en" ? "en" : "tr"];
  }

  const defaultSettings = {
    minimize_to_tray: true,
    close_to_tray: true,
    eq_enabled: true,
    track_notify: true,
    ambient_mode: true,
    auto_confirm: false,
    start_with_windows: false,
    audio_compressor: false,
    discord_rpc: false,
    share_activity: true,
    friend_nick: "",
    device_secret: "",
    supabase_url: "",
    supabase_anon_key: "",
    accent: "wave",
    lang: "tr",
    hotkeys: { ...defaultHotkeys },
  };

  function detectDefaultLang() {
    try {
      const fromWindows = "__DEFAULT_LANG__"; // filled in by the app
      if (fromWindows === "tr" || fromWindows === "en") return fromWindows;
      return String(navigator.language || "").toLowerCase().startsWith("tr") ? "tr" : "en";
    } catch (_) {
      return "en";
    }
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...defaultSettings,
          ...parsed,
          hotkeys: { ...defaultHotkeys, ...(parsed.hotkeys || {}) },
        };
      }
    } catch (_) {}
    return { ...defaultSettings, lang: detectDefaultLang(), hotkeys: { ...defaultHotkeys } };
  }

  function sendHotkeys(hk) {
    try {
      if (window.ipc && window.ipc.postMessage) {
        window.ipc.postMessage(
          JSON.stringify({
            type: "hotkeys",
            play_pause: hk.play_pause || "",
            next: hk.next || "",
            prev: hk.prev || "",
            mute: hk.mute || "",
            mini: hk.mini || "",
            vol_up: hk.vol_up || "",
            vol_down: hk.vol_down || "",
          })
        );
      }
    } catch (_) {}
  }

  function displayKeyCombo(combo, lang) {
    if (!combo) return getT(lang).hkUnbound;
    if (lang === "en") return combo;
    const trMap = {
      Space: "Boşluk",
      Right: "Sağ Ok",
      Left: "Sol Ok",
      Up: "Yukarı Ok",
      Down: "Aşağı Ok",
      Delete: "Sil",
      Backspace: "Geri Sil",
      Enter: "Giriş",
    };
    return combo
      .split("+")
      .map((part) => trMap[part] || part)
      .join("+");
  }

  function formatKeyEvent(e) {
    const ignored = ["Control", "Alt", "Shift", "Meta", "OS"];
    if (ignored.includes(e.key)) return null;
    const parts = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Win");

    let keyName = e.key;
    if (e.code === "Space" || keyName === " ") keyName = "Space";
    else if (keyName.startsWith("Arrow")) keyName = keyName.replace("Arrow", "");
    else if (/^[a-z0-9]$/i.test(keyName)) keyName = keyName.toUpperCase();
    // Ctrl+Alt equals AltGr on many layouts (Turkish Q: Ctrl+Alt+Q types "@"),
    // so fall back to the physical key when the character itself is unusable
    else if (/^(Key[A-Z]|Digit[0-9])$/.test(e.code)) keyName = e.code.slice(-1);
    parts.push(keyName);
    return parts.join("+");
  }

  function isUsableHotkey(combo) {
    return combo.includes("+") || /^(F([1-9]|1\d|2[0-4])|Media\w+)$/.test(combo);
  }

  function saveSettings(s) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    } catch (_) {}
    applySettings(s);
    sendSettings(s);
  }

  function applySettings(s) {
    document.documentElement.setAttribute("data-ytm-accent", s.accent || "wave");
    document.documentElement.setAttribute("data-ytm-eq", s.eq_enabled ? "on" : "off");
  }

  function sendSettings(s) {
    try {
      if (window.ipc && window.ipc.postMessage) {
        window.ipc.postMessage(
          JSON.stringify({
            type: "settings",
            minimize_to_tray: Boolean(s.minimize_to_tray),
            close_to_tray: Boolean(s.close_to_tray),
            track_notify: Boolean(s.track_notify),
            start_with_windows: Boolean(s.start_with_windows),
            discord_rpc: Boolean(s.discord_rpc),
            accent: s.accent || "wave",
            lang: s.lang === "en" ? "en" : "tr",
          })
        );
      }
    } catch (_) {}
  }

  function svgIcon(size, viewBox, paths) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("fill", "none");
    for (const attrs of paths) {
      const p = document.createElementNS(ns, attrs.tag || "path");
      for (const [k, v] of Object.entries(attrs)) {
        if (k !== "tag") p.setAttribute(k, v);
      }
      svg.appendChild(p);
    }
    return svg;
  }

  function injectStyle() {
    try {
      if (document.getElementById("ytm-wave-theme")) return;
      const style = document.createElement("style");
      style.id = "ytm-wave-theme";
      style.textContent = CSS_CONTENT;
      (document.head || document.documentElement).appendChild(style);
    } catch (_) {}
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "style") node.style.cssText = v;
        else node.setAttribute(k, v);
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

  function makeToggleRow(id, labelText, subText) {
    const input = el("input", { type: "checkbox", id });
    const sw = el("label", { class: "ytm-switch" }, [
      input,
      el("span", { class: "ytm-slider" }),
    ]);
    const row = el("div", { class: "ytm-setting-row" }, [
      el("div", { class: "ytm-setting-label" }, [
        el("span", { text: labelText }),
        el("span", { class: "ytm-setting-sub", text: subText }),
      ]),
      sw,
    ]);
    return { row, input };
  }

  function injectSettingsUI() {
    try {
      if (!document.body || document.getElementById("ytm-settings-overlay")) return;

      const initialLang = loadSettings().lang || "tr";
      const t0 = getT(initialLang);

      let btn = document.getElementById("ytm-settings-btn");
      const navRight = document.querySelector("ytmusic-nav-bar .right-content");
      if (!btn) {
        btn = el("button", {
          id: "ytm-settings-btn",
          title: t0.gearTitle,
          "aria-label": t0.gearTitle,
        }, [
          svgIcon(18, "0 0 24 24", [
            {
              tag: "circle",
              cx: "12",
              cy: "12",
              r: "3",
              stroke: "currentColor",
              "stroke-width": "2",
            },
            {
              d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
              stroke: "currentColor",
              "stroke-width": "1.8",
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
            },
          ]),
        ]);
      }
      if (navRight && btn.parentElement !== navRight) {
        btn.classList.remove("ytm-floating-fallback");
        navRight.insertBefore(btn, navRight.firstChild);
      } else if (!btn.parentElement) {
        btn.classList.add("ytm-floating-fallback");
        document.body.appendChild(btn);
      }

      const closeBtn = el("button", {
        class: "ytm-modal-close",
        id: "ytm-modal-close",
        title: t0.closeLabel,
        "aria-label": t0.closeLabel,
      }, [
        svgIcon(13, "0 0 24 24", [
          {
            d: "M18 6L6 18M6 6l12 12",
            stroke: "currentColor",
            "stroke-width": "2.5",
            "stroke-linecap": "round",
          },
        ]),
      ]);

      const minTrayObj = makeToggleRow("ytm-opt-min-tray", t0.minTray, t0.minTraySub);
      const closeTrayObj = makeToggleRow("ytm-opt-close-tray", t0.closeTray, t0.closeTraySub);
      const notifyObj = makeToggleRow("ytm-opt-notify", t0.notify, t0.notifySub);
      const eqObj = makeToggleRow("ytm-opt-eq", t0.eq, t0.eqSub);
      const ambientObj = makeToggleRow("ytm-opt-ambient", t0.ambient, t0.ambientSub);
      const autoConfirmObj = makeToggleRow("ytm-opt-autoconfirm", t0.autoConfirm, t0.autoConfirmSub);
      const startWinObj = makeToggleRow("ytm-opt-startwin", t0.startWin, t0.startWinSub);
      const compObj = makeToggleRow("ytm-opt-comp", t0.compressor, t0.compressorSub);
      const discordObj = makeToggleRow("ytm-opt-discord", t0.discordRpc, t0.discordRpcSub);

      const sleepSelect = el("select", { class: "ytm-select", id: "ytm-opt-sleep" });
      const sleepTitle = el("span", { text: t0.sleepTimer });
      const sleepSub = el("span", { class: "ytm-setting-sub", text: t0.sleepTimerSub });
      const sleepRow = el("div", { class: "ytm-setting-row" }, [
        el("div", { class: "ytm-setting-label" }, [sleepTitle, sleepSub]),
        sleepSelect,
      ]);
      const renderSleep = (rebuild) => {
        const t = getT(loadSettings().lang);
        if (rebuild) {
          sleepTitle.textContent = t.sleepTimer;
          sleepSelect.textContent = "";
          sleepSelect.appendChild(el("option", { value: "off", text: t.sleepOff }));
          for (const n of [15, 30, 45, 60, 90, 120]) {
            sleepSelect.appendChild(el("option", { value: String(n), text: t.sleepMin.replace("{n}", n) }));
          }
          sleepSelect.appendChild(el("option", { value: "end", text: t.sleepEnd }));
        }
        const st = getSleep();
        sleepSelect.value = st ? st.mode : "off";
        if (!st) sleepSub.textContent = t.sleepTimerSub;
        else if (st.mode === "end") sleepSub.textContent = t.sleepEndActive;
        else {
          const left = Math.max(0, Math.ceil((st.at - Date.now()) / 1000));
          const text = Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
          sleepSub.textContent = t.sleepLeft.replace("{t}", text);
        }
      };
      onSleepChange = () => {
        if (overlay.classList.contains("open")) renderSleep(false);
      };
      sleepSelect.addEventListener("change", () => {
        setSleep(sleepSelect.value);
        renderSleep(false);
      });

      const verLabel = el("span", { text: "Wavella v__APP_VERSION__" });
      const checkUpdBtn = el("button", { class: "ytm-check-upd-btn", text: t0.checkUpd });
      checkUpdBtn.addEventListener("click", () => {
        const t = getT(loadSettings().lang);
        checkUpdBtn.textContent = t.updChecking;
        if (window.ipc && window.ipc.postMessage) {
          window.ipc.postMessage(JSON.stringify({ type: "check_update" }));
        }
      });
      let checkUpdTimer = null;
      window.__ytmUpdateCheckStatus = (status, ver) => {
        const s = loadSettings();
        const t = getT(s.lang);
        if (status === "latest") checkUpdBtn.textContent = t.updLatest;
        else if (status === "available") checkUpdBtn.textContent = t.updateBadge + (ver ? " (" + ver + ")" : "");
        else if (status === "pro_required") checkUpdBtn.textContent = t.proFeature;
        else checkUpdBtn.textContent = t.updErr;
        if (checkUpdTimer) clearTimeout(checkUpdTimer);
        checkUpdTimer = setTimeout(() => {
          checkUpdTimer = null;
          checkUpdBtn.textContent = getT(loadSettings().lang).checkUpd;
        }, 3500);
      };

      const langTrBtn = el("button", { class: "ytm-accent-btn", "data-lang": "tr", text: "Türkçe" });
      const langEnBtn = el("button", { class: "ytm-accent-btn", "data-lang": "en", text: "English" });
      const langBtns = [langTrBtn, langEnBtn];

      const accentWave = el("button", { class: "ytm-accent-btn", "data-accent": "wave", text: t0.accentWave });
      const accentGreen = el("button", { class: "ytm-accent-btn", "data-accent": "green", text: t0.accentGreen });
      const accentOrange = el("button", { class: "ytm-accent-btn", "data-accent": "orange", text: t0.accentOrange });
      const accentBtns = [accentWave, accentGreen, accentOrange];

      const hkDefs = [
        { key: "play_pause", labelKey: "hkPlayPause" },
        { key: "next", labelKey: "hkNext" },
        { key: "prev", labelKey: "hkPrev" },
        { key: "mute", labelKey: "hkMute" },
        { key: "mini", labelKey: "hkMini" },
        { key: "vol_up", labelKey: "hkVolUp" },
        { key: "vol_down", labelKey: "hkVolDown" },
      ];
      const hkButtons = {};
      const hkLabelNodes = {};
      let draftHotkeys = { ...loadSettings().hotkeys };
      let recordingKey = null;

      const hkRows = hkDefs.map((d) => {
        const b = el("button", {
          class: "ytm-hk-btn",
          text: displayKeyCombo(draftHotkeys[d.key], initialLang),
        });
        b.addEventListener("click", () => {
          const lang = loadSettings().lang;
          const t = getT(lang);
          if (recordingKey && hkButtons[recordingKey]) {
            hkButtons[recordingKey].classList.remove("recording");
            hkButtons[recordingKey].textContent = displayKeyCombo(draftHotkeys[recordingKey], lang);
          }
          recordingKey = d.key;
          b.classList.add("recording");
          b.textContent = t.hkPressKey;
        });
        hkButtons[d.key] = b;
        const lbl = el("span", { text: t0[d.labelKey] });
        hkLabelNodes[d.key] = lbl;
        return el("div", { class: "ytm-hk-row" }, [lbl, b]);
      });

      const savedMsg = el("div", { class: "ytm-hk-saved" });
      let hkMsgTimer = null;
      const clearHkMsgLater = (ms) => {
        if (hkMsgTimer) clearTimeout(hkMsgTimer);
        hkMsgTimer = setTimeout(() => {
          hkMsgTimer = null;
          savedMsg.textContent = "";
        }, ms);
      };
      window.__ytmHotkeyError = (msg) => {
        if (hkMsgTimer) {
          clearTimeout(hkMsgTimer);
          hkMsgTimer = null;
        }
        savedMsg.style.color = "#ff6b6b";
        savedMsg.textContent = msg;
      };
      const saveHkBtn = el("button", { class: "ytm-hk-save", text: t0.hkSave });
      const resetHkBtn = el("button", { class: "ytm-hk-reset", text: t0.hkReset });

      saveHkBtn.addEventListener("click", () => {
        const cur = loadSettings();
        cur.hotkeys = { ...draftHotkeys };
        saveSettings(cur);
        sendHotkeys(cur.hotkeys);
        savedMsg.style.color = "";
        const t = getT(cur.lang);
        savedMsg.textContent = t.hkSaved;
        clearHkMsgLater(2500);
      });

      resetHkBtn.addEventListener("click", () => {
        const cur = loadSettings();
        const t = getT(cur.lang);
        draftHotkeys = { ...defaultHotkeys };
        hkDefs.forEach((d) => {
          hkButtons[d.key].classList.remove("recording");
          hkButtons[d.key].textContent = displayKeyCombo(draftHotkeys[d.key], cur.lang);
        });
        recordingKey = null;
        cur.hotkeys = { ...draftHotkeys };
        saveSettings(cur);
        sendHotkeys(cur.hotkeys);
        savedMsg.style.color = "";
        savedMsg.textContent = t.hkResetDone;
        clearHkMsgLater(2000);
      });

      const hkTitleNode = el("div", { class: "ytm-hk-title", text: t0.hkTitle });
      const hkSubNode = el("div", { class: "ytm-hk-sub", text: t0.hkSub });
      const hkSection = el("div", { class: "ytm-hk-section" }, [
        el("div", { class: "ytm-hk-header" }, [hkTitleNode, hkSubNode]),
        ...hkRows,
        el("div", { class: "ytm-hk-actions" }, [saveHkBtn, resetHkBtn]),
        savedMsg,
      ]);

      window.addEventListener("keydown", (e) => {
        if (!recordingKey) {
          if (e.key === "Escape") {
            const tag = (e.target && e.target.tagName) || "";
            const isTyping =
              tag === "INPUT" ||
              tag === "TEXTAREA" ||
              (e.target && e.target.isContentEditable);
            if (overlay.classList.contains("open")) {
              closeModal();
            } else if (!isTyping) {
              const ap = document.getElementById("ytm-audio-popover");
              const fp = document.getElementById("ytm-friends-panel");
              if (ap && ap.classList.contains("open") && window.__ytmCloseAudioPop) {
                window.__ytmCloseAudioPop();
              } else if (fp && fp.classList.contains("open")) {
                fp.classList.remove("open");
              }
            }
          }
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const lang = loadSettings().lang;
        if (e.key === "Escape") {
          hkButtons[recordingKey].classList.remove("recording");
          hkButtons[recordingKey].textContent = displayKeyCombo(draftHotkeys[recordingKey], lang);
          recordingKey = null;
          return;
        }
        const combo = formatKeyEvent(e);
        if (!combo) return;
        if (!isUsableHotkey(combo)) {
          hkButtons[recordingKey].textContent = getT(lang).hkNeedMod;
          return;
        }
        draftHotkeys[recordingKey] = combo;
        hkButtons[recordingKey].classList.remove("recording");
        hkButtons[recordingKey].textContent = displayKeyCombo(combo, lang);
        recordingKey = null;
      }, true);

      const modalTitleBrand = el("span", { class: "ytm-title-brand", text: "Wavella" });
      const modalTitleAccent = el("span", { class: "ytm-title-bar" });
      const modalTitleSub = el("span", { class: "ytm-title-sub", text: t0.settingsTitleSub });
      const langTitleNode = el("div", { style: "font-size: 13px; font-weight: 600;", text: t0.langLabel });
      const accentTitleNode = el("div", { style: "font-size: 13px; font-weight: 600;", text: t0.accentTitle });

      const leftCol = el("div", { class: "ytm-col" }, [
        el("div", { style: "padding-bottom: 8px; border-bottom: 1px solid rgba(255,255,255,0.06);" }, [
          langTitleNode,
          el("div", { class: "ytm-accent-group" }, langBtns),
        ]),
        minTrayObj.row,
        closeTrayObj.row,
        notifyObj.row,
        eqObj.row,
        ambientObj.row,
        autoConfirmObj.row,
        compObj.row,
        startWinObj.row,
        discordObj.row,
        sleepRow,
      ]);

      const proTitle = el("span", { text: "Wavella Pro" });
      const proBadge = el("span", { class: "ytm-pro-badge", text: "PRO" });
      const proStatusPill = el("span", { class: "ytm-pro-status-pill", text: "" });
      const proDesc = el("div", { class: "ytm-pro-desc", text: "" });
      const proKeyInput = el("input", { class: "ytm-input", placeholder: "YTW-XXXX-XXXX-XXXX" });
      const proActBtn = el("button", { class: "ytm-fr-btn", type: "button", text: "" });
      const proFormRow = el("div", { class: "ytm-pro-row" }, [proKeyInput, proActBtn]);
      const proBuyBtn = el("button", { class: "ytm-pro-buy-btn", type: "button", text: "" });
      const proTrialBtn = el("button", { class: "ytm-pro-trial-btn", type: "button", text: "" });
      const proMsg = el("div", { class: "ytm-pro-msg", text: "" });
      const proMasked = el("span", { class: "ytm-pro-masked", text: "" });
      const proRmBtn = el("button", { class: "ytm-pro-rm-btn", type: "button", text: "" });
      const proActiveRow = el("div", { class: "ytm-pro-active-row" }, [proMasked, proRmBtn]);
      const proCard = el("div", { class: "ytm-pro-card" }, [
        el("div", { class: "ytm-pro-head" }, [
          el("span", { class: "ytm-pro-title" }, [proTitle, proBadge]),
          proStatusPill,
        ]),
        proDesc,
        proTrialBtn,
        proFormRow,
        proBuyBtn,
        proActiveRow,
        proMsg,
      ]);

      const rightCol = el("div", { class: "ytm-col ytm-col-right" }, [
        el("div", {}, [
          accentTitleNode,
          el("div", { class: "ytm-accent-group" }, accentBtns),
        ]),
        hkSection,
        proCard,
        el("div", { class: "ytm-version-bar" }, [verLabel, checkUpdBtn]),
        el("div", { class: "ytm-credit" }, [
          "Designed & Coded by ",
          el("strong", { text: "NorthyWonder" }),
        ]),
      ]);

      const modal = el("div", { id: "ytm-settings-modal" }, [
        el("div", { class: "ytm-modal-header", style: "margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid rgba(255,255,255,0.07);" }, [
          el("div", { class: "ytm-modal-title" }, [modalTitleAccent, modalTitleBrand, modalTitleSub]),
          closeBtn,
        ]),
        el("div", { class: "ytm-modal-grid" }, [leftCol, rightCol]),
      ]);

      const overlay = el("div", { id: "ytm-settings-overlay" }, [modal]);
      document.body.appendChild(overlay);

      const closeModal = () => overlay.classList.remove("open");
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeModal();
      });
      closeBtn.addEventListener("click", closeModal);

      const applyModalLanguage = (lang) => {
        const t = getT(lang);
        btn.title = t.gearTitle;
        btn.setAttribute("aria-label", t.gearTitle);
        closeBtn.title = t.closeLabel;
        closeBtn.setAttribute("aria-label", t.closeLabel);
        modalTitleSub.textContent = t.settingsTitleSub;
        langTitleNode.textContent = t.langLabel;
        accentTitleNode.textContent = t.accentTitle;
        accentWave.textContent = t.accentWave;
        accentGreen.textContent = t.accentGreen;
        accentOrange.textContent = t.accentOrange;
        minTrayObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.minTray;
        minTrayObj.row.querySelector(".ytm-setting-sub").textContent = t.minTraySub;
        closeTrayObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.closeTray;
        closeTrayObj.row.querySelector(".ytm-setting-sub").textContent = t.closeTraySub;
        notifyObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.notify;
        notifyObj.row.querySelector(".ytm-setting-sub").textContent = t.notifySub;
        eqObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.eq;
        eqObj.row.querySelector(".ytm-setting-sub").textContent = t.eqSub;
        ambientObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.ambient;
        ambientObj.row.querySelector(".ytm-setting-sub").textContent = t.ambientSub;
        autoConfirmObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.autoConfirm;
        autoConfirmObj.row.querySelector(".ytm-setting-sub").textContent = t.autoConfirmSub;
        compObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.compressor;
        compObj.row.querySelector(".ytm-setting-sub").textContent = t.compressorSub;
        startWinObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.startWin;
        startWinObj.row.querySelector(".ytm-setting-sub").textContent = t.startWinSub;
        discordObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.discordRpc;
        discordObj.row.querySelector(".ytm-setting-sub").textContent = t.discordRpcSub;
        checkUpdBtn.textContent = t.checkUpd;
        // The Pro card and the Friends panel are built further down and hook in here
        for (const fn of langListeners) fn();
        renderSleep(true);
        hkTitleNode.textContent = t.hkTitle;
        hkSubNode.textContent = t.hkSub;
        saveHkBtn.textContent = t.hkSave;
        resetHkBtn.textContent = t.hkReset;
        hkDefs.forEach((d) => {
          hkLabelNodes[d.key].textContent = t[d.labelKey];
          if (recordingKey !== d.key) {
            hkButtons[d.key].textContent = displayKeyCombo(draftHotkeys[d.key], lang);
          }
        });
      };

      const langListeners = [];
      let shownLang = loadSettings().lang;
      const syncModalControls = () => {
        const s = loadSettings();
        minTrayObj.input.checked = Boolean(s.minimize_to_tray);
        closeTrayObj.input.checked = Boolean(s.close_to_tray);
        notifyObj.input.checked = Boolean(s.track_notify);
        eqObj.input.checked = Boolean(s.eq_enabled);
        ambientObj.input.checked = Boolean(s.ambient_mode);
        autoConfirmObj.input.checked = Boolean(s.auto_confirm);
        compObj.input.checked = Boolean(s.audio_compressor);
        startWinObj.input.checked = Boolean(s.start_with_windows);
        discordObj.input.checked = Boolean(s.discord_rpc);
        langBtns.forEach((b) =>
          b.classList.toggle("active", b.getAttribute("data-lang") === (s.lang || "tr"))
        );
        accentBtns.forEach((b) =>
          b.classList.toggle("active", b.getAttribute("data-accent") === s.accent)
        );
        draftHotkeys = { ...s.hotkeys };
        recordingKey = null;
        hkDefs.forEach((d) => hkButtons[d.key].classList.remove("recording"));
        applyModalLanguage(s.lang || "tr");
      };

      langBtns.forEach((b) => {
        b.addEventListener("click", () => {
          const cur = loadSettings();
          cur.lang = b.getAttribute("data-lang") || "tr";
          saveSettings(cur);
          syncModalControls();
        });
      });

      const commit = () => {
        const cur = loadSettings();
        cur.minimize_to_tray = minTrayObj.input.checked;
        cur.close_to_tray = closeTrayObj.input.checked;
        cur.track_notify = notifyObj.input.checked;
        cur.eq_enabled = eqObj.input.checked;
        cur.ambient_mode = ambientObj.input.checked;
        cur.auto_confirm = autoConfirmObj.input.checked;
        cur.audio_compressor = compObj.input.checked;
        cur.start_with_windows = startWinObj.input.checked;
        cur.discord_rpc = discordObj.input.checked;
        saveSettings(cur);
        applyAmbientColor(lastAmbientUrl, cur.ambient_mode);
        applyCompressor(cur.audio_compressor);
        syncModalControls();
      };

      minTrayObj.input.addEventListener("change", commit);
      closeTrayObj.input.addEventListener("change", commit);
      notifyObj.input.addEventListener("change", commit);
      eqObj.input.addEventListener("change", commit);
      ambientObj.input.addEventListener("change", commit);
      autoConfirmObj.input.addEventListener("change", commit);
      compObj.input.addEventListener("change", commit);
      startWinObj.input.addEventListener("change", commit);
      discordObj.input.addEventListener("change", commit);

      accentBtns.forEach((b) => {
        b.addEventListener("click", () => {
          const cur = loadSettings();
          cur.accent = b.getAttribute("data-accent") || "wave";
          saveSettings(cur);
          syncModalControls();
        });
      });

      window.__ytmOpenSettings = () => {
        syncModalControls();
        overlay.classList.add("open");
      };

      btn.addEventListener("click", () => window.__ytmOpenSettings());

      // In-app Update Badge (shown to the left of Settings gear when a newer release exists)
      let pendingVersion = "";
      function ensureUpdateUI() {
        if (!pendingVersion) return;
        const t = getT(loadSettings().lang);
        let ubtn = document.getElementById("ytm-update-btn");
        if (!ubtn) {
          ubtn = el("button", { id: "ytm-update-btn", text: t.updateBadge });
          ubtn.addEventListener("click", () => {
            const ov = document.getElementById("ytm-update-overlay");
            if (ov) {
              const tt = getT(loadSettings().lang);
              ov.querySelector(".ytm-modal-title").textContent = tt.updateTitle;
              ov.querySelector(".ytm-update-msg").textContent = tt.updateConfirm.replace("{v}", pendingVersion);
              ov.querySelector("#ytm-upd-yes").textContent = tt.updateYes;
              ov.querySelector("#ytm-upd-yes").disabled = false;
              ov.querySelector("#ytm-upd-cancel").disabled = false;
              ov.querySelector("#ytm-upd-cancel").textContent = tt.updateCancel;
              ov.classList.add("open");
            }
          });
        } else {
          ubtn.textContent = t.updateBadge;
        }
        const nr = document.querySelector("ytmusic-nav-bar .right-content");
        const gb = document.getElementById("ytm-settings-btn");
        if (nr && gb && gb.parentElement === nr && ubtn.parentElement !== nr) {
          nr.insertBefore(ubtn, gb);
        }

        if (!document.getElementById("ytm-update-overlay")) {
          const yesBtn = el("button", { id: "ytm-upd-yes", class: "ytm-hk-save", text: t.updateYes });
          const cancelBtn = el("button", { id: "ytm-upd-cancel", class: "ytm-hk-reset", text: t.updateCancel });
          const msgEl = el("div", { class: "ytm-update-msg", text: t.updateConfirm.replace("{v}", pendingVersion) });
          const uOverlay = el("div", { id: "ytm-update-overlay" }, [
            el("div", { id: "ytm-update-modal" }, [
              el("div", { class: "ytm-modal-title", text: t.updateTitle }),
              msgEl,
              el("div", { class: "ytm-update-actions" }, [yesBtn, cancelBtn]),
            ]),
          ]);
          uOverlay.addEventListener("click", (e) => {
            if (e.target === uOverlay) uOverlay.classList.remove("open");
          });
          cancelBtn.addEventListener("click", () => uOverlay.classList.remove("open"));
          yesBtn.addEventListener("click", () => {
            const tt = getT(loadSettings().lang);
            msgEl.textContent = tt.updateDownloading;
            yesBtn.disabled = true;
            cancelBtn.disabled = true;
            if (window.ipc && window.ipc.postMessage) {
              window.ipc.postMessage(JSON.stringify({ type: "do_update" }));
            }
          });
          document.body.appendChild(uOverlay);
        }
      }

      window.__ytmShowUpdate = (version) => {
        pendingVersion = version || "";
        ensureUpdateUI();
      };
      window.__ytmHideUpdateBadge = () => {
        const b = document.getElementById("ytm-update-btn");
        if (b) b.remove();
      };
      window.__ytmUpdateFailed = () => {
        const ov = document.getElementById("ytm-update-overlay");
        if (!ov) return;
        ov.querySelector(".ytm-update-msg").textContent = getT(loadSettings().lang).updateFailed;
        ov.querySelector("#ytm-upd-yes").disabled = false;
        ov.querySelector("#ytm-upd-cancel").disabled = false;
      };
      window.__ytmRefreshUpdateUI = ensureUpdateUI;

      // Built-in Wavella Friends Cloud (Supabase Publishable Key — zero user setup!)
      const BUILTIN_SB_URL = "https://aasdrawgxgextamfmrka.supabase.co";
      const BUILTIN_SB_KEY = "sb_publishable_VrYpK_og_2THszjvovxGiA_PNvt9h1o";

      // --- Wavella Pro License Manager (Authoritative server-verified via Rust host) ---
      let proActiveMem = false;
      let proKeyMem = "";
      let proTrialEnds = 0; // Unix seconds: 0 = no trial on this PC, in the past = used up
      let activeProMsgEl = null;

      function getProKey() {
        return proKeyMem;
      }
      function isProActive() {
        return proActiveMem && !!proKeyMem;
      }
      function isTrialActive() {
        return isProActive() && proTrialEnds > 0;
      }
      function canStartTrial() {
        return !isProActive() && (!proTrialEnds || proTrialEnds * 1000 > Date.now());
      }
      function trialDaysLeft() {
        return Math.min(30, Math.max(1, Math.ceil((proTrialEnds * 1000 - Date.now()) / 86400000)));
      }
      function startProTrial(msgEl) {
        activeProMsgEl = msgEl;
        msgEl.className = "ytm-pro-msg";
        msgEl.textContent = proText(loadSettings().lang).trialStarting;
        if (window.ipc && window.ipc.postMessage) {
          window.ipc.postMessage(JSON.stringify({ type: "pro_trial" }));
        }
      }
      function maskProKey(k) {
        if (!k || k.length < 4) return "YTW-••••-••••-••••";
        return "YTW-••••-••••-" + k.slice(-4);
      }

      const proListeners = [];
      function emitProChange() {
        for (const fn of proListeners) {
          try { fn(); } catch (_) {}
        }
      }

      function proText(lang) {
        return lang === "en"
          ? {
              free: "Free",
              active: "PRO Active ✓",
              freeNote: "Free: join a friend's Listen Together room with a code — no Pro, trial or account needed.",
              desc: "One-time $2 — Unlocks Friends, Listen Together hosting, Bluetooth Battery & One-Click Auto-Update.",
              trialBtn: "Try Pro free for 30 days",
              trialNote: "The trial needs no card and no account, and it ends by itself.",
              trialPill: (d) => "Trial: " + d + (d === 1 ? " day left" : " days left"),
              trialOver: "Trial ended",
              trialStarting: "Starting your trial…",
              trialStarted: "Your 30-day Pro trial is on ✓",
              trialEnded: "Your free trial has ended. A one-time license turns Pro back on and keeps your @nick and friends.",
              trialUsed: "The free trial was already used on this PC.",
              trialUnavailable: "The trial could not be started right now. Please try again later.",
              activate: "Activate",
              remove: "Remove",
              errEmpty: "Please enter a license key.",
              errNotFound: "Invalid license key.",
              errRevoked: "This license key has been revoked.",
              errMax: "This key is in use on another device. It can move to a new device once every 30 days.",
              errNet: "Connection error. Please try again.",
              ok: "Pro unlocked ✓",
              buyBtn: "Get Pro License Key (Shopier) ↗",
            }
          : {
              free: "Ücretsiz",
              active: "PRO Aktif ✓",
              freeNote: "Ücretsiz: arkadaşının Ortak Dinle odasına kodla katıl — Pro, deneme veya hesap gerekmez.",
              desc: "Tek seferlik $2 — Arkadaşlar, Ortak Dinle oda kurma, Bluetooth Şarj ve Otomatik Güncellemeyi açar.",
              trialBtn: "Pro'yu 30 gün ücretsiz dene",
              trialNote: "Deneme için kart ve hesap gerekmez, süresi dolunca kendiliğinden biter.",
              trialPill: (d) => "Deneme: " + d + " gün kaldı",
              trialOver: "Deneme bitti",
              trialStarting: "Denemeniz başlatılıyor…",
              trialStarted: "30 günlük Pro denemeniz başladı ✓",
              trialEnded: "Ücretsiz denemeniz bitti. Tek seferlik lisansla Pro geri açılır, @nick ve arkadaşlarınız korunur.",
              trialUsed: "Ücretsiz deneme bu bilgisayarda daha önce kullanılmış.",
              trialUnavailable: "Deneme şu an başlatılamadı. Lütfen daha sonra tekrar deneyin.",
              activate: "Aktif Et",
              remove: "Kaldır",
              errEmpty: "Lütfen bir lisans anahtarı girin.",
              errNotFound: "Geçersiz lisans anahtarı.",
              errRevoked: "Bu lisans anahtarı iptal edilmiş.",
              errMax: "Bu anahtar başka bir cihazda kullanılıyor. Yeni cihaza 30 günde bir taşınabilir.",
              errNet: "Bağlantı hatası. Tekrar deneyin.",
              ok: "Pro aktif edildi ✓",
              buyBtn: "Pro Lisans Anahtarı Al (Shopier) ↗",
            };
      }

      function activateProKey(rawKey, msgEl) {
        const pt = proText(loadSettings().lang);
        const key = (rawKey || "").trim().toUpperCase();
        activeProMsgEl = msgEl || proMsg;
        if (!key) {
          if (activeProMsgEl) { activeProMsgEl.className = "ytm-pro-msg err"; activeProMsgEl.textContent = pt.errEmpty; }
          return;
        }
        if (activeProMsgEl) {
          activeProMsgEl.className = "ytm-pro-msg";
          activeProMsgEl.textContent = loadSettings().lang === "en" ? "Verifying…" : "Doğrulanıyor…";
        }
        if (window.ipc && window.ipc.postMessage) {
          window.ipc.postMessage(JSON.stringify({ type: "pro_activate", key }));
        }
      }

      function removeProKey() {
        proMsg.textContent = "";
        proMsg.className = "ytm-pro-msg";
        const flm = document.querySelector("#ytm-friends-panel .ytm-pro-msg");
        if (flm) { flm.textContent = ""; flm.className = "ytm-pro-msg"; }
        if (window.ipc && window.ipc.postMessage) {
          window.ipc.postMessage(JSON.stringify({ type: "pro_remove" }));
        }
      }

      window.__ytmProState = (active, key, status, trialEnds) => {
        proActiveMem = !!active;
        proTrialEnds = Number(trialEnds) || 0;
        proKeyMem = active ? (key || "") : "";
        const pt = proText(loadSettings().lang);
        if (status === "ok") {
          if (activeProMsgEl) { activeProMsgEl.className = "ytm-pro-msg ok"; activeProMsgEl.textContent = pt.ok; }
        } else if (status === "removed") {
          proMsg.textContent = "";
          proMsg.className = "ytm-pro-msg";
        } else if (status === "empty") {
          if (activeProMsgEl) { activeProMsgEl.className = "ytm-pro-msg err"; activeProMsgEl.textContent = pt.errEmpty; }
        } else if (status === "revoked") {
          if (activeProMsgEl) { activeProMsgEl.className = "ytm-pro-msg err"; activeProMsgEl.textContent = pt.errRevoked; }
        } else if (status === "max_activations_reached") {
          if (activeProMsgEl) { activeProMsgEl.className = "ytm-pro-msg err"; activeProMsgEl.textContent = pt.errMax; }
        } else if (status === "not_found") {
          if (activeProMsgEl) { activeProMsgEl.className = "ytm-pro-msg err"; activeProMsgEl.textContent = pt.errNotFound; }
        } else if (status === "net_error") {
          if (activeProMsgEl) { activeProMsgEl.className = "ytm-pro-msg err"; activeProMsgEl.textContent = pt.errNet; }
        } else if (status === "trial_started") {
          if (activeProMsgEl) { activeProMsgEl.className = "ytm-pro-msg ok"; activeProMsgEl.textContent = pt.trialStarted; }
        } else if (status === "trial_used" || status === "trial_unavailable") {
          if (activeProMsgEl) { activeProMsgEl.className = "ytm-pro-msg err"; activeProMsgEl.textContent = status === "trial_used" ? pt.trialUsed : pt.trialUnavailable; }
        } else if (status === "trial_ended" && active) {
          // An old trial key was typed in while the current license works
          if (activeProMsgEl) { activeProMsgEl.className = "ytm-pro-msg err"; activeProMsgEl.textContent = pt.trialOver; }
        } else if (status === "trial_ended") {
          document.querySelectorAll(".ytm-pro-msg").forEach((n) => { n.className = "ytm-pro-msg"; n.textContent = pt.trialEnded; });
        }
        emitProChange();
      };

      function openShopier() {
        if (window.ipc && window.ipc.postMessage) {
          window.ipc.postMessage(JSON.stringify({ type: "open_buy_url" }));
        }
      }

      function renderProSettingsCard() {
        const pt = proText(loadSettings().lang);
        const active = isProActive();
        const trial = isTrialActive();
        proDesc.textContent = canStartTrial() ? pt.desc + " " + pt.trialNote : pt.desc;
        proTrialBtn.textContent = pt.trialBtn;
        proTrialBtn.style.display = canStartTrial() ? "inline-flex" : "none";
        proActBtn.textContent = pt.activate;
        proRmBtn.textContent = pt.remove;
        proBuyBtn.textContent = pt.buyBtn;
        proStatusPill.textContent = trial
          ? pt.trialPill(trialDaysLeft())
          : active ? pt.active : canStartTrial() ? pt.free : pt.trialOver;
        proStatusPill.classList.toggle("active", active);
        // A trial can be turned into a license at any time
        proFormRow.style.display = active && !trial ? "none" : "flex";
        proBuyBtn.style.display = active && !trial ? "none" : "inline-flex";
        proActiveRow.style.display = active && !trial ? "flex" : "none";
        if (active) proMasked.textContent = maskProKey(getProKey());
      }
      proListeners.push(renderProSettingsCard);
      langListeners.push(() => {
        renderProSettingsCard();
        const lang = loadSettings().lang;
        if (lang === shownLang) return;
        // Old messages would stay in the previous language
        shownLang = lang;
        document.querySelectorAll(".ytm-pro-msg, #ytm-friends-panel .ytm-fr-status").forEach((n) => { n.textContent = ""; });
      });
      proActBtn.addEventListener("click", () => activateProKey(proKeyInput.value, proMsg));
      proBuyBtn.addEventListener("click", openShopier);
      proTrialBtn.addEventListener("click", () => startProTrial(proMsg));
      proRmBtn.addEventListener("click", removeProKey);
      renderProSettingsCard();

      // Friends / Live Activity Panel (Pro Feature — Unlocked via License Key)
      if (!document.getElementById("ytm-friends-panel")) {
        const fBtn = el("button", {
          id: "ytm-friends-btn",
          title: t0.friendsBtnTitle,
          "aria-label": t0.friendsBtnTitle,
        }, [
          svgIcon(18, "0 0 24 24", [
            { tag: "path", d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round" },
            { tag: "circle", cx: "9", cy: "7", r: "4", stroke: "currentColor", "stroke-width": "1.9" },
            { tag: "path", d: "M22 21v-2a4 4 0 0 0-3-3.87", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round" },
            { tag: "path", d: "M16 3.13a4 4 0 0 1 0 7.75", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round" },
          ]),
        ]);
        const nr = document.querySelector("ytmusic-nav-bar .right-content");
        const gb = document.getElementById("ytm-settings-btn");
        if (nr && gb && gb.parentElement === nr) nr.insertBefore(fBtn, gb);

        const fClose = el("button", {
          class: "ytm-modal-close",
          title: t0.closeLabel,
          "aria-label": t0.closeLabel,
        }, [
          svgIcon(12, "0 0 24 24", [
            { d: "M18 6L6 18M6 6l12 12", stroke: "currentColor", "stroke-width": "2.4", "stroke-linecap": "round" },
          ]),
        ]);
        const fTitle = el("span", { text: t0.frTitle });
        const nickLblNode = el("div", { class: "ytm-fr-label", text: t0.frNickLabel });
        const addLblNode = el("div", { class: "ytm-fr-label", text: t0.frAddLabel });
        const listLblNode = el("div", { class: "ytm-fr-label", text: t0.frList });
        const nickInput = el("input", { class: "ytm-input", placeholder: "mert" });
        const nickSave = el("button", { class: "ytm-fr-btn", text: t0.frNickSave });
        const addInput = el("input", { class: "ytm-input", placeholder: "@nick" });
        const addBtn = el("button", { class: "ytm-fr-btn", text: t0.frAddBtn });
        const statusEl = el("div", { class: "ytm-fr-status" });
        const listEl = el("div");
        const shareObj = makeToggleRow("ytm-opt-share", t0.frShare, "");

        const sInit = loadSettings();
        nickInput.value = sInit.friend_nick || "";
        shareObj.input.checked = sInit.share_activity !== false;

        const nickFormRow = el("div", { class: "ytm-fr-row" }, [nickInput, nickSave]);
        const nickBadge = el("div", {
          style: "display:none;margin-top:4px;font-size:14px;font-weight:700;color:#f4f4f6;align-items:center;gap:6px;",
        });
        function renderNickLock(nick) {
          if (nick) {
            nickFormRow.style.display = "none";
            nickBadge.textContent = "";
            nickBadge.appendChild(document.createTextNode("@" + nick));
            const chk = el("span", {
              text: "✓",
              style: "background:var(--accent-grad);-webkit-background-clip:text;background-clip:text;color:transparent;font-weight:800;",
            });
            nickBadge.appendChild(chk);
            nickBadge.style.display = "inline-flex";
          } else {
            nickFormRow.style.display = "flex";
            nickBadge.style.display = "none";
          }
        }
        renderNickLock(sInit.friend_nick || "");

        const frLockInput = el("input", { class: "ytm-input", placeholder: "YTW-XXXX-XXXX-XXXX" });
        const frLockBtn = el("button", { class: "ytm-fr-btn", type: "button", text: "Aktif Et" });
        const frLockBuyBtn = el("button", { class: "ytm-pro-buy-btn", type: "button", text: "" });
        const frLockTrialBtn = el("button", { class: "ytm-pro-trial-btn", type: "button", text: "" });
        const frLockFree = el("div", { class: "ytm-pro-free-note", text: "" });
        const frLockDesc = el("div", { class: "ytm-pro-desc", text: "" });
        const frLockMsg = el("div", { class: "ytm-pro-msg", text: "" });
        const frLockCard = el("div", { class: "ytm-pro-card", style: "display:none;" }, [
          el("div", { class: "ytm-pro-head" }, [
            el("span", { class: "ytm-pro-title" }, [
              el("span", { text: "Wavella Pro" }),
              el("span", { class: "ytm-pro-badge", text: "PRO" }),
            ]),
          ]),
          frLockFree,
          frLockTrialBtn,
          frLockDesc,
          el("div", { class: "ytm-pro-row" }, [frLockInput, frLockBtn]),
          frLockBuyBtn,
          frLockMsg,
        ]);
        const frNickCard = el("div", { class: "ytm-fr-card" }, [
          nickLblNode,
          nickFormRow,
          nickBadge,
        ]);
        const frAddCard = el("div", { class: "ytm-fr-card" }, [
          addLblNode,
          el("div", { class: "ytm-fr-row" }, [addInput, addBtn]),
          statusEl,
        ]);
        const frListCard = el("div", { class: "ytm-fr-card" }, [
          listLblNode,
          listEl,
        ]);

        const fPanel = el("div", { id: "ytm-friends-panel" }, [
          el("div", { class: "ytm-fr-head" }, [fTitle, fClose]),
          frLockCard,
          frNickCard,
          frAddCard,
          shareObj.row,
          frListCard,
        ]);
        document.body.appendChild(fPanel);

        let liveFriendNodes = [];

        function fmtSec(sec) {
          const s = Math.max(0, Math.floor(sec || 0));
          const m = Math.floor(s / 60);
          const r = s % 60;
          return m + ":" + (r < 10 ? "0" : "") + r;
        }
        function computeLivePos(p) {
          const dur = Math.max(0, Number(p.duration_sec) || 0);
          const base = Math.max(0, Number(p.position_sec) || 0);
          if (!p.is_playing) return dur > 0 ? Math.min(base, dur) : base;
          const updatedMs = p.updated_at ? Date.parse(p.updated_at) : 0;
          const elapsed = updatedMs ? Math.max(0, (Date.now() - updatedMs) / 1000) : 0;
          const pos = base + elapsed;
          return dur > 0 ? Math.min(pos, dur) : pos;
        }
        function renderFriendsProGate() {
          const active = isProActive();
          const pt = proText(loadSettings().lang);
          frLockFree.textContent = pt.freeNote;
          frLockDesc.textContent = canStartTrial() ? pt.desc + " " + pt.trialNote : pt.desc;
          frLockBtn.textContent = pt.activate;
          frLockBuyBtn.textContent = pt.buyBtn;
          frLockTrialBtn.textContent = pt.trialBtn;
          frLockTrialBtn.style.display = canStartTrial() ? "inline-flex" : "none";
          frLockCard.style.display = active ? "none" : "flex";
          frNickCard.style.display = active ? "block" : "none";
          frAddCard.style.display = active ? "block" : "none";
          shareObj.row.style.display = active ? "flex" : "none";
          frListCard.style.display = active ? "block" : "none";
        }
        proListeners.push(renderFriendsProGate);
        langListeners.push(() => {
          renderFriendsProGate();
          refreshFriends();
          if (window.__ytmListen) window.__ytmListen.refresh();
        });
        frLockBtn.addEventListener("click", () => activateProKey(frLockInput.value, frLockMsg));
        frLockBuyBtn.addEventListener("click", openShopier);
        frLockTrialBtn.addEventListener("click", () => startProTrial(frLockMsg));
        renderFriendsProGate();

        const sbHeaders = () => ({
          apikey: BUILTIN_SB_KEY,
          Authorization: "Bearer " + BUILTIN_SB_KEY,
          "Content-Type": "application/json",
        });

        // Used by listen.js
        window.__ytmFriendsReady = () => {
          const s = loadSettings();
          return isProActive() && Boolean(s.friend_nick && s.device_secret);
        };
        window.__ytmMyNick = () => loadSettings().friend_nick || "";
        window.__ytmPublicRpc = async (fn, args) => {
          const res = await fetch(`${BUILTIN_SB_URL}/rest/v1/rpc/${fn}`, {
            method: "POST",
            headers: sbHeaders(),
            signal: AbortSignal.timeout(8000),
            body: JSON.stringify(args || {}),
          });
          return res.ok ? await res.json().catch(() => null) : null;
        };
        window.__ytmFriendRpc = async (fn, args) => {
          const s = loadSettings();
          const res = await fetch(`${BUILTIN_SB_URL}/rest/v1/rpc/${fn}`, {
            method: "POST",
            headers: sbHeaders(),
            signal: AbortSignal.timeout(8000),
            body: JSON.stringify({ p_nick: s.friend_nick, p_secret: s.device_secret, ...args }),
          });
          const data = res.ok ? await res.json() : null;
          retryNickSession(data);
          return data;
        };

        // Counter on the Friends button: friend requests plus Listen Together invites.
        // While the window is in the background, a new one also shows a Windows notification.
        const waiting = { friend: [], listen: [] };
        const announced = new Set();
        function renderWaiting() {
          const t = getT(loadSettings().lang);
          const n = waiting.friend.length + waiting.listen.length;
          fBtn.classList.toggle("has-invite", n > 0);
          fBtn.dataset.count = n > 9 ? "9+" : String(n);
          const label = n > 0 ? `${t.friendsBtnTitle} (${n} ${t.frWaitingForYou})` : t.friendsBtnTitle;
          fBtn.title = label;
          fBtn.setAttribute("aria-label", label);
        }
        window.__ytmSetWaiting = (kind, items) => {
          const old = waiting[kind].map((i) => i.id).join();
          if (old === items.map((i) => i.id).join()) return;
          waiting[kind] = items;
          const t = getT(loadSettings().lang);
          const away = document.hidden || !document.hasFocus();
          for (const i of items) {
            if (announced.has(i.id)) continue;
            announced.add(i.id);
            if (away && window.ipc && window.ipc.postMessage) {
              window.ipc.postMessage(JSON.stringify({
                type: "notify",
                body: `@${i.nick} ${kind === "listen" ? t.frNotifyListen : t.frNotifyRequest}`,
              }));
            }
          }
          // Somebody who takes an invite back and sends it again is announced again
          const open = new Set([...waiting.friend, ...waiting.listen].map((i) => i.id));
          for (const id of [...announced]) if (!open.has(id)) announced.delete(id);
          renderWaiting();
        };
        const setFriendRequests = (rels, me) => window.__ytmSetWaiting("friend", rels
          .filter((r) => r.status === "pending" && r.addressee_nick === me)
          .map((r) => ({ id: r.id, nick: r.requester_nick })));
        window.__ytmOpenFriends = () => {
          if (!fPanel.classList.contains("open")) fBtn.click();
        };

        async function runFriendRowAction(row, rpcName, body) {
          const btns = row.querySelectorAll("button");
          btns.forEach((b) => { b.disabled = true; });
          try {
            const res = await fetch(`${BUILTIN_SB_URL}/rest/v1/rpc/${rpcName}`, {
              method: "POST",
              headers: sbHeaders(),
              signal: AbortSignal.timeout(8000),
              body: JSON.stringify(body),
            });
            const data = res.ok ? await res.json() : null;
            if (!data || !data.ok) throw new Error("rejected");
            refreshFriends();
          } catch (_) {
            showNetError();
            btns.forEach((b) => { b.disabled = false; });
          }
        }

        let friendsRefreshSeq = 0;
        async function refreshFriends() {
          const seq = ++friendsRefreshSeq;
          const s = loadSettings();
          const t = getT(s.lang);
          fTitle.textContent = t.frTitle;
          renderWaiting();
          fClose.title = t.closeLabel;
          fClose.setAttribute("aria-label", t.closeLabel);
          nickLblNode.textContent = t.frNickLabel;
          nickSave.textContent = t.frNickSave;
          addLblNode.textContent = t.frAddLabel;
          addBtn.textContent = t.frAddBtn;
          listLblNode.textContent = t.frList;
          shareObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.frShare;

          if (!s.friend_nick) {
            listEl.textContent = "";
            listEl.appendChild(el("div", { class: "ytm-fr-status", text: t.frNeedServer }));
            return;
          }
          try {
            const frRes = await fetch(`${BUILTIN_SB_URL}/rest/v1/rpc/get_my_friends`, {
              method: "POST",
              headers: sbHeaders(),
              signal: AbortSignal.timeout(8000),
              body: JSON.stringify({ p_nick: s.friend_nick, p_secret: s.device_secret || "" }),
            });
            const frData = frRes.ok ? await frRes.json().catch(() => null) : null;
            // A newer refresh is already running; let that one draw the list
            if (seq !== friendsRefreshSeq) return;
            listEl.textContent = "";
            liveFriendNodes = [];
            if (retryNickSession(frData)) {
              listEl.appendChild(el("div", { class: "ytm-fr-status", text: "…" }));
              return;
            }
            if (!frData) throw new Error("no answer"); // not the same as having no friends
            const rels = frData && frData.ok && Array.isArray(frData.friendships) ? frData.friendships : [];
            const profsAll = frData && frData.ok && Array.isArray(frData.profiles) ? frData.profiles : [];
            setFriendRequests(rels, s.friend_nick);
            if (rels.length === 0) {
              window.__ytmFriendList = [];
              if (window.__ytmListen) window.__ytmListen.refresh();
              listEl.appendChild(el("div", { class: "ytm-fr-status", text: t.frEmpty }));
              return;
            }
            const freshNow = Date.now();
            window.__ytmFriendList = profsAll.map((p) => ({
              nick: p.nick,
              online: Boolean(p.updated_at) && freshNow - Date.parse(p.updated_at) < 90000,
            }));
            if (window.__ytmListen) window.__ytmListen.refresh();
            const accepted = [];
            for (const r of rels) {
              if (r.status === "accepted") {
                accepted.push(r.requester_nick === s.friend_nick ? r.addressee_nick : r.requester_nick);
              } else if (r.status === "pending" && r.addressee_nick === s.friend_nick) {
                const acceptBtn = el("button", { class: "ytm-fr-btn", text: t.frAccept });
                const declineBtn = el("button", { class: "ytm-fr-btn ghost", text: t.frDecline });
                const row = el("div", { class: "ytm-fr-item" }, [
                  el("div", { class: "ytm-fr-meta" }, [
                    el("div", { class: "ytm-fr-nick", text: r.requester_nick }),
                    el("div", { class: "ytm-fr-track", text: t.frPending }),
                  ]),
                  acceptBtn,
                  declineBtn,
                ]);
                acceptBtn.addEventListener("click", (e) => {
                  e.stopPropagation();
                  runFriendRowAction(row, "respond_friend_request", {
                    p_nick: s.friend_nick,
                    p_secret: s.device_secret || "",
                    p_id: r.id,
                    p_accept: true,
                  });
                });
                declineBtn.addEventListener("click", (e) => {
                  e.stopPropagation();
                  runFriendRowAction(row, "respond_friend_request", {
                    p_nick: s.friend_nick,
                    p_secret: s.device_secret || "",
                    p_id: r.id,
                    p_accept: false,
                  });
                });
                listEl.appendChild(row);
              } else if (r.status === "pending" && r.requester_nick === s.friend_nick) {
                const cancelBtn = el("button", { class: "ytm-fr-btn ghost", text: t.frCancel });
                const row = el("div", { class: "ytm-fr-item" }, [
                  el("div", { class: "ytm-fr-meta" }, [
                    el("div", { class: "ytm-fr-nick", text: r.addressee_nick }),
                    el("div", { class: "ytm-fr-track", text: t.frWaiting }),
                  ]),
                  cancelBtn,
                ]);
                cancelBtn.addEventListener("click", (e) => {
                  e.stopPropagation();
                  runFriendRowAction(row, "delete_friendship", {
                    p_nick: s.friend_nick,
                    p_secret: s.device_secret || "",
                    p_id: r.id,
                  });
                });
                listEl.appendChild(row);
              }
            }
            if (accepted.length > 0) {
              liveFriendNodes = [];
              const profs = profsAll;
              if (Array.isArray(profs)) {
                const nowMs = Date.now();
                for (const p of profs) {
                  const lastMs = p.updated_at ? Date.parse(p.updated_at) : 0;
                  const isStale = !lastMs || (nowMs - lastMs) > 90000;
                  const isOnline = !isStale && p.share_activity;
                  const trackText = !isOnline
                    ? t.frOffline
                    : p.current_title
                      ? `${p.current_title}${p.current_artist ? " - " + p.current_artist : ""}${p.is_playing ? "" : " (" + t.frPaused + ")"}`
                      : t.frPaused;
                  const safeArt = typeof p.current_art === "string" && /^https:\/\//i.test(p.current_art.trim());
                  const artNode = (isOnline && safeArt)
                    ? el("img", {
                        class: "ytm-fr-art",
                        src: p.current_art.trim(),
                        alt: "",
                        referrerpolicy: "no-referrer",
                      })
                    : el("div", { class: "ytm-fr-avatar", text: (p.nick || "?")[0].toUpperCase() });

                  const metaChildren = [
                    el("div", { class: "ytm-fr-nick-row" }, [
                      el("div", { class: "ytm-fr-nick", text: p.nick }),
                      isOnline && p.current_title
                        ? el("span", {
                            class: "ytm-fr-sync-tag",
                            text: t.frPlayTrack,
                          })
                        : null,
                    ].filter(Boolean)),
                    el("div", { class: "ytm-fr-track", text: trackText }),
                  ];

                  if (isOnline && p.current_title && p.duration_sec > 0) {
                    const livePos = computeLivePos(p);
                    const pct = Math.max(0, Math.min(100, (livePos / p.duration_sec) * 100));
                    const fillEl = el("div", { class: "ytm-fr-prog-fill", style: `width:${pct.toFixed(1)}%` });
                    const timeEl = el("span", {
                      class: "ytm-fr-time",
                      text: `${fmtSec(livePos)} / ${fmtSec(p.duration_sec)}`,
                    });
                    metaChildren.push(
                      el("div", { class: "ytm-fr-prog-wrap" }, [
                        el("div", { class: "ytm-fr-prog-bar" }, [fillEl]),
                        timeEl,
                      ])
                    );
                    liveFriendNodes.push({ p, fillEl, timeEl });
                  }

                  const rel = rels.find((r) => r.status === "accepted" &&
                    (r.requester_nick === p.nick || r.addressee_nick === p.nick));
                  const removeBtn = el("button", {
                    type: "button",
                    class: "ytm-fr-btn ghost ytm-fr-remove",
                    text: "×",
                    title: t.frRemove,
                    "aria-label": `${t.frRemove}: ${p.nick}`,
                  });
                  removeBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    if (!rel) return;
                    if (removeBtn.textContent === "×") {
                      // The second click confirms
                      removeBtn.textContent = t.frRemoveSure;
                      setTimeout(() => { removeBtn.textContent = "×"; }, 4000);
                      return;
                    }
                    runFriendRowAction(item, "delete_friendship", {
                      p_nick: s.friend_nick,
                      p_secret: s.device_secret || "",
                      p_id: rel.id,
                    });
                  });

                  const item = el("div", {
                    class: "ytm-fr-item",
                    style: isOnline ? "" : "opacity: 0.62;",
                  }, [
                    artNode,
                    el("div", { class: "ytm-fr-meta" }, metaChildren),
                    removeBtn,
                  ]);
                  if (isOnline && p.current_title) {
                    item.addEventListener("click", () => {
                      if (p.video_id) {
                        window.__ytmOpenTrack(p.video_id, computeLivePos(p));
                      } else {
                        const q = encodeURIComponent(`${p.current_title} ${p.current_artist || ""}`);
                        window.location.href = `https://music.youtube.com/search?q=${q}`;
                      }
                    });
                  }
                  listEl.appendChild(item);
                }
              }
            }
          } catch (_) {
            if (seq !== friendsRefreshSeq) return;
            listEl.textContent = "";
            listEl.appendChild(el("div", { class: "ytm-fr-status", text: proText(s.lang).errNet }));
          }
        }

        // Keep an open panel current: friends change tracks while you look at it
        setInterval(() => {
          if (fPanel.classList.contains("open") && isProActive() && !document.hidden) refreshFriends();
        }, 15000);

        // Background poll for incoming friend requests, also while the app is in the tray (Pro only)
        async function pollIncomingInvites() {
          const panelInUse = () => fPanel.classList.contains("open") && !document.hidden;
          if (!isProActive() || panelInUse()) return;
          const s = loadSettings();
          if (!s.friend_nick || !s.device_secret) return;
          try {
            const frRes = await fetch(`${BUILTIN_SB_URL}/rest/v1/rpc/get_my_friends`, {
              method: "POST",
              headers: sbHeaders(),
              signal: AbortSignal.timeout(8000),
              body: JSON.stringify({ p_nick: s.friend_nick, p_secret: s.device_secret }),
            });
            if (!frRes.ok) return;
            const frData = await frRes.json().catch(() => null);
            retryNickSession(frData);
            if (!frData || !frData.ok || !Array.isArray(frData.friendships)) return;
            if (panelInUse() || !isProActive()) return;
            setFriendRequests(frData.friendships, s.friend_nick);
          } catch (_) {}
        }
        setInterval(pollIncomingInvites, 60000);

        let wasProForInvitePoll = isProActive();
        proListeners.push(() => {
          const nowPro = isProActive();
          if (nowPro && !wasProForInvitePoll) pollIncomingInvites();
          if (!nowPro) window.__ytmSetWaiting("friend", []);
          wasProForInvitePoll = nowPro;
        });

        let lastPresenceSend = 0;
        let presenceTimer = null;
        // During an ad friends keep seeing the last track, paused, instead of the ad
        let lastShared = null;
        async function publishMyPresence(state, force) {
          if (document.querySelector("#movie_player.ad-showing")) {
            state = { ...(lastShared || { title: "", artist: "", thumbnail: "" }), isPlaying: false };
          } else {
            lastShared = state;
          }
          // Never share listening activity while the Friends feature is off
          if (!isProActive()) return;
          const s = loadSettings();
          if (!s.friend_nick || !s.device_secret) return;
          const now = Date.now();
          clearTimeout(presenceTimer);
          const wait = 2000 - (now - lastPresenceSend);
          if (!force && wait > 0) {
            presenceTimer = setTimeout(() => publishMyPresence(getMediaState(), true), wait);
            return;
          }
          lastPresenceSend = now;
          try {
            await fetch(`${BUILTIN_SB_URL}/rest/v1/rpc/update_presence`, {
              method: "POST",
              headers: sbHeaders(),
              keepalive: true,
              body: JSON.stringify({
                p_nick: s.friend_nick,
                p_secret: s.device_secret,
                p_title: s.share_activity ? state.title : "",
                p_artist: s.share_activity ? state.artist : "",
                p_art: s.share_activity ? state.thumbnail : "",
                p_video_id: s.share_activity ? (state.videoId || "") : "",
                p_pos: s.share_activity ? Math.max(0, Math.floor(state.currentTime || 0)) : 0,
                p_dur: s.share_activity ? Math.max(0, Math.floor(state.duration || 0)) : 0,
                p_playing: s.share_activity ? state.isPlaying : false,
                p_share: Boolean(s.share_activity),
                p_offline: false,
              }),
            });
          } catch (_) {}
        }
        window.__ytmPublishPresence = publishMyPresence;

        // Heartbeat: 30s while playing & visible, 60s while idle/paused or hidden (online threshold is 90s)
        let presenceHeartbeatTimer = null;
        function nextPresenceDelay() {
          const st = getMediaState();
          return (st && st.isPlaying && !document.hidden) ? 30000 : 60000;
        }
        function schedulePresenceHeartbeat() {
          clearTimeout(presenceHeartbeatTimer);
          presenceHeartbeatTimer = setTimeout(() => {
            if (isProActive()) publishMyPresence(getMediaState(), true);
            schedulePresenceHeartbeat();
          }, nextPresenceDelay());
        }
        schedulePresenceHeartbeat();
        document.addEventListener("visibilitychange", () => {
          if (!document.hidden && isProActive()) publishMyPresence(getMediaState(), true);
          schedulePresenceHeartbeat();
        });

        // Smooth 1s local tick for friend playback timestamps (zero extra network requests)
        setInterval(() => {
          if (!fPanel.classList.contains("open") || !isProActive()) return;
          for (const node of liveFriendNodes) {
            if (!node.p.is_playing || !node.p.duration_sec) continue;
            const pos = computeLivePos(node.p);
            const pct = Math.max(0, Math.min(100, (pos / node.p.duration_sec) * 100));
            node.fillEl.style.width = `${pct.toFixed(1)}%`;
            node.timeEl.textContent = `${fmtSec(pos)} / ${fmtSec(node.p.duration_sec)}`;
          }
        }, 1000);

        // Mark offline immediately if page unloads / app exits
        window.__ytmMarkOffline = () => {
          const s = loadSettings();
          if (!s.friend_nick || !s.device_secret) return;
          try {
            fetch(`${BUILTIN_SB_URL}/rest/v1/rpc/update_presence`, {
              method: "POST",
              headers: sbHeaders(),
              keepalive: true,
              body: JSON.stringify({
                p_nick: s.friend_nick,
                p_secret: s.device_secret,
                p_offline: true,
              }),
            });
          } catch (_) {}
        };
        window.addEventListener("beforeunload", () => window.__ytmMarkOffline());

        const showNetError = () => {
          statusEl.textContent = proText(loadSettings().lang).errNet;
        };

        // The nick belongs to the Pro license: the app signs in with the saved
        // license, so the nick and its friends come back after a reinstall.
        const NICK_SYNC_KEY = "ytm_wave_nick_synced_at";
        let claimingNick = "";
        let claimedNick = false;
        let claimTimer = null;
        function endClaim() {
          claimingNick = "";
          clearTimeout(claimTimer);
        }

        function requestNickSession(nick) {
          if (!window.ipc || !window.ipc.postMessage) return;
          const cur = loadSettings();
          if (!cur.device_secret || cur.device_secret.length < 12) {
            cur.device_secret = (typeof crypto !== "undefined" && crypto.randomUUID)
              ? crypto.randomUUID()
              : (Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + "-" + Math.random().toString(36).slice(2));
            saveSettings(cur);
          }
          window.ipc.postMessage(JSON.stringify({
            type: "nick_session",
            nick: nick || "",
            secret: cur.device_secret,
            share: Boolean(cur.share_activity),
          }));
        }

        function setLocalNick(nick) {
          const cur = loadSettings();
          if (cur.friend_nick !== nick) {
            cur.friend_nick = nick;
            saveSettings(cur);
          }
          nickInput.value = nick;
          renderNickLock(nick);
          if (window.__ytmListen) window.__ytmListen.refresh(true);
        }

        // `asked` is the nick the request was for, empty for the automatic sign-in
        window.__ytmNickSession = (r, asked) => {
          const t = getT(loadSettings().lang);
          const claimed = asked || "";
          if (r && r.ok) {
            // Late answer to the automatic sign-in that was sent before the nick was claimed
            if (!r.nick && (claimingNick || claimedNick)) return;
            const waiting = claimed || claimingNick;
            endClaim();
            if (r.nick) claimedNick = true;
            try { sessionStorage.setItem(NICK_SYNC_KEY, String(Date.now())); } catch (_) {}
            setLocalNick(r.nick || "");
            if (waiting && r.nick) statusEl.textContent = "@" + r.nick + " ✓";
            if (fPanel.classList.contains("open")) refreshFriends();
            else pollIncomingInvites();
            return;
          }
          if (!claimed || claimed !== claimingNick) return;
          endClaim();
          const err = r && r.error;
          if (err === "taken") statusEl.textContent = "@" + claimed + " " + t.frNickTaken;
          else if (err === "invalid_input") statusEl.textContent = t.frNickRules;
          else if (err === "unauthorized" || err === "no_license") statusEl.textContent = t.frNickNoLicense;
          else statusEl.textContent = proText(loadSettings().lang).errNet;
        };

        let wasProForNick = false;
        let nickKey = "";
        function syncNickWithLicense() {
          const nowPro = isProActive();
          // A license bought during the trial may have a nick of its own
          const keyChanged = nowPro && wasProForNick && nickKey !== getProKey();
          nickKey = getProKey();
          if (keyChanged) {
            requestNickSession("");
          } else if (nowPro && !wasProForNick) {
            // Every page load runs this script again, so skip the request right after a sign-in
            let last = 0;
            try { last = Number(sessionStorage.getItem(NICK_SYNC_KEY)) || 0; } catch (_) {}
            if (!loadSettings().friend_nick || Date.now() - last > 600000) requestNickSession("");
          } else if (!nowPro && wasProForNick) {
            // License removed: its nick stays reserved and returns with the license
            claimedNick = false;
            endClaim();
            try { sessionStorage.removeItem(NICK_SYNC_KEY); } catch (_) {}
            setLocalNick("");
          }
          wasProForNick = nowPro;
        }
        proListeners.push(syncNickWithLicense);
        syncNickWithLicense();

        let lastNickRetry = 0;
        function retryNickSession(data) {
          if (!isProActive() || !data || data.ok || data.error !== "unauthorized" || Date.now() - lastNickRetry < 60000) return false;
          lastNickRetry = Date.now();
          claimedNick = false;
          requestNickSession("");
          return true;
        }

        nickSave.addEventListener("click", () => {
          const cur = loadSettings();
          if (cur.friend_nick) { renderNickLock(cur.friend_nick); return; }
          if (claimingNick) return;
          const clean = nickInput.value.trim().toLowerCase().replace(/^@/, "");
          if (!/^[a-z0-9_]{3,24}$/.test(clean)) { statusEl.textContent = getT(cur.lang).frNickRules; return; }
          claimingNick = clean;
          statusEl.textContent = "…";
          claimTimer = setTimeout(() => {
            endClaim();
            statusEl.textContent = proText(loadSettings().lang).errNet;
          }, 15000);
          requestNickSession(clean);
        });
        addBtn.addEventListener("click", async () => {
          const cur = loadSettings();
          const target = addInput.value.trim().toLowerCase().replace(/^@/, "");
          if (!target || !cur.friend_nick) return;
          const res = await fetch(`${BUILTIN_SB_URL}/rest/v1/rpc/send_friend_request`, {
            method: "POST",
            headers: sbHeaders(),
            body: JSON.stringify({ p_nick: cur.friend_nick, p_secret: cur.device_secret || "", p_target: target }),
          }).catch(() => null);
          if (!res) { showNetError(); return; }
          const data = res.ok ? await res.json().catch(() => null) : null;
          if (!data || !data.ok) {
            statusEl.textContent = "@" + target + " " + getT(cur.lang).frAddFailed;
            return;
          }
          const t = getT(cur.lang);
          addInput.value = "";
          statusEl.textContent = `${t.frSent} → @${target} ✓`;
          refreshFriends();
        });

        shareObj.input.addEventListener("change", () => {
          const cur = loadSettings();
          cur.share_activity = shareObj.input.checked;
          saveSettings(cur);
        });

        fBtn.addEventListener("click", () => {
          fPanel.classList.toggle("open");
          if (fPanel.classList.contains("open")) refreshFriends();
        });
        fClose.addEventListener("click", () => fPanel.classList.remove("open"));
        window.__ytmRefreshFriendsBtn = () => {
          const nr2 = document.querySelector("ytmusic-nav-bar .right-content");
          const gb2 = document.getElementById("ytm-settings-btn");
          if (nr2 && gb2 && gb2.parentElement === nr2 && fBtn.parentElement !== nr2) {
            nr2.insertBefore(fBtn, gb2);
          }
        };
      }

      // Bluetooth Headset Battery Pill (auto-hidden when disconnected)
      if (!document.getElementById("ytm-battery-pill")) {
        const bDot = el("span", { class: "ytm-bat-dot" });
        const bPill = el("div", { id: "ytm-battery-pill" }, [
          bDot,
          el("span", { id: "ytm-battery-pct", text: "" }),
        ]);
        const nr = document.querySelector("ytmusic-nav-bar .right-content");
        const fb = document.getElementById("ytm-friends-btn");
        if (nr && fb && fb.parentElement === nr) nr.insertBefore(bPill, fb);

        let lastBatTooltip = "";
        let lastBatLabel = "";
        let lastBatPct = -1;
        function renderBattery() {
          if (lastBatPct < 0) {
            bPill.classList.remove("visible", "low", "mid", "high");
            return;
          }
          bPill.classList.remove("low", "mid", "high");
          bPill.classList.add("visible", lastBatPct <= 15 ? "low" : lastBatPct <= 35 ? "mid" : "high");
          const pctEl = bPill.querySelector("#ytm-battery-pct");
          if (pctEl) pctEl.textContent = lastBatLabel || (lastBatPct + "%");
          bPill.title = lastBatTooltip || (lastBatPct + "%");
          const nr2 = document.querySelector("ytmusic-nav-bar .right-content");
          const fb2 = document.getElementById("ytm-friends-btn");
          if (nr2 && fb2 && fb2.parentElement === nr2 && bPill.parentElement !== nr2) {
            nr2.insertBefore(bPill, fb2);
          }
        }
        window.__ytmSetBattery = (tooltip, label, pct) => {
          lastBatTooltip = tooltip || "";
          lastBatLabel = label || "";
          lastBatPct = Number(pct);
          renderBattery();
        };
      }

      // Spotify-style Audio Output Device Switcher (left of volume in player bar, shown when 2+ devices exist)
      if (!document.getElementById("ytm-audio-btn")) {
        const svgNS = "http://www.w3.org/2000/svg";
        const icon = document.createElementNS(svgNS, "svg");
        icon.setAttribute("width", "20");
        icon.setAttribute("height", "20");
        icon.setAttribute("viewBox", "0 0 24 24");
        icon.setAttribute("fill", "none");
        icon.setAttribute("stroke", "currentColor");
        icon.setAttribute("stroke-width", "1.75");
        icon.setAttribute("stroke-linecap", "round");
        icon.setAttribute("stroke-linejoin", "round");
        // Monitor + standalone speaker ("Connect to a device") icon
        const mon = document.createElementNS(svgNS, "path");
        mon.setAttribute("d", "M12 16H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3");
        const stand = document.createElementNS(svgNS, "path");
        stand.setAttribute("d", "M7 20h5");
        const stem = document.createElementNS(svgNS, "path");
        stem.setAttribute("d", "M9.5 16v4");
        const spk = document.createElementNS(svgNS, "rect");
        spk.setAttribute("x", "15");
        spk.setAttribute("y", "11");
        spk.setAttribute("width", "7");
        spk.setAttribute("height", "10");
        spk.setAttribute("rx", "1.5");
        const w1 = document.createElementNS(svgNS, "circle");
        w1.setAttribute("cx", "18.5");
        w1.setAttribute("cy", "17.5");
        w1.setAttribute("r", "1.5");
        const w2 = document.createElementNS(svgNS, "circle");
        w2.setAttribute("cx", "18.5");
        w2.setAttribute("cy", "13.7");
        w2.setAttribute("r", "0.6");
        icon.appendChild(mon);
        icon.appendChild(stand);
        icon.appendChild(stem);
        icon.appendChild(spk);
        icon.appendChild(w1);
        icon.appendChild(w2);

        const aBtn = el("button", {
          id: "ytm-audio-btn",
          type: "button",
          title: t0.audioBtnTitle,
          "aria-label": t0.audioBtnTitle,
        }, [icon]);
        const pop = el("div", { id: "ytm-audio-popover" });
        const popHdr = el("div", { class: "ytm-audio-hdr", text: t0.audioPopTitle });
        const popList = el("div", { id: "ytm-audio-list" });
        pop.appendChild(popHdr);
        pop.appendChild(popList);
        document.body.appendChild(pop);

        function mountAudioBtn() {
          const repeatBtn = document.querySelector("ytmusic-player-bar .right-controls-buttons .repeat");
          if (repeatBtn && repeatBtn.parentElement) {
            if (aBtn.nextElementSibling !== repeatBtn) {
              repeatBtn.parentElement.insertBefore(aBtn, repeatBtn);
            }
            return;
          }
          const rc = document.querySelector("ytmusic-player-bar .right-controls-buttons");
          if (rc) {
            if (aBtn.parentElement !== rc) {
              rc.insertBefore(aBtn, rc.firstChild);
            }
            return;
          }
          const mini = document.querySelector("ytmusic-miniplayer");
          if (!mini) return;
          let container = null;
          const likeVm = mini.querySelector("like-button-view-model");
          if (likeVm) {
            let cur = likeVm.parentElement;
            while (cur && cur !== mini) {
              const tag = (cur.tagName || "").toLowerCase();
              if (!tag.includes("like") && !tag.includes("dislike") && cur.children.length >= 2) {
                container = cur;
                break;
              }
              cur = cur.parentElement;
            }
            if (!container && likeVm.parentElement && likeVm.parentElement !== mini) {
              container = likeVm.parentElement;
            }
          }
          if (!container) container = mini;
          if (aBtn.parentElement !== container) {
            container.appendChild(aBtn);
          }
        }
        window.__ytmRefreshAudioBtn = mountAudioBtn;
        mountAudioBtn();

        let audioDevices = [];
        let popOpen = false;

        function getLangSafe() {
          return loadSettings().lang === "en" ? "en" : "tr";
        }

        function closeAudioPop() {
          popOpen = false;
          pop.classList.remove("open");
          aBtn.classList.remove("open");
        }
        window.__ytmCloseAudioPop = closeAudioPop;

        function positionAudioPop() {
          const rect = aBtn.getBoundingClientRect();
          if (rect.width > 0) {
            pop.style.top = "auto";
            pop.style.bottom = Math.max(76, Math.round(window.innerHeight - rect.top + 10)) + "px";
            pop.style.right = Math.max(14, Math.round(window.innerWidth - rect.right)) + "px";
          }
        }

        function renderAudioDevices() {
          mountAudioBtn();
          const t = getT(getLangSafe());
          const hasMulti = audioDevices.length >= 2;
          aBtn.classList.toggle("visible", hasMulti);
          aBtn.title = t.audioBtnTitle;
          aBtn.setAttribute("aria-label", t.audioBtnTitle);
          popHdr.textContent = t.audioPopTitle;

          const bPillEl = document.getElementById("ytm-battery-pill");
          if (bPillEl) bPillEl.classList.toggle("clickable", hasMulti);

          if (!hasMulti) {
            closeAudioPop();
            return;
          }

          while (popList.firstChild) popList.removeChild(popList.firstChild);

          for (const dev of audioDevices) {
            const row = el("button", {
              type: "button",
              class: "ytm-audio-item" + (dev.active ? " active" : ""),
            }, [
              el("span", { class: "ytm-audio-dot" }),
              el("span", { class: "ytm-audio-name", text: dev.name, title: dev.name }),
              dev.active ? el("span", { class: "ytm-audio-chk", text: "✓" }) : null,
            ].filter(Boolean));
            row.addEventListener("click", (e) => {
              e.stopPropagation();
              if (window.ipc && window.ipc.postMessage) {
                window.ipc.postMessage(JSON.stringify({ type: "audio_set", id: dev.id }));
              }
              closeAudioPop();
            });
            popList.appendChild(row);
          }
        }

        function toggleAudioPop(e) {
          if (e) e.stopPropagation();
          if (audioDevices.length < 2) return;
          if (popOpen) {
            closeAudioPop();
          } else {
            if (window.ipc && window.ipc.postMessage) {
              window.ipc.postMessage(JSON.stringify({ type: "audio_refresh" }));
            }
            mountAudioBtn();
            positionAudioPop();
            popOpen = true;
            pop.classList.add("open");
            aBtn.classList.add("open");
          }
        }

        aBtn.addEventListener("click", toggleAudioPop);
        const bPillClick = document.getElementById("ytm-battery-pill");
        if (bPillClick) bPillClick.addEventListener("click", toggleAudioPop);
        document.addEventListener("click", (e) => {
          if (popOpen && !pop.contains(e.target) && e.target !== aBtn && !aBtn.contains(e.target)) {
            closeAudioPop();
          }
        });

        window.__ytmSetAudioDevices = (list) => {
          audioDevices = Array.isArray(list) ? list : [];
          renderAudioDevices();
        };
        langListeners.push(renderAudioDevices);

        // Notify Rust host that navbar & player bar callbacks are mounted so initial BT/audio state is replayed
        if (!window.__ytmUiReadySent) {
          window.__ytmUiReadySent = true;
          if (window.ipc && window.ipc.postMessage) {
            window.ipc.postMessage(JSON.stringify({ type: "ui_ready" }));
          }
        }
      }
    } catch (_) {}
  }

  function injectInlineEq() {
    try {
      if (document.getElementById("ytm-inline-eq")) return;
      const eq = el("span", { id: "ytm-inline-eq" }, [
        el("span"), el("span"), el("span"), el("span"),
      ]);
      const oldTitleEl = document.querySelector("ytmusic-player-bar yt-formatted-string.title");
      if (oldTitleEl && oldTitleEl.parentElement) {
        oldTitleEl.parentElement.style.display = "flex";
        oldTitleEl.parentElement.style.alignItems = "center";
        oldTitleEl.parentElement.appendChild(eq);
        return;
      }
      const trackInfo = document.querySelector("ytmusic-miniplayer ytmusic-track-info");
      if (!trackInfo) return;
      const newTitleEl = trackInfo.querySelector(".ytmusicTrackInfoTitle");
      if (newTitleEl) {
        newTitleEl.style.display = "flex";
        newTitleEl.style.alignItems = "center";
        newTitleEl.appendChild(eq);
        return;
      }
      const candidates = trackInfo.querySelectorAll(
        "[class*='title' i], [class*='Title'], yt-formatted-string, [class*='Content' i] a, [class*='Content' i] span"
      );
      let miniTitleEl = null;
      for (const node of candidates) {
        if (!node.closest(".ytmusicTrackInfoThumbnailWrapper")) {
          miniTitleEl = node;
          break;
        }
      }
      if (miniTitleEl && miniTitleEl.parentElement && trackInfo.contains(miniTitleEl.parentElement)) {
        miniTitleEl.parentElement.style.display = "flex";
        miniTitleEl.parentElement.style.alignItems = "center";
        miniTitleEl.parentElement.appendChild(eq);
      } else {
        trackInfo.appendChild(eq);
      }
    } catch (_) {}
  }

  function getMediaState() {
    let title = "";
    let artist = "";
    let album = "";
    let thumbnail = "";

    try {
      if (navigator.mediaSession && navigator.mediaSession.metadata) {
        const md = navigator.mediaSession.metadata;
        title = (md.title || "").trim();
        artist = (md.artist || "").trim();
        album = (md.album || "").trim();
        if (md.artwork && md.artwork.length > 0) {
          const sorted = [...md.artwork].sort((a, b) => {
            const aw = parseInt((a.sizes || "0").split("x")[0], 10) || 0;
            const bw = parseInt((b.sizes || "0").split("x")[0], 10) || 0;
            return bw - aw;
          });
          thumbnail = sorted[0].src || "";
        }
      }
    } catch (_) {}

    if (!title) {
      const titleEl = document.querySelector(
        "ytmusic-player-bar yt-formatted-string.title, ytmusic-player-bar .title, ytmusic-miniplayer ytmusic-track-info [class*='title' i], ytmusic-miniplayer ytmusic-track-info [class*='Title'], ytmusic-miniplayer ytmusic-track-info yt-formatted-string"
      );
      if (titleEl) title = titleEl.textContent.trim();
    }
    if (!artist) {
      const bylineEl = document.querySelector(
        "ytmusic-player-bar yt-formatted-string.byline, ytmusic-player-bar .byline, ytmusic-miniplayer ytmusic-track-info [class*='byline' i], ytmusic-miniplayer ytmusic-track-info [class*='subtitle' i], ytmusic-miniplayer ytmusic-track-info [class*='artist' i]"
      );
      if (bylineEl) {
        const parts = bylineEl.textContent.trim().split("•").map((s) => s.trim()).filter(Boolean);
        artist = parts[0] || "";
        if (!album) album = parts[1] || "";
      }
    }
    if (!thumbnail) {
      const thumbEl = document.querySelector(
        "ytmusic-player-bar img.image, ytmusic-miniplayer ytmusic-track-info .ytmusicTrackInfoThumbnailWrapper img, ytmusic-miniplayer img"
      );
      if (thumbEl) thumbnail = thumbEl.getAttribute("src") || "";
    }

    if (thumbnail.includes("=w") && thumbnail.includes("-h")) {
      thumbnail = thumbnail.replace(/=w\d+-h\d+[^"]*/, "=w512-h512-l90-rj");
    }

    const video = document.querySelector("video");
    const isPlaying = Boolean(video && !video.paused && !video.ended);
    const currentTime = video && isFinite(video.currentTime) ? Math.floor(video.currentTime) : 0;
    const duration = video && isFinite(video.duration) && video.duration > 0 ? Math.floor(video.duration) : 0;
    let videoId = "";
    try {
      // The player knows the current track; the address can still show the previous one
      const mp = document.querySelector("#movie_player");
      if (mp && typeof mp.getVideoData === "function") {
        videoId = (mp.getVideoData() && mp.getVideoData().video_id) || "";
      }
      if (!videoId) videoId = new URLSearchParams(window.location.search).get("v") || "";
    } catch (_) {}
    const liked = isTrackLiked();
    return { title, artist, album, thumbnail, isPlaying, currentTime, duration, videoId, liked };
  }

  // --- Sleep timer (kept in sessionStorage so a page reload does not cancel it) ---
  const SLEEP_KEY = "ytm_wave_sleep";
  let onSleepChange = null;

  function getSleep() {
    try {
      return JSON.parse(sessionStorage.getItem(SLEEP_KEY) || "null");
    } catch (_) {
      return null;
    }
  }

  function setSleep(mode) {
    try {
      if (mode === "off") sessionStorage.removeItem(SLEEP_KEY);
      else {
        const at = mode === "end" ? 0 : Date.now() + Number(mode) * 60000;
        sessionStorage.setItem(SLEEP_KEY, JSON.stringify({ mode, at }));
      }
    } catch (_) {}
  }

  function checkSleep() {
    const st = getSleep();
    if (!st) return;
    const v = document.querySelector("video");
    const due = st.mode === "end"
      ? Boolean(
          v && isFinite(v.duration) && v.duration > 0 && v.duration - v.currentTime < 0.7 &&
          !document.querySelector("#movie_player.ad-showing") // an ad ending is not the track ending
        )
      : Date.now() >= st.at;
    if (due) {
      setSleep("off");
      if (window.__ytmListen) window.__ytmListen.sleepPause();
      playback("pause");
    }
    if (onSleepChange) onSleepChange();
  }

  let lastAmbientUrl = "";
  let ambientDoneUrl = "";
  let lastSentAmbient = "";
  function applyAmbientColor(thumbUrl, enabled) {
    try {
      const app = document.querySelector("ytmusic-app-layout > #content");
      if (!enabled || !thumbUrl) {
        if (app) app.style.backgroundImage = "";
        ambientDoneUrl = "";
        if (lastSentAmbient !== "") {
          lastSentAmbient = "";
          if (window.ipc && window.ipc.postMessage) {
            window.ipc.postMessage(JSON.stringify({ type: "ambient", color: "" }));
          }
        }
        return;
      }
      // One attempt per cover: very dark or bright covers yield no colour, and
      // retrying them would download the image again every second
      if (thumbUrl === ambientDoneUrl) return;
      ambientDoneUrl = thumbUrl;
      lastAmbientUrl = thumbUrl;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (thumbUrl !== ambientDoneUrl) return;
        try {
          const c = document.createElement("canvas");
          c.width = 16;
          c.height = 16;
          const ctx = c.getContext("2d");
          ctx.drawImage(img, 0, 0, 16, 16);
          const data = ctx.getImageData(0, 0, 16, 16).data;
          let r = 0, g = 0, b = 0, count = 0;
          for (let i = 0; i < data.length; i += 4) {
            const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
            if (lum > 28 && lum < 220) {
              r += data[i];
              g += data[i + 1];
              b += data[i + 2];
              count++;
            }
          }
          if (count > 0) {
            r = Math.round(r / count);
            g = Math.round(g / count);
            b = Math.round(b / count);
            const rgbaMain = `rgba(${r}, ${g}, ${b}, 0.18)`;
            const rgbaMini = `rgba(${r}, ${g}, ${b}, 0.34)`;
            const target = document.querySelector("ytmusic-app-layout > #content");
            if (target) {
              target.style.backgroundImage = `radial-gradient(circle at 20% 0%, ${rgbaMain}, transparent 55%)`;
            }
            if (rgbaMini !== lastSentAmbient) {
              lastSentAmbient = rgbaMini;
              if (window.ipc && window.ipc.postMessage) {
                window.ipc.postMessage(JSON.stringify({ type: "ambient", color: rgbaMini }));
              }
            }
          }
        } catch (_) {}
      };
      img.src = thumbUrl;
    } catch (_) {}
  }

  let audioCtx = null;
  let compNode = null;
  let mediaSrc = null;
  let compVideo = null;
  function applyCompressor(enabled) {
    try {
      const video = document.querySelector("video");
      if (!video) return;
      if (!enabled && !compVideo) return;
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
      }
      // Routing the player into a suspended context would mute it
      if (audioCtx.state !== "running") {
        audioCtx.resume().catch(() => {});
        if (!compVideo) return;
      }
      if (compVideo !== video) {
        if (mediaSrc) mediaSrc.disconnect();
        mediaSrc = audioCtx.createMediaElementSource(video);
        compVideo = video;
      }
      if (!compNode) {
        compNode = audioCtx.createDynamicsCompressor();
        compNode.threshold.value = -24;
        compNode.knee.value = 30;
        compNode.ratio.value = 6;
        compNode.attack.value = 0.003;
        compNode.release.value = 0.25;
      }
      mediaSrc.disconnect();
      compNode.disconnect();
      if (enabled) {
        mediaSrc.connect(compNode);
        compNode.connect(audioCtx.destination);
      } else {
        mediaSrc.connect(audioCtx.destination);
      }
    } catch (_) {}
  }

  function maybeAutoConfirm(enabled) {
    if (!enabled) return;
    try {
      const dlg = document.querySelector("ytmusic-you-there-renderer");
      if (dlg) {
        const btn = dlg.querySelector("yt-button-renderer button, tp-yt-paper-button, button");
        if (btn) btn.click();
      }
    } catch (_) {}
  }

  function syncState() {
    try {
      injectStyle();
      injectInlineEq();
      injectSettingsUI();

      const curSettings = loadSettings();
      maybeAutoConfirm(curSettings.auto_confirm);

      // Re-dock settings button into top nav bar once rendered
      const navRight = document.querySelector("ytmusic-nav-bar .right-content");
      const gearBtn = document.getElementById("ytm-settings-btn");
      if (navRight && gearBtn && gearBtn.parentElement !== navRight) {
        gearBtn.classList.remove("ytm-floating-fallback");
        navRight.insertBefore(gearBtn, navRight.firstChild);
      }
      if (window.__ytmRefreshUpdateUI) window.__ytmRefreshUpdateUI();
      if (window.__ytmRefreshFriendsBtn) window.__ytmRefreshFriendsBtn();
      if (window.__ytmRefreshAudioBtn) window.__ytmRefreshAudioBtn();

      const state = getMediaState();
      if (state.thumbnail) applyAmbientColor(state.thumbnail, curSettings.ambient_mode);
      if (
        curSettings.audio_compressor &&
        (!compVideo || compVideo !== document.querySelector("video") || audioCtx.state !== "running")
      ) {
        applyCompressor(true);
      }
      checkSleep();

      const eq = document.getElementById("ytm-inline-eq");
      if (eq) {
        eq.classList.toggle("playing", state.isPlaying);
      }

      const windowTitle = state.title
        ? state.artist
          ? `${state.title} - ${state.artist} · Wavella`
          : `${state.title} · Wavella`
        : "Wavella";

      if (document.title !== windowTitle) {
        document.title = windowTitle;
      }

      const payload = JSON.stringify({
        type: "media",
        title: state.title,
        artist: state.artist,
        album: state.album,
        thumbnail: state.thumbnail,
        is_playing: state.isPlaying,
        current_time: state.currentTime,
        duration: state.duration,
        liked: Boolean(state.liked),
        ad: Boolean(document.querySelector("#movie_player.ad-showing")),
        window_title: windowTitle,
      });

      if (payload !== lastPayload) {
        lastPayload = payload;
        if (window.ipc && window.ipc.postMessage) {
          window.ipc.postMessage(payload);
        }
        // Only write to Supabase on track change or play/pause change (cuts ~1800 req/hr -> ~120 req/hr)
        const presenceSig = `${state.videoId || ""}|${state.title}|${state.artist}|${state.isPlaying ? 1 : 0}`;
        if (presenceSig !== window.__ytmLastPresenceSig) {
          window.__ytmLastPresenceSig = presenceSig;
          if (window.__ytmPublishPresence) window.__ytmPublishPresence(state);
        }
      }
    } catch (_) {}
  }

  // YouTube's own button can get out of step with the player (it shows "Play"
  // while music is playing, and clicking it does nothing), so act on the real
  // playback state through the player API and use the button only as a fallback.
  function playback(want) {
    const v = document.querySelector("video");
    const p = document.querySelector("#movie_player");
    const playing = Boolean(v && !v.paused && !v.ended);
    if (want === (playing ? "play" : "pause")) return;
    if (playing && p && typeof p.pauseVideo === "function") p.pauseVideo();
    else if (!playing && v && v.currentSrc && p && typeof p.playVideo === "function") p.playVideo();
    else clickButton("#play-pause-button");
  }
  window.__ytmPlayback = playback;
  window.__ytmMediaState = getMediaState;
  window.__ytmLang = () => (loadSettings().lang === "en" ? "en" : "tr");

  function adjustVolume(delta) {
    try {
      const step = Number(delta);
      if (!Number.isFinite(step) || step === 0) return;
      const p = document.querySelector("#movie_player");
      if (!p || typeof p.getVolume !== "function" || typeof p.setVolume !== "function") return;
      const cur = Number(p.getVolume());
      const next = Math.max(0, Math.min(100, Math.round((Number.isFinite(cur) ? cur : 0) + step)));
      if (step > 0 && typeof p.isMuted === "function" && p.isMuted() && typeof p.unMute === "function") {
        p.unMute();
      }
      p.setVolume(next);
      const slider = document.querySelector(
        "ytmusic-player-bar #volume-slider, ytmusic-player-bar #expand-volume-slider, ytmusic-miniplayer input#slider"
      );
      if (slider) {
        slider.value = next;
      }
    } catch (_) {}
  }
  window.__ytmVolume = adjustVolume;

  function trackControl(dir) {
    try {
      if (dir !== "next" && dir !== "prev") return;
      const btn = document.querySelector(dir === "prev" ? ".previous-button" : ".next-button");
      if (btn) {
        btn.click();
        return;
      }
      const p = document.querySelector("#movie_player");
      if (!p) return;
      if (dir === "prev" && typeof p.previousVideo === "function") p.previousVideo();
      else if (dir === "next" && typeof p.nextVideo === "function") p.nextVideo();
    } catch (_) {}
  }
  window.__ytmTrack = trackControl;

  function toggleMute() {
    try {
      const btn = document.querySelector(".volume");
      if (btn) {
        btn.click();
        return;
      }
      const p = document.querySelector("#movie_player");
      if (!p || typeof p.isMuted !== "function") return;
      if (p.isMuted()) {
        if (typeof p.unMute === "function") p.unMute();
      } else {
        if (typeof p.mute === "function") p.mute();
      }
    } catch (_) {}
  }
  window.__ytmMute = toggleMute;

  function getLikeRenderer() {
    return (
      document.querySelector("ytmusic-player-bar ytmusic-like-button-renderer") ||
      document.querySelector("ytmusic-miniplayer like-button-view-model")
    );
  }

  function isTrackLiked() {
    try {
      const likeRenderer = getLikeRenderer();
      if (!likeRenderer) return false;
      if (likeRenderer.tagName && likeRenderer.tagName.toLowerCase() === "like-button-view-model") {
        const btn = likeRenderer.querySelector("button[aria-pressed]");
        return Boolean(btn && btn.getAttribute("aria-pressed") === "true");
      }
      return likeRenderer.getAttribute("like-status") === "LIKE";
    } catch (_) {
      return false;
    }
  }

  function toggleLike() {
    try {
      const likeRenderer = getLikeRenderer();
      if (!likeRenderer) return;
      if (likeRenderer.tagName && likeRenderer.tagName.toLowerCase() === "like-button-view-model") {
        const btn = likeRenderer.querySelector("button[aria-pressed], button");
        if (btn) btn.click();
        return;
      }
      const btn = likeRenderer.querySelector(
        "#button-shape-like button, .like button, button.like, tp-yt-paper-icon-button.like, yt-button-shape#button-shape-like button"
      );
      if (btn) btn.click();
    } catch (_) {}
  }
  window.__ytmLike = toggleLike;

  function clickButton(selector) {
    const btn = document.querySelector(selector);
    if (btn) btn.click();
  }

  window.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    const isTyping =
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      (e.target && e.target.isContentEditable);

    if (e.ctrlKey && !e.altKey && !e.shiftKey) {
      switch (e.key) {
        case ",":
          e.preventDefault();
          if (window.__ytmOpenSettings) window.__ytmOpenSettings();
          break;
        case "ArrowRight":
          if (isTyping) break;
          e.preventDefault();
          trackControl("next");
          break;
        case "ArrowLeft":
          if (isTyping) break;
          e.preventDefault();
          trackControl("prev");
          break;
        case "m":
        case "M":
          e.preventDefault();
          toggleMute();
          break;
      }
    } else if (!isTyping && e.code === "Space") {
      if (tag === "BODY" || tag === "HTML") {
        e.preventDefault();
        playback("toggle");
      }
    }
  });

  let attachedVideo = null;
  function attachVideoEvents() {
    const v = document.querySelector("video");
    if (v && v !== attachedVideo) {
      attachedVideo = v;
      ["play", "pause", "loadedmetadata", "ended"].forEach((ev) => {
        v.addEventListener(ev, syncState);
      });
      v.addEventListener("timeupdate", checkSleep);
      v.addEventListener("seeked", () => {
        syncState();
        if (window.__ytmPublishPresence) window.__ytmPublishPresence(getMediaState(), true);
      });
    }
  }

  function start() {
    const s = loadSettings();
    applySettings(s);
    sendSettings(s);
    sendHotkeys(s.hotkeys);
    syncState();
    attachVideoEvents();
    setInterval(() => {
      attachVideoEvents();
      syncState();
    }, 1000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
