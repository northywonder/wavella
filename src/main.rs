#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod discord;
mod json;
mod lang;

use json::{extract_json_bool, extract_json_number, extract_json_string, json_escape_str};
use std::path::PathBuf;
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::windows::WindowBuilderExtWindows,
    window::{Icon, Theme, WindowBuilder},
};
#[cfg(windows)]
use wry::{MemoryUsageLevel, WebViewExtWindows};
use wry::{WebContext, WebViewBuilder};

const THEME_CSS: &str = include_str!("theme.css");
const I18N_JS: &str = include_str!("i18n.js");
const INIT_JS_TEMPLATE: &str = include_str!("init.js");
const LISTEN_CSS: &str = include_str!("listen.css");
const LISTEN_JS: &str = include_str!("listen.js");
const LISTEN_UI_JS: &str = include_str!("listen_ui.js");
const MINI_PLAYER_HTML: &str = include_str!("miniplayer.html");
const WINDOW_ICON_RGBA: &[u8] = include_bytes!("../assets/icon_64.rgba");

#[derive(Debug, Default)]
struct MediaMessage {
    title: String,
    artist: String,
    album: String,
    thumbnail: String,
    is_playing: bool,
    liked: bool,
    current_time: u64,
    duration: u64,
    window_title: String,
    is_ad: bool,
}

/// Ads must play as YouTube intends, so seeking is ignored while one is showing.
const JS_AD_GUARD: &str = "if (document.querySelector('#movie_player.ad-showing')) return;";
/// "Play" and "Pause" from the system must not act as a toggle, otherwise a
/// headset that sends Play while music is playing would stop it.
const JS_PLAY: &str = "window.__ytmPlayback && window.__ytmPlayback('play');";
const JS_PAUSE: &str = "window.__ytmPlayback && window.__ytmPlayback('pause');";
const JS_NEXT: &str = "window.__ytmTrack && window.__ytmTrack('next');";
const JS_PREV: &str = "window.__ytmTrack && window.__ytmTrack('prev');";
const JS_MUTE: &str = "window.__ytmMute && window.__ytmMute();";
const JS_TOGGLE: &str = "window.__ytmPlayback && window.__ytmPlayback('toggle');";

const RELEASES_LATEST_URL: &str = "https://github.com/northywonder/wavella/releases/latest";
const MAX_MEDIA_SECS: f64 = 86_400.0 * 30.0; // 30 days max safe bound for SMTC timeline ticks

/// Writes `content` to a sibling temp file, flushes it to disk, and renames it
/// over `path` so a crash or I/O error leaves the previous file intact.
#[cfg(any(windows, test))]
fn write_file_atomic(path: &std::path::Path, content: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    static TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let parent = path.parent().unwrap_or_else(|| std::path::Path::new("."));
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let seq = TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = parent.join(format!(".{}.tmp-{}-{}", name, std::process::id(), seq));
    let res = (|| {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(content)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)
    })();
    if res.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    res
}

/// Copies `text` as UTF-16 into `dst`, null-terminated and without splitting a surrogate pair.
#[cfg(any(windows, test))]
fn copy_utf16_truncated(dst: &mut [u16], text: &str) {
    if dst.is_empty() {
        return;
    }
    let max_units = dst.len() - 1;
    let mut len = 0;
    for ch in text.chars() {
        let mut enc = [0u16; 2];
        let units = ch.encode_utf16(&mut enc);
        if len + units.len() > max_units {
            break;
        }
        dst[len..len + units.len()].copy_from_slice(units);
        len += units.len();
    }
    dst[len] = 0;
}

fn sanitize_media_secs(val: Option<f64>) -> u64 {
    match val {
        Some(v) if v.is_finite() && v > 0.0 => v.min(MAX_MEDIA_SECS) as u64,
        _ => 0,
    }
}

/// Decides whether a track-change background notification should fire.
/// - Skips ads and empty titles without mutating `last`.
/// - Updates `last.1` silently if artist arrived late for the same title.
/// - Notifies when title changed, or when title is identical but artist changed from a non-empty artist.
fn should_notify_track(last: &mut (String, String), title: &str, artist: &str, is_ad: bool) -> bool {
    if is_ad || title.is_empty() {
        return false;
    }
    let was_initial = last.0.is_empty();
    if title == last.0 {
        if last.1.is_empty() && !artist.is_empty() {
            last.1 = artist.to_string();
            return false;
        }
        if artist.is_empty() || artist == last.1 {
            return false;
        }
        last.1 = artist.to_string();
        return !was_initial;
    }
    last.0 = title.to_string();
    last.1 = artist.to_string();
    !was_initial
}

#[derive(Debug, Clone)]
struct AppSettings {
    minimize_to_tray: bool,
    close_to_tray: bool,
    track_notify: bool,
    start_with_windows: bool,
    discord_rpc: bool,
    accent: String,
    lang: String,
}

fn default_lang() -> &'static str {
    lang::default_lang_code()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            minimize_to_tray: true,
            close_to_tray: true,
            track_notify: true,
            start_with_windows: false,
            discord_rpc: false,
            accent: "wave".to_string(),
            lang: default_lang().to_string(),
        }
    }
}

#[derive(Debug, Clone)]
struct HotkeysConfig {
    play_pause: String,
    next: String,
    prev: String,
    mute: String,
    mini: String,
    vol_up: String,
    vol_down: String,
}

impl Default for HotkeysConfig {
    fn default() -> Self {
        Self {
            play_pause: "Ctrl+Alt+Space".to_string(),
            next: "Ctrl+Alt+Right".to_string(),
            prev: "Ctrl+Alt+Left".to_string(),
            mute: "Ctrl+Alt+M".to_string(),
            mini: "Ctrl+Alt+Y".to_string(),
            vol_up: "Ctrl+Alt+Up".to_string(),
            vol_down: "Ctrl+Alt+Down".to_string(),
        }
    }
}

enum UserEvent {
    MediaUpdate(MediaMessage),
    SettingsUpdate(AppSettings),
    HotkeysUpdate(HotkeysConfig),
    MediaCommand(&'static str),
    Seek(f64),
    SeekSeconds(f64),
    ToggleMiniPlayer,
    HideMiniPlayer,
    CheckAutoHide(u64),
    ShowWindow,
    OpenSettings,
    HideToTray,
    ReRegisterShell,
    UpdateAvailable { version: String, url: String, sha256: String },
    CheckUpdateNow,
    UpdateCheckResult { status: &'static str },
    AmbientColor(String),
    BatteryUpdate(Option<(String, String, i32)>),
    AudioDevices(u64, Vec<(String, String, bool)>),
    SetAudioDevice(String),
    RefreshAudioDevices,
    ProActivate(String),
    ProTrial,
    ProRefresh,
    ProRemove,
    ListenRefClaim { guest: String, secret: String },
    ListenRefResult(String),
    /// Sign in to the Friends nick of the saved license (empty nick) or claim a new one
    NickSession { nick: String, secret: String, share: bool },
    NickSessionResult(String),
    OpenBuyUrl,
    OpenReleasesUrl,
    /// Something is waiting for the user while the window is in the background
    Notify(String),
    OpenFriends,
    JoinInvite(String),
    ProVerified { active: bool, key: String, status: &'static str },
    SavePlacement,
    UiReady,
    DoUpdate,
    UpdateInstalled(Result<(), &'static str>),
    QuitApp,
}

const ROOM_CODE_ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/// Validates an exact 6-character room code (ASCII uppercase, no ambiguity chars).
fn parse_room_code(raw: &str) -> Option<String> {
    if raw.len() != 6 || !raw.is_ascii() {
        return None;
    }
    let upper = raw.to_ascii_uppercase();
    if upper
        .bytes()
        .all(|b| ROOM_CODE_ALPHABET.contains(&b))
    {
        Some(upper)
    } else {
        None
    }
}

/// Strictly parses `wavella://join/<CODE>` (optional single trailing `/`).
/// Everything else (wrong scheme, host, extra path, query, fragment, invalid chars) is ignored.
fn parse_invite_uri(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.len() < "wavella://join/".len() + 6 || s.len() > 64 {
        return None;
    }
    let (scheme, rest) = s.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("wavella") {
        return None;
    }
    let (host, path) = rest.split_once('/')?;
    if !host.eq_ignore_ascii_case("join") {
        return None;
    }
    let code_part = path.strip_suffix('/').unwrap_or(path);
    if code_part.contains('/') || code_part.contains('?') || code_part.contains('#') {
        return None;
    }
    parse_room_code(code_part)
}

fn extract_invite_from_args<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().find_map(|a| parse_invite_uri(a.as_ref()))
}


fn parse_ipc_message(body: &str) -> Option<UserEvent> {
    let msg_type = extract_json_string(body, "type")?;
    match msg_type.as_str() {
        "media" => Some(UserEvent::MediaUpdate(MediaMessage {
            title: extract_json_string(body, "title").unwrap_or_default(),
            artist: extract_json_string(body, "artist").unwrap_or_default(),
            album: extract_json_string(body, "album").unwrap_or_default(),
            thumbnail: extract_json_string(body, "thumbnail").unwrap_or_default(),
            is_playing: extract_json_bool(body, "is_playing").unwrap_or(false),
            liked: extract_json_bool(body, "liked").unwrap_or(false),
            current_time: sanitize_media_secs(extract_json_number(body, "current_time")),
            duration: sanitize_media_secs(extract_json_number(body, "duration")),
            window_title: extract_json_string(body, "window_title").unwrap_or_default(),
            is_ad: extract_json_bool(body, "ad").unwrap_or(false),
        })),
        "settings" => Some(UserEvent::SettingsUpdate(AppSettings {
            minimize_to_tray: extract_json_bool(body, "minimize_to_tray").unwrap_or(true),
            close_to_tray: extract_json_bool(body, "close_to_tray").unwrap_or(true),
            track_notify: extract_json_bool(body, "track_notify").unwrap_or(true),
            start_with_windows: extract_json_bool(body, "start_with_windows").unwrap_or(false),
            discord_rpc: extract_json_bool(body, "discord_rpc").unwrap_or(false),
            accent: extract_json_string(body, "accent").unwrap_or_else(|| "wave".to_string()),
            lang: extract_json_string(body, "lang")
                .map(|l| lang::normalize_code(&l).to_string())
                .unwrap_or_else(|| default_lang().to_string()),
        })),
        "ambient" => {
            let color = extract_json_string(body, "color").unwrap_or_default();
            Some(UserEvent::AmbientColor(color))
        }
        "check_update" => Some(UserEvent::CheckUpdateNow),
        "hotkeys" => Some(UserEvent::HotkeysUpdate(HotkeysConfig {
            play_pause: extract_json_string(body, "play_pause").unwrap_or_default(),
            next: extract_json_string(body, "next").unwrap_or_default(),
            prev: extract_json_string(body, "prev").unwrap_or_default(),
            mute: extract_json_string(body, "mute").unwrap_or_default(),
            mini: extract_json_string(body, "mini").unwrap_or_default(),
            vol_up: extract_json_string(body, "vol_up").unwrap_or_default(),
            vol_down: extract_json_string(body, "vol_down").unwrap_or_default(),
        })),
        "do_update" => Some(UserEvent::DoUpdate),
        "audio_refresh" => Some(UserEvent::RefreshAudioDevices),
        "ui_ready" => Some(UserEvent::UiReady),
        "pro_activate" => {
            let key = extract_json_string(body, "key")?;
            Some(UserEvent::ProActivate(key))
        }
        "pro_trial" => Some(UserEvent::ProTrial),
        "pro_refresh" => Some(UserEvent::ProRefresh),
        "pro_remove" => Some(UserEvent::ProRemove),
        "listen_ref_claim" => Some(UserEvent::ListenRefClaim {
            guest: extract_json_string(body, "guest")?,
            secret: extract_json_string(body, "secret")?,
        }),
        "nick_session" => Some(UserEvent::NickSession {
            nick: extract_json_string(body, "nick").unwrap_or_default(),
            secret: extract_json_string(body, "secret")?,
            share: extract_json_bool(body, "share").unwrap_or(true),
        }),
        "open_buy_url" => Some(UserEvent::OpenBuyUrl),
        "open_releases_url" => Some(UserEvent::OpenReleasesUrl),
        "notify" => Some(UserEvent::Notify(extract_json_string(body, "body")?)),
        "audio_set" => {
            let id = extract_json_string(body, "id")?;
            Some(UserEvent::SetAudioDevice(id))
        }
        "seek" => {
            let ratio = extract_json_number(body, "ratio")?.clamp(0.0, 1.0);
            Some(UserEvent::Seek(ratio))
        }
        "mini_cmd" => {
            let cmd = extract_json_string(body, "cmd")?;
            match cmd.as_str() {
                "show" => Some(UserEvent::ShowWindow),
                "hide" => Some(UserEvent::HideMiniPlayer),
                "like" => Some(UserEvent::MediaCommand("window.__ytmLike && window.__ytmLike();")),
                "prev" => Some(UserEvent::MediaCommand(JS_PREV)),
                "play" => Some(UserEvent::MediaCommand(JS_TOGGLE)),
                "next" => Some(UserEvent::MediaCommand(JS_NEXT)),
                _ => None,
            }
        }
        _ => None,
    }
}

/// Restricts the mini-player IPC channel to the exact message types sent by miniplayer.html.
fn parse_mini_ipc_message(body: &str) -> Option<UserEvent> {
    let msg_type = extract_json_string(body, "type")?;
    match msg_type.as_str() {
        "mini_cmd" | "seek" => parse_ipc_message(body),
        _ => None,
    }
}

fn data_dir() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("ytm-desktop").join("webview")
}

fn build_init_script() -> String {
    let escaped_css = json_escape_str(&format!("{}\n{}", THEME_CSS, LISTEN_CSS));
    let init = INIT_JS_TEMPLATE
        .replace("__APP_VERSION__", env!("CARGO_PKG_VERSION"))
        .replace("__DEFAULT_LANG__", default_lang())
        .replace("__THEME_CSS__", &escaped_css);
    format!("{}\n;{}\n;{}\n;{}", I18N_JS, init, LISTEN_JS, LISTEN_UI_JS)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum NewWindowAction {
    AllowInApp,
    OpenExternal,
    Block,
}

fn url_host(url: &str) -> Option<String> {
    let trimmed = url.trim();
    let (scheme, rest) = trimmed.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("https") && !scheme.eq_ignore_ascii_case("http") {
        return None;
    }
    let authority = rest.split(['/', '?', '#', '\\']).next()?;
    let host = authority.rsplit('@').next()?.split(':').next()?;
    (!host.is_empty()).then(|| host.to_ascii_lowercase())
}

fn is_accounts_google_host(host: &str) -> bool {
    let Some(tld) = host.strip_prefix("accounts.google.") else {
        return false;
    };
    if tld == "com" {
        return true;
    }
    if tld.len() == 2 && tld.bytes().all(|b| b.is_ascii_alphabetic()) {
        return true;
    }
    if let Some(cc) = tld.strip_prefix("com.").or_else(|| tld.strip_prefix("co.")) {
        return cc.len() == 2 && cc.bytes().all(|b| b.is_ascii_alphabetic());
    }
    false
}

/// Google / YouTube popups and about:blank stay in the app (sign-in needs them);
/// other http/https links open in the default browser; dangerous schemes
/// (javascript:, file:, data:, etc.) are blocked completely.
fn classify_new_window_url(url: &str) -> NewWindowAction {
    let trimmed = url.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("about:blank")
        || trimmed
            .get(..12)
            .is_some_and(|p| p.eq_ignore_ascii_case("about:blank#"))
    {
        return NewWindowAction::AllowInApp;
    }
    let Some(host) = url_host(trimmed) else {
        return NewWindowAction::Block;
    };
    let in_app = ["google.com", "youtube.com", "youtu.be", "gstatic.com", "googleusercontent.com"]
        .iter()
        .any(|d| host == *d || host.ends_with(&format!(".{}", d)))
        || is_accounts_google_host(&host);
    if in_app {
        NewWindowAction::AllowInApp
    } else {
        NewWindowAction::OpenExternal
    }
}

#[cfg(windows)]
fn open_in_browser(url: &str) {
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", url])
        .creation_flags(0x08000000)
        .spawn();
}

/// End of the free Pro trial for the page (0 = none)
fn trial_ends() -> u64 {
    #[cfg(windows)]
    return pro_license::trial_ends();
    #[cfg(not(windows))]
    0
}

#[cfg(windows)]
mod pro_license {
    use super::{
        extract_json_bool, extract_json_number, extract_json_string, json_escape_str, UserEvent,
    };
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use std::process::Command;
    use tao::event_loop::EventLoopProxy;

    const CREATE_NO_WINDOW: u32 = 0x08000000;
    const SB_URL: &str = "https://aasdrawgxgextamfmrka.supabase.co";
    const SB_KEY: &str = "sb_publishable_VrYpK_og_2THszjvovxGiA_PNvt9h1o";

    const OFFLINE_GRACE_PAID_SECS: u64 = 30 * 24 * 60 * 60; // 30 days
    const OFFLINE_GRACE_TRIAL_SECS: u64 = 7 * 24 * 60 * 60; // 7 days

    fn now_secs() -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    }

    fn license_dir() -> PathBuf {
        let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
        let dir = base.join("ytm-desktop");
        let _ = std::fs::create_dir_all(&dir);
        dir
    }

    pub fn saved_key() -> Option<String> {
        let path = license_dir().join("pro.key");
        let raw = std::fs::read_to_string(path).ok()?;
        let trimmed = raw.trim().to_uppercase();
        if trimmed.is_empty() { None } else { Some(trimmed) }
    }

    fn saved_verified_at() -> u64 {
        let path = license_dir().join("pro.ts");
        std::fs::read_to_string(path)
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0)
    }

    /// End of the free trial in Unix seconds: 0 = no trial, in the past = trial used up.
    /// Kept after the trial, so the app does not offer it again.
    pub fn trial_ends() -> u64 {
        std::fs::read_to_string(license_dir().join("pro.trial"))
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0)
    }

    /// Every valid license answer says when its trial ends; paid licenses have no such date
    fn save_trial_ends(body: &str) {
        let path = license_dir().join("pro.trial");
        match extract_json_number(body, "trial_ends") {
            Some(ends) if ends > 0.0 => {
                let _ = super::write_file_atomic(&path, (ends as u64).to_string().as_bytes());
            }
            _ => {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    /// The server says the trial is over, whatever this PC's clock thinks
    fn mark_trial_over() {
        let ends = match trial_ends() {
            0 => now_secs(),
            t => t.min(now_secs()),
        };
        let _ = super::write_file_atomic(&license_dir().join("pro.trial"), ends.to_string().as_bytes());
    }

    pub(crate) fn is_within_grace_period(verified_at: u64, trial_end: u64, now: u64) -> bool {
        let max_grace = if trial_end == 0 {
            OFFLINE_GRACE_PAID_SECS
        } else {
            OFFLINE_GRACE_TRIAL_SECS
        };
        verified_at > 0
            && now.saturating_sub(verified_at) <= max_grace
            && (trial_end == 0 || now < trial_end)
    }

    fn within_grace_period() -> bool {
        is_within_grace_period(saved_verified_at(), trial_ends(), now_secs())
    }

    pub fn save_key(key: &str) {
        let dir = license_dir();
        let _ = super::write_file_atomic(&dir.join("pro.key"), key.trim().to_uppercase().as_bytes());
        let _ = super::write_file_atomic(&dir.join("pro.ts"), now_secs().to_string().as_bytes());
    }

    pub fn clear_key() {
        let dir = license_dir();
        let _ = std::fs::remove_file(dir.join("pro.key"));
        let _ = std::fs::remove_file(dir.join("pro.ts"));
    }

    fn device_id() -> String {
        let path = license_dir().join("device.id");
        if let Ok(raw) = std::fs::read_to_string(&path) {
            let t = raw.trim().to_string();
            if !t.is_empty() {
                return t;
            }
        }
        let host = std::env::var("COMPUTERNAME").unwrap_or_default();
        let user = std::env::var("USERNAME").unwrap_or_default();
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        // Simple FNV-1a 64-bit hash to avoid storing raw hostname/username
        let mut h: u64 = 0xcbf29ce484222325;
        for b in format!("{}:{}:{}", host, user, nanos).bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        let id = format!("dev-{:016x}", h);
        let _ = std::fs::write(&path, &id);
        id
    }

    fn post_rpc(fn_name: &str, key: &str, dev: &str) -> Option<String> {
        post_rpc_with(fn_name, key, dev, "")
    }

    /// `extra` is appended to the JSON arguments, e.g. `,"p_share":true`
    fn post_rpc_with(fn_name: &str, key: &str, dev: &str, extra: &str) -> Option<String> {
        let payload = format!(
            "{{\"p_key\":{},\"p_device_id\":{}{}}}",
            json_escape_str(key),
            json_escape_str(dev),
            extra
        );
        post_payload(fn_name, &payload)
    }

    fn post_payload(fn_name: &str, payload: &str) -> Option<String> {
        use std::io::Write;
        use std::process::Stdio;
        let url = format!("{}/rest/v1/rpc/{}", SB_URL, fn_name);
        let mut child = Command::new("curl.exe")
            .args([
                "-sS",
                "--max-time",
                "8",
                "-X",
                "POST",
                "-H",
                &format!("apikey: {}", SB_KEY),
                "-H",
                &format!("Authorization: Bearer {}", SB_KEY),
                "-H",
                "Content-Type: application/json",
                "--data-binary",
                "@-",
                &url,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .ok()?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(payload.as_bytes()).ok()?;
        }
        let out = child.wait_with_output().ok()?;
        if !out.status.success() {
            return None;
        }
        Some(String::from_utf8_lossy(&out.stdout).to_string())
    }

    /// SHA-256 of an app-specific prefix and Windows' machine id. Allows one trial per PC;
    /// the machine id itself never leaves this PC.
    fn machine_hash() -> Option<String> {
        use windows::core::w;
        use windows::Win32::Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE};
        use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};

        let mut buf = [0u16; 128];
        let mut size = std::mem::size_of_val(&buf) as u32;
        let read = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                w!("SOFTWARE\\Microsoft\\Cryptography"),
                w!("MachineGuid"),
                RRF_RT_REG_SZ,
                None,
                Some(buf.as_mut_ptr().cast()),
                Some(&mut size),
            )
        };
        if read.is_err() {
            return None;
        }
        let len = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        let guid = String::from_utf16_lossy(&buf[..len]).trim().to_lowercase();
        if guid.is_empty() {
            return None;
        }
        let mut hash = [0u8; 32];
        let text = format!("yt-wave-music/trial/v1:{}", guid);
        unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, text.as_bytes(), &mut hash) }
            .ok()
            .ok()?;
        Some(hash.iter().map(|b| format!("{:02x}", b)).collect())
    }

    fn is_valid_uuid(s: &str) -> bool {
        let b = s.as_bytes();
        if b.len() != 36 {
            return false;
        }
        for (i, &c) in b.iter().enumerate() {
            if matches!(i, 8 | 13 | 18 | 23) {
                if c != b'-' {
                    return false;
                }
            } else if !c.is_ascii_hexdigit() {
                return false;
            }
        }
        true
    }

    static REFRESH_IN_FLIGHT: std::sync::atomic::AtomicBool =
        std::sync::atomic::AtomicBool::new(false);
    static LAST_REFRESH_SECS: std::sync::atomic::AtomicU64 =
        std::sync::atomic::AtomicU64::new(0);

    /// Immediately re-verifies the saved license (e.g. after a referral reward extended the trial).
    /// Rate-limited to one in-flight request and at most once every 5 seconds.
    pub fn spawn_refresh(proxy: EventLoopProxy<UserEvent>) {
        use std::sync::atomic::Ordering;
        let now = now_secs();
        let last = LAST_REFRESH_SECS.load(Ordering::Relaxed);
        if now.saturating_sub(last) < 5 {
            return;
        }
        if REFRESH_IN_FLIGHT.swap(true, Ordering::AcqRel) {
            return;
        }
        LAST_REFRESH_SECS.store(now, Ordering::Relaxed);
        let Some(key) = saved_key() else {
            REFRESH_IN_FLIGHT.store(false, Ordering::Release);
            return;
        };
        std::thread::spawn(move || {
            let _ = verify(&proxy, key);
            REFRESH_IN_FLIGHT.store(false, Ordering::Release);
        });
    }

    /// Claims a Listen Together referral reward when the guest explicitly clicks the button.
    /// The machine hash is attached strictly here in Rust and never exposed to JS.
    pub fn spawn_listen_ref_claim(
        proxy: EventLoopProxy<UserEvent>,
        guest: String,
        secret: String,
    ) {
        let guest_trim = guest.trim().to_string();
        let secret_trim = secret.trim().to_string();
        if !is_valid_uuid(&guest_trim) || !(12..=200).contains(&secret_trim.len()) {
            let _ = proxy.send_event(UserEvent::ListenRefResult(
                "{\"ok\":false,\"error\":\"invalid_input\"}".to_string(),
            ));
            return;
        }
        std::thread::spawn(move || {
            let Some(machine) = machine_hash() else {
                let _ = proxy.send_event(UserEvent::ListenRefResult(
                    "{\"ok\":false,\"error\":\"unavailable\"}".to_string(),
                ));
                return;
            };
            let payload = format!(
                "{{\"p_guest\":{},\"p_secret\":{},\"p_machine\":{},\"p_device_id\":{}}}",
                json_escape_str(&guest_trim),
                json_escape_str(&secret_trim),
                json_escape_str(&machine),
                json_escape_str(&device_id())
            );
            let Some(body) = post_payload("listen_referral_claim", &payload) else {
                let _ = proxy.send_event(UserEvent::ListenRefResult(
                    "{\"ok\":false,\"error\":\"net_error\"}".to_string(),
                ));
                return;
            };
            let ok = extract_json_bool(&body, "ok").unwrap_or(false);
            if ok {
                let status = extract_json_string(&body, "status").unwrap_or_default();
                let host_awarded = extract_json_bool(&body, "host_awarded").unwrap_or(false);
                let host_cap = extract_json_bool(&body, "host_cap_reached").unwrap_or(false);
                let trial_ends_opt = extract_json_number(&body, "trial_ends").filter(|v| *v > 0.0);
                if status == "awarded" {
                    if let Some(ends) = trial_ends_opt {
                        let path = license_dir().join("pro.trial");
                        let _ = super::write_file_atomic(&path, (ends as u64).to_string().as_bytes());
                    }
                    if let Some(key) = saved_key() {
                        let _ = verify(&proxy, key);
                    }
                }
                let out = format!(
                    "{{\"ok\":true,\"status\":{},\"host_awarded\":{},\"host_cap_reached\":{}}}",
                    json_escape_str(&status),
                    if host_awarded { "true" } else { "false" },
                    if host_cap { "true" } else { "false" }
                );
                let _ = proxy.send_event(UserEvent::ListenRefResult(out));
            } else {
                let err = extract_json_string(&body, "error").unwrap_or_else(|| "net_error".to_string());
                let out = format!("{{\"ok\":false,\"error\":{}}}", json_escape_str(&err));
                let _ = proxy.send_event(UserEvent::ListenRefResult(out));
            }
        });
    }

    /// Reports an error without turning off a license that works: during a trial
    /// a mistyped key must not end the trial.
    fn send_failure(proxy: &EventLoopProxy<UserEvent>, status: &'static str) {
        let key = saved_key().filter(|_| within_grace_period());
        let _ = proxy.send_event(UserEvent::ProVerified {
            active: key.is_some(),
            key: key.unwrap_or_default(),
            status,
        });
    }

    pub fn spawn_trial(proxy: EventLoopProxy<UserEvent>) {
        let before = saved_key();
        if before.is_some() && trial_ends() == 0 {
            return; // a paid license needs no trial
        }
        std::thread::spawn(move || {
            let Some(machine) = machine_hash() else {
                send_failure(&proxy, "trial_unavailable");
                return;
            };
            let payload = format!(
                "{{\"p_device_id\":{},\"p_machine\":{}}}",
                json_escape_str(&device_id()),
                json_escape_str(&machine)
            );
            let Some(body) = post_payload("start_pro_trial", &payload) else {
                send_failure(&proxy, "net_error");
                return;
            };
            // A license entered while the request was running wins
            if saved_key() != before {
                return;
            }
            match (extract_json_bool(&body, "ok"), extract_json_string(&body, "key")) {
                (Some(true), Some(key)) => {
                    save_key(&key);
                    save_trial_ends(&body);
                    let _ = proxy.send_event(UserEvent::ProVerified {
                        active: true,
                        key,
                        status: "trial_started",
                    });
                }
                (Some(false), _) => {
                    let status = match extract_json_string(&body, "error").as_deref() {
                        Some("trial_used") => {
                            mark_trial_over();
                            "trial_used"
                        }
                        _ => "trial_unavailable",
                    };
                    send_failure(&proxy, status);
                }
                _ => send_failure(&proxy, "net_error"),
            }
        });
    }

    /// Verifies the saved key at startup and then once a day, because the app
    /// often stays open in the tray for weeks.
    pub fn spawn_verifier(proxy: EventLoopProxy<UserEvent>) {
        // Keep paying Pro users unlocked during temporary offline / Supabase outages (up to 7 days)
        if let Some(key) = saved_key().filter(|_| within_grace_period()) {
            let _ = proxy.send_event(UserEvent::ProVerified {
                active: true,
                key,
                status: "verified",
            });
        }
        std::thread::spawn(move || loop {
            let answered = saved_key().map_or(true, |key| verify(&proxy, key));
            // Without a connection the trial still ends on time; the key stays for the next check
            if !answered && trial_ends() > 0 && now_secs() >= trial_ends() {
                let _ = proxy.send_event(UserEvent::ProVerified {
                    active: false,
                    key: String::new(),
                    status: "trial_ended",
                });
            }
            // Started with Windows, the app is often faster than the network: try again soon
            let mut wait = if answered { 24 * 60 * 60 } else { 5 * 60 };
            // Look again right after a trial ends
            let left = trial_ends().saturating_sub(now_secs());
            if left > 0 {
                wait = wait.min(left + 5);
            }
            std::thread::sleep(std::time::Duration::from_secs(wait));
        });
    }

    /// Parses `valid` strictly: only an explicit boolean `false` revokes the key.
    /// Missing or malformed `valid` is treated like no answer (`None`).
    fn parse_verify_valid(body: &str) -> Option<bool> {
        if !extract_json_bool(body, "ok").unwrap_or(false) {
            return None;
        }
        extract_json_bool(body, "valid")
    }

    /// Returns false when the server could not be asked.
    fn verify(proxy: &EventLoopProxy<UserEvent>, key: String) -> bool {
        let Some(body) = post_rpc("verify_pro_license", &key, &device_id()) else {
            return false;
        };
        let Some(valid) = parse_verify_valid(&body) else {
            return false;
        };
        // The user may have removed or replaced the key while the request was running
        if saved_key().as_ref() != Some(&key) {
            return true;
        }
        if valid {
            save_key(&key);
            save_trial_ends(&body);
            let _ = proxy.send_event(UserEvent::ProVerified {
                active: true,
                key,
                status: "verified",
            });
        } else {
            clear_key();
            let trial_over = extract_json_string(&body, "reason").as_deref() == Some("trial_ended");
            if trial_over {
                mark_trial_over();
            }
            let _ = proxy.send_event(UserEvent::ProVerified {
                active: false,
                key: String::new(),
                status: if trial_over { "trial_ended" } else { "revoked" },
            });
        }
        true
    }

    /// Signs the Friends nick of the saved license in on this PC. The page never
    /// sees the device id, so it cannot be used to sign in from elsewhere.
    pub fn spawn_nick_session(
        proxy: EventLoopProxy<UserEvent>,
        nick: String,
        secret: String,
        share: bool,
    ) {
        std::thread::spawn(move || {
            let key = saved_key();
            let body = key.as_ref().map(|k| {
                let extra = format!(
                    ",\"p_secret\":{},\"p_nick\":{},\"p_share\":{}",
                    json_escape_str(&secret),
                    json_escape_str(&nick),
                    share
                );
                post_rpc_with("nick_session", k, &device_id(), &extra)
            });
            // The license may have been removed or replaced in the meantime
            let result = if saved_key() != key {
                nick_session_result(None)
            } else {
                nick_session_result(body.as_ref().map(|b| b.as_deref()))
            };
            // The requested nick goes back too, so the page can tell answers apart
            let _ = proxy.send_event(UserEvent::NickSessionResult(format!(
                "{}, {}",
                result,
                json_escape_str(&nick)
            )));
        });
    }

    /// JSON for `window.__ytmNickSession`: outer None = no license, inner None = no connection
    fn nick_session_result(body: Option<Option<&str>>) -> String {
        let error = match body {
            None => "no_license".to_string(),
            Some(None) => "net_error".to_string(),
            Some(Some(b)) => match (extract_json_bool(b, "ok"), extract_json_string(b, "error")) {
                (Some(true), _) => {
                    let nick = extract_json_string(b, "nick").unwrap_or_default();
                    return format!("{{\"ok\":true,\"nick\":{}}}", json_escape_str(&nick));
                }
                (Some(false), Some(e)) => e,
                // Gateway errors and outages have no "ok" field
                _ => "net_error".to_string(),
            },
        };
        format!("{{\"ok\":false,\"error\":{}}}", json_escape_str(&error))
    }

    #[cfg(test)]
    mod tests {
        use super::super::{
            extract_json_bool, extract_json_number, extract_json_string, parse_ipc_message,
            UserEvent,
        };
        use super::{machine_hash, nick_session_result, parse_verify_valid, post_payload, post_rpc};

        #[test]
        fn verify_valid_requires_explicit_boolean() {
            assert_eq!(parse_verify_valid(r#"{"ok":true,"valid":true}"#), Some(true));
            assert_eq!(parse_verify_valid(r#"{"ok":true,"valid":false}"#), Some(false));
            assert_eq!(parse_verify_valid(r#"{"ok":true}"#), None);
            assert_eq!(parse_verify_valid(r#"{"ok":true,"valid":null}"#), None);
            assert_eq!(parse_verify_valid(r#"{"ok":true,"valid":"false"}"#), None);
            assert_eq!(parse_verify_valid(r#"{"ok":false,"valid":false}"#), None);
            assert_eq!(parse_verify_valid(r#"{}"#), None);
        }

        #[test]
        fn trial_button_reaches_the_app() {
            assert!(matches!(
                parse_ipc_message(r#"{"type":"pro_trial"}"#),
                Some(UserEvent::ProTrial)
            ));
            assert!(matches!(
                parse_ipc_message(r#"{"type":"pro_refresh"}"#),
                Some(UserEvent::ProRefresh)
            ));
            assert!(matches!(
                parse_ipc_message(r#"{"type":"listen_ref_claim","guest":"abc","secret":"0123456789abcdef"}"#),
                Some(UserEvent::ListenRefClaim { .. })
            ));
            assert!(super::is_valid_uuid("123e4567-e89b-12d3-a456-426614174000"));
            assert!(!super::is_valid_uuid("not-a-uuid"));
            assert!(!super::is_valid_uuid("123e4567-e89b-12d3-a456-42661417400g"));
        }

        #[test]
        fn machine_hash_is_stable() {
            let hash = machine_hash().expect("MachineGuid");
            assert_eq!(hash.len(), 64);
            assert!(hash.chars().all(|c| c.is_ascii_hexdigit()));
            assert_eq!(Some(hash), machine_hash());
        }

        /// Needs the live server and leaves a trial row for a made-up PC behind
        #[test]
        #[ignore]
        fn live_trial() {
            let payload = format!(
                r#"{{"p_device_id":"dev-livetest00000001","p_machine":"{}"}}"#,
                "0123456789abcdef".repeat(4)
            );
            let body = post_payload("start_pro_trial", &payload).unwrap();
            assert_eq!(extract_json_bool(&body, "ok"), Some(true), "{}", body);
            let ends = extract_json_number(&body, "trial_ends").unwrap() as u64;
            let days = (ends - super::now_secs()) as f64 / 86400.0;
            assert!((29.9..30.1).contains(&days));
            let key = extract_json_string(&body, "key").unwrap();
            let body = post_rpc("verify_pro_license", &key, "dev-livetest00000001").unwrap();
            assert_eq!(extract_json_bool(&body, "valid"), Some(true));
            let body = post_rpc("activate_pro_license", &key, "dev-livetest00000002").unwrap();
            assert_eq!(
                extract_json_string(&body, "error").as_deref(),
                Some("max_activations_reached")
            );
        }

        #[test]
        fn nick_session_outcomes() {
            assert_eq!(nick_session_result(None), r#"{"ok":false,"error":"no_license"}"#);
            assert_eq!(nick_session_result(Some(None)), r#"{"ok":false,"error":"net_error"}"#);
            for (body, expected) in [
                (r#"{"ok": true, "nick": "mert"}"#, r#"{"ok":true,"nick":"mert"}"#),
                (r#"{"ok": true, "nick": ""}"#, r#"{"ok":true,"nick":""}"#),
                (r#"{"ok": false, "error": "taken"}"#, r#"{"ok":false,"error":"taken"}"#),
                (r#"{"message":"no such function"}"#, r#"{"ok":false,"error":"net_error"}"#),
            ] {
                assert_eq!(nick_session_result(Some(Some(body))), expected);
            }
        }
    }

    pub fn spawn_activate(proxy: EventLoopProxy<UserEvent>, raw_key: String) {
        let key = raw_key.trim().to_uppercase();
        if key.is_empty() {
            send_failure(&proxy, "empty");
            return;
        }
        std::thread::spawn(move || {
            let dev = device_id();
            let Some(body) = post_rpc("activate_pro_license", &key, &dev) else {
                send_failure(&proxy, "net_error");
                return;
            };
            if extract_json_bool(&body, "ok").unwrap_or(false) {
                save_key(&key);
                save_trial_ends(&body);
                let _ = proxy.send_event(UserEvent::ProVerified {
                    active: true,
                    key,
                    status: "ok",
                });
            } else {
                let status = match extract_json_string(&body, "error").as_deref() {
                    Some("revoked") => "revoked",
                    Some("max_activations_reached") => "max_activations_reached",
                    Some("trial_ended") => "trial_ended",
                    _ => "not_found",
                };
                send_failure(&proxy, status);
            }
        });
    }
}

#[cfg(windows)]
mod audio_devices {
    use super::UserEvent;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use tao::event_loop::EventLoopProxy;
    use windows::{
        core::{Interface, GUID, PCWSTR},
        Win32::{
            Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
            Media::Audio::{
                eCommunications, eConsole, eMultimedia, eRender, IMMDeviceEnumerator,
                MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
            },
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
                StructuredStorage::PropVariantClear, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ,
            },
        },
    };

    const CLSID_POLICY_CONFIG_CLIENT: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    const IID_IPOLICY_CONFIG: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);

    #[repr(C)]
    struct IPolicyConfigVtbl {
        // IUnknown (0..2)
        query_interface: usize,
        add_ref: usize,
        release: unsafe extern "system" fn(*mut std::ffi::c_void) -> u32,
        // IPolicyConfig methods (3..12)
        get_mix_format: usize,
        get_device_format: usize,
        reset_device_format: usize,
        set_device_format: usize,
        get_processing_period: usize,
        set_processing_period: usize,
        get_share_mode: usize,
        set_share_mode: usize,
        get_property_value: usize,
        set_property_value: usize,
        // slot 13: SetDefaultEndpoint(PCWSTR wszDeviceId, ERole role) -> HRESULT
        set_default_endpoint:
            unsafe extern "system" fn(*mut std::ffi::c_void, *const u16, i32) -> i32,
        set_endpoint_visibility: usize,
    }

    unsafe fn take_pwstr(p: windows::core::PWSTR) -> String {
        let s = p.to_string().unwrap_or_default();
        if !p.0.is_null() {
            CoTaskMemFree(Some(p.0 as *const _));
        }
        s
    }

    static AUDIO_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

    pub fn next_seq() -> u64 {
        AUDIO_SEQ.fetch_add(1, std::sync::atomic::Ordering::AcqRel) + 1
    }

    struct ComGuard(bool);

    impl ComGuard {
        unsafe fn init_mta() -> Self {
            // Balance only S_OK / S_FALSE; never uninitialize on RPC_E_CHANGED_MODE.
            Self(CoInitializeEx(None, COINIT_MULTITHREADED).is_ok())
        }
    }

    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    pub fn list_output_devices() -> Vec<(String, String, bool)> {
        unsafe {
            // Declared before every COM object so it drops after them.
            let _com = ComGuard::init_mta();
            let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
            else {
                return Vec::new();
            };

            let default_id = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .ok()
                .and_then(|d| d.GetId().ok())
                .map(|p| take_pwstr(p))
                .unwrap_or_default();

            let Ok(col) = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) else {
                return Vec::new();
            };
            let count = col.GetCount().unwrap_or(0);
            let mut out = Vec::with_capacity(count as usize);

            for i in 0..count {
                let Ok(dev) = col.Item(i) else { continue };
                let Ok(id_pwstr) = dev.GetId() else { continue };
                let id = take_pwstr(id_pwstr);
                if id.is_empty() {
                    continue;
                }
                let mut name = String::new();
                if let Ok(store) = dev.OpenPropertyStore(STGM_READ) {
                    if let Ok(mut pv) = store.GetValue(&PKEY_Device_FriendlyName) {
                        name = pv.to_string();
                        let _ = PropVariantClear(&mut pv);
                    }
                }
                if name.is_empty() {
                    name = id.clone();
                }
                let is_default = id == default_id;
                out.push((id, name, is_default));
            }
            out
        }
    }

    pub fn has_bt_output_in_list(devices: &[(String, String, bool)], hint: &str) -> bool {
        let hint_lower = hint.to_lowercase();
        for (_, name, _) in devices {
            let n = name.to_lowercase();
            if (!hint_lower.is_empty() && hint_lower != "airpods" && n.contains(&hint_lower))
                || n.contains("airpods")
                || n.contains("beats")
                || n.contains("bluetooth")
                || n.contains("hands-free")
                || n.contains("buds")
            {
                return true;
            }
        }
        false
    }

    pub fn set_default_device(device_id: &str) -> bool {
        unsafe {
            // Declared before every COM object so it drops after them.
            let _com = ComGuard::init_mta();
            let mut ptr: *mut std::ffi::c_void = std::ptr::null_mut();
            let hr = windows::Win32::System::Com::CoCreateInstance(
                &CLSID_POLICY_CONFIG_CLIENT,
                None,
                CLSCTX_ALL,
            )
            .and_then(|unk: windows::core::IUnknown| {
                let hr2 = unk.query(&IID_IPOLICY_CONFIG, &mut ptr);
                if hr2.is_ok() {
                    Ok(())
                } else {
                    Err(windows::core::Error::from(hr2))
                }
            });
            if hr.is_err() || ptr.is_null() {
                return false;
            }

            let vtbl_ptr = *(ptr as *const *const IPolicyConfigVtbl);
            let vtbl = &*vtbl_ptr;
            let wide: Vec<u16> = OsStr::new(device_id)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let pc = PCWSTR(wide.as_ptr());
            let mut ok = true;
            for role in [eConsole.0, eMultimedia.0, eCommunications.0] {
                let res = (vtbl.set_default_endpoint)(ptr, pc.as_ptr(), role);
                if res != 0 {
                    ok = false;
                }
            }
            (vtbl.release)(ptr);
            ok
        }
    }

    pub fn spawn_audio_device_watcher(
        proxy: EventLoopProxy<UserEvent>,
        cache: std::sync::Arc<std::sync::Mutex<Vec<(String, String, bool)>>>,
    ) {
        std::thread::spawn(move || {
            let mut last: Vec<(String, String, bool)> = Vec::new();
            loop {
                let seq = next_seq();
                let current = list_output_devices();
                if let Ok(mut g) = cache.lock() {
                    *g = current.clone();
                }
                if current != last {
                    last = current.clone();
                    if proxy.send_event(UserEvent::AudioDevices(seq, current)).is_err() {
                        break;
                    }
                }
                std::thread::sleep(std::time::Duration::from_secs(2));
            }
        });
    }
}

#[cfg(windows)]
mod bt_battery {
    use super::UserEvent;
    use std::sync::{Arc, Mutex};
    use tao::event_loop::EventLoopProxy;
    use windows::{
        Devices::Bluetooth::Advertisement::{
            BluetoothLEAdvertisementReceivedEventArgs, BluetoothLEAdvertisementWatcher,
            BluetoothLEScanningMode,
        },
        Foundation::TypedEventHandler,
        Storage::Streams::DataReader,
    };

    const BLE_STALE_MS: u64 = 60_000;
    const BLE_POD_TTL_MS: u64 = 60_000;

    #[derive(Default)]
    struct BleState {
        last_seen_ms: u64,
        active: bool,
        last_sent: String,
        last_sent_ms: u64,
        cached_left: Option<(u8, u64)>,
        cached_right: Option<(u8, u64)>,
        cached_case: Option<(u8, u64)>,
    }

    fn now_unix_ms() -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn decode_apple_nibble(n: u8) -> Option<u8> {
        // Apple encodes battery in 0..10 (10% steps); 0xF (15) means disconnected/unknown.
        if n <= 10 {
            Some(n * 10)
        } else {
            None
        }
    }

    /// Picks the Bluetooth device that is also an audio output, so a paired
    /// mouse or keyboard is never mistaken for the headset.
    fn pick_headset_name(names: &str, outputs: &[(String, String, bool)]) -> Option<String> {
        names
            .lines()
            .map(|n| n.replace(" - Find My", "").trim().to_string())
            .find(|n| {
                let lower = n.to_lowercase();
                !n.is_empty() && outputs.iter().any(|(_, o, _)| o.to_lowercase().contains(&lower))
            })
    }

    /// Reads device properties straight from Windows (the same data as Get-PnpDevice, which
    /// needs many seconds for it).
    mod devices {
        use windows::core::GUID;

        #[repr(C)]
        struct Key {
            fmtid: GUID,
            pid: u32,
        }
        const NAME: Key = Key { fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0), pid: 14 };
        const BATTERY: Key = Key { fmtid: GUID::from_u128(0x104ea319_6ee2_4701_bd47_8ddbf425bbe5), pid: 2 };
        const CONNECTED: Key = Key { fmtid: GUID::from_u128(0x83da6326_97a6_4088_9453_a1923f573b29), pid: 15 };
        const TYPE_BYTE: u32 = 0x03;
        const TYPE_BOOLEAN: u32 = 0x11;
        const TYPE_STRING: u32 = 0x12;
        const FILTER_PRESENT: u32 = 0x100;

        #[link(name = "cfgmgr32")]
        extern "system" {
            fn CM_Get_Device_ID_List_SizeW(len: *mut u32, filter: *const u16, flags: u32) -> u32;
            fn CM_Get_Device_ID_ListW(filter: *const u16, buf: *mut u16, len: u32, flags: u32) -> u32;
            fn CM_Locate_DevNodeW(node: *mut u32, id: *const u16, flags: u32) -> u32;
            fn CM_Get_DevNode_PropertyW(
                node: u32,
                key: *const Key,
                kind: *mut u32,
                buf: *mut u8,
                size: *mut u32,
                flags: u32,
            ) -> u32;
        }

        fn property(node: u32, key: &Key, want: u32) -> Option<Vec<u8>> {
            let mut buf = [0u8; 1024];
            let mut size = buf.len() as u32;
            let mut kind = 0u32;
            let rc = unsafe {
                CM_Get_DevNode_PropertyW(node, key, &mut kind, buf.as_mut_ptr(), &mut size, 0)
            };
            (rc == 0 && kind == want && size > 0 && size as usize <= buf.len()).then(|| buf[..size as usize].to_vec())
        }

        fn name(node: u32) -> Option<String> {
            let raw = property(node, &NAME, TYPE_STRING)?;
            let wide: Vec<u16> = raw
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .take_while(|c| *c != 0)
                .collect();
            Some(String::from_utf16_lossy(&wide))
        }

        /// (instance id, node) of every present device
        fn present() -> Vec<(String, u32)> {
            let mut out = Vec::new();
            unsafe {
                let mut len = 0u32;
                if CM_Get_Device_ID_List_SizeW(&mut len, std::ptr::null(), FILTER_PRESENT) != 0 {
                    return out;
                }
                // Room for devices that appear between the two calls
                let mut buf = vec![0u16; len as usize + 4096];
                if CM_Get_Device_ID_ListW(std::ptr::null(), buf.as_mut_ptr(), buf.len() as u32, FILTER_PRESENT) != 0 {
                    return out;
                }
                for id in buf.split(|c| *c == 0).take_while(|id| !id.is_empty()) {
                    let id_z: Vec<u16> = id.iter().copied().chain(std::iter::once(0)).collect();
                    let mut node = 0u32;
                    if CM_Locate_DevNodeW(&mut node, id_z.as_ptr(), 0) == 0 {
                        out.push((String::from_utf16_lossy(id), node));
                    }
                }
            }
            out
        }

        /// Bluetooth address in "BTHENUM\DEV_6479244C4E1B\..." (the headset itself)
        fn device_address(id: &str) -> Option<String> {
            let id = id.to_uppercase();
            let rest = id.strip_prefix("BTH")?.split_once("\\DEV_")?.1;
            rest.get(..12).map(str::to_string)
        }

        /// (address, connected) of every paired Bluetooth device
        fn links(all: &[(String, u32)]) -> Vec<(String, bool)> {
            all.iter()
                .filter_map(|(id, node)| {
                    let state = property(*node, &CONNECTED, TYPE_BOOLEAN)?;
                    Some((device_address(id)?, state[0] != 0))
                })
                .collect()
        }

        /// Whether the Bluetooth device behind this entry is switched off or out of reach.
        /// The services of a headset (battery, audio) always say "not connected" themselves;
        /// only the entry of the device tells, and it is found by the address in the id.
        pub(super) fn is_offline(id: &str, links: &[(String, bool)]) -> bool {
            let id = id.to_uppercase();
            let mut mine = links.iter().filter(|(addr, _)| id.contains(addr.as_str())).peekable();
            mine.peek().is_some() && !mine.any(|(_, connected)| *connected)
        }

        /// "name|percent" lines of the devices that are connected right now
        pub fn battery_lines() -> String {
            let mut lines = String::new();
            let all = present();
            let links = links(&all);
            for (id, node) in all {
                let Some(level) = property(node, &BATTERY, TYPE_BYTE) else { continue };
                // A paired device that is switched off keeps its last level
                if is_offline(&id, &links) {
                    continue;
                }
                if let Some(name) = name(node) {
                    lines.push_str(&format!("{}|{}\n", name, level[0]));
                }
            }
            lines
        }

        /// Whether a Bluetooth audio service comes from Apple/Beats (company 004C); None for
        /// anything else. Ids look like "BTHENUM\{0000110B-...}_VID&0001004C_PID&2014\..." or
        /// "BTHENUM\{0000110B-...}_LOCALMFG&005D\...".
        pub(super) fn apple_audio(id: &str) -> Option<bool> {
            let id = id.to_uppercase();
            let rest = id.strip_prefix("BTHENUM\\{0000110B-")?;
            let maker = rest.split('\\').next()?.split_once('}')?.1;
            let code = maker
                .strip_prefix("_LOCALMFG&")
                .or_else(|| maker.strip_prefix("_VID&").and_then(|v| v.get(4..)))?;
            Some(code.get(..4)? == "004C")
        }

        /// True for Bluetooth audio transport device IDs regardless of friendly name.
        pub(super) fn is_bt_audio_id(id: &str) -> bool {
            let up = id.to_uppercase();
            up.starts_with("BTHENUM\\{0000110B-") || up.starts_with("BTHLE\\")
        }

        /// Determines whether any Bluetooth audio device is connected using hardware IDs
        /// and link state. Returns `None` if enumeration produced no devices (uncertain),
        /// so callers can keep scanning safely instead of hiding a battery indicator.
        pub(super) fn has_bt_audio_connected_in(
            ids: &[String],
            links: &[(String, bool)],
        ) -> Option<bool> {
            if ids.is_empty() {
                return None;
            }
            for id in ids {
                if is_bt_audio_id(id) && !is_offline(id, links) {
                    return Some(true);
                }
            }
            Some(false)
        }

        /// Hardware-based check for whether any Bluetooth audio device is connected.
        pub fn has_connected_bt_audio() -> Option<bool> {
            let all = present();
            let links = links(&all);
            let ids: Vec<String> = all.into_iter().map(|(id, _)| id).collect();
            has_bt_audio_connected_in(&ids, &links)
        }

        /// Decides whether active BLE scanning should run.
        /// Fails open (keeps scanning) when hardware state cannot be determined.
        pub(super) fn should_ble_scan(
            pro: bool,
            only_other: bool,
            bt_audio_connected: Option<bool>,
        ) -> bool {
            pro && !only_other && bt_audio_connected.unwrap_or(true)
        }

        /// True when Bluetooth headphones are connected and none of them is made by Apple, so
        /// an AirPods signal in the air belongs to somebody else
        pub fn only_other_headphones() -> bool {
            let mut other = false;
            let all = present();
            let links = links(&all);
            for (id, _) in all {
                let Some(apple) = apple_audio(&id) else { continue };
                if is_offline(&id, &links) {
                    continue;
                }
                if apple {
                    return false;
                }
                other = true;
            }
            other
        }

        /// Names of the paired Bluetooth devices, one per line
        pub fn bluetooth_names() -> String {
            present()
                .into_iter()
                .filter(|(id, _)| id.to_uppercase().starts_with("BTHENUM\\DEV_"))
                .filter_map(|(_, node)| name(node))
                .collect::<Vec<_>>()
                .join("\n")
        }

        #[cfg(test)]
        mod tests {
            // Prints what this PC reports: cargo test device_query -- --ignored --nocapture
            #[test]
            #[ignore]
            fn device_query() {
                let t = std::time::Instant::now();
                let bat = super::battery_lines();
                println!("battery {:?} in {:?}", bat, t.elapsed());
                println!("names {:?}, present {}", super::bluetooth_names(), super::present().len());
                println!("only other headphones: {}", super::only_other_headphones());
                for (id, node) in super::present() {
                    if let Some(l) = super::property(node, &super::BATTERY, super::TYPE_BYTE) {
                        println!("{} level {} connected {:?}", &id[..12.min(id.len())], l[0], super::property(node, &super::CONNECTED, super::TYPE_BOOLEAN));
                    }
                }
            }
        }
    }

    /// Finds the first "name|percent" line whose device is an active audio output right now.
    /// Windows keeps the last battery level of a paired headset after it disconnects, so
    /// the level alone does not mean that the headset is in use.
    fn pick_connected_battery(lines: &str, outputs: &[(String, String, bool)]) -> Option<(String, u8)> {
        lines.lines().find_map(|line| {
            let (name, pct) = line.trim().rsplit_once('|')?;
            let pct = pct.trim().parse::<u8>().ok()?.min(100);
            let name = name.replace(" - Find My", "").trim().to_string();
            if name.is_empty() {
                return None;
            }
            let lower = name.to_lowercase();
            outputs.iter().find_map(|(_, output, _)| {
                // "Headphones (2- Device name)" -> "Device name"
                let output = output.replace(" - Find My", "");
                let inner = output
                    .split_once('(')
                    .and_then(|(_, rest)| rest.rsplit_once(')'))
                    .map_or(output.as_str(), |(inner, _)| inner);
                let inner = match inner.split_once("- ") {
                    Some((n, rest)) if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) => rest,
                    _ => inner,
                }
                .trim();
                let inner_lower = inner.to_lowercase();
                if inner_lower.contains(&lower) {
                    Some((name.clone(), pct))
                } else if !inner.is_empty() && lower.starts_with(&inner_lower) {
                    // The level sits on a service of the headset, e.g. "Device name Hands-Free AG"
                    Some((inner.to_string(), pct))
                } else {
                    None
                }
            })
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn outputs(names: &[&str]) -> Vec<(String, String, bool)> {
            names.iter().map(|n| (n.to_string(), n.to_string(), false)).collect()
        }

        #[test]
        fn battery_is_shown_only_for_a_connected_headset() {
            let lines = "MX Master 3|80\r\nHUAWEI FreeBuds SE 3 Hands-Free AG|100\r\n";
            let on = outputs(&["Speakers (High Definition Audio Device)", "Headphones (2- HUAWEI FreeBuds SE 3)"]);
            assert_eq!(pick_connected_battery(lines, &on), Some(("HUAWEI FreeBuds SE 3".to_string(), 100)));
            // Back in its case: still paired and still reporting 100, but no longer an output
            let off = outputs(&["Speakers (High Definition Audio Device)", "Headset (EarPods)"]);
            assert_eq!(pick_connected_battery(lines, &off), None);
            assert_eq!(pick_connected_battery("", &on), None);
        }

        #[test]
        fn connection_is_read_from_the_device_not_its_service() {
            use super::devices::is_offline;
            let service = "BTHENUM\\{0000111E-0000-1000-8000-00805F9B34FB}_LOCALMFG&005D\\8&39E6A983&0&6479244C4E1B_C00000000";
            let link = |on| vec![("AABBCCDDEEFF".to_string(), true), ("6479244C4E1B".to_string(), on)];
            assert!(!is_offline(service, &link(true)));
            assert!(is_offline(service, &link(false)));
            assert!(!is_offline("USB\\VID_1038&PID_12AD\\5&1", &link(false)));
        }

        #[test]
        fn airpods_are_told_apart_by_maker() {
            use super::devices::apple_audio;
            let id = |maker: &str| format!("BTHENUM\\{{0000110b-0000-1000-8000-00805f9b34fb}}_{}\\7&1&0&AA_C0", maker);
            assert_eq!(apple_audio(&id("VID&0001004c_PID&2014")), Some(true));
            assert_eq!(apple_audio(&id("LOCALMFG&005d")), Some(false));
            assert_eq!(apple_audio("BTHENUM\\DEV_AABBCCDDEEFF\\8&1"), None);
        }

        #[test]
        fn ble_scan_uses_hardware_ids_and_fails_open() {
            let apple_a2dp = "BTHENUM\\{0000110B-0000-1000-8000-00805F9B34FB}_VID&0001004C_PID&2014\\7&1&6479244C4E1B".to_string();
            let bthle = "BTHLE\\DEV_AABBCCDDEEFF\\7&2&0".to_string();
            let wired = "HDAUDIO\\FUNC_01&VEN_10EC&DEV_0892\\4&1".to_string();

            // Custom-named AirPods ("Mert's Pods") still match by hardware ID
            let connected = [("6479244C4E1B".to_string(), true)];
            let hw = devices::has_bt_audio_connected_in(&[wired.clone(), apple_a2dp.clone()], &connected);
            assert_eq!(hw, Some(true));
            assert!(devices::should_ble_scan(true, false, hw));

            // BTHLE device also enables scanning when online
            assert_eq!(devices::has_bt_audio_connected_in(&[bthle], &[]), Some(true));

            // Offline paired device -> no scan
            let offline = [("6479244C4E1B".to_string(), false)];
            let hw_off = devices::has_bt_audio_connected_in(&[wired.clone(), apple_a2dp], &offline);
            assert_eq!(hw_off, Some(false));
            assert!(!devices::should_ble_scan(true, false, hw_off));

            // Only wired/non-BT devices -> no scan
            let hw_wired = devices::has_bt_audio_connected_in(&[wired], &[]);
            assert_eq!(hw_wired, Some(false));
            assert!(!devices::should_ble_scan(true, false, hw_wired));

            // Non-Apple BT headset only -> no scan
            assert!(!devices::should_ble_scan(true, true, Some(true)));

            // Unknown / empty enumeration -> fail open so no battery indicator is lost
            assert_eq!(devices::has_bt_audio_connected_in(&[], &[]), None);
            assert!(devices::should_ble_scan(true, false, None));
            assert!(!devices::should_ble_scan(false, false, None));
        }

        #[test]
        fn wired_headset_is_not_bluetooth() {
            use super::super::audio_devices::has_bt_output_in_list;
            assert!(!has_bt_output_in_list(&outputs(&["Headset (EarPods)"]), "AirPods"));
            assert!(has_bt_output_in_list(&outputs(&["Headphones (Mert's AirPods Pro)"]), "AirPods"));
        }

        #[test]
        fn headset_name_skips_other_bluetooth_devices() {
            let outputs = vec![(
                "id".to_string(),
                "Kulaklık (Mert's AirPods Pro - Find My)".to_string(),
                true,
            )];
            let names = "MX Master 3\r\nMert's AirPods Pro - Find My\r\n";
            assert_eq!(pick_headset_name(names, &outputs).as_deref(), Some("Mert's AirPods Pro"));
            assert_eq!(pick_headset_name("MX Master 3\r\n", &outputs), None);
        }
    }

    fn wait_for_pro(flag: &std::sync::atomic::AtomicBool) {
        while !flag.load(std::sync::atomic::Ordering::Relaxed) {
            std::thread::sleep(std::time::Duration::from_secs(2));
        }
    }

    pub fn spawn_battery_poll(
        proxy: EventLoopProxy<UserEvent>,
        pro_flag: Arc<std::sync::atomic::AtomicBool>,
        audio_cache: Arc<Mutex<Vec<(String, String, bool)>>>,
    ) {
        let ble_state = Arc::new(Mutex::new(BleState::default()));
        let bt_name = Arc::new(Mutex::new(String::from("AirPods")));

        // Look up the headset's friendly name whenever the audio devices change (strips "- Find My")
        let bt_name_init = bt_name.clone();
        let pro_flag_name = pro_flag.clone();
        let audio_cache_name = audio_cache.clone();
        std::thread::spawn(move || {
            let mut last_devices = Vec::new();
            loop {
            std::thread::sleep(std::time::Duration::from_secs(2));
            wait_for_pro(&pro_flag_name);
            let current = audio_cache_name.lock().map(|l| l.clone()).unwrap_or_default();
            if current == last_devices {
                continue;
            }
            last_devices = current;
            if let Some(name) = pick_headset_name(&devices::bluetooth_names(), &last_devices) {
                if let Ok(mut guard) = bt_name_init.lock() {
                    *guard = name;
                }
            }
            }
        });

        // 1. Native WinRT BLE Watcher for Apple AirPods & Beats Proximity Pairing (0x004C, type 0x07)
        let ble_proxy = proxy.clone();
        let ble_watchdog_proxy = proxy.clone();
        let ble_state_cb = ble_state.clone();
        let ble_state_wd = ble_state.clone();
        let ble_name = bt_name.clone();
        let ble_name_wd = bt_name.clone();
        let audio_cache_cb = audio_cache.clone();
        let audio_cache_wd = audio_cache.clone();
        let audio_cache_pnp = audio_cache.clone();
        // Set while an AirPods signal cannot be from the headphones in use
        let foreign = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let foreign_cb = foreign.clone();
        let pro_flag_pnp = pro_flag.clone();
        std::thread::spawn(move || {
            // Active BLE scanning costs radio time and power: only do it when it is used
            wait_for_pro(&pro_flag);
            let Ok(watcher) = BluetoothLEAdvertisementWatcher::new() else {
                return;
            };
            let _ = watcher.SetScanningMode(BluetoothLEScanningMode::Active);

            let handler = TypedEventHandler::<
                BluetoothLEAdvertisementWatcher,
                BluetoothLEAdvertisementReceivedEventArgs,
            >::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let Ok(adv) = args.Advertisement() else { return Ok(()) };
                let Ok(mfg_list) = adv.ManufacturerData() else { return Ok(()) };
                let Ok(count) = mfg_list.Size() else { return Ok(()) };

                for i in 0..count {
                    let Ok(mfg) = mfg_list.GetAt(i) else { continue };
                    let Ok(cid) = mfg.CompanyId() else { continue };
                    if cid != 0x004C {
                        continue; // Apple Inc.
                    }
                    let Ok(buf) = mfg.Data() else { continue };
                    let Ok(reader) = DataReader::FromBuffer(&buf) else { continue };
                    let Ok(len) = reader.UnconsumedBufferLength() else { continue };
                    if len < 10 {
                        continue;
                    }
                    let mut bytes = vec![0u8; len as usize];
                    if reader.ReadBytes(&mut bytes).is_err() {
                        continue;
                    }
                    // Proximity Pairing message: type 0x07
                    if bytes[0] != 0x07 || bytes[1] < 0x12 {
                        continue;
                    }

                    // Ignore stray BLE packets if no matching Bluetooth audio output is connected
                    let dev_name = ble_name
                        .lock()
                        .map(|g| g.clone())
                        .unwrap_or_else(|_| "AirPods".to_string());
                    let bt_connected = !foreign_cb.load(std::sync::atomic::Ordering::Relaxed)
                        && audio_cache_cb
                            .lock()
                            .map(|list| super::audio_devices::has_bt_output_in_list(&list, &dev_name))
                            .unwrap_or(false);
                    if !bt_connected {
                        continue;
                    }

                    let now_ms = now_unix_ms();

                    let is_flipped = (bytes[5] & 0x20) != 0;
                    let raw_a = bytes[6] & 0x0F;
                    let raw_b = (bytes[6] >> 4) & 0x0F;
                    let raw_case = bytes[7] & 0x0F;

                    let (pkt_left, pkt_right) = if is_flipped {
                        (decode_apple_nibble(raw_b), decode_apple_nibble(raw_a))
                    } else {
                        (decode_apple_nibble(raw_a), decode_apple_nibble(raw_b))
                    };
                    let pkt_case = decode_apple_nibble(raw_case);

                    let Ok(mut st) = ble_state_cb.lock() else { continue };
                    if let Some(v) = pkt_left {
                        st.cached_left = Some((v, now_ms));
                    }
                    if let Some(v) = pkt_right {
                        st.cached_right = Some((v, now_ms));
                    }
                    if let Some(v) = pkt_case {
                        st.cached_case = Some((v, now_ms));
                    }

                    let left = st
                        .cached_left
                        .filter(|(_, ts)| now_ms.saturating_sub(*ts) < BLE_POD_TTL_MS)
                        .map(|(v, _)| v);
                    let right = st
                        .cached_right
                        .filter(|(_, ts)| now_ms.saturating_sub(*ts) < BLE_POD_TTL_MS)
                        .map(|(v, _)| v);
                    let case_bat = st
                        .cached_case
                        .filter(|(_, ts)| now_ms.saturating_sub(*ts) < BLE_POD_TTL_MS)
                        .map(|(v, _)| v);

                    let min_pct = [left, right]
                        .into_iter()
                        .flatten()
                        .min()
                        .or(case_bat);
                    let Some(min_v) = min_pct else { continue };

                    st.last_seen_ms = now_ms;

                    let label = match (left, right, case_bat) {
                        (Some(l), Some(r), Some(c)) => {
                            format!("{}  ·  L: {}%  R: {}%  ·  Case: {}%", dev_name, l, r, c)
                        }
                        (Some(l), Some(r), None) => {
                            format!("{}  ·  L: {}%  R: {}%", dev_name, l, r)
                        }
                        (_, _, Some(c)) => {
                            format!("{}  ·  {}%  ·  Case: {}%", dev_name, min_v, c)
                        }
                        (_, _, None) => format!("{}  ·  {}%", dev_name, min_v),
                    };

                    let tooltip = match (left, right, case_bat) {
                        (Some(l), Some(r), Some(c)) => {
                            format!("{} — L: {}%  ·  R: {}%  ·  Case: {}%", dev_name, l, r, c)
                        }
                        (Some(l), Some(r), None) => {
                            format!("{} — L: {}%  ·  R: {}%", dev_name, l, r)
                        }
                        (_, _, Some(c)) => format!("{} — {}%  ·  Case: {}%", dev_name, min_v, c),
                        _ => format!("{} — {}%", dev_name, min_v),
                    };

                    if !st.active || label != st.last_sent || now_ms.saturating_sub(st.last_sent_ms) > 5_000 {
                        st.active = true;
                        st.last_sent = label.clone();
                        st.last_sent_ms = now_ms;
                        drop(st);
                        let _ = ble_proxy.send_event(UserEvent::BatteryUpdate(Some((
                            tooltip,
                            label,
                            min_v as i32,
                        ))));
                    }
                }
                Ok(())
            });

            if watcher.Received(&handler).is_ok() {
                let mut scanning = false;
                let mut other = false;
                let mut checked_outputs = Vec::new();
                let mut checked_pro = false;
                let mut bt_hw_connected: Option<bool> = None;
                let mut checks = 0u32;
                loop {
                    let pro = pro_flag.load(std::sync::atomic::Ordering::Relaxed);
                    let now_ms = now_unix_ms();
                    let dev_hint = ble_name_wd
                        .lock()
                        .map(|g| g.clone())
                        .unwrap_or_default();
                    let outputs = audio_cache_wd.lock().map(|l| l.clone()).unwrap_or_default();
                    checks += 1;
                    // Re-enumerate only on output change, Pro state change, or every 10 checks.
                    if outputs != checked_outputs || pro != checked_pro || checks >= 10 {
                        other = pro && devices::only_other_headphones();
                        bt_hw_connected = if pro { devices::has_connected_bt_audio() } else { Some(false) };
                        checked_outputs = outputs;
                        checked_pro = pro;
                        checks = 0;
                    }
                    foreign.store(other, std::sync::atomic::Ordering::Relaxed);
                    // Only scan actively when Pro is active, not solely non-Apple headphones,
                    // and Bluetooth audio hardware is connected (or uncertain -> fail open).
                    let should_scan = devices::should_ble_scan(pro, other, bt_hw_connected);
                    if should_scan != scanning {
                        let _ = if should_scan { watcher.Start() } else { watcher.Stop() };
                        scanning = should_scan;
                    }
                    let bt_ep_present = !other
                        && audio_cache_wd
                            .lock()
                            .map(|list| super::audio_devices::has_bt_output_in_list(&list, &dev_hint))
                            .unwrap_or(false);
                    let became_stale = if let Ok(mut st) = ble_state_wd.lock() {
                        let timed_out = st.active && now_ms.saturating_sub(st.last_seen_ms) > BLE_STALE_MS;
                        let ep_lost = st.active && !(bt_ep_present && pro);
                        if timed_out || ep_lost {
                            st.active = false;
                            st.last_sent.clear();
                            st.last_sent_ms = 0;
                            st.cached_left = None;
                            st.cached_right = None;
                            st.cached_case = None;
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    };
                    if became_stale
                        && ble_watchdog_proxy
                            .send_event(UserEvent::BatteryUpdate(None))
                            .is_err()
                    {
                        break;
                    }
                    std::thread::sleep(std::time::Duration::from_secs(1));
                }
            }
        });

        // 2. Standard Windows PnP Battery fallback (Sony, JBL, Bose, Sennheiser, Anker, Galaxy Buds, SteelSeries, etc.)
        std::thread::spawn(move || {
            const RECHECK_TICKS: u32 = 5; // an unchanged set of outputs is looked at every 10 s
            let mut shown: Option<(String, u8)> = None;
            let mut last_outputs = Vec::new();
            let mut ticks = RECHECK_TICKS;
            loop {
                std::thread::sleep(std::time::Duration::from_secs(2));
                // Nothing to do while Free, or while the AirPods path above owns the display
                let pro = pro_flag_pnp.load(std::sync::atomic::Ordering::Relaxed);
                if ble_state.lock().map(|s| s.active).unwrap_or(false) {
                    shown = None;
                    ticks = RECHECK_TICKS;
                    continue;
                }
                let outputs = audio_cache_pnp.lock().map(|l| l.clone()).unwrap_or_default();
                ticks += 1;
                if pro && outputs == last_outputs && ticks < RECHECK_TICKS {
                    continue;
                }
                ticks = 0;
                let current = if pro {
                    pick_connected_battery(&devices::battery_lines(), &outputs)
                } else {
                    None
                };
                last_outputs = outputs;
                if current == shown {
                    continue;
                }
                if let Some((name, _)) = &current {
                    if let Ok(mut g) = bt_name.lock() {
                        *g = name.clone();
                    }
                }
                let update = current.as_ref().map(|(name, pct)| {
                    (
                        format!("{} — {}%", name, pct),
                        format!("{}  ·  {}%", name, pct),
                        *pct as i32,
                    )
                });
                shown = current;
                if proxy.send_event(UserEvent::BatteryUpdate(update)).is_err() {
                    break;
                }
            }
        });
    }
}


#[cfg(windows)]
mod updater {
    use super::{extract_json_string, UserEvent};
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    use tao::event_loop::EventLoopProxy;

    const CREATE_NO_WINDOW: u32 = 0x08000000;
    const GITHUB_API_LATEST: &str =
        "https://api.github.com/repos/northywonder/wavella/releases/latest";

    /// Parses a stable `v?MAJOR.MINOR.PATCH` version; rejects pre-release tags
    /// (such as `4.5.0-beta`) so they are not treated as normal releases.
    fn parse_semver(v: &str) -> Option<(u32, u32, u32)> {
        let clean = v.trim().trim_start_matches(['v', 'V']);
        if clean.is_empty() || clean.contains('-') {
            return None;
        }
        let core = clean.split('+').next().unwrap_or(clean);
        let mut parts = core.split('.');
        let major = parts.next()?.parse::<u32>().ok()?;
        let minor = parts.next()?.parse::<u32>().ok()?;
        let patch = parts.next()?.parse::<u32>().ok()?;
        if parts.next().is_some() {
            return None;
        }
        Some((major, minor, patch))
    }

    fn is_allowed_release_url(url: &str) -> bool {
        let Some(base) = super::RELEASES_LATEST_URL.strip_suffix("/latest") else {
            return false;
        };
        let prefix = format!("{}/download/", base);
        url.starts_with(&prefix) && !url.chars().any(|c| c.is_control() || c.is_whitespace())
    }

    fn is_dir_writable(dir: &std::path::Path) -> bool {
        let probe = dir.join(format!(".wavella-write-test-{}", std::process::id()));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&probe)
        {
            Ok(f) => {
                drop(f);
                let _ = std::fs::remove_file(&probe);
                true
            }
            Err(_) => false,
        }
    }

    /// Looks for a new version at startup and then once a day, because the app often
    /// stays open in the tray for weeks.
    pub fn spawn_update_watcher(proxy: EventLoopProxy<UserEvent>) {
        std::thread::spawn(move || loop {
            let answered = check(&proxy) != "error";
            let wait = if answered { 24 * 60 * 60 } else { 15 * 60 };
            std::thread::sleep(std::time::Duration::from_secs(wait));
        });
    }

    /// The "check for updates" button: the result is always reported back.
    pub fn spawn_update_check(proxy: EventLoopProxy<UserEvent>) {
        std::thread::spawn(move || {
            let status = check(&proxy);
            let _ = proxy.send_event(UserEvent::UpdateCheckResult { status });
        });
    }

    /// Announces a newer version; returns "available", "latest" or "error".
    fn check(proxy: &EventLoopProxy<UserEvent>) -> &'static str {
        let output = Command::new("curl.exe")
            .args([
                "-sL",
                "-m",
                "10",
                "-H",
                "User-Agent: Wavella-Updater",
                "-H",
                "Accept: application/vnd.github+json",
                GITHUB_API_LATEST,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        let Some(out) = output.ok().filter(|o| o.status.success()) else {
            return "error";
        };
        let body = String::from_utf8_lossy(&out.stdout);
        let Some(tag) = extract_json_string(&body, "tag_name") else {
            return "error";
        };
        let (Some(remote), Some(current)) = (
            parse_semver(&tag),
            parse_semver(env!("CARGO_PKG_VERSION")),
        ) else {
            return "latest";
        };
        if remote <= current {
            return "latest";
        }
        // Tagged, but the executable may not have been uploaded yet
        let Some((url, sha256)) = find_release_exe(&body) else {
            return "error";
        };
        let _ = proxy.send_event(UserEvent::UpdateAvailable { version: tag, url, sha256 });
        "available"
    }
    /// Iterates direct `{...}` object elements inside a JSON array starting at `[`.
    /// Properly skips strings, escapes, and nested `{...}` / `[...]`.
    fn iter_json_array_objects(array_start: &str) -> Vec<&str> {
        let mut out = Vec::new();
        let bytes = array_start.as_bytes();
        if bytes.first() != Some(&b'[') {
            return out;
        }
        let mut i = 1usize;
        let mut depth = 1usize;
        let mut obj_start: Option<usize> = None;
        let mut in_str = false;
        let mut esc = false;
        while i < bytes.len() {
            let b = bytes[i];
            if in_str {
                if esc {
                    esc = false;
                } else if b == b'\\' {
                    esc = true;
                } else if b == b'"' {
                    in_str = false;
                }
            } else {
                match b {
                    b'"' => in_str = true,
                    b'{' => {
                        if depth == 1 {
                            obj_start = Some(i);
                        }
                        depth += 1;
                    }
                    b'}' => {
                        depth = depth.saturating_sub(1);
                        if depth == 1 {
                            if let Some(s) = obj_start.take() {
                                out.push(&array_start[s..=i]);
                            }
                        }
                    }
                    b'[' => depth += 1,
                    b']' => {
                        depth = depth.saturating_sub(1);
                        if depth == 0 {
                            break;
                        }
                    }
                    _ => {}
                }
            }
            i += 1;
        }
        out
    }

    /// Finds the start of the top-level `"assets"` JSON array in a release response,
    /// or `body` itself if it starts with `[` (for direct array fixtures in tests).
    fn find_assets_array(body: &str) -> Option<&str> {
        let trimmed = body.trim_start();
        if trimmed.starts_with('[') {
            return Some(trimmed);
        }
        let mut i = 0usize;
        let bytes = body.as_bytes();
        let mut depth = 0usize;
        let mut in_str = false;
        let mut esc = false;
        while i < bytes.len() {
            let b = bytes[i];
            if in_str {
                if esc {
                    esc = false;
                } else if b == b'\\' {
                    esc = true;
                } else if b == b'"' {
                    in_str = false;
                }
                i += 1;
                continue;
            }
            match b {
                b'{' => depth += 1,
                b'}' => depth = depth.saturating_sub(1),
                b'[' => depth += 1,
                b']' => depth = depth.saturating_sub(1),
                b'"' => {
                    if depth == 1 && body[i..].starts_with("\"assets\"") {
                        let after_key = body[i + "\"assets\"".len()..].trim_start();
                        if let Some(after_colon) = after_key.strip_prefix(':') {
                            let val = after_colon.trim_start();
                            if val.starts_with('[') {
                                return Some(val);
                            }
                        }
                    }
                    in_str = true;
                }
                _ => {}
            }
            i += 1;
        }
        None
    }

    /// Finds the download URL of Wavella.exe (fallbacks: YT-Wave-Music.exe, ytm-desktop.exe)
    /// and the SHA-256 digest GitHub publishes for that exact asset object.
    /// Safe against nested objects (e.g. `uploader`) and arbitrary field order.
    fn find_release_exe(body: &str) -> Option<(String, String)> {
        let assets = find_assets_array(body)?;
        let mut best: Option<(u8, String, String)> = None;
        for obj in iter_json_array_objects(assets) {
            let Some(candidate) = extract_json_string(obj, "browser_download_url") else {
                continue;
            };
            let file_name = candidate.rsplit('/').next().unwrap_or(&candidate);
            let prio = match file_name {
                "Wavella.exe" => 0,
                "YT-Wave-Music.exe" => 1,
                "ytm-desktop.exe" => 2,
                _ => continue,
            };
            if best.as_ref().is_none_or(|(p, _, _)| prio < *p) {
                let Some(exe_sha256) = extract_json_string(obj, "digest").and_then(|d| {
                    d.strip_prefix("sha256:")
                        .filter(|h| h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit()))
                        .map(|h| h.to_lowercase())
                }) else {
                    continue;
                };
                best = Some((prio, candidate, exe_sha256));
                if prio == 0 {
                    break;
                }
            }
        }
        best.map(|(_, url, sha)| (url, sha))
    }

    fn update_dir() -> std::path::PathBuf {
        let base = dirs::data_local_dir().unwrap_or_else(|| std::path::PathBuf::from("."));
        base.join("ytm-desktop").join("update")
    }

    /// Removes left-over update staging files and `.bak` backups on a later
    /// successful start, never touching the backup unless the running exe is valid.
    pub fn cleanup_leftovers() {
        let Ok(current_exe) = std::env::current_exe() else {
            return;
        };
        let exe_ok = std::fs::metadata(&current_exe)
            .map(|m| m.len() >= 100_000)
            .unwrap_or(false);
        if !exe_ok {
            return;
        }
        let bak = std::path::PathBuf::from(format!("{}.bak", current_exe.to_string_lossy()));
        let _ = std::fs::remove_file(bak);
        let dir = update_dir();
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    let _ = std::fs::remove_file(p);
                }
            }
        }
    }

    fn file_sha256_hex(path: &std::path::Path) -> Option<String> {
        let out = Command::new("certutil.exe")
            .args(["-hashfile", path.to_str()?, "SHA256"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            let clean = line.trim().replace(' ', "").to_lowercase();
            if clean.len() == 64 && clean.chars().all(|c| c.is_ascii_hexdigit()) {
                return Some(clean);
            }
        }
        None
    }

    /// Script that waits for this process to exit, re-verifies SHA-256 directly
    /// before replacing, retries while the target file is locked, swaps the
    /// executable and starts it again. The previous version is restored if
    /// anything fails, and a stale backup is never restored.
    fn swap_script(pid: u32, src: &str, dst: &str, expected_sha256: &str) -> String {
        swap_script_with_retries(pid, src, dst, expected_sha256, 15, 300)
    }

    fn swap_script_with_retries(
        pid: u32,
        src: &str,
        dst: &str,
        expected_sha256: &str,
        max_attempts: u32,
        delay_ms: u32,
    ) -> String {
        let src = src.replace('\'', "''");
        let dst = dst.replace('\'', "''");
        let expected = expected_sha256.trim().to_lowercase().replace('\'', "''");
        format!(
            "$ErrorActionPreference = 'Stop'; \
             $src = '{src}'; $dst = '{dst}'; $bak = \"$dst.bak\"; $expected = '{expected}'; \
             Wait-Process -Id {pid} -Timeout 15 -ErrorAction SilentlyContinue; \
             Start-Sleep -Milliseconds 300; \
             $hashOk = $false; \
             if ($expected.Length -eq 64 -and (Test-Path -LiteralPath $src)) {{ \
                 try {{ \
                     $actual = (Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash.ToLowerInvariant(); \
                     $hashOk = ($actual -eq $expected); \
                 }} catch {{}} \
             }} \
             if ($hashOk) {{ \
                 $saved = $false; \
                 for ($i = 0; $i -lt {max_attempts}; $i++) {{ \
                     try {{ \
                         if (-not $saved) {{ Copy-Item -LiteralPath $dst -Destination $bak -Force; $saved = $true }} \
                         Move-Item -LiteralPath $src -Destination $dst -Force; \
                         break; \
                     }} catch {{ \
                         if ($saved) {{ try {{ Copy-Item -LiteralPath $bak -Destination $dst -Force }} catch {{}} }} \
                         Start-Sleep -Milliseconds {delay_ms}; \
                     }} \
                 }} \
             }} else {{ \
                 try {{ if (Test-Path -LiteralPath $src) {{ Remove-Item -LiteralPath $src -Force }} }} catch {{}} \
             }} \
             if (Test-Path -LiteralPath $dst) {{ [void][Diagnostics.Process]::Start($dst) }}"
        )
    }

    /// Runs the download off the UI thread and reports back with `UpdateInstalled`.
    pub fn spawn_install(proxy: EventLoopProxy<UserEvent>, url: String, sha256: String) {
        std::thread::spawn(move || {
            let res = download_and_install(&url, &sha256);
            let _ = proxy.send_event(UserEvent::UpdateInstalled(res));
        });
    }

    fn verify_expected_sha256(actual: Option<String>, expected_sha256: &str) -> Result<String, &'static str> {
        let expected = expected_sha256.trim().to_lowercase();
        if expected.len() != 64 || !expected.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("verify");
        }
        match actual {
            Some(a) if a.to_lowercase() == expected => Ok(expected),
            _ => Err("verify"),
        }
    }

    fn download_and_install(url: &str, expected_sha256: &str) -> Result<(), &'static str> {
        if !is_allowed_release_url(url) {
            return Err("verify");
        }
        let current_exe = std::env::current_exe().map_err(|_| "install")?;
        let exe_dir = current_exe.parent().ok_or("install")?;
        if !is_dir_writable(exe_dir) {
            return Err("install");
        }
        let dir = update_dir();
        if std::fs::create_dir_all(&dir).is_err() {
            return Err("install");
        }
        let temp_exe = dir.join(format!("Wavella-{}.exe", std::process::id()));
        let _ = std::fs::remove_file(&temp_exe);

        let dl = Command::new("curl.exe")
            .args([
                "-sfL",
                "--proto",
                "=https",
                "--proto-redir",
                "=https",
                "-m",
                "180",
                "-H",
                "User-Agent: Wavella-Updater",
                "-o",
                temp_exe.to_str().unwrap_or(""),
                url,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .status();

        let status = dl.map_err(|_| "network")?;
        if !status.success() {
            let _ = std::fs::remove_file(&temp_exe);
            return Err("network");
        }
        let meta = std::fs::metadata(&temp_exe).map_err(|_| {
            let _ = std::fs::remove_file(&temp_exe);
            "network"
        })?;
        if meta.len() < 100_000 {
            let _ = std::fs::remove_file(&temp_exe);
            return Err("network");
        }

        // Strictly require a valid 64-hex SHA-256 digest from GitHub Release API
        let expected = match verify_expected_sha256(file_sha256_hex(&temp_exe), expected_sha256) {
            Ok(h) => h,
            Err(e) => {
                let _ = std::fs::remove_file(&temp_exe);
                return Err(e);
            }
        };

        let ps_cmd = swap_script(
            std::process::id(),
            &temp_exe.to_string_lossy(),
            &current_exe.to_string_lossy(),
            &expected,
        );

        Command::new("powershell.exe")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps_cmd])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|_| "install")
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn versions_compare_numerically() {
            assert!(parse_semver("v1.10.0") > parse_semver("1.9.9"));
            assert_eq!(parse_semver("v1.4.0"), Some((1, 4, 0)));
            assert_eq!(parse_semver("4.5.0-beta"), None);
            assert_eq!(parse_semver("v4.5.0-rc.1"), None);
            assert_eq!(parse_semver("4.5"), None);
            assert_eq!(parse_semver("4.5.0.1"), None);
            assert_eq!(parse_semver("not-a-version"), None);
        }

        #[test]
        fn release_url_prefix_is_restricted() {
            assert!(is_allowed_release_url(
                "https://github.com/northywonder/wavella/releases/download/v4.5.0/Wavella.exe"
            ));
            assert!(!is_allowed_release_url(
                "http://github.com/northywonder/wavella/releases/download/v4.5.0/Wavella.exe"
            ));
            assert!(!is_allowed_release_url(
                "https://github.com/other/repo/releases/download/v4.5.0/Wavella.exe"
            ));
            assert!(!is_allowed_release_url(
                "https://github.com/northywonder/wavella/releases/download/v4.5.0/Wavella.exe\n"
            ));
        }

        #[test]
        fn release_asset_and_digest_belong_together() {
            let (a, b, c) = ("a".repeat(64), "b".repeat(64), "c".repeat(64));
            let asset = |name: &str, digest: &str| {
                format!(
                    "{{\"digest\":{},\"browser_download_url\":\"https://x/{}\"}}",
                    digest, name
                )
            };
            let sha = |h: &str| format!("\"sha256:{}\"", h);
            let body = format!(
                "[{},{}]",
                asset("ytm-desktop.exe", &sha(&a)),
                asset("YT-Wave-Music.exe", &sha(&b))
            );
            assert_eq!(find_release_exe(&body), Some(("https://x/YT-Wave-Music.exe".into(), b.clone())));
            assert_eq!(find_release_exe("{\"assets\":[]}"), None);
            // All three assets in any order: Wavella.exe always wins with its own digest
            let orders = [
                [
                    asset("ytm-desktop.exe", &sha(&a)),
                    asset("YT-Wave-Music.exe", &sha(&b)),
                    asset("Wavella.exe", &sha(&c)),
                ],
                [
                    asset("Wavella.exe", &sha(&c)),
                    asset("ytm-desktop.exe", &sha(&a)),
                    asset("YT-Wave-Music.exe", &sha(&b)),
                ],
                [
                    asset("YT-Wave-Music.exe", &sha(&b)),
                    asset("Wavella.exe", &sha(&c)),
                    asset("ytm-desktop.exe", &sha(&a)),
                ],
            ];
            for order in orders {
                let body = format!("[{}]", order.join(","));
                assert_eq!(find_release_exe(&body), Some(("https://x/Wavella.exe".into(), c.clone())));
            }
            // Exact filename match after the last "/" (no partial suffix match)
            let body = format!(
                "[{},{}]",
                asset("NotWavella.exe", &sha(&a)),
                asset("my-YT-Wave-Music.exe", &sha(&b))
            );
            assert_eq!(find_release_exe(&body), None);
            // Pretty-printed GitHub JSON with whitespace around colons
            let spaced = format!(
                "[\n  {{\n    \"digest\" : \"sha256:{}\",\n    \"browser_download_url\" : \"https://x/Wavella.exe\"\n  }}\n]",
                c
            );
            assert_eq!(find_release_exe(&spaced), Some(("https://x/Wavella.exe".into(), c)));
            // An asset without a valid sha256 digest is rejected, never filled from a neighbour
            let body = format!(
                "[{},{}]",
                asset("YT-Wave-Music.exe", &sha(&b)),
                asset("Wavella.exe", "null")
            );
            assert_eq!(
                find_release_exe(&body),
                Some(("https://x/YT-Wave-Music.exe".into(), b.clone()))
            );
            // A lone asset without a valid sha256 digest is not offered at all
            let body_only_missing = format!("[{}]", asset("Wavella.exe", "null"));
            assert_eq!(find_release_exe(&body_only_missing), None);
            let body_short_digest = format!("[{}]", asset("Wavella.exe", "\"sha256:abcd\""));
            assert_eq!(find_release_exe(&body_short_digest), None);
            // Fallback to ytm-desktop.exe when neither Wavella.exe nor YT-Wave-Music.exe exists
            let body = format!("[{}]", asset("ytm-desktop.exe", &sha(&a)));
            assert_eq!(find_release_exe(&body), Some(("https://x/ytm-desktop.exe".into(), a)));
        }

        #[test]
        fn release_asset_handles_nested_uploader_and_field_order() {
            let (real, decoy) = ("1".repeat(64), "2".repeat(64));
            let body = format!(
                r#"{{"tag_name":"v4.1.0","assets":[{{"name":"Wavella.exe","browser_download_url":"https://x/Wavella.exe","uploader":{{"login":"bot","digest":"sha256:{}"}},"digest":"sha256:{}"}}]}}"#,
                decoy, real
            );
            assert_eq!(find_release_exe(&body), Some(("https://x/Wavella.exe".into(), real.clone())));

            // Only nested uploader has a digest; asset itself has none -> must not be offered
            let body_no_digest = format!(
                r#"{{"tag_name":"v4.1.0","assets":[{{"name":"Wavella.exe","browser_download_url":"https://x/Wavella.exe","uploader":{{"digest":"sha256:{}"}}}}]}}"#,
                decoy
            );
            assert_eq!(find_release_exe(&body_no_digest), None);

            // Reversed field order with extra nested objects inside assets array
            let body_reversed = format!(
                r#"{{"assets":[{{"name":"other.exe","digest":"sha256:{}","browser_download_url":"https://x/other.exe"}},{{"browser_download_url":"https://x/Wavella.exe","uploader":{{"id":1,"meta":{{"k":"v"}}}},"digest":"sha256:{}"}}]}}"#,
                decoy, real
            );
            assert_eq!(
                find_release_exe(&body_reversed),
                Some(("https://x/Wavella.exe".into(), real.clone()))
            );

            // Digest verification distinguishes invalid/missing/mismatched hashes
            assert_eq!(verify_expected_sha256(Some(real.clone()), &real), Ok(real.clone()));
            assert_eq!(verify_expected_sha256(Some(decoy), &real), Err("verify"));
            assert_eq!(verify_expected_sha256(Some(real.clone()), ""), Err("verify"));
            assert_eq!(verify_expected_sha256(None, &real), Err("verify"));
        }

        #[test]
        fn swap_script_still_restarts_when_the_file_is_locked() {
            let dir = std::env::temp_dir().join(format!("ytw-locked-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let sys = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap()).join("System32");
            let (src, dst) = (dir.join("new.exe"), dir.join("app.exe"));
            std::fs::copy(sys.join("whoami.exe"), &src).unwrap();
            std::fs::copy(sys.join("waitfor.exe"), &dst).unwrap();
            let old = std::fs::read(&dst).unwrap();
            let hash = file_sha256_hex(&src).unwrap();
            // A running executable cannot be overwritten, neither by the update nor the rollback
            let mut running = Command::new(&dst).args(["/t", "20", "YtwTestSignal"]).spawn().unwrap();
            let script = swap_script_with_retries(0, src.to_str().unwrap(), dst.to_str().unwrap(), &hash, 3, 150);
            let out = Command::new("powershell.exe")
                .args(["-NoProfile", "-Command", &(script + "; 'STARTED'")])
                .output()
                .unwrap();
            let _ = running.kill();
            let _ = running.wait();
            assert!(String::from_utf8_lossy(&out.stdout).contains("STARTED"));
            assert_eq!(std::fs::read(&dst).unwrap(), old);
            std::thread::sleep(std::time::Duration::from_millis(500));
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn swap_script_never_restores_a_stale_backup() {
            use std::os::windows::fs::OpenOptionsExt;
            let dir = std::env::temp_dir().join(format!("ytw-stale-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let sys = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap()).join("System32");
            let (src, dst, bak) = (dir.join("new.exe"), dir.join("app.exe"), dir.join("app.exe.bak"));
            std::fs::copy(sys.join("whoami.exe"), &src).unwrap();
            std::fs::copy(sys.join("hostname.exe"), &dst).unwrap();
            let hash = file_sha256_hex(&src).unwrap();
            std::fs::write(&bak, b"left over from an older update").unwrap();
            let current = std::fs::read(&dst).unwrap();
            // Readable but not writable, so taking the new backup fails
            let lock = std::fs::OpenOptions::new().read(true).share_mode(1).open(&bak).unwrap();
            let script = swap_script_with_retries(0, src.to_str().unwrap(), dst.to_str().unwrap(), &hash, 3, 150);
            let _ = Command::new("powershell.exe")
                .args(["-NoProfile", "-Command", &script])
                .output()
                .unwrap();
            drop(lock);
            assert_eq!(std::fs::read(&dst).unwrap(), current);
            std::thread::sleep(std::time::Duration::from_millis(500));
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn swap_script_replaces_and_keeps_a_backup() {
            let dir = std::env::temp_dir().join(format!("ytw it's [test] {}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let sys = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap()).join("System32");
            let (src, dst) = (dir.join("new.exe"), dir.join("app.exe"));
            std::fs::copy(sys.join("whoami.exe"), &src).unwrap();
            std::fs::copy(sys.join("hostname.exe"), &dst).unwrap();
            let (new, old) = (std::fs::read(&src).unwrap(), std::fs::read(&dst).unwrap());
            let hash = file_sha256_hex(&src).unwrap();

            // PID 0 can never be waited on, so the script continues immediately
            let script = swap_script(0, src.to_str().unwrap(), dst.to_str().unwrap(), &hash);
            let out = Command::new("powershell.exe")
                .args(["-NoProfile", "-Command", &script])
                .output()
                .unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
            assert_eq!(std::fs::read(&dst).unwrap(), new);
            assert_eq!(std::fs::read(dir.join("app.exe.bak")).unwrap(), old);

            std::thread::sleep(std::time::Duration::from_millis(500));
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn swap_script_rejects_wrong_hash_and_starts_old() {
            let dir = std::env::temp_dir().join(format!("ytw-badhash-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let sys = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap()).join("System32");
            let (src, dst) = (dir.join("new.exe"), dir.join("app.exe"));
            std::fs::copy(sys.join("whoami.exe"), &src).unwrap();
            std::fs::copy(sys.join("hostname.exe"), &dst).unwrap();
            let old = std::fs::read(&dst).unwrap();
            let wrong_hash = "0".repeat(64);

            let script = swap_script(0, src.to_str().unwrap(), dst.to_str().unwrap(), &wrong_hash);
            let out = Command::new("powershell.exe")
                .args(["-NoProfile", "-Command", &(script + "; 'STARTED'")])
                .output()
                .unwrap();
            assert!(String::from_utf8_lossy(&out.stdout).contains("STARTED"));
            assert_eq!(std::fs::read(&dst).unwrap(), old);
            assert!(!src.exists());
            std::thread::sleep(std::time::Duration::from_millis(500));
            let _ = std::fs::remove_dir_all(&dir);
        }

        #[test]
        fn swap_script_retries_until_lock_released() {
            use std::os::windows::fs::OpenOptionsExt;
            let dir = std::env::temp_dir().join(format!("ytw-retry-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let sys = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap()).join("System32");
            let (src, dst) = (dir.join("new.exe"), dir.join("app.exe"));
            std::fs::copy(sys.join("whoami.exe"), &src).unwrap();
            std::fs::copy(sys.join("hostname.exe"), &dst).unwrap();
            let (new, old) = (std::fs::read(&src).unwrap(), std::fs::read(&dst).unwrap());
            let hash = file_sha256_hex(&src).unwrap();

            // Hold an exclusive lock on dst briefly, then release it while swap_script retries
            let lock = std::fs::OpenOptions::new().write(true).share_mode(0).open(&dst).unwrap();
            let releaser = std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(700));
                drop(lock);
            });
            let script = swap_script_with_retries(0, src.to_str().unwrap(), dst.to_str().unwrap(), &hash, 12, 200);
            let out = Command::new("powershell.exe")
                .args(["-NoProfile", "-Command", &script])
                .output()
                .unwrap();
            releaser.join().unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
            assert_eq!(std::fs::read(&dst).unwrap(), new);
            assert_eq!(std::fs::read(dir.join("app.exe.bak")).unwrap(), old);
            std::thread::sleep(std::time::Duration::from_millis(500));
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}

#[cfg(windows)]
mod start_menu;

#[cfg(windows)]
mod win_integration {
    use super::{AppSettings, HotkeysConfig, MediaMessage, UserEvent};
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, OnceLock,
    };
    use tao::event_loop::EventLoopProxy;
    use tao::platform::windows::WindowExtWindows;
    use tao::window::Window;
    use windows::{
        core::{w, HSTRING, PCWSTR},
        Foundation::{TimeSpan, TypedEventHandler, Uri},
        Media::{
            MediaPlaybackStatus, MediaPlaybackType, PlaybackPositionChangeRequestedEventArgs,
            SystemMediaTransportControls, SystemMediaTransportControlsButton,
            SystemMediaTransportControlsButtonPressedEventArgs,
            SystemMediaTransportControlsTimelineProperties,
        },
        Storage::Streams::RandomAccessStreamReference,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, RECT, POINT, WPARAM},
            Graphics::Gdi::{
                CreateBitmap, CreateDIBSection, DeleteObject, GetMonitorInfoW, MonitorFromWindow,
                BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC, MONITORINFO,
                MONITOR_DEFAULTTOPRIMARY,
            },
            System::{
                Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED},
                LibraryLoader::GetModuleHandleW,
                WinRT::ISystemMediaTransportControlsInterop,
            },
            UI::{
                Input::KeyboardAndMouse::{
                    RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS, MOD_ALT, MOD_CONTROL,
                    MOD_NOREPEAT, MOD_SHIFT, MOD_WIN,
                },
                Shell::{
                    ITaskbarList3, SetCurrentProcessExplicitAppUserModelID, Shell_NotifyIconW,
                    TaskbarList, NIF_ICON, NIF_INFO, NIF_MESSAGE, NIF_TIP, NIIF_INFO, NIM_ADD,
                    NIM_DELETE, NIM_MODIFY, NOTIFYICONDATAW, THBF_ENABLED, THB_FLAGS, THB_ICON,
                    THB_TOOLTIP, THBN_CLICKED, THUMBBUTTON,
                },
                WindowsAndMessaging::{
                    AllowSetForegroundWindow, AppendMenuW, CallWindowProcW, CreateIconIndirect,
                    CreatePopupMenu, DestroyIcon, DestroyMenu, EnumWindows, GetCursorPos,
                    GetPropW, GetWindowPlacement, IsIconic, LoadIconW, PostMessageW,
                    RegisterWindowMessageW, RemovePropW, SendMessageTimeoutW,
                    SetForegroundWindow, SetMenuItemBitmaps, SetPropW, SetWindowLongPtrW,
                    SetWindowPlacement, ShowWindow, TrackPopupMenu, ASFW_ANY, GWLP_WNDPROC,
                    HICON, HWND_BROADCAST, ICONINFO, MF_BYCOMMAND, MF_SEPARATOR, MF_STRING,
                    SIZE_MINIMIZED, SMTO_ABORTIFHUNG, SW_HIDE, SW_RESTORE, SW_SHOW,
                    SW_SHOWMAXIMIZED, SW_SHOWNOACTIVATE, SW_SHOWNORMAL, TPM_BOTTOMALIGN,
                    TPM_LEFTALIGN, WINDOWPLACEMENT, WM_APP, WM_COMMAND, WM_HOTKEY,
                    WM_LBUTTONDBLCLK, WM_LBUTTONUP, WM_NULL, WM_RBUTTONUP, WM_SIZE, WNDPROC,
                    WPF_RESTORETOMAXIMIZED,
                },
            },
        },
    };

    const WM_TRAYICON: u32 = WM_APP + 100;
    const WM_COPYDATA: u32 = 0x004A;
    const COPYDATA_JOIN_ROOM: usize = 0x5741_564A; // "WAVJ"
    const TRAY_ID: u32 = 1;

    #[repr(C)]
    struct CopyDataStruct {
        dw_data: usize,
        cb_data: u32,
        lp_data: *const std::ffi::c_void,
    }

    unsafe extern "system" fn find_main_window_proc(hwnd: HWND, lparam: LPARAM) -> windows::Win32::Foundation::BOOL {
        if !GetPropW(hwnd, w!("YTWaveMusic.MainWindow")).is_invalid() {
            *(lparam.0 as *mut isize) = hwnd.0 as isize;
            return windows::Win32::Foundation::BOOL(0);
        }
        windows::Win32::Foundation::BOOL(1)
    }

    unsafe fn find_running_main_window() -> Option<HWND> {
        let mut found: isize = 0;
        let _ = EnumWindows(
            Some(find_main_window_proc),
            LPARAM(&mut found as *mut isize as isize),
        );
        (found != 0).then(|| HWND(found as _))
    }

    /// Registers `wavella://` under `HKCU\Software\Classes\wavella` without admin rights.
    /// Updates the command automatically whenever the executable path changes.
    pub fn register_protocol_handler() {
        use windows::Win32::System::Registry::{
            RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
            KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ,
        };
        let Ok(exe) = std::env::current_exe() else {
            return;
        };
        let exe_str = exe.to_string_lossy();
        let command = format!("\"{}\" \"%1\"", exe_str);
        let icon = format!("\"{}\",0", exe_str);

        unsafe fn set_reg_sz(subkey: &str, name: Option<&str>, value: &str) {
            let subkey_h = HSTRING::from(subkey);
            let mut hkey = HKEY::default();
            let status = RegCreateKeyExW(
                HKEY_CURRENT_USER,
                &subkey_h,
                0,
                None,
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                None,
                &mut hkey,
                None,
            );
            if status.is_ok() {
                let name_h = name.map(HSTRING::from);
                let name_pcw = name_h
                    .as_ref()
                    .map(|h| PCWSTR(h.as_ptr()))
                    .unwrap_or(PCWSTR::null());
                let wide: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
                let bytes = std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2);
                let _ = RegSetValueExW(hkey, name_pcw, 0, REG_SZ, Some(bytes));
                let _ = RegCloseKey(hkey);
            }
        }

        unsafe {
            set_reg_sz(r"Software\Classes\wavella", None, "URL:Wavella");
            set_reg_sz(r"Software\Classes\wavella", Some("URL Protocol"), "");
            set_reg_sz(r"Software\Classes\wavella\DefaultIcon", None, &icon);
            set_reg_sz(r"Software\Classes\wavella\shell\open\command", None, &command);
        }
    }

    const CMD_SHOW: usize = 2001;
    const CMD_PLAY_PAUSE: usize = 2002;
    const CMD_NEXT: usize = 2003;
    const CMD_PREV: usize = 2004;
    const CMD_SETTINGS: usize = 2005;
    const CMD_QUIT: usize = 2006;

    const THUMB_PREV: u32 = 1001;
    const THUMB_PLAY: u32 = 1002;
    const THUMB_NEXT: u32 = 1003;

    const HK_PLAY_PAUSE: i32 = 3001;
    const HK_NEXT: i32 = 3002;
    const HK_PREV: i32 = 3003;
    const HK_MUTE: i32 = 3004;
    const HK_MINI: i32 = 3005;
    const HK_VOL_UP: i32 = 3006;
    const HK_VOL_DOWN: i32 = 3007;
    const ALL_HOTKEYS: [i32; 7] =
        [HK_PLAY_PAUSE, HK_NEXT, HK_PREV, HK_MUTE, HK_MINI, HK_VOL_UP, HK_VOL_DOWN];

    fn parse_hotkey_combo(combo: &str) -> Option<(HOT_KEY_MODIFIERS, u32)> {
        let trimmed = combo.trim();
        if trimmed.is_empty() {
            return None;
        }
        let mut mods = MOD_NOREPEAT;
        let mut vk: Option<u32> = None;
        for part in trimmed.split('+').map(|s| s.trim()).filter(|s| !s.is_empty()) {
            match part.to_ascii_lowercase().as_str() {
                "ctrl" | "control" => mods |= MOD_CONTROL,
                "alt" => mods |= MOD_ALT,
                "shift" => mods |= MOD_SHIFT,
                "win" | "meta" | "super" => mods |= MOD_WIN,
                "space" => vk = Some(0x20),
                "enter" | "return" => vk = Some(0x0D),
                "tab" => vk = Some(0x09),
                "esc" | "escape" => vk = Some(0x1B),
                "backspace" => vk = Some(0x08),
                "delete" | "del" => vk = Some(0x2E),
                "insert" | "ins" => vk = Some(0x2D),
                "home" => vk = Some(0x24),
                "end" => vk = Some(0x23),
                "pageup" | "pgup" => vk = Some(0x21),
                "pagedown" | "pgdn" => vk = Some(0x22),
                "left" | "arrowleft" => vk = Some(0x25),
                "up" | "arrowup" => vk = Some(0x26),
                "right" | "arrowright" => vk = Some(0x27),
                "down" | "arrowdown" => vk = Some(0x28),
                "mediaplaypause" => vk = Some(0xB3),
                "mediatracknext" => vk = Some(0xB0),
                "mediatrackprevious" => vk = Some(0xB1),
                "mediastop" => vk = Some(0xB2),
                k if k.starts_with('f') && k.len() >= 2 && k.len() <= 3 => {
                    if let Ok(n) = k[1..].parse::<u32>() {
                        if (1..=24).contains(&n) {
                            vk = Some(0x6F + n);
                        }
                    }
                }
                k if k.len() == 1 => {
                    let b = k.as_bytes()[0].to_ascii_uppercase();
                    if b.is_ascii_alphanumeric() {
                        vk = Some(b as u32);
                    }
                }
                _ => {}
            }
        }
        // A bare letter, digit or navigation key would be swallowed system-wide
        let code = vk?;
        let standalone_ok = matches!(code, 0x70..=0x87 | 0xB0..=0xB3);
        if mods == MOD_NOREPEAT && !standalone_ok {
            return None;
        }
        Some((mods, code))
    }

    static ORIG_WNDPROC: OnceLock<isize> = OnceLock::new();
    static PROXY: OnceLock<Mutex<EventLoopProxy<UserEvent>>> = OnceLock::new();
    static TASKBAR_BUTTON_MSG: OnceLock<u32> = OnceLock::new();
    static EXPLORER_RESTARTED_MSG: OnceLock<u32> = OnceLock::new();
    static SHOW_WINDOW_MSG: OnceLock<u32> = OnceLock::new();
    static LAST_PLACEMENT: Mutex<String> = Mutex::new(String::new());
    static MINIMIZE_TO_TRAY: AtomicBool = AtomicBool::new(true);
    /// Whether the last tray notification was about an invite (clicking it opens Friends)
    static BALLOON_IS_INVITE: AtomicBool = AtomicBool::new(false);
    const NIN_BALLOONUSERCLICK: u32 = 0x0405;

    struct Glyphs {
        prev: HICON,
        play: HICON,
        pause: HICON,
        next: HICON,
    }

    unsafe fn make_glyph_icon(draw: impl Fn(usize, usize) -> bool) -> HICON {
        const SIZE: i32 = 16;
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: SIZE,
                biHeight: -SIZE, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
        let color_bmp: HBITMAP =
            CreateDIBSection(HDC::default(), &bmi, DIB_RGB_COLORS, &mut bits, None, 0)
                .unwrap_or_default();
        if !bits.is_null() {
            let pixels = std::slice::from_raw_parts_mut(bits as *mut u32, (SIZE * SIZE) as usize);
            for y in 0..SIZE as usize {
                for x in 0..SIZE as usize {
                    pixels[y * SIZE as usize + x] = if draw(x, y) { 0xFFFFFFFF } else { 0x00000000 };
                }
            }
        }
        let mask_bmp = CreateBitmap(SIZE, SIZE, 1, 1, None);
        let info = ICONINFO {
            fIcon: true.into(),
            xHotspot: 0,
            yHotspot: 0,
            hbmMask: mask_bmp,
            hbmColor: color_bmp,
        };
        let icon = CreateIconIndirect(&info).unwrap_or_default();
        let _ = DeleteObject(color_bmp);
        let _ = DeleteObject(mask_bmp);
        icon
    }

    fn create_glyphs() -> Glyphs {
        unsafe {
            let prev = make_glyph_icon(|x, y| {
                // Left bar + left-pointing triangle
                if (3..=4).contains(&x) && (3..=12).contains(&y) {
                    return true;
                }
                let dy = (y as isize - 7).unsigned_abs();
                x >= 6 && x <= 12 && dy <= (x - 6) && y >= 3 && y <= 12
            });
            let next = make_glyph_icon(|x, y| {
                // Right bar + right-pointing triangle
                if (11..=12).contains(&x) && (3..=12).contains(&y) {
                    return true;
                }
                let dy = (y as isize - 7).unsigned_abs();
                x >= 3 && x <= 9 && dy <= (9 - x) && y >= 3 && y <= 12
            });
            let play = make_glyph_icon(|x, y| {
                let dy = (y as isize - 7).unsigned_abs();
                x >= 4 && x <= 12 && dy <= (12 - x) && y >= 3 && y <= 12
            });
            let pause = make_glyph_icon(|x, y| {
                y >= 3 && y <= 12 && ((x >= 4 && x <= 6) || (x >= 9 && x <= 11))
            });
            Glyphs { prev, play, pause, next }
        }
    }

    fn set_tooltip(buf: &mut [u16; 260], text: &str) {
        super::copy_utf16_truncated(buf, text);
    }

    /// Returns false when another instance is already running. That instance is
    /// asked to show its window (and optionally prompt to join `invite_code`).
    pub fn ensure_single_instance(invite_code: Option<&str>) -> bool {
        #[link(name = "kernel32")]
        extern "system" {
            fn CreateMutexW(
                lp_mutex_attributes: *const std::ffi::c_void,
                b_initial_owner: i32,
                lp_name: *const u16,
            ) -> isize;
            fn GetLastError() -> u32;
        }
        const ERROR_ALREADY_EXISTS: u32 = 183;
        unsafe {
            let show_msg = RegisterWindowMessageW(w!("YTWaveMusic.ShowWindow"));
            let _ = SHOW_WINDOW_MSG.set(show_msg);
            let handle =
                CreateMutexW(std::ptr::null(), 1, w!("Local\\YTMusicWaveSingleInstance").as_ptr());
            if handle != 0 && GetLastError() == ERROR_ALREADY_EXISTS {
                let _ = AllowSetForegroundWindow(ASFW_ANY);
                if let Some(code) = invite_code {
                    if let Some(target_hwnd) = find_running_main_window() {
                        let bytes = code.as_bytes();
                        let cds = CopyDataStruct {
                            dw_data: COPYDATA_JOIN_ROOM,
                            cb_data: bytes.len() as u32,
                            lp_data: bytes.as_ptr() as *const std::ffi::c_void,
                        };
                        let mut res = 0usize;
                        let sent = SendMessageTimeoutW(
                            target_hwnd,
                            WM_COPYDATA,
                            WPARAM(0),
                            LPARAM(&cds as *const CopyDataStruct as isize),
                            SMTO_ABORTIFHUNG,
                            2000,
                            Some(&mut res),
                        );
                        if sent.0 != 0 && res != 0 {
                            return false;
                        }
                    }
                }
                let _ = PostMessageW(HWND_BROADCAST, show_msg, WPARAM(0), LPARAM(0));
                return false;
            }
        }
        true
    }

    pub fn trim_working_set() {
        #[repr(C)]
        struct ProcessEntry32W {
            dw_size: u32,
            cnt_usage: u32,
            th32_process_id: u32,
            th32_default_heap_id: usize,
            th32_module_id: u32,
            cnt_threads: u32,
            th32_parent_process_id: u32,
            pc_pri_class_base: i32,
            dw_flags: u32,
            sz_exe_file: [u16; 260],
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GetCurrentProcess() -> isize;
            fn GetCurrentProcessId() -> u32;
            fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
            fn CloseHandle(h_object: isize) -> i32;
            fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> isize;
            fn Process32FirstW(h_snapshot: isize, lppe: *mut ProcessEntry32W) -> i32;
            fn Process32NextW(h_snapshot: isize, lppe: *mut ProcessEntry32W) -> i32;
            fn SetProcessWorkingSetSize(
                h_process: isize,
                dw_minimum_working_set_size: usize,
                dw_maximum_working_set_size: usize,
            ) -> i32;
        }
        const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
        const PROCESS_SET_QUOTA: u32 = 0x0100;
        const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
        unsafe {
            let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);

            // Also trim child WebView2 (msedgewebview2.exe) processes belonging to this app
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == -1 || snap == 0 {
                return;
            }
            let my_pid = GetCurrentProcessId();
            let mut entries: Vec<(u32, u32)> = Vec::new();
            let mut pe = ProcessEntry32W {
                dw_size: std::mem::size_of::<ProcessEntry32W>() as u32,
                cnt_usage: 0,
                th32_process_id: 0,
                th32_default_heap_id: 0,
                th32_module_id: 0,
                cnt_threads: 0,
                th32_parent_process_id: 0,
                pc_pri_class_base: 0,
                dw_flags: 0,
                sz_exe_file: [0u16; 260],
            };
            if Process32FirstW(snap, &mut pe) != 0 {
                loop {
                    entries.push((pe.th32_process_id, pe.th32_parent_process_id));
                    if Process32NextW(snap, &mut pe) == 0 {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);

            let mut target_pids = std::collections::HashSet::new();
            target_pids.insert(my_pid);
            // Collect direct children and grandchildren (browser -> renderer/gpu/utility)
            for _ in 0..3 {
                let mut added = false;
                for &(pid, ppid) in &entries {
                    if target_pids.contains(&ppid) && target_pids.insert(pid) {
                        added = true;
                    }
                }
                if !added {
                    break;
                }
            }
            for pid in target_pids {
                if pid == my_pid {
                    continue;
                }
                let h = OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if h != 0 {
                    let _ = SetProcessWorkingSetSize(h, usize::MAX, usize::MAX);
                    let _ = CloseHandle(h);
                }
            }
        }
    }

    pub fn set_app_user_model_id() {
        unsafe {
            let _ = SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(super::start_menu::APP_ID));
        }
    }

    pub fn set_start_with_windows(enabled: bool) {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        if enabled {
            if let Ok(exe) = std::env::current_exe() {
                let val = format!("\"{}\"", exe.to_string_lossy());
                let _ = Command::new("reg.exe")
                    .args(["add", key, "/v", "YTMusicWave", "/t", "REG_SZ", "/d", &val, "/f"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .status();
            }
        } else {
            let _ = Command::new("reg.exe")
                .args(["delete", key, "/v", "YTMusicWave", "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
    }

    pub fn update_settings_flags(s: &AppSettings) {
        MINIMIZE_TO_TRAY.store(s.minimize_to_tray, Ordering::Relaxed);
        super::lang::Lang::set_current(super::lang::Lang::from_code(&s.lang));
    }

    pub fn show_and_focus(window: &Window) {
        unsafe {
            let hwnd = HWND(window.hwnd() as _);
            // SW_RESTORE on a hidden maximized window would shrink it
            let cmd = if IsIconic(hwnd).as_bool() { SW_RESTORE } else { SW_SHOW };
            let _ = ShowWindow(hwnd, cmd);
            let _ = SetForegroundWindow(hwnd);
        }
    }

    fn placement_path() -> Option<std::path::PathBuf> {
        super::data_dir().parent().map(|p| p.join("window.txt"))
    }

    /// Remembers size, position and maximized state for the next launch.
    pub fn save_placement(window: &Window) {
        let mut wp = WINDOWPLACEMENT {
            length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
            ..Default::default()
        };
        if unsafe { GetWindowPlacement(HWND(window.hwnd() as _), &mut wp) }.is_err() {
            return;
        }
        let maximized = wp.showCmd == SW_SHOWMAXIMIZED.0 as u32
            || (wp.flags & WPF_RESTORETOMAXIMIZED) == WPF_RESTORETOMAXIMIZED;
        let r = wp.rcNormalPosition;
        let text = format!("{} {} {} {} {}", r.left, r.top, r.right, r.bottom, maximized as i32);
        // A collapsed window (see ensure_usable_size) must not replace the last good size
        if parse_placement(&text).is_none() {
            return;
        }
        if let (Ok(mut last), Some(path)) = (LAST_PLACEMENT.lock(), placement_path()) {
            if *last != text && super::write_file_atomic(&path, text.as_bytes()).is_ok() {
                *last = text;
            }
        }
    }

    fn parse_placement(text: &str) -> Option<[i32; 5]> {
        let v: Vec<i32> = text.split_whitespace().map(|s| s.parse().ok()).collect::<Option<_>>()?;
        let v: [i32; 5] = v.try_into().ok()?;
        // Ignore damaged files instead of opening a window nobody can see
        (v[2] - v[0] >= 400 && v[3] - v[1] >= 300).then_some(v)
    }

    /// Wanted size, no larger than the work area, centered in it: left, top, width, height.
    fn centered_in(work: &RECT, width: i32, height: i32) -> [i32; 4] {
        let (max_w, max_h) = (work.right - work.left, work.bottom - work.top);
        let (w, h) = (width.min(max_w), height.min(max_h));
        [work.left + (max_w - w) / 2, work.top + (max_h - h) / 2, w, h]
    }

    /// When the display scale changes while the window is minimized (docking a laptop,
    /// another resolution), tao computes the new size from an empty client area and only
    /// the 14x38 frame is left. Called whenever the window becomes visible again.
    pub fn ensure_usable_size(window: &Window) {
        unsafe {
            let hwnd = HWND(window.hwnd() as _);
            let mut wp = WINDOWPLACEMENT {
                length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
                ..Default::default()
            };
            if GetWindowPlacement(hwnd, &mut wp).is_err() {
                return;
            }
            let r = wp.rcNormalPosition;
            if r.right - r.left >= 400 && r.bottom - r.top >= 300 {
                return;
            }
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY);
            if !GetMonitorInfoW(monitor, &mut info).as_bool() {
                return;
            }
            let saved = placement_path()
                .and_then(|p| std::fs::read_to_string(p).ok())
                .and_then(|t| parse_placement(&t));
            let scale = window.scale_factor();
            let (w, h) = saved.map_or(((1440.0 * scale) as i32, (900.0 * scale) as i32), |v| {
                (v[2] - v[0], v[3] - v[1])
            });
            let [left, top, w, h] = centered_in(&info.rcWork, w, h);
            wp.showCmd = if wp.showCmd == SW_SHOWMAXIMIZED.0 as u32 || saved.is_some_and(|v| v[4] == 1) {
                SW_SHOWMAXIMIZED.0
            } else {
                SW_SHOWNORMAL.0
            } as u32;
            wp.rcNormalPosition = RECT { left, top, right: left + w, bottom: top + h };
            let _ = SetWindowPlacement(hwnd, &wp);
        }
    }

    pub fn restore_placement(window: &Window) {
        let Some(v) = placement_path()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|t| parse_placement(&t))
        else {
            return;
        };
        let mut wp = WINDOWPLACEMENT {
            length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
            showCmd: if v[4] == 1 { SW_SHOWMAXIMIZED.0 } else { SW_SHOWNORMAL.0 } as u32,
            ..Default::default()
        };
        wp.rcNormalPosition.left = v[0];
        wp.rcNormalPosition.top = v[1];
        wp.rcNormalPosition.right = v[2];
        wp.rcNormalPosition.bottom = v[3];
        // Windows moves the window back on screen if that monitor is gone
        let _ = unsafe { SetWindowPlacement(HWND(window.hwnd() as _), &wp) };
    }

    /// Bottom-right corner of the work area, wherever the taskbar is docked.
    pub fn dock_mini(main: &Window, mini: &Window) {
        unsafe {
            let monitor = MonitorFromWindow(HWND(main.hwnd() as _), MONITOR_DEFAULTTOPRIMARY);
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(monitor, &mut info).as_bool() {
                let size = mini.outer_size();
                mini.set_outer_position(tao::dpi::PhysicalPosition::new(
                    info.rcWork.right - size.width as i32 - 16,
                    info.rcWork.bottom - size.height as i32 - 16,
                ));
            }
        }
    }

    pub fn apply_rounded_corners(window: &Window) {
        #[link(name = "dwmapi")]
        extern "system" {
            fn DwmSetWindowAttribute(
                hwnd: isize,
                dw_attribute: u32,
                pv_attribute: *const std::ffi::c_void,
                cb_attribute: u32,
            ) -> i32;
        }
        const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
        const DWMWCP_ROUND: u32 = 2;
        const DWMWA_BORDER_COLOR: u32 = 34;
        const BORDER_COLORREF: u32 = 0x00262220; // subtle dark slate border (BGR)
        unsafe {
            let hwnd = window.hwnd() as isize;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &DWMWCP_ROUND as *const u32 as *const std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                &BORDER_COLORREF as *const u32 as *const std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }

    pub fn show_no_activate(window: &Window) {
        unsafe {
            let hwnd = HWND(window.hwnd() as _);
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
    }

    /// Hides a window shown with `show_no_activate` too, which tao does not know about.
    pub fn hide_window(window: &Window) {
        unsafe {
            let hwnd = HWND(window.hwnd() as _);
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
    }

    pub fn show_webview2_error_and_exit() -> ! {
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONERROR, MB_YESNO};
        let url = "https://developer.microsoft.com/microsoft-edge/webview2/";
        let title = "Wavella";
        let body = super::lang::Lang::default_lang().strings().webview2_missing;
        let res = unsafe {
            MessageBoxW(
                HWND::default(),
                &HSTRING::from(body),
                &HSTRING::from(title),
                MB_YESNO | MB_ICONERROR,
            )
        };
        if res == IDYES {
            super::open_in_browser(url);
        }
        std::process::exit(1);
    }

    pub fn hide_to_tray(window: &Window) {
        save_placement(window);
        hide_window(window);
        std::thread::spawn(trim_working_set);
    }

    pub struct NativeIntegration {
        hwnd: HWND,
        smtc: Option<SystemMediaTransportControls>,
        taskbar: Option<ITaskbarList3>,
        glyphs: Glyphs,
        thumb_added: bool,
        last_thumb_url: String,
        last_tooltip: String,
        last_battery_tip: String,
        last_playing: Option<bool>,
        last_meta: String,
        last_is_playing: bool,
        last_timeline: Option<(u64, std::time::Instant)>,
    }

    impl NativeIntegration {
        pub fn new(window: &Window, proxy: EventLoopProxy<UserEvent>) -> Self {
            let hwnd = HWND(window.hwnd() as _);
            let _ = PROXY.set(Mutex::new(proxy.clone()));

            unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            }

            // Register TaskbarButtonCreated message
            let tb_msg = unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) };
            let _ = TASKBAR_BUTTON_MSG.set(tb_msg);
            // Broadcast by Explorer after it restarts: the tray icon must be added again
            let explorer_msg = unsafe { RegisterWindowMessageW(w!("TaskbarCreated")) };
            let _ = EXPLORER_RESTARTED_MSG.set(explorer_msg);

            // Mark this window so a second instance launched with wavella://join/CODE can locate it
            unsafe {
                let _ = SetPropW(hwnd, w!("YTWaveMusic.MainWindow"), windows::Win32::Foundation::HANDLE(1 as _));
            }

            // Subclass window procedure
            unsafe {
                let prev = SetWindowLongPtrW(
                    hwnd,
                    GWLP_WNDPROC,
                    custom_wndproc as *const () as isize,
                );
                let _ = ORIG_WNDPROC.set(prev);
            }

            // Add System Tray Icon
            Self::add_tray_icon(hwnd);

            // Create Taskbar interface
            let taskbar: Option<ITaskbarList3> =
                unsafe { CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER).ok() };
            if let Some(ref tb) = taskbar {
                unsafe {
                    let _ = tb.HrInit();
                }
            }

            let glyphs = create_glyphs();

            // Initialize Native SMTC
            let smtc = Self::init_smtc(hwnd, proxy);

            let mut inst = Self {
                hwnd,
                smtc,
                taskbar,
                glyphs,
                thumb_added: false,
                last_thumb_url: String::new(),
                last_tooltip: String::new(),
                last_battery_tip: String::new(),
                last_playing: None,
                last_meta: String::new(),
                last_is_playing: false,
                last_timeline: None,
            };
            inst.ensure_thumb_buttons(false);
            let _ = inst.apply_hotkeys(&HotkeysConfig::default());
            inst
        }

        fn add_tray_icon(hwnd: HWND) -> bool {
            unsafe {
                let hmod = GetModuleHandleW(None).unwrap_or_default();
                let hicon = LoadIconW(hmod, PCWSTR(1 as *const u16)).unwrap_or_default();
                let mut nid = NOTIFYICONDATAW {
                    cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
                    hWnd: hwnd,
                    uID: TRAY_ID,
                    uFlags: NIF_ICON | NIF_MESSAGE | NIF_TIP,
                    uCallbackMessage: WM_TRAYICON,
                    hIcon: hicon,
                    ..Default::default()
                };
                super::copy_utf16_truncated(&mut nid.szTip, "Wavella");
                if Shell_NotifyIconW(NIM_ADD, &nid).as_bool() {
                    return true;
                }
                // Avoid duplicate icons if Explorer already holds our tray entry.
                Shell_NotifyIconW(NIM_MODIFY, &nid).as_bool()
            }
        }

        pub fn reregister_shell_ui(&mut self) {
            if !Self::add_tray_icon(self.hwnd) {
                static TRAY_RETRYING: std::sync::atomic::AtomicBool =
                    std::sync::atomic::AtomicBool::new(false);
                if !TRAY_RETRYING.swap(true, Ordering::AcqRel) {
                    let hwnd_raw = self.hwnd.0 as isize;
                    std::thread::spawn(move || {
                        for _ in 0..5 {
                            std::thread::sleep(std::time::Duration::from_millis(500));
                            if Self::add_tray_icon(HWND(hwnd_raw as _)) {
                                break;
                            }
                        }
                        TRAY_RETRYING.store(false, Ordering::Release);
                    });
                }
            }
            self.last_tooltip.clear();
            self.thumb_added = false;
            let playing = self.last_playing.unwrap_or(false);
            self.ensure_thumb_buttons(playing);
        }

        pub fn apply_hotkeys(&self, cfg: &HotkeysConfig) -> Vec<&'static str> {
            let mut failed = Vec::new();
            unsafe {
                for id in ALL_HOTKEYS {
                    let _ = UnregisterHotKey(self.hwnd, id);
                }
                let s = super::lang::Lang::current().strings();
                let entries = [
                    (HK_PLAY_PAUSE, s.hk_play_pause, cfg.play_pause.as_str()),
                    (HK_NEXT, s.hk_next, cfg.next.as_str()),
                    (HK_PREV, s.hk_prev, cfg.prev.as_str()),
                    (HK_MUTE, s.hk_mute, cfg.mute.as_str()),
                    (HK_MINI, s.hk_mini, cfg.mini.as_str()),
                    (HK_VOL_UP, s.hk_vol_up, cfg.vol_up.as_str()),
                    (HK_VOL_DOWN, s.hk_vol_down, cfg.vol_down.as_str()),
                ];
                for (id, label, combo) in entries {
                    if let Some((mods, vk)) = parse_hotkey_combo(combo) {
                        if RegisterHotKey(self.hwnd, id, mods, vk).is_err() {
                            failed.push(label);
                        }
                    } else if !combo.trim().is_empty() {
                        failed.push(label);
                    }
                }
            }
            failed
        }

        fn init_smtc(
            hwnd: HWND,
            proxy: EventLoopProxy<UserEvent>,
        ) -> Option<SystemMediaTransportControls> {
            let interop: ISystemMediaTransportControlsInterop = windows::core::factory::<
                SystemMediaTransportControls,
                ISystemMediaTransportControlsInterop,
            >()
            .ok()?;
            let controls: SystemMediaTransportControls =
                unsafe { interop.GetForWindow(hwnd).ok()? };

            let _ = controls.SetIsEnabled(true);
            let _ = controls.SetIsPlayEnabled(true);
            let _ = controls.SetIsPauseEnabled(true);
            let _ = controls.SetIsNextEnabled(true);
            let _ = controls.SetIsPreviousEnabled(true);
            let _ = controls.SetPlaybackStatus(MediaPlaybackStatus::Stopped);

            let seek_proxy = proxy.clone();
            let seek_handler = TypedEventHandler::<
                SystemMediaTransportControls,
                PlaybackPositionChangeRequestedEventArgs,
            >::new(move |_, args| {
                if let Some(pos) = args.as_ref().and_then(|a| a.RequestedPlaybackPosition().ok()) {
                    let secs = pos.Duration as f64 / 10_000_000.0;
                    let _ = seek_proxy.send_event(UserEvent::SeekSeconds(secs));
                }
                Ok(())
            });
            let _ = controls.PlaybackPositionChangeRequested(&seek_handler);

            let handler = TypedEventHandler::<
                SystemMediaTransportControls,
                SystemMediaTransportControlsButtonPressedEventArgs,
            >::new(move |_, args| {
                if let Some(args) = args {
                    if let Ok(button) = args.Button() {
                        let cmd = match button {
                            SystemMediaTransportControlsButton::Play => Some(super::JS_PLAY),
                            SystemMediaTransportControlsButton::Pause => Some(super::JS_PAUSE),
                            SystemMediaTransportControlsButton::Next => {
                                Some(super::JS_NEXT)
                            }
                            SystemMediaTransportControlsButton::Previous => {
                                Some(super::JS_PREV)
                            }
                            _ => None,
                        };
                        if let Some(script) = cmd {
                            let _ = proxy.send_event(UserEvent::MediaCommand(script));
                        }
                    }
                }
                Ok(())
            });

            let _ = controls.ButtonPressed(&handler);
            Some(controls)
        }

        pub fn refresh_thumb_buttons(&mut self) {
            let playing = self.last_playing.unwrap_or(false);
            self.ensure_thumb_buttons(playing);
        }

        pub fn ensure_thumb_buttons(&mut self, is_playing: bool) {
            if let Some(ref tb) = self.taskbar {
                let mut buttons = [
                    THUMBBUTTON {
                        dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
                        iId: THUMB_PREV,
                        hIcon: self.glyphs.prev,
                        dwFlags: THBF_ENABLED,
                        ..Default::default()
                    },
                    THUMBBUTTON {
                        dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
                        iId: THUMB_PLAY,
                        hIcon: if is_playing {
                            self.glyphs.pause
                        } else {
                            self.glyphs.play
                        },
                        dwFlags: THBF_ENABLED,
                        ..Default::default()
                    },
                    THUMBBUTTON {
                        dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
                        iId: THUMB_NEXT,
                        hIcon: self.glyphs.next,
                        dwFlags: THBF_ENABLED,
                        ..Default::default()
                    },
                ];
                let s = super::lang::Lang::current().strings();
                set_tooltip(&mut buttons[0].szTip, s.thumb_prev);
                set_tooltip(
                    &mut buttons[1].szTip,
                    if is_playing { s.thumb_pause } else { s.thumb_play },
                );
                set_tooltip(&mut buttons[2].szTip, s.thumb_next);

                unsafe {
                    if !self.thumb_added {
                        if tb.ThumbBarAddButtons(self.hwnd, &buttons).is_ok() {
                            self.thumb_added = true;
                        }
                    } else {
                        let _ = tb.ThumbBarUpdateButtons(self.hwnd, &buttons);
                    }
                }
            }
        }

        pub fn update_battery_tooltip(&mut self, bat: Option<&str>) {
            self.last_battery_tip = bat.unwrap_or("").to_string();
        }

        pub fn update_media(&mut self, msg: &MediaMessage) {
            if self.last_playing != Some(msg.is_playing) {
                self.last_playing = Some(msg.is_playing);
                self.ensure_thumb_buttons(msg.is_playing);
            }

            // Update System Tray tooltip only when song, artist, or battery text actually changed
            let base_tip = if !msg.title.is_empty() && !msg.artist.is_empty() {
                format!("{} - {}", msg.title, msg.artist)
            } else if !msg.title.is_empty() {
                msg.title.clone()
            } else {
                "Wavella".to_string()
            };
            let tip_text = if !self.last_battery_tip.is_empty() {
                format!("{}\n{}", base_tip, self.last_battery_tip)
            } else {
                base_tip
            };
            if tip_text != self.last_tooltip {
                self.last_tooltip = tip_text.clone();
                unsafe {
                    let mut nid = NOTIFYICONDATAW {
                        cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
                        hWnd: self.hwnd,
                        uID: TRAY_ID,
                        uFlags: NIF_TIP,
                        ..Default::default()
                    };
                    super::copy_utf16_truncated(&mut nid.szTip, &tip_text);
                    let _ = Shell_NotifyIconW(NIM_MODIFY, &nid);
                }
            }

            self.update_timeline(msg);

            // The page reports every second; only touch the shell when something changed
            let meta = format!(
                "{}\n{}\n{}\n{}\n{}",
                msg.title, msg.artist, msg.album, msg.thumbnail, msg.is_playing
            );
            if meta == self.last_meta {
                return;
            }
            self.last_meta = meta;
            self.last_is_playing = msg.is_playing;

            if let Some(ref controls) = self.smtc {
                let status = if msg.title.is_empty() {
                    MediaPlaybackStatus::Stopped
                } else if msg.is_playing {
                    MediaPlaybackStatus::Playing
                } else {
                    MediaPlaybackStatus::Paused
                };
                let _ = controls.SetPlaybackStatus(status);

                if let Ok(updater) = controls.DisplayUpdater() {
                    let _ = updater.SetType(MediaPlaybackType::Music);
                    if let Ok(props) = updater.MusicProperties() {
                        let safe_title = if msg.title.is_empty() {
                            "Wavella"
                        } else {
                            msg.title.as_str()
                        };
                        let _ = props.SetTitle(&HSTRING::from(safe_title));
                        let _ = props.SetArtist(&HSTRING::from(msg.artist.as_str()));
                        let _ = props.SetAlbumTitle(&HSTRING::from(msg.album.as_str()));
                    }

                    if msg.thumbnail.starts_with("https://")
                        && msg.thumbnail != self.last_thumb_url
                    {
                        if let Ok(uri) = Uri::CreateUri(&HSTRING::from(msg.thumbnail.as_str())) {
                            if let Ok(stream_ref) =
                                RandomAccessStreamReference::CreateFromUri(&uri)
                            {
                                let _ = updater.SetThumbnail(&stream_ref);
                                self.last_thumb_url = msg.thumbnail.clone();
                            }
                        }
                    }

                    let _ = updater.Update();
                }
            }
        }

        /// Feeds the seek bar of the Windows media flyout. Windows advances it
        /// on its own, so it only needs a refresh every few seconds or on a jump.
        fn update_timeline(&mut self, msg: &MediaMessage) {
            let Some(ref controls) = self.smtc else { return };
            if let Some((pos, at)) = self.last_timeline {
                let elapsed = at.elapsed().as_secs();
                let expected = if msg.is_playing { pos.saturating_add(elapsed) } else { pos };
                let same_state = self.last_is_playing == msg.is_playing;
                if same_state && elapsed < 5 && msg.current_time.abs_diff(expected) <= 2 {
                    return;
                }
            }
            let max_secs = super::MAX_MEDIA_SECS as u64;
            let dur = msg.duration.min(max_secs);
            let pos = msg.current_time.min(dur);
            let ticks = |secs: u64| TimeSpan {
                Duration: (secs as i64).saturating_mul(10_000_000),
            };
            let Ok(t) = SystemMediaTransportControlsTimelineProperties::new() else { return };
            let _ = t.SetStartTime(ticks(0));
            let _ = t.SetMinSeekTime(ticks(0));
            let _ = t.SetEndTime(ticks(dur));
            let _ = t.SetMaxSeekTime(ticks(dur));
            let _ = t.SetPosition(ticks(pos));
            let _ = controls.UpdateTimelineProperties(&t);
            self.last_timeline = Some((pos, std::time::Instant::now()));
        }

        pub fn show_tray_hint_once(&self) {
            let flag_path = super::data_dir()
                .parent()
                .map(|p| p.join("tray_hint_shown"))
                .unwrap_or_else(|| std::path::PathBuf::from("tray_hint_shown"));
            if flag_path.exists() {
                return;
            }
            let _ = std::fs::write(&flag_path, b"1");

            let body = super::lang::Lang::current().strings().tray_hint;
            self.balloon(body);
            BALLOON_IS_INVITE.store(false, Ordering::Relaxed);
        }

        pub fn notify_invite(&self, body: &str) {
            self.balloon(body);
            BALLOON_IS_INVITE.store(true, Ordering::Relaxed);
        }

        fn balloon(&self, body: &str) {
            let title = "Wavella";
            unsafe {
                let mut nid = NOTIFYICONDATAW {
                    cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
                    hWnd: self.hwnd,
                    uID: TRAY_ID,
                    uFlags: NIF_INFO,
                    dwInfoFlags: NIIF_INFO,
                    ..Default::default()
                };
                super::copy_utf16_truncated(&mut nid.szInfoTitle, title);
                super::copy_utf16_truncated(&mut nid.szInfo, body);
                let _ = Shell_NotifyIconW(NIM_MODIFY, &nid);
            }
        }

        pub fn cleanup(&self) {
            unsafe {
                let _ = RemovePropW(self.hwnd, w!("YTWaveMusic.MainWindow"));
                for id in ALL_HOTKEYS {
                    let _ = UnregisterHotKey(self.hwnd, id);
                }
                let nid = NOTIFYICONDATAW {
                    cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
                    hWnd: self.hwnd,
                    uID: TRAY_ID,
                    ..Default::default()
                };
                let _ = Shell_NotifyIconW(NIM_DELETE, &nid);
                for hicon in [self.glyphs.prev, self.glyphs.play, self.glyphs.pause, self.glyphs.next] {
                    if !hicon.is_invalid() {
                        let _ = DestroyIcon(hicon);
                    }
                }
            }
        }
    }

    fn send_event(ev: UserEvent) {
        if let Some(lock) = PROXY.get() {
            if let Ok(proxy) = lock.lock() {
                let _ = proxy.send_event(ev);
            }
        }
    }

    unsafe fn make_menu_bitmap(draw: impl Fn(usize, usize) -> bool) -> HBITMAP {
        const SIZE: i32 = 16;
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: SIZE,
                biHeight: -SIZE,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
        let bmp: HBITMAP =
            CreateDIBSection(HDC::default(), &bmi, DIB_RGB_COLORS, &mut bits, None, 0)
                .unwrap_or_default();
        if !bits.is_null() {
            let pixels = std::slice::from_raw_parts_mut(bits as *mut u32, (SIZE * SIZE) as usize);
            // Crisp dark-neutral icon with premultiplied alpha for light/dark Win32 menus
            for y in 0..SIZE as usize {
                for x in 0..SIZE as usize {
                    pixels[y * SIZE as usize + x] = if draw(x, y) { 0xFFEAEAEA } else { 0x00000000 };
                }
            }
        }
        bmp
    }

    unsafe fn show_tray_menu(hwnd: HWND) {
        let Ok(menu) = CreatePopupMenu() else { return };
        let s = super::lang::Lang::current().strings();
        let _ = AppendMenuW(menu, MF_STRING, CMD_SHOW, &HSTRING::from(s.tray_show));
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, None);
        let _ = AppendMenuW(menu, MF_STRING, CMD_PLAY_PAUSE, &HSTRING::from(s.tray_play_pause));
        let _ = AppendMenuW(menu, MF_STRING, CMD_PREV, &HSTRING::from(s.tray_prev));
        let _ = AppendMenuW(menu, MF_STRING, CMD_NEXT, &HSTRING::from(s.tray_next));
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, None);
        let _ = AppendMenuW(menu, MF_STRING, CMD_SETTINGS, &HSTRING::from(s.tray_settings));
        let _ = AppendMenuW(menu, MF_STRING, CMD_QUIT, &HSTRING::from(s.tray_quit));

        // Crisp, pixel-aligned native Win32 16x16 menu bitmaps
        let bmp_show = make_menu_bitmap(|x, y| {
            // Clean window frame icon
            (x >= 2 && x <= 13 && (y == 3 || y == 4 || y == 12))
                || (y >= 3 && y <= 12 && (x == 2 || x == 13))
        });
        let bmp_play = make_menu_bitmap(|x, y| {
            let dy = (y as isize - 7).unsigned_abs();
            x >= 4 && x <= 12 && dy <= (12 - x) && y >= 3 && y <= 12
        });
        let bmp_prev = make_menu_bitmap(|x, y| {
            if (3..=4).contains(&x) && (3..=12).contains(&y) {
                return true;
            }
            let dy = (y as isize - 7).unsigned_abs();
            x >= 6 && x <= 12 && dy <= (x - 6) && y >= 3 && y <= 12
        });
        let bmp_next = make_menu_bitmap(|x, y| {
            if (11..=12).contains(&x) && (3..=12).contains(&y) {
                return true;
            }
            let dy = (y as isize - 7).unsigned_abs();
            x >= 3 && x <= 9 && dy <= (9 - x) && y >= 3 && y <= 12
        });
        let bmp_settings = make_menu_bitmap(|x, y| {
            let dx = x as f32 - 7.5;
            let dy = y as f32 - 7.5;
            let dist = (dx * dx + dy * dy).sqrt();
            (dist >= 2.2 && dist <= 4.3)
                || (dist >= 4.3 && dist <= 6.2 && ((dx.abs() < 1.3) || (dy.abs() < 1.3)))
        });
        let bmp_quit = make_menu_bitmap(|x, y| {
            if !(3..=12).contains(&x) || !(3..=12).contains(&y) {
                return false;
            }
            let d1 = (x as isize - y as isize).unsigned_abs();
            let d2 = (x as isize + y as isize - 15).unsigned_abs();
            d1 <= 1 || d2 <= 1
        });

        let pairs = [
            (CMD_SHOW as u32, bmp_show),
            (CMD_PLAY_PAUSE as u32, bmp_play),
            (CMD_PREV as u32, bmp_prev),
            (CMD_NEXT as u32, bmp_next),
            (CMD_SETTINGS as u32, bmp_settings),
            (CMD_QUIT as u32, bmp_quit),
        ];
        for (cmd, bmp) in pairs {
            let _ = SetMenuItemBitmaps(menu, cmd, MF_BYCOMMAND, bmp, bmp);
        }

        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let _ = SetForegroundWindow(hwnd);
        let _ = TrackPopupMenu(menu, TPM_LEFTALIGN | TPM_BOTTOMALIGN, pt.x, pt.y, 0, hwnd, None);
        // Required after TrackPopupMenu on a tray icon so the next click outside dismisses it.
        let _ = PostMessageW(hwnd, WM_NULL, WPARAM(0), LPARAM(0));
        let _ = DestroyMenu(menu);
        for (_, bmp) in pairs {
            let _ = DeleteObject(bmp);
        }
    }

    unsafe extern "system" fn custom_wndproc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        let is_registered = |cell: &OnceLock<u32>| cell.get().is_some_and(|&m| m != 0 && m == msg);
        if is_registered(&TASKBAR_BUTTON_MSG) || is_registered(&EXPLORER_RESTARTED_MSG) {
            send_event(UserEvent::ReRegisterShell);
            return LRESULT(0);
        }
        if is_registered(&SHOW_WINDOW_MSG) {
            send_event(UserEvent::ShowWindow);
            return LRESULT(0);
        }

        if msg == WM_COPYDATA {
            let cds = lparam.0 as *const CopyDataStruct;
            if !cds.is_null() && (cds as usize) % std::mem::align_of::<CopyDataStruct>() == 0 {
                let cds = &*cds;
                if cds.dw_data == COPYDATA_JOIN_ROOM && cds.cb_data == 6 && !cds.lp_data.is_null() {
                    let slice = std::slice::from_raw_parts(cds.lp_data as *const u8, 6);
                    if let Ok(raw) = std::str::from_utf8(slice) {
                        if let Some(code) = super::parse_room_code(raw) {
                            send_event(UserEvent::JoinInvite(code));
                            return LRESULT(1);
                        }
                    }
                }
            }
            return LRESULT(0);
        }

        if msg == WM_HOTKEY {
            match wparam.0 as i32 {
                HK_PLAY_PAUSE => send_event(UserEvent::MediaCommand(
                    super::JS_TOGGLE,
                )),
                HK_NEXT => send_event(UserEvent::MediaCommand(
                    super::JS_NEXT,
                )),
                HK_PREV => send_event(UserEvent::MediaCommand(
                    super::JS_PREV,
                )),
                HK_MUTE => send_event(UserEvent::MediaCommand(
                    super::JS_MUTE,
                )),
                HK_MINI => send_event(UserEvent::ToggleMiniPlayer),
                HK_VOL_UP => send_event(UserEvent::MediaCommand(
                    "window.__ytmVolume && window.__ytmVolume(5);",
                )),
                HK_VOL_DOWN => send_event(UserEvent::MediaCommand(
                    "window.__ytmVolume && window.__ytmVolume(-5);",
                )),
                _ => {}
            }
            return LRESULT(0);
        }

        if msg == WM_SIZE && wparam.0 == SIZE_MINIMIZED as usize {
            if MINIMIZE_TO_TRAY.load(Ordering::Relaxed) {
                send_event(UserEvent::HideToTray);
                return LRESULT(0);
            }
        }

        if msg == WM_TRAYICON {
            let ev = (lparam.0 & 0xFFFF) as u32;
            if ev == WM_LBUTTONUP {
                send_event(UserEvent::ToggleMiniPlayer);
            } else if ev == WM_LBUTTONDBLCLK {
                // Handled by the clean 3-state toggle on WM_LBUTTONUP to avoid
                // double-click immediately hiding the restored window.
            } else if ev == NIN_BALLOONUSERCLICK {
                send_event(if BALLOON_IS_INVITE.load(Ordering::Relaxed) {
                    UserEvent::OpenFriends
                } else {
                    UserEvent::ShowWindow
                });
            } else if ev == WM_RBUTTONUP {
                show_tray_menu(hwnd);
            }
            return LRESULT(0);
        }

        if msg == WM_COMMAND {
            let id = (wparam.0 & 0xFFFF) as u32;
            let code = ((wparam.0 >> 16) & 0xFFFF) as u32;
            if code == THBN_CLICKED {
                match id {
                    THUMB_PREV => send_event(UserEvent::MediaCommand(
                        super::JS_PREV,
                    )),
                    THUMB_PLAY => send_event(UserEvent::MediaCommand(
                        super::JS_TOGGLE,
                    )),
                    THUMB_NEXT => send_event(UserEvent::MediaCommand(
                        super::JS_NEXT,
                    )),
                    _ => {}
                }
                return LRESULT(0);
            } else if code == 0 {
                match id as usize {
                    CMD_SHOW => send_event(UserEvent::ShowWindow),
                    CMD_PLAY_PAUSE => send_event(UserEvent::MediaCommand(
                        super::JS_TOGGLE,
                    )),
                    CMD_PREV => send_event(UserEvent::MediaCommand(
                        super::JS_PREV,
                    )),
                    CMD_NEXT => send_event(UserEvent::MediaCommand(
                        super::JS_NEXT,
                    )),
                    CMD_SETTINGS => send_event(UserEvent::OpenSettings),
                    CMD_QUIT => send_event(UserEvent::QuitApp),
                    _ => {}
                }
            }
        }

        if let Some(&orig) = ORIG_WNDPROC.get() {
            let proc: WNDPROC = std::mem::transmute(orig);
            CallWindowProcW(proc, hwnd, msg, wparam, lparam)
        } else {
            LRESULT(0)
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn hotkeys_need_a_modifier_unless_function_or_media_key() {
            assert_eq!(parse_hotkey_combo("Ctrl+Alt+Q").map(|h| h.1), Some(b'Q' as u32));
            assert_eq!(parse_hotkey_combo("F9").map(|h| h.1), Some(0x78));
            assert!(parse_hotkey_combo("MediaPlayPause").is_some());
            assert!(parse_hotkey_combo("A").is_none());
            assert!(parse_hotkey_combo("Space").is_none());
            assert!(parse_hotkey_combo("Ctrl+Alt+@").is_none());
        }

        #[test]
        fn collapsed_window_gets_a_size_that_fits_the_screen() {
            let work = RECT { left: 1920, top: 0, right: 3840, bottom: 1040 };
            assert_eq!(centered_in(&work, 1440, 900), [2160, 70, 1440, 900]);
            // Saved on a larger monitor that is gone now
            assert_eq!(centered_in(&work, 2800, 1800), [1920, 0, 1920, 1040]);
            // The collapsed frame itself is never accepted as a saved size
            assert_eq!(parse_placement("246 103 260 141 0"), None);
        }

        #[test]
        fn damaged_placement_files_are_ignored() {
            assert_eq!(parse_placement("0 0 1440 900 1"), Some([0, 0, 1440, 900, 1]));
            for bad in ["", "1 2 3", "0 0 10 10 0", "a b c d e", "0 0 1440 900 1 7"] {
                assert_eq!(parse_placement(bad), None);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_utf16_never_splits_surrogate_pair() {
        let mut buf = [0xFFFFu16; 4]; // room for 3 UTF-16 units + NUL
        copy_utf16_truncated(&mut buf, "ab\u{1F3B5}"); // 'a', 'b', then 2-unit emoji
        assert_eq!(&buf[..3], &[b'a' as u16, b'b' as u16, 0]);

        let mut buf_exact = [0xFFFFu16; 5]; // room for 4 UTF-16 units + NUL
        copy_utf16_truncated(&mut buf_exact, "ab\u{1F3B5}");
        let s = String::from_utf16(&buf_exact[..4]).unwrap();
        assert_eq!(s, "ab\u{1F3B5}");
        assert_eq!(buf_exact[4], 0);

        let mut buf_ascii = [0u16; 4];
        copy_utf16_truncated(&mut buf_ascii, "abcdef");
        assert_eq!(&buf_ascii, &[b'a' as u16, b'b' as u16, b'c' as u16, 0]);

        let mut empty: [u16; 0] = [];
        copy_utf16_truncated(&mut empty, "abc");
    }

    #[test]
    fn write_file_atomic_replaces_and_preserves_on_error() {
        let dir = std::env::temp_dir().join(format!("wavella-atomic-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let target = dir.join("state.txt");
        write_file_atomic(&target, b"first").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"first");

        write_file_atomic(&target, b"second").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"second");

        // Renaming a file over an existing directory fails; no temp file should remain.
        let blocked = dir.join("blocked");
        std::fs::create_dir_all(&blocked).unwrap();
        assert!(write_file_atomic(&blocked, b"nope").is_err());
        assert!(blocked.is_dir());
        let leftovers: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty(), "leftover temp files: {:?}", leftovers);

        let _ = std::fs::remove_dir_all(&dir);
    }

    fn is_external_link(url: &str) -> bool {
        classify_new_window_url(url) == NewWindowAction::OpenExternal
    }

    #[test]
    fn only_foreign_links_leave_the_app() {
        for inside in [
            "https://accounts.google.com/signin",
            "https://accounts.google.com.tr/x",
            "https://music.youtube.com/watch?v=1",
            "about:blank",
        ] {
            assert!(!is_external_link(inside), "{inside}");
        }
        for outside in [
            "https://example.com/?u=https://youtube.com",
            "https://notyoutube.com/",
            "https://youtube.com@evil.test/",
            "http://localhost:8080/",
        ] {
            assert!(is_external_link(outside), "{outside}");
        }
        assert!(!is_external_link("file:///C:/Windows/System32/calc.exe"));
    }

    #[test]
    fn settings_ipc_normalizes_lang_and_falls_back_to_en() {
        for l in lang::ALL {
            let body = format!(r#"{{"type":"settings","lang":"{}"}}"#, l.code());
            let Some(UserEvent::SettingsUpdate(s)) = parse_ipc_message(&body) else {
                panic!("failed to parse settings for {}", l.code());
            };
            assert_eq!(s.lang, l.code());
        }
        let Some(UserEvent::SettingsUpdate(s)) = parse_ipc_message(r#"{"type":"settings","lang":"xx"}"#) else {
            panic!("failed to parse unknown lang");
        };
        assert_eq!(s.lang, "en");
    }

    #[test]
    fn i18n_js_all_languages_share_keys_and_placeholders() {
        use std::collections::{BTreeMap, BTreeSet};

        fn extract_placeholders(s: &str) -> Vec<String> {
            let mut out = Vec::new();
            let mut rest = s;
            while let Some(start) = rest.find('{') {
                if let Some(end) = rest[start..].find('}') {
                    out.push(rest[start..=start + end].to_string());
                    rest = &rest[start + end + 1..];
                } else {
                    break;
                }
            }
            out.sort();
            out
        }

        let src = include_str!("i18n.js");
        let start = src.find("const strings = {").expect("strings block missing") + "const strings = {".len();
        let end = src[start..].find("\n  };").expect("strings end missing") + start;
        let block = &src[start..end];

        let mut langs_map: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
        let mut cur_lang: Option<String> = None;

        for raw in block.lines() {
            let line = raw.trim();
            if line.is_empty() {
                continue;
            }
            if let Some(code) = line.strip_suffix(": {") {
                cur_lang = Some(code.trim().to_string());
                langs_map.entry(cur_lang.clone().unwrap()).or_default();
                continue;
            }
            if line == "}," || line == "}" {
                cur_lang = None;
                continue;
            }
            if let Some(ref lang_code) = cur_lang {
                let Some((k, rest)) = line.split_once(':') else {
                    panic!("unexpected line in {lang_code}: {line}");
                };
                let val_trimmed = rest.trim().strip_suffix(',').unwrap_or(rest.trim());
                let wrapped = format!(r#"{{"v":{val_trimmed}}}"#);
                let val = extract_json_string(&wrapped, "v")
                    .unwrap_or_else(|| panic!("invalid string value for {lang_code}.{k}: {val_trimmed}"));
                let prev = langs_map.get_mut(lang_code).unwrap().insert(k.trim().to_string(), val);
                assert!(prev.is_none(), "duplicate key {lang_code}.{k}");
            }
        }

        let expected_langs: BTreeSet<&str> = lang::ALL.iter().map(|l| l.code()).collect();
        let actual_langs: BTreeSet<&str> = langs_map.keys().map(|k| k.as_str()).collect();
        assert_eq!(actual_langs, expected_langs, "language set mismatch");

        let en = langs_map.get("en").expect("en missing");
        let en_keys: BTreeSet<&str> = en.keys().map(|k| k.as_str()).collect();
        assert!(en_keys.len() > 100, "unexpectedly few keys: {}", en_keys.len());

        for (code, map) in &langs_map {
            let keys: BTreeSet<&str> = map.keys().map(|k| k.as_str()).collect();
            assert_eq!(keys, en_keys, "key mismatch for language '{code}'");
            for (k, v) in map {
                assert!(!v.trim().is_empty(), "empty value for {code}.{k}");
                assert_eq!(
                    extract_placeholders(v),
                    extract_placeholders(&en[k]),
                    "placeholder mismatch for {code}.{k}"
                );
            }
        }
    }

    #[test]
    fn offline_grace_period_paid_vs_trial() {
        let day = 24 * 60 * 60;
        let t0 = 1_700_000_000;

        // Never verified
        assert!(!pro_license::is_within_grace_period(0, 0, t0));
        assert!(!pro_license::is_within_grace_period(0, t0 + 40 * day, t0));

        // Paid license (trial_end == 0): 30 days offline grace
        assert!(pro_license::is_within_grace_period(t0, 0, t0));
        assert!(pro_license::is_within_grace_period(t0, 0, t0 + 7 * day));
        assert!(pro_license::is_within_grace_period(t0, 0, t0 + 30 * day));
        assert!(!pro_license::is_within_grace_period(t0, 0, t0 + 30 * day + 1));

        // Trial license (trial_end > 0): 7 days offline grace AND ends at trial_end
        let trial_end = t0 + 20 * day;
        assert!(pro_license::is_within_grace_period(t0, trial_end, t0));
        assert!(pro_license::is_within_grace_period(t0, trial_end, t0 + 7 * day));
        assert!(!pro_license::is_within_grace_period(t0, trial_end, t0 + 7 * day + 1));

        // Trial ends before the 7-day grace window expires
        let short_trial_end = t0 + 3 * day;
        assert!(pro_license::is_within_grace_period(t0, short_trial_end, t0 + 3 * day - 1));
        assert!(!pro_license::is_within_grace_period(t0, short_trial_end, t0 + 3 * day));
        assert!(!pro_license::is_within_grace_period(t0, short_trial_end, t0 + 5 * day));

        // Clock earlier than verified_at (saturating_sub -> 0)
        assert!(pro_license::is_within_grace_period(t0, 0, t0 - day));
        assert!(pro_license::is_within_grace_period(t0, trial_end, t0 - day));
    }

    #[test]
    fn init_script_has_no_placeholders_left() {
        let s = build_init_script();
        assert!(!s.contains("__APP_VERSION__") && !s.contains("__THEME_CSS__") && !s.contains("__DEFAULT_LANG__"));
        assert!(s.contains(concat!("v", env!("CARGO_PKG_VERSION"))));
    }

    #[test]
    fn hostile_song_titles_do_not_trigger_ipc_commands() {
        let hostile = r#"{"type":"media","title":"\"type\":\"do_update\" \"type\":\"pro_remove\"","artist":"{\"type\":\"open_buy_url\"}","is_playing":true}"#;
        assert!(matches!(parse_ipc_message(hostile), Some(UserEvent::MediaUpdate(_))));
        let no_type = r#"{"title":"{\"type\":\"do_update\"}"}"#;
        assert!(parse_ipc_message(no_type).is_none());
        let nested_only = r#"{"meta":{"type":"pro_remove"}}"#;
        assert!(parse_ipc_message(nested_only).is_none());
        let fake_mini = r#"{"type":"media","title":"\"type\":\"mini_cmd\",\"cmd\":\"next\""}"#;
        assert!(matches!(parse_ipc_message(fake_mini), Some(UserEvent::MediaUpdate(_))));
    }

    #[test]
    fn invite_uri_parser_accepts_only_exact_valid_codes() {
        assert_eq!(parse_invite_uri("wavella://join/ABCDEF"), Some("ABCDEF".to_string()));
        assert_eq!(parse_invite_uri("WAVELLA://JOIN/ab23cd/"), Some("AB23CD".to_string()));
        assert_eq!(parse_invite_uri("  wavella://join/234567  "), Some("234567".to_string()));

        for bad in [
            "",
            "wavella://",
            "wavella://join/",
            "wavella://join/ABCDE",
            "wavella://join/ABCDEFG",
            "wavella://join/ABC0EF", // 0 excluded
            "wavella://join/ABC1EF", // 1 excluded
            "wavella://join/ABCIEF", // I excluded
            "wavella://join/ABCLEF", // L excluded
            "wavella://join/ABCOEF", // O excluded
            "wavella://join/ABCDEF?x=1",
            "wavella://join/ABCDEF#frag",
            "wavella://join/ABCDEF/extra",
            "wavella://join/ABCDEF//",
            "wavella://other/ABCDEF",
            "https://join/ABCDEF",
            "javascript://join/ABCDEF",
            "wavella://join/\");alert(1);//",
        ] {
            assert_eq!(parse_invite_uri(bad), None, "expected None for {bad:?}");
        }

        let args = vec!["Wavella.exe", "--flag", "wavella://join/ab9zkm"];
        assert_eq!(extract_invite_from_args(args), Some("AB9ZKM".to_string()));
        assert_eq!(extract_invite_from_args(["Wavella.exe", "wavella://join/BAD000"]), None);
    }

    #[test]
    fn mini_ipc_allows_only_player_controls_and_seek() {
        assert!(matches!(
            parse_mini_ipc_message(r#"{"type":"mini_cmd","cmd":"play"}"#),
            Some(UserEvent::MediaCommand(_))
        ));
        assert!(matches!(
            parse_mini_ipc_message(r#"{"type":"mini_cmd","cmd":"show"}"#),
            Some(UserEvent::ShowWindow)
        ));
        assert!(matches!(
            parse_mini_ipc_message(r#"{"type":"mini_cmd","cmd":"hide"}"#),
            Some(UserEvent::HideMiniPlayer)
        ));
        assert!(matches!(
            parse_mini_ipc_message(r#"{"type":"seek","ratio":0.5}"#),
            Some(UserEvent::Seek(_))
        ));
        assert!(parse_mini_ipc_message(r#"{"type":"mini_cmd","cmd":"evil"}"#).is_none());
        assert!(parse_mini_ipc_message(r#"{"type":"do_update"}"#).is_none());
        assert!(parse_mini_ipc_message(r#"{"type":"pro_remove"}"#).is_none());
        assert!(parse_mini_ipc_message(r#"{"type":"settings","lang":"tr"}"#).is_none());
        assert!(parse_mini_ipc_message(r#"{"type":"open_releases_url"}"#).is_none());
    }

    #[test]
    fn new_window_classifier_blocks_dangerous_schemes() {
        assert_eq!(classify_new_window_url(""), NewWindowAction::AllowInApp);
        assert_eq!(classify_new_window_url("about:blank"), NewWindowAction::AllowInApp);
        assert_eq!(classify_new_window_url("about:blank#auth"), NewWindowAction::AllowInApp);
        for ok in [
            "https://accounts.google.com/o/oauth2/v2/auth",
            "https://accounts.google.de/signin",
            "https://accounts.google.com.tr/x",
            "https://accounts.google.co.uk/signin",
            "https://music.youtube.com/watch?v=123",
        ] {
            assert_eq!(classify_new_window_url(ok), NewWindowAction::AllowInApp, "expected AllowInApp for {ok:?}");
        }
        for ext in [
            "https://github.com/northywonder/wavella",
            "HTTP://example.com/a",
            "https://accounts.google.evil.com/",
            "https://accounts.google.com.evil.com/",
            "https://accounts.google.co.evil/",
        ] {
            assert_eq!(classify_new_window_url(ext), NewWindowAction::OpenExternal, "expected OpenExternal for {ext:?}");
        }
        for bad in [
            "javascript:alert(1)",
            "file:///C:/Windows/win.ini",
            "data:text/html,<script>alert(1)</script>",
            "vbscript:msgbox(1)",
            "blob:https://example.com/123",
        ] {
            assert_eq!(classify_new_window_url(bad), NewWindowAction::Block, "expected Block for {bad:?}");
        }
    }

    #[test]
    fn sanitize_media_secs_handles_bad_values() {
        assert_eq!(sanitize_media_secs(None), 0);
        assert_eq!(sanitize_media_secs(Some(f64::NAN)), 0);
        assert_eq!(sanitize_media_secs(Some(f64::INFINITY)), 0);
        assert_eq!(sanitize_media_secs(Some(f64::NEG_INFINITY)), 0);
        assert_eq!(sanitize_media_secs(Some(-12.5)), 0);
        assert_eq!(sanitize_media_secs(Some(0.0)), 0);
        assert_eq!(sanitize_media_secs(Some(185.9)), 185);
        assert_eq!(sanitize_media_secs(Some(1e20)), MAX_MEDIA_SECS as u64);
    }

    #[test]
    fn track_notify_skips_ads_late_artist_and_notifies_same_title_diff_artist() {
        let mut last = (String::new(), String::new());
        // Initial track does not notify
        assert!(!should_notify_track(&mut last, "Song A", "", false));
        // Late artist load does not notify again
        assert!(!should_notify_track(&mut last, "Song A", "Artist 1", false));
        // Same track update (pause/resume/time) does not notify
        assert!(!should_notify_track(&mut last, "Song A", "Artist 1", false));
        // Ad does not notify and does not overwrite last track
        assert!(!should_notify_track(&mut last, "Buy Soap!", "Ad Corp", true));
        assert_eq!(last, ("Song A".to_string(), "Artist 1".to_string()));
        // Same title, different artist DOES notify
        assert!(should_notify_track(&mut last, "Song A", "Artist 2", false));
        // Empty title does not notify or overwrite
        assert!(!should_notify_track(&mut last, "", "", false));
        assert_eq!(last, ("Song A".to_string(), "Artist 2".to_string()));
        // New title notifies
        assert!(should_notify_track(&mut last, "Song B", "Artist 3", false));
    }
}

fn main() -> wry::Result<()> {
    let initial_join_code = extract_invite_from_args(std::env::args().skip(1));
    #[cfg(windows)]
    {
        if !win_integration::ensure_single_instance(initial_join_code.as_deref()) {
            return Ok(());
        }
        if std::env::var_os("WAVELLA_SKIP_PROTOCOL_REG").is_none() {
            win_integration::register_protocol_handler();
        }
        std::env::set_var(
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            concat!(
                // Keep IntensiveWakeUpThrottling disabled so a silent hidden room member
                // is not throttled to one wake-up per minute; normal 1 Hz throttling saves battery.
                "--disable-features=HardwareMediaKeyHandling,MediaRouter,Translate,OptimizationHints,AutofillServerCommunication,IntensiveWakeUpThrottling ",
                "--disable-extensions ",
                "--disable-background-networking ",
                "--disable-component-update ",
                "--disable-default-apps ",
                "--disable-sync ",
                "--disable-translate ",
                "--disable-breakpad ",
                "--no-default-browser-check ",
                // Drawing on the CPU made scrolling stutter on large screens
                "--force-gpu-mem-available-mb=96 ",
                "--enable-low-end-device-mode ",
                "--disk-cache-size=33554432 ",
                "--js-flags=--max-old-space-size=256 ",
                "--renderer-process-limit=1"
            ),
        );
        win_integration::set_app_user_model_id();
        start_menu::spawn_registration();
    }

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let window_icon = Icon::from_rgba(WINDOW_ICON_RGBA.to_vec(), 64, 64).ok();

    let window = WindowBuilder::new()
        .with_title("Wavella")
        .with_inner_size(LogicalSize::new(1440.0, 900.0))
        .with_min_inner_size(LogicalSize::new(1000.0, 660.0))
        .with_theme(Some(Theme::Dark))
        .with_window_icon(window_icon)
        .build(&event_loop)
        .expect("Failed to create window");

    #[cfg(windows)]
    win_integration::restore_placement(&window);

    let mut settings = AppSettings::default();
    #[cfg(windows)]
    win_integration::update_settings_flags(&settings);

    #[cfg(windows)]
    let mut win_int = win_integration::NativeIntegration::new(&window, proxy.clone());

    #[cfg(windows)]
    let rpc = discord::DiscordRpc::new();

    let user_data_dir = data_dir();
    let _ = std::fs::create_dir_all(&user_data_dir);
    let mut web_context = WebContext::new(Some(user_data_dir));

    let init_script = build_init_script();

    let mini_window = WindowBuilder::new()
        .with_title("Wavella Mini")
        .with_inner_size(LogicalSize::new(388.0, 152.0))
        .with_decorations(false)
        .with_resizable(false)
        .with_always_on_top(true)
        .with_visible(false)
        .with_skip_taskbar(true)
        .with_theme(Some(Theme::Dark))
        .build(&event_loop)
        .expect("Failed to create mini player window");

    #[cfg(windows)]
    win_integration::apply_rounded_corners(&mini_window);

    let main_id = window.id();

    let mini_proxy = proxy.clone();
    let mini_webview = match WebViewBuilder::with_web_context(&mut web_context)
        .with_html(MINI_PLAYER_HTML)
        .with_background_color((14, 14, 19, 255))
        .with_ipc_handler(move |req| {
            if let Some(ev) = parse_mini_ipc_message(req.body()) {
                let _ = mini_proxy.send_event(ev);
            }
        })
        .build(&mini_window)
    {
        Ok(wv) => wv,
        Err(_err) => {
            #[cfg(windows)]
            win_integration::show_webview2_error_and_exit();
            #[cfg(not(windows))]
            return Err(_err);
        }
    };

    let main_proxy_for_timer = proxy.clone();
    let webview = match WebViewBuilder::with_web_context(&mut web_context)
        .with_url("https://music.youtube.com")
        .with_background_color((11, 11, 14, 255))
        .with_initialization_script(&init_script)
        .with_new_window_req_handler(|url| match classify_new_window_url(&url) {
            NewWindowAction::AllowInApp => true,
            NewWindowAction::OpenExternal => {
                #[cfg(windows)]
                open_in_browser(&url);
                false
            }
            NewWindowAction::Block => false,
        })
        .with_ipc_handler(move |req| {
            // Other origins (sign-in pages, embedded frames) get no access to the app
            let uri = req.uri();
            let https = uri.scheme_str().is_some_and(|s| s.eq_ignore_ascii_case("https"));
            let host_ok = uri.host().is_some_and(|h| h.eq_ignore_ascii_case("music.youtube.com"));
            let port_ok = matches!(uri.port_u16(), None | Some(443));
            if !https || !host_ok || !port_ok {
                return;
            }
            if let Some(ev) = parse_ipc_message(req.body()) {
                let _ = proxy.send_event(ev);
            }
        })
        .build(&window)
    {
        Ok(wv) => wv,
        Err(_err) => {
            #[cfg(windows)]
            win_integration::show_webview2_error_and_exit();
            #[cfg(not(windows))]
            return Err(_err);
        }
    };

    // Only now is this version known to start: the previous one is no longer needed
    #[cfg(windows)]
    updater::cleanup_leftovers();

    let mut mini_visible = false;
    let mut last_track_key = (String::new(), String::new());
    let mut last_window_title = String::new();
    let mut last_mini_state = String::new();
    let mut last_mini_script = String::new();
    let mut auto_hide_at: Option<std::time::Instant> = None;
    let mut notify_gen: u64 = 0;
    let mut pending_update: Option<(String, String, String)> = None;
    let mut updating = false;
    let mut last_battery_info: Option<(String, String, i32)> = None;
    let mut last_audio_devices: Vec<(String, String, bool)> = Vec::new();
    let mut last_audio_seq: u64 = 0;
    let mut pro_active = false;
    let mut was_hidden = false;
    let mut was_mini_hidden = false;
    let mut ui_ready = false;
    let mut pending_open_friends = false;
    let mut pending_join_code: Option<String> = initial_join_code;
    let mut pro_key_cached = String::new();
    let pro_flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let audio_cache: std::sync::Arc<std::sync::Mutex<Vec<(String, String, bool)>>> =
        std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));

    #[cfg(windows)]
    updater::spawn_update_watcher(main_proxy_for_timer.clone());

    #[cfg(windows)]
    audio_devices::spawn_audio_device_watcher(main_proxy_for_timer.clone(), audio_cache.clone());

    #[cfg(windows)]
    bt_battery::spawn_battery_poll(
        main_proxy_for_timer.clone(),
        pro_flag.clone(),
        audio_cache.clone(),
    );

    #[cfg(windows)]
    pro_license::spawn_verifier(main_proxy_for_timer.clone());

    let placement_deadline: std::sync::Arc<std::sync::Mutex<Option<std::time::Instant>>> =
        std::sync::Arc::new(std::sync::Mutex::new(None));
    let placement_pending = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                window_id,
                event: WindowEvent::Moved(_) | WindowEvent::Resized(_),
                ..
            } if window_id == main_id => {
                if let Ok(mut d) = placement_deadline.lock() {
                    *d = Some(std::time::Instant::now() + std::time::Duration::from_secs(1));
                }
                if !placement_pending.swap(true, std::sync::atomic::Ordering::AcqRel) {
                    let dl = placement_deadline.clone();
                    let pend = placement_pending.clone();
                    let p = main_proxy_for_timer.clone();
                    std::thread::spawn(move || loop {
                        let wait = {
                            let Ok(mut d) = dl.lock() else { break };
                            match *d {
                                Some(target) => {
                                    let now = std::time::Instant::now();
                                    if now >= target {
                                        *d = None;
                                        pend.store(false, std::sync::atomic::Ordering::Release);
                                        None
                                    } else {
                                        Some(target - now)
                                    }
                                }
                                None => {
                                    pend.store(false, std::sync::atomic::Ordering::Release);
                                    return;
                                }
                            }
                        };
                        match wait {
                            Some(dur) => std::thread::sleep(dur),
                            None => {
                                let _ = p.send_event(UserEvent::SavePlacement);
                                return;
                            }
                        }
                    });
                }
            }
            Event::UserEvent(UserEvent::SavePlacement) => {
                #[cfg(windows)]
                win_integration::save_placement(&window);
            }
            Event::WindowEvent {
                window_id,
                event: WindowEvent::CloseRequested,
                ..
            } if window_id == main_id => {
                #[cfg(windows)]
                win_integration::save_placement(&window);
                if settings.close_to_tray {
                    #[cfg(windows)]
                    {
                        win_integration::hide_to_tray(&window);
                        win_int.show_tray_hint_once();
                    }
                } else {
                    let _ = webview.evaluate_script("window.__ytmMarkOffline && window.__ytmMarkOffline();");
                    std::thread::sleep(std::time::Duration::from_millis(120));
                    #[cfg(windows)]
                    win_int.cleanup();
                    *control_flow = ControlFlow::Exit;
                }
            }

            Event::UserEvent(UserEvent::MediaUpdate(msg)) => {
                if !msg.window_title.is_empty() && msg.window_title != last_window_title {
                    window.set_title(&msg.window_title);
                    last_window_title = msg.window_title.clone();
                }
                #[cfg(windows)]
                {
                    win_int.update_media(&msg);
                    // Discord keeps the last track instead of showing the ad
                    if !msg.is_ad {
                        rpc.update(&msg);
                    }
                }

                let mini_json = format!(
                    "{{\"title\":{},\"artist\":{},\"thumbnail\":{},\"is_playing\":{},\"liked\":{},\"current_time\":{},\"duration\":{}}}",
                    json_escape_str(&msg.title),
                    json_escape_str(&msg.artist),
                    json_escape_str(&msg.thumbnail),
                    msg.is_playing,
                    msg.liked,
                    msg.current_time,
                    msg.duration
                );
                last_mini_script =
                    format!("window.__updateMini && window.__updateMini({});", mini_json);
                // While the mini-player is hidden, skip the once-a-second progress updates
                let mini_state =
                    format!("{}\n{}\n{}\n{}\n{}", msg.title, msg.artist, msg.thumbnail, msg.is_playing, msg.liked);
                if mini_visible || mini_state != last_mini_state {
                    last_mini_state = mini_state;
                    let _ = mini_webview.evaluate_script(&last_mini_script);
                }

                // Show 3-second non-intrusive popup when track changes in background
                if should_notify_track(&mut last_track_key, &msg.title, &msg.artist, msg.is_ad)
                    && settings.track_notify
                    && !window.is_visible()
                    && !mini_visible
                {
                    #[cfg(windows)]
                    win_integration::dock_mini(&window, &mini_window);
                    let _ = mini_webview.evaluate_script(&format!(
                        "window.__setMiniAccent && window.__setMiniAccent({}); window.__setMiniLang && window.__setMiniLang({}); window.__setMiniMode && window.__setMiniMode('toast');",
                        json_escape_str(&settings.accent),
                        json_escape_str(&settings.lang)
                    ));
                    #[cfg(windows)]
                    win_integration::show_no_activate(&mini_window);
                    auto_hide_at = Some(std::time::Instant::now() + std::time::Duration::from_secs(3));
                    notify_gen = notify_gen.wrapping_add(1);
                    let gen = notify_gen;
                    let p = main_proxy_for_timer.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(3100));
                        let _ = p.send_event(UserEvent::CheckAutoHide(gen));
                    });
                }
            }
            Event::UserEvent(UserEvent::CheckAutoHide(gen)) => {
                if gen == notify_gen {
                    if let Some(deadline) = auto_hide_at {
                        if std::time::Instant::now() >= deadline && !mini_visible {
                            #[cfg(windows)]
                            win_integration::hide_window(&mini_window);
                            mini_window.set_visible(false);
                            auto_hide_at = None;
                        }
                    }
                }
            }
            Event::UserEvent(UserEvent::ReRegisterShell) => {
                #[cfg(windows)]
                win_int.reregister_shell_ui();
            }
            Event::UserEvent(UserEvent::UpdateAvailable { version, url, sha256 }) => {
                pending_update = Some((version.clone(), url, sha256));
                let _ = webview.evaluate_script(&format!(
                    "window.__ytmShowUpdate && window.__ytmShowUpdate({});",
                    json_escape_str(&version)
                ));
            }
            Event::UserEvent(UserEvent::CheckUpdateNow) => {
                #[cfg(windows)]
                updater::spawn_update_check(main_proxy_for_timer.clone());
            }
            Event::UserEvent(UserEvent::UpdateCheckResult { status }) => {
                // UpdateAvailable, if any, was handled just before this event
                let version = pending_update.as_ref().map(|(v, _, _)| v.as_str()).unwrap_or("");
                let _ = webview.evaluate_script(&format!(
                    "window.__ytmUpdateCheckStatus && window.__ytmUpdateCheckStatus({}, {});",
                    json_escape_str(status),
                    json_escape_str(version)
                ));
            }
            Event::UserEvent(UserEvent::AmbientColor(color)) => {
                let _ = mini_webview.evaluate_script(&format!(
                    "window.__setMiniAmbient && window.__setMiniAmbient({});",
                    json_escape_str(&color)
                ));
            }
            Event::UserEvent(UserEvent::BatteryUpdate(info)) => {
                last_battery_info = info.clone();
                let effective = if pro_active { info } else { None };
                let (js, mini_js) = match effective {
                    Some((tooltip, label, pct)) => {
                        #[cfg(windows)]
                        win_int.update_battery_tooltip(Some(&tooltip));
                        (
                            format!(
                                "window.__ytmSetBattery && window.__ytmSetBattery({}, {}, {});",
                                json_escape_str(&tooltip),
                                json_escape_str(&label),
                                pct
                            ),
                            format!(
                                "window.__setMiniBattery && window.__setMiniBattery({}, {}, {});",
                                json_escape_str(&tooltip),
                                json_escape_str(&label),
                                pct
                            ),
                        )
                    }
                    None => {
                        #[cfg(windows)]
                        win_int.update_battery_tooltip(None);
                        (
                            "window.__ytmSetBattery && window.__ytmSetBattery('', '', -1);".to_string(),
                            "window.__setMiniBattery && window.__setMiniBattery('', '', -1);".to_string(),
                        )
                    }
                };
                let _ = webview.evaluate_script(&js);
                let _ = mini_webview.evaluate_script(&mini_js);
            }
            Event::UserEvent(UserEvent::AudioDevices(seq, devices)) => {
                // Ignore stale results so an older enumeration cannot overwrite a newer one.
                if seq < last_audio_seq {
                    return;
                }
                last_audio_seq = seq;
                last_audio_devices = devices.clone();
                let mut arr = String::from("[");
                for (i, (id, name, is_def)) in devices.iter().enumerate() {
                    if i > 0 {
                        arr.push(',');
                    }
                    arr.push_str(&format!(
                        "{{\"id\":{},\"name\":{},\"active\":{}}}",
                        json_escape_str(id),
                        json_escape_str(name),
                        if *is_def { "true" } else { "false" }
                    ));
                }
                arr.push(']');
                let js = format!("window.__ytmSetAudioDevices && window.__ytmSetAudioDevices({});", arr);
                let _ = webview.evaluate_script(&js);
            }
            Event::UserEvent(UserEvent::UiReady) => {
                ui_ready = true;
                #[cfg(windows)]
                {
                    if last_audio_devices.is_empty() {
                        let p = main_proxy_for_timer.clone();
                        let seq = audio_devices::next_seq();
                        std::thread::spawn(move || {
                            let devices = audio_devices::list_output_devices();
                            let _ = p.send_event(UserEvent::AudioDevices(seq, devices));
                        });
                    } else {
                        let devices = last_audio_devices.clone();
                        // The cached list must not outrank a newer one still being read
                        let seq = last_audio_seq;
                        let _ = main_proxy_for_timer.send_event(UserEvent::AudioDevices(seq, devices));
                    }
                }
                if pro_active {
                    if let Some(info) = last_battery_info.clone() {
                        let _ = main_proxy_for_timer.send_event(UserEvent::BatteryUpdate(Some(info)));
                    }
                }
                let _ = webview.evaluate_script(&format!(
                    "window.__ytmProState && window.__ytmProState({}, {}, 'sync', {});",
                    if pro_active { "true" } else { "false" },
                    json_escape_str(&pro_key_cached),
                    trial_ends()
                ));
                // Found before the page was ready, or the page was reloaded since
                if let Some((ref ver, _, _)) = pending_update {
                    let _ = webview.evaluate_script(&format!(
                        "window.__ytmShowUpdate && window.__ytmShowUpdate({});",
                        json_escape_str(ver)
                    ));
                }
                if pending_open_friends {
                    pending_open_friends = false;
                    let _ = webview.evaluate_script("window.__ytmOpenFriends && window.__ytmOpenFriends();");
                }
                if let Some(code) = pending_join_code.take() {
                    let _ = webview.evaluate_script(&format!(
                        "window.__ytmPromptJoinCode && window.__ytmPromptJoinCode({});",
                        json_escape_str(&code)
                    ));
                }
            }
            Event::UserEvent(UserEvent::ProActivate(key)) => {
                #[cfg(windows)]
                pro_license::spawn_activate(main_proxy_for_timer.clone(), key);
            }
            Event::UserEvent(UserEvent::ProTrial) => {
                #[cfg(windows)]
                pro_license::spawn_trial(main_proxy_for_timer.clone());
            }
            Event::UserEvent(UserEvent::ProRefresh) => {
                #[cfg(windows)]
                pro_license::spawn_refresh(main_proxy_for_timer.clone());
            }
            Event::UserEvent(UserEvent::ListenRefClaim { guest, secret }) => {
                #[cfg(windows)]
                pro_license::spawn_listen_ref_claim(main_proxy_for_timer.clone(), guest, secret);
            }
            Event::UserEvent(UserEvent::ListenRefResult(res_json)) => {
                let _ = webview.evaluate_script(&format!(
                    "window.__ytmListenRefResult && window.__ytmListenRefResult({});",
                    res_json
                ));
            }
            Event::UserEvent(UserEvent::NickSession { nick, secret, share }) => {
                #[cfg(windows)]
                pro_license::spawn_nick_session(main_proxy_for_timer.clone(), nick, secret, share);
            }
            Event::UserEvent(UserEvent::NickSessionResult(args)) => {
                let _ = webview.evaluate_script(&format!(
                    "window.__ytmNickSession && window.__ytmNickSession({});",
                    args
                ));
            }
            Event::UserEvent(UserEvent::OpenBuyUrl) => {
                #[cfg(windows)]
                open_in_browser("https://www.shopier.com/northwonder/54418032");
            }
            Event::UserEvent(UserEvent::OpenReleasesUrl) => {
                #[cfg(windows)]
                open_in_browser(RELEASES_LATEST_URL);
            }
            Event::UserEvent(UserEvent::ProRemove) => {
                #[cfg(windows)]
                pro_license::clear_key();
                pro_active = false;
                pro_key_cached.clear();
                pro_flag.store(false, std::sync::atomic::Ordering::Relaxed);
                #[cfg(windows)]
                win_int.update_battery_tooltip(None);
                let _ = webview.evaluate_script(&format!(
                    "window.__ytmSetBattery && window.__ytmSetBattery('', '', -1); window.__ytmProState && window.__ytmProState(false, '', 'removed', {});",
                    trial_ends()
                ));
                let _ = mini_webview.evaluate_script(
                    "window.__setMiniBattery && window.__setMiniBattery('', '', -1);",
                );
            }
            Event::UserEvent(UserEvent::ProVerified { active, key, status }) => {
                pro_active = active;
                pro_key_cached = if active { key } else { String::new() };
                pro_flag.store(active, std::sync::atomic::Ordering::Relaxed);
                if pro_active {
                    if let Some(info) = last_battery_info.clone() {
                        let _ = main_proxy_for_timer.send_event(UserEvent::BatteryUpdate(Some(info)));
                    }
                } else {
                    #[cfg(windows)]
                    win_int.update_battery_tooltip(None);
                    let _ = webview.evaluate_script(
                        "window.__ytmSetBattery && window.__ytmSetBattery('', '', -1);",
                    );
                    let _ = mini_webview.evaluate_script(
                        "window.__setMiniBattery && window.__setMiniBattery('', '', -1);",
                    );
                }
                if let Some((ref ver, _, _)) = pending_update {
                    let _ = webview.evaluate_script(&format!(
                        "window.__ytmShowUpdate && window.__ytmShowUpdate({});",
                        json_escape_str(ver)
                    ));
                }
                let _ = webview.evaluate_script(&format!(
                    "window.__ytmProState && window.__ytmProState({}, {}, {}, {});",
                    if pro_active { "true" } else { "false" },
                    json_escape_str(&pro_key_cached),
                    json_escape_str(status),
                    trial_ends()
                ));
            }
            Event::UserEvent(UserEvent::RefreshAudioDevices) => {
                #[cfg(windows)]
                {
                    let p = main_proxy_for_timer.clone();
                    let seq = audio_devices::next_seq();
                    std::thread::spawn(move || {
                        let devices = audio_devices::list_output_devices();
                        let _ = p.send_event(UserEvent::AudioDevices(seq, devices));
                    });
                }
            }
            Event::UserEvent(UserEvent::SetAudioDevice(id)) => {
                #[cfg(windows)]
                {
                    let p = main_proxy_for_timer.clone();
                    let seq = audio_devices::next_seq();
                    std::thread::spawn(move || {
                        let mut devices = audio_devices::list_output_devices();
                        if devices.iter().any(|(dev_id, _, _)| dev_id == &id) {
                            let _ = audio_devices::set_default_device(&id);
                            devices = audio_devices::list_output_devices();
                        }
                        let _ = p.send_event(UserEvent::AudioDevices(seq, devices));
                    });
                }
            }
            Event::UserEvent(UserEvent::DoUpdate) => {
                if pro_active && !updating {
                    if let Some((_ver, url, sha256)) = pending_update.clone() {
                        updating = true;
                        #[cfg(windows)]
                        updater::spawn_install(main_proxy_for_timer.clone(), url, sha256);
                    }
                }
            }
            Event::UserEvent(UserEvent::UpdateInstalled(res)) => {
                updating = false;
                match res {
                    Ok(()) => {
                        #[cfg(windows)]
                        {
                            win_integration::save_placement(&window);
                            win_int.cleanup();
                        }
                        *control_flow = ControlFlow::Exit;
                    }
                    Err(reason) => {
                        let _ = webview.evaluate_script(&format!(
                            "window.__ytmUpdateFailed && window.__ytmUpdateFailed({});",
                            json_escape_str(reason)
                        ));
                    }
                }
            }
            Event::UserEvent(UserEvent::SettingsUpdate(new_settings)) => {
                let startup_changed = new_settings.start_with_windows != settings.start_with_windows;
                settings = new_settings;
                #[cfg(windows)]
                {
                    win_integration::update_settings_flags(&settings);
                    win_int.refresh_thumb_buttons();
                    rpc.configure(settings.discord_rpc);
                    if startup_changed {
                        win_integration::set_start_with_windows(settings.start_with_windows);
                    }
                }
                let _ = mini_webview.evaluate_script(&format!(
                    "window.__setMiniAccent && window.__setMiniAccent({}); window.__setMiniLang && window.__setMiniLang({});",
                    json_escape_str(&settings.accent),
                    json_escape_str(&settings.lang)
                ));
            }
            Event::UserEvent(UserEvent::HotkeysUpdate(cfg)) => {
                #[cfg(windows)]
                {
                    let failed = win_int.apply_hotkeys(&cfg);
                    if !failed.is_empty() {
                        let msg = lang::Lang::from_code(&settings.lang)
                            .strings()
                            .hk_conflict
                            .replace("{list}", &failed.join(", "));
                        let _ = webview.evaluate_script(&format!(
                            "window.__ytmHotkeyError && window.__ytmHotkeyError({});",
                            json_escape_str(&msg)
                        ));
                    }
                }
            }
            Event::UserEvent(UserEvent::MediaCommand(script)) => {
                let _ = webview.evaluate_script(script);
            }
            Event::UserEvent(UserEvent::Seek(ratio)) => {
                let js = format!(
                    "(() => {{ {} if (window.__ytmListen && window.__ytmListen.userIntent) window.__ytmListen.userIntent('seek'); const v = document.querySelector('video'); if (v && isFinite(v.duration) && v.duration > 0) v.currentTime = v.duration * {}; }})();",
                    JS_AD_GUARD, ratio
                );
                let _ = webview.evaluate_script(&js);
            }
            Event::UserEvent(UserEvent::SeekSeconds(secs)) => {
                let _ = webview.evaluate_script(&format!(
                    "(() => {{ {} if (window.__ytmListen && window.__ytmListen.userIntent) window.__ytmListen.userIntent('seek'); const v = document.querySelector('video'); if (v) v.currentTime = {}; }})();",
                    JS_AD_GUARD, secs.max(0.0)
                ));
            }
            Event::WindowEvent {
                window_id,
                event: WindowEvent::Focused(true),
                ..
            } if window_id == main_id && mini_visible => {
                #[cfg(windows)]
                win_integration::hide_window(&mini_window);
                mini_window.set_visible(false);
                mini_visible = false;
            }
            Event::UserEvent(UserEvent::ToggleMiniPlayer) => {
                if mini_visible {
                    #[cfg(windows)]
                    win_integration::hide_window(&mini_window);
                    mini_window.set_visible(false);
                    mini_visible = false;
                    #[cfg(windows)]
                    win_integration::show_and_focus(&window);
                } else if window.is_visible() {
                    #[cfg(windows)]
                    win_integration::hide_to_tray(&window);
                } else {
                    #[cfg(windows)]
                    win_integration::dock_mini(&window, &mini_window);
                    let _ = mini_webview.evaluate_script(&last_mini_script);
                    let _ = mini_webview.evaluate_script(
                        "window.__setMiniMode && window.__setMiniMode('player');",
                    );
                    mini_window.set_visible(true);
                    mini_window.set_focus();
                    mini_visible = true;
                    auto_hide_at = None;
                }
            }
            Event::UserEvent(UserEvent::HideMiniPlayer) => {
                #[cfg(windows)]
                win_integration::hide_window(&mini_window);
                mini_window.set_visible(false);
                mini_visible = false;
                auto_hide_at = None;
            }
            Event::UserEvent(UserEvent::ShowWindow) => {
                #[cfg(windows)]
                win_integration::hide_window(&mini_window);
                mini_window.set_visible(false);
                mini_visible = false;
                #[cfg(windows)]
                win_integration::show_and_focus(&window);
            }
            Event::UserEvent(UserEvent::Notify(body)) => {
                #[cfg(windows)]
                win_int.notify_invite(&body);
            }
            Event::UserEvent(UserEvent::OpenFriends) => {
                let _ = main_proxy_for_timer.send_event(UserEvent::ShowWindow);
                if ui_ready {
                    let _ = webview.evaluate_script("window.__ytmOpenFriends && window.__ytmOpenFriends();");
                } else {
                    pending_open_friends = true;
                }
            }
            Event::UserEvent(UserEvent::JoinInvite(code)) => {
                let _ = main_proxy_for_timer.send_event(UserEvent::ShowWindow);
                if let Some(clean) = parse_room_code(&code) {
                    if ui_ready {
                        let _ = webview.evaluate_script(&format!(
                            "window.__ytmPromptJoinCode && window.__ytmPromptJoinCode({});",
                            json_escape_str(&clean)
                        ));
                    } else {
                        pending_join_code = Some(clean);
                    }
                }
            }
            Event::UserEvent(UserEvent::HideToTray) => {
                #[cfg(windows)]
                {
                    win_integration::hide_to_tray(&window);
                    win_int.show_tray_hint_once();
                }
            }
            Event::UserEvent(UserEvent::OpenSettings) => {
                #[cfg(windows)]
                win_integration::hide_window(&mini_window);
                mini_window.set_visible(false);
                mini_visible = false;
                auto_hide_at = None;
                #[cfg(windows)]
                win_integration::show_and_focus(&window);
                let _ = webview.evaluate_script("window.__ytmOpenSettings && window.__ytmOpenSettings();");
            }
            Event::UserEvent(UserEvent::QuitApp) => {
                let _ = webview.evaluate_script("window.__ytmMarkOffline && window.__ytmMarkOffline();");
                std::thread::sleep(std::time::Duration::from_millis(120));
                #[cfg(windows)]
                {
                    win_integration::save_placement(&window);
                    win_int.cleanup();
                }
                *control_flow = ControlFlow::Exit;
            }
            Event::MainEventsCleared => {
                #[cfg(windows)]
                {
                    let hidden = !window.is_visible() || window.is_minimized();
                    if hidden != was_hidden {
                        was_hidden = hidden;
                        if !hidden {
                            win_integration::ensure_usable_size(&window);
                        }
                        let _ = webview.set_visible(!hidden);
                        let _ = webview.set_memory_usage_level(if hidden {
                            MemoryUsageLevel::Low
                        } else {
                            MemoryUsageLevel::Normal
                        });
                    }
                    let mini_hidden = !mini_window.is_visible();
                    if mini_hidden != was_mini_hidden {
                        was_mini_hidden = mini_hidden;
                        let _ = mini_webview.set_visible(!mini_hidden);
                        let _ = webview.evaluate_script(if mini_hidden {
                            "window.__ytmSetMiniVisible && window.__ytmSetMiniVisible(false);"
                        } else {
                            "window.__ytmSetMiniVisible && window.__ytmSetMiniVisible(true);"
                        });
                    }
                }
            }
            _ => {}
        }
    });
}
