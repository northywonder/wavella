(function () {
  // The script is injected into every frame and page (sign-in, embedded frames)
  if (window.top !== window || location.hostname !== "music.youtube.com") return;

  window.__ytmAppVersion = "__APP_VERSION__";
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

  const i18n = () => window.__ytmI18n;
  function normLang(lang) {
    const mod = i18n();
    return mod ? mod.normalize(lang) : "en";
  }
  function langDir(lang) {
    const mod = i18n();
    return mod ? mod.dir(lang) : "ltr";
  }
  function getT(lang) {
    const mod = i18n();
    const en = (mod && mod.strings && mod.strings.en) || {};
    if (!mod || !mod.strings) return en;
    const code = normLang(lang);
    return code === "en" ? en : Object.assign({}, en, mod.strings[code]);
  }

  const EQ_BAND_DEFS = [
    { freq: 60, type: "lowshelf", label: "60 Hz" },
    { freq: 230, type: "peaking", label: "230 Hz" },
    { freq: 910, type: "peaking", label: "910 Hz" },
    { freq: 3600, type: "peaking", label: "3.6 kHz" },
    { freq: 14000, type: "highshelf", label: "14 kHz" },
  ];
  const EQ_PRESET_VALUES = {
    off: [0, 0, 0, 0, 0],
    bass: [6, 4, 0, -1, -2],
    vocal: [-2, 0, 4, 3, 1],
    rock: [4, 2, -1, 3, 4],
    electronic: [5, 3, 0, 2, 5],
    acoustic: [3, 2, 1, 2, 3],
  };

  function sanitizeEqBands(raw) {
    const out = [0, 0, 0, 0, 0];
    if (!Array.isArray(raw)) return out;
    for (let i = 0; i < 5; i++) {
      const n = Number(raw[i]);
      if (Number.isFinite(n)) {
        out[i] = Math.round(Math.max(-12, Math.min(12, n)) * 2) / 2;
      }
    }
    return out;
  }

  function sanitizeEqPreset(preset) {
    const p = String(preset || "off").trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(EQ_PRESET_VALUES, p) || p === "custom" ? p : "off";
  }

  function hasActiveEq(bands) {
    return Array.isArray(bands) && bands.some((v) => Number.isFinite(Number(v)) && Number(v) !== 0);
  }

  function formatDb(v) {
    const n = Math.round((Number(v) || 0) * 2) / 2;
    return (n > 0 ? "+" : "") + n + " dB";
  }

  const defaultSettings = {
    minimize_to_tray: true,
    close_to_tray: true,
    eq_enabled: true,
    eq_preset: "off",
    eq_bands: [0, 0, 0, 0, 0],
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
    lang: "en",
    hotkeys: { ...defaultHotkeys },
  };

  function detectDefaultLang() {
    try {
      const fromWindows = "__DEFAULT_LANG__"; // filled in by the app
      const mod = i18n();
      if (mod && mod.langs.some((l) => l.code === fromWindows)) return fromWindows;
      return normLang(navigator.language);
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
          eq_preset: sanitizeEqPreset(parsed.eq_preset),
          eq_bands: sanitizeEqBands(parsed.eq_bands),
          lang: parsed.lang ? normLang(parsed.lang) : detectDefaultLang(),
          hotkeys: { ...defaultHotkeys, ...(parsed.hotkeys || {}) },
        };
      }
    } catch (_) {}
    return {
      ...defaultSettings,
      eq_bands: [0, 0, 0, 0, 0],
      lang: detectDefaultLang(),
      hotkeys: { ...defaultHotkeys },
    };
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
    const t = getT(lang);
    if (!combo) return t.hkUnbound;
    return combo
      .split("+")
      .map((part) => t["hkKey_" + part] || part)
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
            lang: normLang(s.lang),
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

      const initialLang = loadSettings().lang || "en";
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
      let checkUpdInFlight = false;
      checkUpdBtn.addEventListener("click", () => {
        const t = getT(loadSettings().lang);
        checkUpdInFlight = true;
        checkUpdBtn.textContent = t.updChecking;
        if (window.ipc && window.ipc.postMessage) {
          window.ipc.postMessage(JSON.stringify({ type: "check_update" }));
        }
      });
      let checkUpdTimer = null;
      window.__ytmUpdateCheckStatus = (status, ver) => {
        checkUpdInFlight = false;
        const s = loadSettings();
        const t = getT(s.lang);
        if (status === "latest") checkUpdBtn.textContent = t.updLatest;
        else if (status === "available") {
          const badge = isProActive() ? t.updateBadge : t.updateBadgeFree;
          checkUpdBtn.textContent = badge + (ver ? " (" + ver + ")" : "");
        } else if (status === "pro_required") checkUpdBtn.textContent = t.proFeature;
        else checkUpdBtn.textContent = t.updErr;
        if (checkUpdTimer) clearTimeout(checkUpdTimer);
        checkUpdTimer = setTimeout(() => {
          checkUpdTimer = null;
          checkUpdBtn.textContent = getT(loadSettings().lang).checkUpd;
        }, 3500);
      };

      const langSelect = el("select", { class: "ytm-select", id: "ytm-opt-lang" });
      for (const l of (i18n() ? i18n().langs : [{ code: "en", name: "English" }])) {
        langSelect.appendChild(el("option", { value: l.code, text: l.name }));
      }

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
      const cancelHotkeyRecording = () => {
        if (!recordingKey) return;
        const lang = loadSettings().lang;
        const activeBtn = hkButtons[recordingKey];
        if (activeBtn) {
          activeBtn.classList.remove("recording");
          activeBtn.textContent = displayKeyCombo(draftHotkeys[recordingKey], lang);
        }
        recordingKey = null;
      };

      const hkRows = hkDefs.map((d) => {
        const b = el("button", {
          class: "ytm-hk-btn",
          text: displayKeyCombo(draftHotkeys[d.key], initialLang),
        });
        b.addEventListener("click", () => {
          const lang = loadSettings().lang;
          const t = getT(lang);
          cancelHotkeyRecording();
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
        cancelHotkeyRecording();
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
        // Non-recording Escape is handled in the single document dialog listener below
        if (!recordingKey) return;
        e.preventDefault();
        e.stopPropagation();
        const lang = loadSettings().lang;
        if (e.key === "Escape") {
          cancelHotkeyRecording();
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
      const langTitleNode = el("span", { text: t0.langLabel });
      const accentTitleNode = el("div", { style: "font-size: 13px; font-weight: 600;", text: t0.accentTitle });

      const langRow = el("div", { class: "ytm-setting-row" }, [
        el("div", { class: "ytm-setting-label" }, [langTitleNode]),
        langSelect,
      ]);

      const eqTitleNode = el("span", { class: "ytm-eq-title", text: t0.eqTitle });
      const eqPresetSelect = el("select", { class: "ytm-select ytm-eq-preset", id: "ytm-opt-eq-preset", "aria-label": t0.eqPresetLabel });
      const eqPresetKeys = [
        ["off", "eqPresetOff"],
        ["bass", "eqPresetBass"],
        ["vocal", "eqPresetVocal"],
        ["rock", "eqPresetRock"],
        ["electronic", "eqPresetElectronic"],
        ["acoustic", "eqPresetAcoustic"],
        ["custom", "eqPresetCustom"],
      ];
      const eqPresetOpts = eqPresetKeys.map(([val, key]) => {
        const opt = el("option", { value: val, text: t0[key] });
        eqPresetSelect.appendChild(opt);
        return { key, opt };
      });
      const eqResetBtn = el("button", { class: "ytm-hk-reset ytm-eq-reset", type: "button", text: t0.eqReset, "aria-label": t0.eqReset });
      let eqSaveTimer = null;
      const eqSliders = [];
      const eqDbLabels = [];

      const renderEqControls = (preset, bands) => {
        const cleanBands = sanitizeEqBands(bands);
        eqPresetSelect.value = sanitizeEqPreset(preset);
        for (let i = 0; i < 5; i++) {
          eqSliders[i].value = String(cleanBands[i]);
          const txt = formatDb(cleanBands[i]);
          eqDbLabels[i].textContent = txt;
          eqSliders[i].setAttribute("aria-valuetext", txt);
        }
      };

      const saveEqNow = (preset, bands) => {
        if (eqSaveTimer) {
          clearTimeout(eqSaveTimer);
          eqSaveTimer = null;
        }
        const cur = loadSettings();
        cur.eq_preset = sanitizeEqPreset(preset);
        cur.eq_bands = sanitizeEqBands(bands);
        saveSettings(cur);
      };

      const scheduleEqSave = (preset, bands) => {
        if (eqSaveTimer) clearTimeout(eqSaveTimer);
        eqSaveTimer = setTimeout(() => {
          eqSaveTimer = null;
          saveEqNow(preset, bands);
        }, 200);
      };

      const eqBandsWrap = el("div", { class: "ytm-eq-bands", dir: "ltr" }, EQ_BAND_DEFS.map((def, i) => {
        const dbLbl = el("span", { class: "ytm-eq-db", text: "0 dB" });
        const slider = el("input", {
          class: "ytm-eq-slider",
          type: "range",
          min: "-12",
          max: "12",
          step: "0.5",
          value: "0",
          "aria-label": def.label,
          "aria-valuetext": "0 dB",
        });
        slider.addEventListener("input", () => {
          const bands = eqSliders.map((s) => Number(s.value));
          renderEqControls("custom", bands);
          applyAudioGraph(loadSettings().audio_compressor, bands, true);
          scheduleEqSave("custom", bands);
        });
        slider.addEventListener("change", () => {
          const bands = eqSliders.map((s) => Number(s.value));
          renderEqControls("custom", bands);
          applyAudioGraph(loadSettings().audio_compressor, bands, true);
          saveEqNow("custom", bands);
        });
        eqDbLabels.push(dbLbl);
        eqSliders.push(slider);
        return el("div", { class: "ytm-eq-band" }, [
          dbLbl,
          slider,
          el("span", { class: "ytm-eq-freq", text: def.label }),
        ]);
      }));

      eqPresetSelect.addEventListener("change", () => {
        const preset = sanitizeEqPreset(eqPresetSelect.value);
        const bands = EQ_PRESET_VALUES[preset] ? [...EQ_PRESET_VALUES[preset]] : eqSliders.map((s) => Number(s.value));
        renderEqControls(preset, bands);
        applyAudioGraph(loadSettings().audio_compressor, bands, true);
        saveEqNow(preset, bands);
      });

      eqResetBtn.addEventListener("click", () => {
        const bands = [0, 0, 0, 0, 0];
        renderEqControls("off", bands);
        applyAudioGraph(loadSettings().audio_compressor, bands, true);
        saveEqNow("off", bands);
      });

      const eqSection = el("div", { class: "ytm-eq-section" }, [
        el("div", { class: "ytm-eq-header" }, [
          eqTitleNode,
          el("div", { class: "ytm-eq-controls" }, [eqPresetSelect, eqResetBtn]),
        ]),
        eqBandsWrap,
      ]);

      const leftCol = el("div", { class: "ytm-col" }, [
        langRow,
        minTrayObj.row,
        closeTrayObj.row,
        notifyObj.row,
        eqObj.row,
        ambientObj.row,
        autoConfirmObj.row,
        compObj.row,
        eqSection,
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
          el("a", { href: "https://github.com/northywonder/wavella", target: "_blank", rel: "noopener", title: "github.com/northywonder/wavella", text: "NorthyWonder" }),
        ]),
      ]);

      const modal = el("div", { id: "ytm-settings-modal", role: "dialog", "aria-modal": "true" }, [
        el("div", { class: "ytm-modal-header", style: "margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid rgba(255,255,255,0.07);" }, [
          el("div", { class: "ytm-modal-title" }, [modalTitleAccent, modalTitleBrand, modalTitleSub]),
          closeBtn,
        ]),
        el("div", { class: "ytm-modal-grid" }, [leftCol, rightCol]),
      ]);

      const overlay = el("div", { id: "ytm-settings-overlay" }, [modal]);
      document.body.appendChild(overlay);

      // Shared accessible dialog focus-trap & Escape-to-close helpers
      let lastFocusBeforeDialog = null;
      const FOCUSABLE_SEL = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
      function getOpenDialog() {
        const j = document.getElementById("ytm-join-confirm-overlay");
        if (j && j.classList.contains("open")) return j.querySelector("#ytm-join-confirm-modal");
        const u = document.getElementById("ytm-update-overlay");
        if (u && u.classList.contains("open")) return u.querySelector("#ytm-update-modal");
        if (overlay.classList.contains("open")) return modal;
        const fp = document.getElementById("ytm-friends-panel");
        if (fp && fp.classList.contains("open")) return fp;
        return null;
      }
      function focusFirstIn(container) {
        if (!container) return;
        const els = Array.from(container.querySelectorAll(FOCUSABLE_SEL)).filter((n) => n.offsetParent !== null);
        if (els.length > 0) els[0].focus();
      }
      function restoreDialogFocus() {
        const prev = lastFocusBeforeDialog;
        lastFocusBeforeDialog = null;
        if (prev && typeof prev.focus === "function" && prev.isConnected) {
          try { prev.focus(); } catch (_) {}
        }
      }
      document.addEventListener("keydown", (e) => {
        const dlg = getOpenDialog();
        if (e.key === "Escape") {
          if (dlg) {
            if (dlg.id === "ytm-join-confirm-modal") {
              const ov = document.getElementById("ytm-join-confirm-overlay");
              if (ov) ov.classList.remove("open");
              restoreDialogFocus();
              e.preventDefault();
              e.stopPropagation();
            } else if (dlg.id === "ytm-update-modal") {
              const ov = document.getElementById("ytm-update-overlay");
              const cancel = document.getElementById("ytm-upd-cancel");
              if (ov && !updateInFlight && (!cancel || !cancel.disabled)) {
                ov.classList.remove("open");
                restoreDialogFocus();
                e.preventDefault();
                e.stopPropagation();
              }
            } else if (dlg.id === "ytm-settings-modal") {
              closeModal();
              e.preventDefault();
              e.stopPropagation();
            } else if (dlg.id === "ytm-friends-panel") {
              dlg.classList.remove("open");
              restoreDialogFocus();
              e.preventDefault();
              e.stopPropagation();
            }
            return;
          }
          const tag = (e.target && e.target.tagName) || "";
          const isTyping =
            tag === "INPUT" ||
            tag === "TEXTAREA" ||
            (e.target && e.target.isContentEditable);
          if (!isTyping) {
            const ap = document.getElementById("ytm-audio-popover");
            if (ap && ap.classList.contains("open") && window.__ytmCloseAudioPop) {
              window.__ytmCloseAudioPop();
              e.preventDefault();
              e.stopPropagation();
            }
          }
          return;
        }
        if (!dlg) return;
        if (e.key === "Tab") {
          const items = Array.from(dlg.querySelectorAll(FOCUSABLE_SEL)).filter((n) => n.offsetParent !== null);
          if (items.length === 0) return;
          const first = items[0];
          const last = items[items.length - 1];
          if (e.shiftKey) {
            if (document.activeElement === first || !dlg.contains(document.activeElement)) {
              e.preventDefault();
              last.focus();
            }
          } else if (document.activeElement === last || !dlg.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }, true);

      const closeModal = () => {
        cancelHotkeyRecording();
        overlay.classList.remove("open");
        restoreDialogFocus();
      };
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeModal();
      });
      closeBtn.addEventListener("click", closeModal);

      const applyModalLanguage = (lang) => {
        const t = getT(lang);
        const dir = langDir(lang);
        modal.setAttribute("dir", dir);
        const updModal = document.getElementById("ytm-update-modal");
        if (updModal) {
          updModal.setAttribute("dir", dir);
          if (pendingVersion && !updateInFlight && !updateFailedShown) syncUpdateModalContent();
        }
        const fPanelEl = document.getElementById("ytm-friends-panel");
        if (fPanelEl) fPanelEl.setAttribute("dir", dir);
        const aPopEl = document.getElementById("ytm-audio-popover");
        if (aPopEl) aPopEl.setAttribute("dir", dir);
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
        eqTitleNode.textContent = t.eqTitle;
        eqPresetSelect.setAttribute("aria-label", t.eqPresetLabel);
        eqPresetOpts.forEach((o) => { o.opt.textContent = t[o.key]; });
        eqResetBtn.textContent = t.eqReset;
        eqResetBtn.setAttribute("aria-label", t.eqReset);
        if (window.__ytmUpdateOfflineLang) window.__ytmUpdateOfflineLang(lang);
        startWinObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.startWin;
        startWinObj.row.querySelector(".ytm-setting-sub").textContent = t.startWinSub;
        discordObj.row.querySelector(".ytm-setting-label span:first-child").textContent = t.discordRpc;
        discordObj.row.querySelector(".ytm-setting-sub").textContent = t.discordRpcSub;
        if (checkUpdInFlight) checkUpdBtn.textContent = t.updChecking;
        else if (!checkUpdTimer) checkUpdBtn.textContent = t.checkUpd;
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
      const syncModalControls = (resetHotkeys) => {
        const s = loadSettings();
        minTrayObj.input.checked = Boolean(s.minimize_to_tray);
        closeTrayObj.input.checked = Boolean(s.close_to_tray);
        notifyObj.input.checked = Boolean(s.track_notify);
        eqObj.input.checked = Boolean(s.eq_enabled);
        ambientObj.input.checked = Boolean(s.ambient_mode);
        autoConfirmObj.input.checked = Boolean(s.auto_confirm);
        compObj.input.checked = Boolean(s.audio_compressor);
        renderEqControls(s.eq_preset, s.eq_bands);
        startWinObj.input.checked = Boolean(s.start_with_windows);
        discordObj.input.checked = Boolean(s.discord_rpc);
        langSelect.value = normLang(s.lang);
        accentBtns.forEach((b) =>
          b.classList.toggle("active", b.getAttribute("data-accent") === s.accent)
        );
        // Only discard unsaved hotkey drafts when explicitly resetting (e.g. modal open)
        if (resetHotkeys) {
          cancelHotkeyRecording();
          draftHotkeys = { ...s.hotkeys };
          hkDefs.forEach((d) => hkButtons[d.key].classList.remove("recording"));
        }
        applyModalLanguage(normLang(s.lang));
      };

      const selectLang = (lang) => {
        const cur = loadSettings();
        cur.lang = normLang(lang);
        saveSettings(cur);
        syncModalControls();
      };

      langSelect.addEventListener("change", () => {
        selectLang(langSelect.value);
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
        lastFocusBeforeDialog = document.activeElement;
        syncModalControls(true);
        overlay.classList.add("open");
        setTimeout(() => focusFirstIn(modal), 0);
      };

      btn.addEventListener("click", () => window.__ytmOpenSettings());

      function insertBeforeIfNeeded(parent, node, ref) {
        if (!parent || !node || !ref || ref.parentElement !== parent) return;
        if (node.parentElement !== parent || node.nextElementSibling !== ref) {
          parent.insertBefore(node, ref);
        }
      }

      // In-app Update Badge (shown left of Friends, or Settings gear if absent)
      let pendingVersion = "";
      let updateInFlight = false;
      let updateFailedShown = false;
      let lastUpdPro = null;
      let lastUpdLang = "";
      let lastUpdVer = "";
      function syncUpdateModalContent() {
        const ov = document.getElementById("ytm-update-overlay");
        if (!ov) return;
        const lang = loadSettings().lang;
        const tt = getT(lang);
        const pro = isProActive();
        lastUpdPro = pro;
        lastUpdLang = lang;
        lastUpdVer = pendingVersion;
        ov.querySelector(".ytm-modal-title").textContent = tt.updateTitle;
        ov.querySelector(".ytm-update-msg").textContent = (pro ? tt.updateConfirm : tt.updateConfirmFree).replace("{v}", pendingVersion);
        const yes = ov.querySelector("#ytm-upd-yes");
        const cancel = ov.querySelector("#ytm-upd-cancel");
        yes.textContent = pro ? tt.updateYes : tt.updateDownloadBtn;
        yes.disabled = false;
        cancel.disabled = false;
        cancel.textContent = tt.updateCancel;
      }
      function ensureUpdateUI() {
        if (!pendingVersion) return;
        const lang = loadSettings().lang;
        const t = getT(lang);
        const pro = isProActive();
        const badgeText = pro ? t.updateBadge : t.updateBadgeFree;
        let ubtn = document.getElementById("ytm-update-btn");
        if (!ubtn) {
          ubtn = el("button", { id: "ytm-update-btn", text: badgeText });
          ubtn.addEventListener("click", () => {
            const ov = document.getElementById("ytm-update-overlay");
            if (ov) {
              if (!updateInFlight) {
                updateFailedShown = false;
                syncUpdateModalContent();
              }
              lastFocusBeforeDialog = document.activeElement;
              ov.classList.add("open");
              setTimeout(() => focusFirstIn(ov.querySelector("#ytm-update-modal")), 0);
            }
          });
        } else if (ubtn.textContent !== badgeText) {
          ubtn.textContent = badgeText;
        }
        const nr = document.querySelector("ytmusic-nav-bar .right-content");
        const fb = document.getElementById("ytm-friends-btn");
        const gb = document.getElementById("ytm-settings-btn");
        const ref = (fb && fb.parentElement === nr) ? fb : (gb && gb.parentElement === nr ? gb : null);
        insertBeforeIfNeeded(nr, ubtn, ref);

        if (!document.getElementById("ytm-update-overlay")) {
          const yesBtn = el("button", { id: "ytm-upd-yes", class: "ytm-hk-save", text: pro ? t.updateYes : t.updateDownloadBtn });
          const cancelBtn = el("button", { id: "ytm-upd-cancel", class: "ytm-hk-reset", text: t.updateCancel });
          const msgEl = el("div", { class: "ytm-update-msg", text: (pro ? t.updateConfirm : t.updateConfirmFree).replace("{v}", pendingVersion) });
          const uOverlay = el("div", { id: "ytm-update-overlay" }, [
            el("div", { id: "ytm-update-modal", role: "dialog", "aria-modal": "true", dir: langDir(lang) }, [
              el("div", { class: "ytm-modal-title", text: t.updateTitle }),
              msgEl,
              el("div", { class: "ytm-update-actions" }, [yesBtn, cancelBtn]),
            ]),
          ]);
          lastUpdPro = pro;
          lastUpdLang = lang;
          lastUpdVer = pendingVersion;
          uOverlay.addEventListener("click", (e) => {
            if (e.target === uOverlay) {
              if (!updateInFlight) updateFailedShown = false;
              uOverlay.classList.remove("open");
              restoreDialogFocus();
            }
          });
          cancelBtn.addEventListener("click", () => {
            if (!updateInFlight) updateFailedShown = false;
            uOverlay.classList.remove("open");
            restoreDialogFocus();
          });
          yesBtn.addEventListener("click", () => {
            const tt = getT(loadSettings().lang);
            if (isProActive()) {
              updateInFlight = true;
              updateFailedShown = false;
              msgEl.textContent = tt.updateDownloading;
              yesBtn.disabled = true;
              cancelBtn.disabled = true;
              if (window.ipc && window.ipc.postMessage) {
                window.ipc.postMessage(JSON.stringify({ type: "do_update" }));
              }
            } else {
              if (window.ipc && window.ipc.postMessage) {
                window.ipc.postMessage(JSON.stringify({ type: "open_releases_url" }));
              }
              updateFailedShown = false;
              uOverlay.classList.remove("open");
              restoreDialogFocus();
            }
          });
          document.body.appendChild(uOverlay);
        } else if (
          document.getElementById("ytm-update-overlay").classList.contains("open") &&
          !updateInFlight &&
          !updateFailedShown &&
          (pro !== lastUpdPro || lang !== lastUpdLang || pendingVersion !== lastUpdVer)
        ) {
          syncUpdateModalContent();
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
      window.__ytmUpdateFailed = (reason) => {
        updateInFlight = false;
        updateFailedShown = true;
        const ov = document.getElementById("ytm-update-overlay");
        if (!ov) return;
        const tt = getT(loadSettings().lang);
        ov.querySelector(".ytm-update-msg").textContent =
          reason === "verify" ? (tt.updateFailedVerify || tt.updateFailed) : tt.updateFailed;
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
        return Math.max(1, Math.ceil((proTrialEnds * 1000 - Date.now()) / 86400000));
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
        const t = getT(lang);
        return {
          free: t.proFree,
          active: t.proActive,
          freeNote: t.proFreeNote,
          desc: t.proDesc,
          trialBtn: t.proTrialBtn,
          trialNote: t.proTrialNote,
          trialPill: (d) => (d === 1 ? t.proTrialPillOne : t.proTrialPillMany).replace("{d}", d),
          trialOver: t.proTrialOver,
          trialStarting: t.proTrialStarting,
          trialStarted: t.proTrialStarted,
          trialEnded: t.proTrialEnded,
          trialUsed: t.proTrialUsed,
          trialUnavailable: t.proTrialUnavailable,
          activate: t.proActivate,
          remove: t.proRemove,
          verifying: t.proVerifying,
          errEmpty: t.proErrEmpty,
          errNotFound: t.proErrNotFound,
          errRevoked: t.proErrRevoked,
          errMax: t.proErrMax,
          errNet: t.proErrNet,
          ok: t.proOk,
          buyBtn: t.proBuyBtn,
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
          activeProMsgEl.textContent = pt.verifying;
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
          proKeyInput.value = "";
          const fli = document.querySelector("#ytm-friends-panel .ytm-pro-row .ytm-input");
          if (fli) fli.value = "";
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
        document.querySelectorAll(".ytm-pro-msg, .ytm-hk-saved, #ytm-friends-panel .ytm-fr-status").forEach((n) => { n.textContent = ""; });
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
        insertBeforeIfNeeded(nr, fBtn, gb);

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
            nickBadge.appendChild(el("bdi", { dir: "ltr", text: "@" + nick }));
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
        const frLockBtn = el("button", { class: "ytm-fr-btn", type: "button", text: proText(sInit.lang).activate });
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

        const fPanel = el("div", { id: "ytm-friends-panel", role: "dialog", "aria-modal": "true", dir: langDir(sInit.lang) }, [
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
        const ONLINE_MS = 150000; // versions before 4.2.1 may report only every 120s
        window.__ytmFriendsReady = () => {
          const s = loadSettings();
          return isProActive() && Boolean(s.friend_nick && s.device_secret);
        };
        window.__ytmMyNick = () => loadSettings().friend_nick || "";
        window.__ytmRefreshPro = () => {
          if (window.ipc && window.ipc.postMessage) {
            window.ipc.postMessage(JSON.stringify({ type: "pro_refresh" }));
          }
        };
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

        async function runFriendRowAction(row, rpcName, body, isRetry) {
          const btns = row.querySelectorAll("button");
          btns.forEach((b) => { b.disabled = true; });
          const failRow = () => {
            showNetError();
            btns.forEach((b) => { b.disabled = false; });
          };
          try {
            const res = await fetch(`${BUILTIN_SB_URL}/rest/v1/rpc/${rpcName}`, {
              method: "POST",
              headers: sbHeaders(),
              signal: AbortSignal.timeout(8000),
              body: JSON.stringify(body),
            });
            const data = res.ok ? await res.json().catch(() => null) : null;
            if (!isRetry && retryNickSession(data, `row:${rpcName}:${body && body.p_id || ""}`, () => {
              const cur = loadSettings();
              const nextBody = cur.device_secret ? { ...body, p_secret: cur.device_secret } : body;
              runFriendRowAction(row, rpcName, nextBody, true);
            }, failRow)) {
              statusEl.textContent = "…";
              return;
            }
            if (!data || !data.ok) throw new Error("rejected");
            refreshFriends();
          } catch (_) {
            failRow();
          }
        }

        let friendsRefreshSeq = 0;
        let pendingRemoveId = null;
        let pendingRemoveTimer = null;
        function clearPendingRemove() {
          pendingRemoveId = null;
          if (pendingRemoveTimer) {
            clearTimeout(pendingRemoveTimer);
            pendingRemoveTimer = null;
          }
        }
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

          // Friends list and requests are Pro-only; skip the request when inactive
          if (!isProActive()) {
            listEl.textContent = "";
            liveFriendNodes = [];
            return;
          }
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
            if (retryNickSession(frData, "refresh:friends", () => refreshFriends(), () => {
              listEl.textContent = "";
              listEl.appendChild(el("div", { class: "ytm-fr-status", text: proText(loadSettings().lang).errNet }));
            })) {
              listEl.appendChild(el("div", { class: "ytm-fr-status", text: "…" }));
              return;
            }
            if (!frData) throw new Error("no answer"); // not the same as having no friends
            const rels = frData && frData.ok && Array.isArray(frData.friendships) ? frData.friendships : [];
            const profsAll = frData && frData.ok && Array.isArray(frData.profiles) ? frData.profiles : [];
            if (pendingRemoveId && !rels.some((r) => r.status === "accepted" && r.id === pendingRemoveId)) {
              clearPendingRemove();
            }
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
              online: Boolean(p.updated_at) && freshNow - Date.parse(p.updated_at) < ONLINE_MS,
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
                  const isStale = !lastMs || (nowMs - lastMs) > ONLINE_MS;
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
                  const isPendingRemove = Boolean(rel && pendingRemoveId === rel.id);
                  const removeBtn = el("button", {
                    type: "button",
                    class: "ytm-fr-btn ghost ytm-fr-remove",
                    text: isPendingRemove ? t.frRemoveSure : "×",
                    title: t.frRemove,
                    "aria-label": `${t.frRemove}: ${p.nick}`,
                  });
                  removeBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    if (!rel) return;
                    if (pendingRemoveId !== rel.id) {
                      // The second click confirms; state lives outside the list so 15s refresh keeps it
                      clearPendingRemove();
                      listEl.querySelectorAll(".ytm-fr-remove").forEach((b) => { b.textContent = "×"; });
                      pendingRemoveId = rel.id;
                      removeBtn.textContent = t.frRemoveSure;
                      pendingRemoveTimer = setTimeout(() => {
                        if (pendingRemoveId === rel.id) {
                          clearPendingRemove();
                          removeBtn.textContent = "×";
                        }
                      }, 4000);
                      return;
                    }
                    clearPendingRemove();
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
          if (nowPro && !wasProForInvitePoll) {
            pollIncomingInvites();
            // Pro was activated inside the open panel: fill the list right away
            const fp = document.getElementById("ytm-friends-panel");
            if (fp && fp.classList.contains("open")) refreshFriends();
          }
          if (!nowPro) window.__ytmSetWaiting("friend", []);
          wasProForInvitePoll = nowPro;
          if (pendingVersion) ensureUpdateUI();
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

        // Heartbeat: 30s while playing & visible, else 40s. In a hidden silent window the browser engine
        // runs this timer only once a minute: 60s used to become 120s, longer than the old 90s online limit.
        let presenceHeartbeatTimer = null;
        function nextPresenceDelay() {
          const st = getMediaState();
          return (st && st.isPlaying && !document.hidden) ? 30000 : 40000;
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
        // Not on "beforeunload": a page reload is not going offline. The app calls this when it quits.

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

        let authRefreshInFlight = false;
        let pendingAuthRetries = [];
        let pendingAuthTimer = null;
        function clearPendingAuthRetry() {
          if (pendingAuthTimer) {
            clearTimeout(pendingAuthTimer);
            pendingAuthTimer = null;
          }
          authRefreshInFlight = false;
          const items = pendingAuthRetries;
          pendingAuthRetries = [];
          return items;
        }
        function failPendingAuthRetry() {
          const items = clearPendingAuthRetry();
          for (const p of items) {
            if (p && p.onFail) p.onFail();
          }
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
            const items = clearPendingAuthRetry();
            if (items.length > 0) {
              for (const p of items) {
                if (p && p.run) p.run();
              }
              return;
            }
            if (fPanel.classList.contains("open")) refreshFriends();
            else pollIncomingInvites();
            return;
          }
          if (!claimed && (authRefreshInFlight || pendingAuthRetries.length > 0)) {
            failPendingAuthRetry();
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
        function queueAuthRetry(key, onRenewed, onFail) {
          if (!onRenewed) return;
          if (key && pendingAuthRetries.some((p) => p.key === key)) return;
          pendingAuthRetries.push({ key: key || "", run: onRenewed, onFail: onFail || null });
        }
        function retryNickSession(data, key, onRenewed, onFail) {
          if (!isProActive() || !data || data.ok || data.error !== "unauthorized") return false;
          // If a session refresh is already in flight, queue this action instead of failing or duplicating
          if (authRefreshInFlight) {
            queueAuthRetry(key, onRenewed, onFail);
            return true;
          }
          if (Date.now() - lastNickRetry < 60000) return false;
          lastNickRetry = Date.now();
          authRefreshInFlight = true;
          claimedNick = false;
          queueAuthRetry(key, onRenewed, onFail);
          if (pendingAuthTimer) clearTimeout(pendingAuthTimer);
          pendingAuthTimer = setTimeout(() => {
            failPendingAuthRetry();
          }, 10000);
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
        async function sendFriendRequest(target, isRetry) {
          const cur = loadSettings();
          if (!target || !cur.friend_nick) {
            addBtn.disabled = false;
            return;
          }
          addBtn.disabled = true;
          const failAdd = () => {
            addBtn.disabled = false;
            showNetError();
          };
          const res = await fetch(`${BUILTIN_SB_URL}/rest/v1/rpc/send_friend_request`, {
            method: "POST",
            headers: sbHeaders(),
            body: JSON.stringify({ p_nick: cur.friend_nick, p_secret: cur.device_secret || "", p_target: target }),
          }).catch(() => null);
          if (!res) { failAdd(); return; }
          const data = res.ok ? await res.json().catch(() => null) : null;
          if (!isRetry && retryNickSession(data, `send:${target}`, () => sendFriendRequest(target, true), failAdd)) {
            statusEl.textContent = "…";
            addBtn.disabled = false;
            return;
          }
          addBtn.disabled = false;
          if (!data || !data.ok) {
            statusEl.textContent = "@" + target + " " + getT(cur.lang).frAddFailed;
            return;
          }
          const t = getT(cur.lang);
          addInput.value = "";
          statusEl.textContent = `${t.frSent} → @${target} ✓`;
          refreshFriends();
        }
        addBtn.addEventListener("click", () => {
          const target = addInput.value.trim().toLowerCase().replace(/^@/, "");
          sendFriendRequest(target, false);
        });

        shareObj.input.addEventListener("change", () => {
          const cur = loadSettings();
          cur.share_activity = shareObj.input.checked;
          saveSettings(cur);
        });

        fBtn.addEventListener("click", () => {
          const opening = !fPanel.classList.contains("open");
          if (opening) lastFocusBeforeDialog = document.activeElement;
          fPanel.classList.toggle("open");
          if (opening) {
            refreshFriends();
            setTimeout(() => focusFirstIn(fPanel), 0);
          } else {
            restoreDialogFocus();
          }
        });
        fClose.addEventListener("click", () => {
          fPanel.classList.remove("open");
          restoreDialogFocus();
        });
        window.__ytmRefreshFriendsBtn = () => {
          const nr2 = document.querySelector("ytmusic-nav-bar .right-content");
          const gb2 = document.getElementById("ytm-settings-btn");
          insertBeforeIfNeeded(nr2, fBtn, gb2);
        };

        // Deep-link confirmation dialog (wavella://join/CODE) — never joins silently
        let joinConfirmCode = "";
        window.__ytmPromptJoinCode = (rawCode) => {
          const code = String(rawCode || "").trim().toUpperCase();
          if (!/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(code)) return;
          joinConfirmCode = code;
          const t = getT(loadSettings().lang);
          let jOv = document.getElementById("ytm-join-confirm-overlay");
          if (!jOv) {
            const titleEl = el("div", { class: "ytm-modal-title", id: "ytm-jc-title" });
            const hintEl = el("div", { class: "ytm-jc-hint", id: "ytm-jc-hint" });
            const nameInput = el("input", {
              type: "text",
              id: "ytm-jc-name",
              class: "ytm-input",
              maxlength: "24",
            });
            const yesBtn = el("button", { type: "button", id: "ytm-jc-yes", class: "ytm-hk-save" });
            const noBtn = el("button", { type: "button", id: "ytm-jc-no", class: "ytm-hk-reset" });
            const jModal = el("div", {
              id: "ytm-join-confirm-modal",
              role: "dialog",
              "aria-modal": "true",
              "aria-labelledby": "ytm-jc-title",
            }, [
              titleEl,
              hintEl,
              nameInput,
              el("div", { class: "ytm-update-actions" }, [yesBtn, noBtn]),
            ]);
            jOv = el("div", { id: "ytm-join-confirm-overlay" }, [jModal]);
            jOv.addEventListener("click", (e) => {
              if (e.target === jOv) {
                jOv.classList.remove("open");
                restoreDialogFocus();
              }
            });
            noBtn.addEventListener("click", () => {
              jOv.classList.remove("open");
              restoreDialogFocus();
            });
            const doConfirm = () => {
              const nm = nameInput.value.trim();
              if (!nm) {
                nameInput.focus();
                return;
              }
              jOv.classList.remove("open");
              try { localStorage.setItem("ytm_join_hint_dismissed", "1"); } catch (_) {}
              const h = document.getElementById("ytm-join-hint");
              if (h) h.remove();
              if (!fPanel.classList.contains("open")) {
                fPanel.classList.add("open");
                refreshFriends();
              }
              if (window.__ytmListen && typeof window.__ytmListen.joinByCode === "function") {
                const reportErr = (res) => {
                  if (window.__ytmHandleListenResult) window.__ytmHandleListenResult(res);
                };
                try {
                  Promise.resolve(window.__ytmListen.joinByCode(joinConfirmCode, nm))
                    .then(reportErr, () => reportErr({ ok: false, error: "net_error" }));
                } catch (_) {
                  reportErr({ ok: false, error: "net_error" });
                }
              }
            };
            yesBtn.addEventListener("click", doConfirm);
            nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") doConfirm(); });
            document.body.appendChild(jOv);
          }
          const jModal = jOv.querySelector("#ytm-join-confirm-modal");
          jModal.setAttribute("dir", langDir(loadSettings().lang));
          jOv.querySelector("#ytm-jc-title").textContent = (t.lt_joinConfirmTitle || "Join room {code}?").replace("{code}", code);
          jOv.querySelector("#ytm-jc-hint").textContent = t.lt_joinConfirmHint || "Free for guests, no Pro needed.";
          const nameInput = jOv.querySelector("#ytm-jc-name");
          nameInput.placeholder = t.lt_joinNamePlaceholder || "Your name";
          nameInput.setAttribute("aria-label", t.lt_joinNamePlaceholder || "Your name");
          try {
            nameInput.value = localStorage.getItem("ytm_listen_guest_name") || "";
          } catch (_) {}
          jOv.querySelector("#ytm-jc-yes").textContent = t.lt_join || "Join";
          jOv.querySelector("#ytm-jc-no").textContent = t.updateCancel || "Cancel";
          lastFocusBeforeDialog = document.activeElement;
          jOv.classList.add("open");
          setTimeout(() => nameInput.focus(), 0);
        };

        // Small dismissible first-run hint (no full-screen welcome or language picker)
        const HINT_KEY = "ytm_join_hint_dismissed";
        let hintDismissed = false;
        try { hintDismissed = localStorage.getItem(HINT_KEY) === "1"; } catch (_) {}
        if (!hintDismissed && !document.getElementById("ytm-join-hint")) {
          const hintLabel = el("button", {
            type: "button",
            class: "ytm-join-hint-btn",
            text: getT(loadSettings().lang).joinHintText || "Have a friend's code? Join free",
          });
          const hintClose = el("button", {
            type: "button",
            class: "ytm-join-hint-close",
            text: "×",
            "aria-label": getT(loadSettings().lang).closeLabel || "Close",
          });
          const hintEl = el("div", {
            id: "ytm-join-hint",
            role: "status",
            dir: langDir(loadSettings().lang),
          }, [hintLabel, hintClose]);
          const dismissHint = () => {
            try { localStorage.setItem(HINT_KEY, "1"); } catch (_) {}
            hintEl.remove();
          };
          hintClose.addEventListener("click", (e) => {
            e.stopPropagation();
            dismissHint();
          });
          hintLabel.addEventListener("click", () => {
            dismissHint();
            if (!fPanel.classList.contains("open")) fBtn.click();
            setTimeout(() => {
              const codeIn = fPanel.querySelector(".ytm-lt-join-code");
              if (codeIn) codeIn.focus();
            }, 100);
          });
          langListeners.push(() => {
            if (!hintEl.isConnected) return;
            const tt = getT(loadSettings().lang);
            hintEl.setAttribute("dir", langDir(loadSettings().lang));
            hintLabel.textContent = tt.joinHintText || "Have a friend's code? Join free";
            hintClose.setAttribute("aria-label", tt.closeLabel || "Close");
          });
          document.body.appendChild(hintEl);
        }
      }

      // Bluetooth Headset Battery Pill (auto-hidden when disconnected)
      if (!document.getElementById("ytm-battery-pill")) {
        const bDot = el("span", { class: "ytm-bat-dot" });
        const bPill = el("div", { id: "ytm-battery-pill" }, [
          bDot,
          el("span", { id: "ytm-battery-pct", text: "" }),
        ]);
        const placeBattery = () => {
          const nr2 = document.querySelector("ytmusic-nav-bar .right-content");
          const ub2 = document.getElementById("ytm-update-btn");
          const fb2 = document.getElementById("ytm-friends-btn");
          const ref = (ub2 && ub2.parentElement === nr2) ? ub2 : (fb2 && fb2.parentElement === nr2 ? fb2 : null);
          insertBeforeIfNeeded(nr2, bPill, ref);
        };
        window.__ytmRefreshBatteryPill = placeBattery;
        placeBattery();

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
          placeBattery();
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
        const pop = el("div", { id: "ytm-audio-popover", dir: langDir(initialLang) });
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
          return normLang(loadSettings().lang);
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
      playback("pause", true);
    }
    if (onSleepChange) onSleepChange();
  }

  let lastAmbientUrl = "";
  let ambientDoneUrl = "";
  let ambientReqSeq = 0;
  let ambientFailUrl = "";
  let ambientFailCount = 0;
  let ambientRetryAt = 0;
  let lastSentAmbient = "";
  const AMBIENT_MAX_RETRIES = 3;
  const AMBIENT_RETRY_DELAYS = [5000, 15000, 45000];
  function clearAmbientTint() {
    const target = document.querySelector("ytmusic-app-layout > #content");
    if (target) target.style.backgroundImage = "";
    if (lastSentAmbient !== "") {
      lastSentAmbient = "";
      if (window.ipc && window.ipc.postMessage) {
        window.ipc.postMessage(JSON.stringify({ type: "ambient", color: "" }));
      }
    }
  }
  function applyAmbientColor(thumbUrl, enabled) {
    try {
      if (!enabled || !thumbUrl) {
        ambientReqSeq++;
        ambientDoneUrl = "";
        ambientFailUrl = "";
        ambientFailCount = 0;
        ambientRetryAt = 0;
        clearAmbientTint();
        return;
      }
      // One attempt per cover (plus bounded backoff retries after image errors)
      if (thumbUrl === ambientDoneUrl) return;
      if (thumbUrl === ambientFailUrl) {
        if (ambientFailCount >= AMBIENT_MAX_RETRIES || Date.now() < ambientRetryAt) return;
      } else {
        ambientFailUrl = "";
        ambientFailCount = 0;
        ambientRetryAt = 0;
      }
      const reqId = ++ambientReqSeq;
      ambientDoneUrl = thumbUrl;
      lastAmbientUrl = thumbUrl;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (reqId !== ambientReqSeq || thumbUrl !== ambientDoneUrl) return;
        ambientFailUrl = "";
        ambientFailCount = 0;
        ambientRetryAt = 0;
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
          } else {
            // No usable colour in this cover: drop the previous track's tint
            clearAmbientTint();
          }
        } catch (_) {
          clearAmbientTint();
        }
      };
      img.onerror = () => {
        if (reqId !== ambientReqSeq || thumbUrl !== ambientDoneUrl) return;
        if (ambientFailUrl !== thumbUrl) {
          ambientFailUrl = thumbUrl;
          ambientFailCount = 1;
        } else {
          ambientFailCount++;
        }
        if (ambientFailCount < AMBIENT_MAX_RETRIES) {
          ambientRetryAt = Date.now() + (AMBIENT_RETRY_DELAYS[ambientFailCount - 1] || 45000);
          ambientDoneUrl = "";
        } else {
          ambientRetryAt = Infinity;
        }
        clearAmbientTint();
      };
      img.src = thumbUrl;
    } catch (_) {}
  }

  let audioCtx = null;
  let audioCtxHooked = null;
  let audioGestureHooked = false;
  let compNode = null;
  let preampNode = null;
  let eqNodes = [];
  let mediaSrc = null;
  let compVideo = null;
  let graphCompEnabled = null;
  const mediaSrcMap = new WeakMap();
  function resumeAudioContextIfNeeded() {
    if (!audioCtx || audioCtx.state === "running" || audioCtx.state === "closed") return;
    const s = loadSettings();
    if (!s.audio_compressor && !hasActiveEq(s.eq_bands)) return;
    audioCtx.resume().catch(() => {});
  }
  function ensureAudioResumeHooks(ctx) {
    if (ctx && audioCtxHooked !== ctx) {
      audioCtxHooked = ctx;
      try {
        ctx.addEventListener("statechange", () => {
          if (ctx.state === "running") {
            const s = loadSettings();
            if (s.audio_compressor || hasActiveEq(s.eq_bands)) {
              applyAudioGraph(s.audio_compressor, s.eq_bands, false);
            }
          } else if (ctx.state === "suspended" || ctx.state === "interrupted") {
            resumeAudioContextIfNeeded();
          }
        });
      } catch (_) {}
    }
    if (!audioGestureHooked) {
      audioGestureHooked = true;
      const onGesture = (e) => {
        if (e && e.isTrusted === false) return;
        resumeAudioContextIfNeeded();
      };
      document.addEventListener("pointerdown", onGesture, true);
      document.addEventListener("keydown", onGesture, true);
    }
  }
  function applyAudioGraph(compEnabled, bandsArg, smooth) {
    try {
      const bands = sanitizeEqBands(bandsArg !== undefined ? bandsArg : loadSettings().eq_bands);
      const eqActive = hasActiveEq(bands);
      const wantComp = Boolean(compEnabled);
      const needGraph = wantComp || eqActive;
      const video = document.querySelector("video");
      if (!video) return;
      if (!needGraph && !compVideo) return;
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
      }
      ensureAudioResumeHooks(audioCtx);
      // Routing the player into a suspended context would mute it
      if (audioCtx.state !== "running") {
        audioCtx.resume().catch(() => {});
        if (!compVideo) return;
      }
      let nextSrc = mediaSrc;
      const srcChanged = compVideo !== video;
      if (srcChanged) {
        nextSrc = mediaSrcMap.get(video) || null;
        if (!nextSrc) {
          nextSrc = audioCtx.createMediaElementSource(video);
          mediaSrcMap.set(video, nextSrc);
        }
      }
      if (!preampNode) {
        preampNode = audioCtx.createGain();
        preampNode.gain.value = 1;
      }
      if (eqNodes.length !== EQ_BAND_DEFS.length) {
        eqNodes = EQ_BAND_DEFS.map((def) => {
          const f = audioCtx.createBiquadFilter();
          f.type = def.type;
          f.frequency.value = def.freq;
          if (def.type === "peaking") f.Q.value = 1.4;
          f.gain.value = 0;
          return f;
        });
      }
      if (!compNode) {
        compNode = audioCtx.createDynamicsCompressor();
        compNode.threshold.value = -24;
        compNode.knee.value = 30;
        compNode.ratio.value = 6;
        compNode.attack.value = 0.003;
        compNode.release.value = 0.25;
      }

      const maxPos = Math.max(0, ...bands);
      const preampGain = maxPos > 0 ? Math.pow(10, -maxPos / 20) : 1;
      const now = audioCtx.currentTime;
      if (smooth) {
        preampNode.gain.setTargetAtTime(preampGain, now, 0.02);
        for (let i = 0; i < eqNodes.length; i++) {
          eqNodes[i].gain.setTargetAtTime(bands[i], now, 0.02);
        }
      } else {
        preampNode.gain.value = preampGain;
        for (let i = 0; i < eqNodes.length; i++) {
          eqNodes[i].gain.value = bands[i];
        }
      }

      // Rewire only when the source element or compressor routing actually changed
      if (srcChanged || graphCompEnabled !== wantComp) {
        if (mediaSrc && mediaSrc !== nextSrc) {
          try { mediaSrc.disconnect(); } catch (_) {}
        }
        nextSrc.disconnect();
        preampNode.disconnect();
        for (const f of eqNodes) f.disconnect();
        compNode.disconnect();

        // Chain: source -> preamp -> EQ[0..4] -> (compressor if enabled) -> destination
        nextSrc.connect(preampNode);
        let tail = preampNode;
        for (const f of eqNodes) {
          tail.connect(f);
          tail = f;
        }
        if (wantComp) {
          tail.connect(compNode);
          compNode.connect(audioCtx.destination);
        } else {
          tail.connect(audioCtx.destination);
        }
        mediaSrc = nextSrc;
        compVideo = video;
        graphCompEnabled = wantComp;
      }
    } catch (_) {}
  }

  function applyCompressor(enabled) {
    const s = loadSettings();
    applyAudioGraph(enabled, s.eq_bands, false);
  }

  function isElemVisible(node) {
    try {
      if (!node || node.hidden) return false;
      const st = window.getComputedStyle ? window.getComputedStyle(node) : null;
      if (st && (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0)) return false;
      return typeof node.getClientRects === "function" && node.getClientRects().length > 0;
    } catch (_) {
      return false;
    }
  }

  function pickVisible(selectors) {
    let fallback = null;
    for (const sel of selectors) {
      const nodes = document.querySelectorAll(sel);
      for (const n of nodes) {
        if (!fallback) fallback = n;
        if (isElemVisible(n)) return n;
      }
    }
    return fallback;
  }

  function maybeAutoConfirm(enabled) {
    if (!enabled) return;
    try {
      const dlg = document.querySelector("ytmusic-you-there-renderer");
      if (isElemVisible(dlg)) {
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
      let inListenRoom = false;
      try {
        const ls = window.__ytmListen && window.__ytmListen.getState && window.__ytmListen.getState();
        inListenRoom = Boolean(ls && (ls.role === "host" || ls.role === "guest"));
      } catch (_) {}
      // In a room listen.js confirms it, because it must also resume the music afterwards
      maybeAutoConfirm(curSettings.auto_confirm && !inListenRoom);

      // Re-dock settings button into top nav bar once rendered
      const navRight = document.querySelector("ytmusic-nav-bar .right-content");
      const gearBtn = document.getElementById("ytm-settings-btn");
      if (navRight && gearBtn && gearBtn.parentElement !== navRight) {
        gearBtn.classList.remove("ytm-floating-fallback");
        navRight.insertBefore(gearBtn, navRight.firstChild);
      }
      if (window.__ytmRefreshFriendsBtn) window.__ytmRefreshFriendsBtn();
      if (window.__ytmRefreshUpdateUI) window.__ytmRefreshUpdateUI();
      if (window.__ytmRefreshBatteryPill) window.__ytmRefreshBatteryPill();
      if (window.__ytmRefreshAudioBtn) window.__ytmRefreshAudioBtn();

      const state = getMediaState();
      if (state.thumbnail) applyAmbientColor(state.thumbnail, curSettings.ambient_mode);
      const needAudioGraph = curSettings.audio_compressor || hasActiveEq(curSettings.eq_bands);
      if (
        needAudioGraph &&
        (!compVideo || compVideo !== document.querySelector("video") || !audioCtx || audioCtx.state !== "running")
      ) {
        applyAudioGraph(curSettings.audio_compressor, curSettings.eq_bands, false);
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
  function playback(want, internal) {
    const v = document.querySelector("video");
    const p = document.querySelector("#movie_player");
    const playing = Boolean(v && !v.paused && !v.ended);
    if (want === (playing ? "play" : "pause")) return;
    if (!internal && window.__ytmListen && window.__ytmListen.userIntent) {
      window.__ytmListen.userIntent("playpause");
    }
    if (playing && p && typeof p.pauseVideo === "function") p.pauseVideo();
    else if (!playing && v && v.currentSrc && p && typeof p.playVideo === "function") p.playVideo();
    else clickButton("#play-pause-button");
  }
  window.__ytmPlayback = playback;
  window.__ytmMediaState = getMediaState;
  window.__ytmLang = () => normLang(loadSettings().lang);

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
      if (window.__ytmListen && window.__ytmListen.userIntent) {
        window.__ytmListen.userIntent("track");
      }
      const cls = dir === "prev" ? ".previous-button" : ".next-button";
      const btn = pickVisible([
        `ytmusic-player-bar ${cls}`,
        `ytmusic-miniplayer ${cls}`,
        cls,
      ]);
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
      const btn = pickVisible([
        "ytmusic-player-bar .volume",
        "ytmusic-miniplayer .volume",
        ".volume",
      ]);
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
    return pickVisible([
      "ytmusic-player-bar ytmusic-like-button-renderer",
      "ytmusic-miniplayer like-button-view-model",
    ]);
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

  function onVideoPlay() {
    resumeAudioContextIfNeeded();
    syncState();
  }
  function onVideoSeeked() {
    syncState();
    if (window.__ytmPublishPresence) window.__ytmPublishPresence(getMediaState(), true);
  }
  let attachedVideo = null;
  function attachVideoEvents() {
    const v = document.querySelector("video");
    if (v && v !== attachedVideo) {
      if (attachedVideo) {
        attachedVideo.removeEventListener("play", onVideoPlay);
        ["pause", "loadedmetadata", "ended"].forEach((ev) => {
          attachedVideo.removeEventListener(ev, syncState);
        });
        attachedVideo.removeEventListener("timeupdate", checkSleep);
        attachedVideo.removeEventListener("seeked", onVideoSeeked);
      }
      attachedVideo = v;
      v.addEventListener("play", onVideoPlay);
      ["pause", "loadedmetadata", "ended"].forEach((ev) => {
        v.addEventListener(ev, syncState);
      });
      v.addEventListener("timeupdate", checkSleep);
      v.addEventListener("seeked", onVideoSeeked);
    }
  }

  let miniVisible = false;
  window.__ytmSetMiniVisible = (v) => {
    miniVisible = Boolean(v);
    if (miniVisible) syncState();
  };

  let offlineTimer = null;
  function initOfflineBanner() {
    if (document.getElementById("ytm-offline-banner")) return;
    const t0 = getT(loadSettings().lang);
    const dot = el("span", { class: "ytm-offline-dot", "aria-hidden": "true" });
    const textEl = el("span", { class: "ytm-offline-text", text: t0.offlineTitle });
    const retryBtn = el("button", { class: "ytm-offline-retry", type: "button", text: t0.offlineRetry });
    const banner = el("div", {
      id: "ytm-offline-banner",
      role: "status",
      "aria-live": "polite",
      dir: langDir(loadSettings().lang),
    }, [dot, textEl, retryBtn]);

    window.__ytmUpdateOfflineLang = (lang) => {
      const t = getT(lang);
      banner.setAttribute("dir", langDir(lang));
      textEl.textContent = t.offlineTitle;
      retryBtn.textContent = t.offlineRetry;
    };

    let retryBusyTimer = null;
    retryBtn.addEventListener("click", () => {
      const appLoaded = Boolean(
        document.querySelector("ytmusic-player-bar, ytmusic-miniplayer, ytmusic-nav-bar, ytmusic-browse-response")
      );
      if (!appLoaded) {
        location.reload();
      } else if (navigator.onLine) {
        banner.classList.remove("visible");
      } else if (!retryBtn.disabled) {
        retryBtn.disabled = true;
        retryBtn.textContent = "…";
        if (retryBusyTimer) clearTimeout(retryBusyTimer);
        retryBusyTimer = setTimeout(() => {
          retryBusyTimer = null;
          retryBtn.disabled = false;
          retryBtn.textContent = getT(loadSettings().lang).offlineRetry;
          if (navigator.onLine) banner.classList.remove("visible");
        }, 1000);
      }
    });

    document.body.appendChild(banner);

    const scheduleOffline = () => {
      if (offlineTimer) return;
      offlineTimer = setTimeout(() => {
        offlineTimer = null;
        if (!navigator.onLine) {
          banner.classList.add("visible");
        }
      }, 3000);
    };
    const clearOffline = () => {
      if (offlineTimer) {
        clearTimeout(offlineTimer);
        offlineTimer = null;
      }
      banner.classList.remove("visible");
    };

    window.addEventListener("offline", scheduleOffline);
    window.addEventListener("online", clearOffline);
    if (!navigator.onLine) scheduleOffline();
  }

  function start() {
    const s = loadSettings();
    applySettings(s);
    sendSettings(s);
    sendHotkeys(s.hotkeys);
    initOfflineBanner();
    syncState();
    attachVideoEvents();
    let hiddenTicks = 0;
    setInterval(() => {
      if (document.hidden && !miniVisible) {
        hiddenTicks = (hiddenTicks + 1) % 5;
        if (hiddenTicks !== 0) return;
      } else {
        hiddenTicks = 0;
      }
      attachVideoEvents();
      syncState();
    }, 1000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden || miniVisible) {
        hiddenTicks = 0;
        attachVideoEvents();
        syncState();
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
