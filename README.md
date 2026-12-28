<div align="center">
  <img src="docs/icon.jpg" alt="YT Wave Music logo" width="96" />
  <h1>YT Wave Music</h1>
  <p>An unofficial YouTube Music desktop client for Windows built with Rust and WebView2.</p>

  <p>
    <a href="https://github.com/northywonder/yt-wave-music/releases/latest">
      <img src="https://img.shields.io/badge/Download_for_Windows-YT--Wave--Music.exe-1DB954?style=for-the-badge" alt="Download YT Wave Music for Windows" />
    </a>
  </p>

  <p>
    <a href="https://github.com/northywonder/yt-wave-music/releases/latest">
      <img src="https://img.shields.io/github/v/release/northywonder/yt-wave-music?style=flat-square&color=1DB954&label=release" alt="Latest release" />
    </a>
    <img src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4?style=flat-square" alt="Platform Windows 10/11" />
    <img src="https://img.shields.io/badge/size-~1.2%20MB-2ea44f?style=flat-square" alt="Executable size about 1.2 MB" />
    <img src="https://img.shields.io/badge/license-MIT-555555?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="#highlights">Features</a> ·
    <a href="#listen-together">Listen Together</a> ·
    <a href="#download">Download</a> ·
    <a href="#free-vs-pro">Free vs Pro</a> ·
    <a href="#faq">FAQ</a> ·
    <a href="#türkçe">Türkçe</a>
  </p>
</div>

<p align="center">
  <sub>Unofficial open-source client — not affiliated with, endorsed by, or sponsored by YouTube or Google LLC. See the <a href="#legal-disclaimer">legal disclaimer</a> below.</sub>
</p>

![YT Wave Music main window showing an album page](docs/v170-hero.png)

---

## Highlights

<table>
  <tr>
    <td width="33%" valign="top"><strong>Listen Together</strong><br />Invite friends to hear the same track in sync while the host controls playback.</td>
    <td width="33%" valign="top"><strong>Smooth interface</strong><br />Hardware-accelerated rendering keeps scrolling responsive during playback.</td>
    <td width="33%" valign="top"><strong>Mini-player</strong><br />A compact always-on-top player with seek bar, like button, and track notifications.</td>
  </tr>
  <tr>
    <td valign="top"><strong>Friends &amp; notifications</strong><br />See what friends are playing. A counter badge shows waiting requests and invites.</td>
    <td valign="top"><strong>Bluetooth battery</strong><br />Headset battery level in the top bar, mini-player, and tray tooltip.</td>
    <td valign="top"><strong>Windows integration</strong><br />Tray, taskbar buttons, media overlay, global hotkeys, audio switcher, and Discord status.</td>
  </tr>
</table>

---

## Listen Together

Listen to the same YouTube Music track with friends in real time. Each side needs an active **YT Wave Pro** license or free trial. Paid users need **v1.7.0 or later**; the 30-day free trial needs **v2.0.0 or later**. An invited friend can start the trial and join without paying.

![YT Wave Music Listen Together host and invited guest view](docs/v170-listen-together.png)

1. **Invite friends**: Open the **Friends** panel and send an invite to friends on your list (up to **5 invitees** per session).
2. **Accept & join**: Invited friends see the pending counter badge on the Friends button — and a Windows notification if the window is in the background — and click **Join**.
3. **Stay in sync**: The host controls playback. Track changes, position, and play/pause stay synchronized for everyone in the room.

---

## Mini-Player & Track Notifications

Click the system tray icon (or press `Ctrl + Alt + Y`) to switch to the compact always-on-top mini-player. When a new track starts while the app is hidden in the tray, a 3-second non-intrusive notification appears in the bottom-right corner without stealing focus.

![YT Wave Music mini-player and 3-second track-change notification](docs/v170-mini.png)

---

## Bluetooth Headset Battery

The device name and battery level appear in the top bar, the mini-player, and the tray tooltip. AirPods and Beats show separate left and right levels, plus the case when it is broadcast. Requires **YT Wave Pro**.

![Top bar showing Mert's AirPods with left and right battery at 90%](docs/v170-battery.png)

---

## Settings, Themes & Language

Switch live between **Turkish (`TR`)** and **English (`EN`)** without restarting. Choose between **Wave**, **Green**, and **Orange** accent themes, toggle dynamic album-art ambient colors, configure the sleep timer, rebind global hotkeys, manage **Discord Rich Presence**, and activate **YT Wave Pro**.

![YT Wave Music settings panel with themes, language, hotkeys, and Pro options](docs/v170-settings.png)

---

## Windows Integration

Control playback and switch audio outputs without leaving your current window.

| Audio Output Switcher | Discord Rich Presence | Taskbar Controls | System Tray Menu |
| :---: | :---: | :---: | :---: |
| <img src="docs/v140-audio-output.png" alt="Audio output device switcher popup" width="220" /> | <img src="docs/v120-discord-rpc.png" alt="Discord Rich Presence showing current track" width="220" /> | <img src="docs/v100-taskbar-controls.png" alt="Windows taskbar thumbnail playback controls" width="200" /> | <img src="docs/v100-tray-menu.png" alt="Windows system tray right-click menu" width="160" /> |
| Switch default output when 2+ devices are connected. | Show current track, artwork, and progress on Discord. | Hover the taskbar icon for Previous, Play/Pause, and Next. | Quick access to playback, Settings, and Quit. |

---

## Download

No installer, Rust toolchain, or setup is required. Windows 10 and Windows 11 include the WebView2 Runtime by default.

1. Open the **[Latest Release](https://github.com/northywonder/yt-wave-music/releases/latest)** page on GitHub.
2. Download **`YT-Wave-Music.exe`** (`~1.2 MB`).
3. Double-click **`YT-Wave-Music.exe`** to launch. The app adds a Start menu shortcut, which Windows needs to show its name on the media card.

> **Windows SmartScreen note**: Because the executable is open-source and unsigned, Windows may show a SmartScreen warning on first launch. Click **More info → Run anyway**.

> **Updating from v1.3.0 or earlier**: Please download **`YT-Wave-Music.exe`** from the latest release and replace your old file manually once. The built-in updater in v1.3.0 and earlier restores the old version instead of installing the new one.

---

## Free vs Pro

| Feature | Free | YT Wave Pro (30-day free trial, or ~$2 one-time) |
| :--- | :---: | :---: |
| Portable Windows app, themes, equalizer & ambient color | ✅ | ✅ |
| Mini-player & 3-second track-change notification | ✅ | ✅ |
| Global hotkeys, Windows media controls, tray & taskbar buttons | ✅ | ✅ |
| Discord Rich Presence & audio output device switcher | ✅ | ✅ |
| Sleep timer, audio compressor, window memory & `TR` / `EN` UI | ✅ | ✅ |
| **Friends Activity (`@nick` & live listening status)** | — | ✅ |
| **Listen Together** *(Pro or active trial on both sides; paid v1.7.0+, trial v2.0.0+)* | — | ✅ |
| **Live Bluetooth headset battery indicator** | — | ✅ |
| **In-app automatic updater** | — | ✅ |

### How to Activate YT Wave Pro

**Option 1 — Start the 30-day free trial (v2.0.0+):**

1. Open **YT Wave Music → Settings → YT Wave Pro** (or open the **Friends** panel in the top bar).
2. Click **Try Pro free for 30 days**. No card, no account, and no email are required.
3. All Pro features unlock for 30 days (one trial per PC). The trial does not renew and never charges; when it ends, Pro features turn off and the free app keeps working. A trial cannot be moved to another PC.

**Option 2 — Buy a one-time license key:**

1. Purchase a one-time license key (about **$2 USD**, charged as **100 TL** on **[Shopier](https://www.shopier.com/northwonder/54418032)** — 1 account / 1 device). The store page is in Turkish: **Hemen al** means *Buy now*.
2. Open **YT Wave Music → Settings → YT Wave Pro** (or click the **Friends** icon in the top bar).
3. Paste your key and click **Activate**. Buying during or after the trial on the same PC keeps your `@nick` and friends list (the nick moves to the paid license). Your `@nick` and friends list are tied to the license and return when you enter it again after a reinstall. A paid license can be moved to a new PC once every 30 days.

> **Important**: YT Wave Pro is a one-time fee strictly for optional independent companion features developed by the author (**Friends**, **Listen Together**, **Bluetooth** battery reader, and in-app updater) — **not** for YouTube Music content, ad removal, or Google services. See [TERMS.md](TERMS.md) for full license terms.

---

## Keyboard Shortcuts

Global hotkeys work even when the app is minimized to the tray or behind full-screen windows. You can rebind them in **Settings** by combining keys with `Ctrl`, `Alt`, `Shift`, or `Win` (function and media keys also work alone).

| Action | Default Shortcut | Scope |
| :--- | :--- | :--- |
| Play / Pause | `Ctrl + Alt + Space` | Global |
| Next Track | `Ctrl + Alt + Right` | Global |
| Previous Track | `Ctrl + Alt + Left` | Global |
| Mute | `Ctrl + Alt + M` | Global |
| Volume Up | `Ctrl + Alt + Up` | Global |
| Volume Down | `Ctrl + Alt + Down` | Global |
| Toggle Mini-Player | `Ctrl + Alt + Y` | Global |
| Open Settings | `Ctrl + ,` | In-app |

<details>
<summary><strong>Full feature list & technical details</strong></summary>

- **Portable binary**: Single `~1.2 MB` Windows executable (`YT-Wave-Music.exe`) built with Rust, `tao`, and `wry` over WebView2.
- **Appearance & audio**: Dark hybrid theme with **Wave**, **Green**, and **Orange** accents; optional inline animated equalizer; dynamic album-art ambient tint; optional Web Audio `DynamicsCompressorNode` volume leveler.
- **Playback helpers**: Sleep timer (`15–120` minutes or end of track); optional auto-dismiss for the *"Still listening?"* prompt (off by default); remembers window size, position, and maximized state; optional start with Windows (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`).
- **Mini-player & tray**: Docked in the bottom-right corner with draggable seek bar, like button, elapsed/remaining/total time, marquee titles, and rounded corners (`DWMWA_WINDOW_CORNER_PREFERENCE`). Tray click toggles between main window, mini-player, and tray. 3-second track popup uses `SW_SHOWNOACTIVATE` so it never steals focus.
- **Windows shell integration**: Native media controls via `SystemMediaTransportControls` (title, artist, album, cover art, seekable timeline), taskbar thumbnail buttons (`ITaskbarList3`), global hotkeys (`RegisterHotKey`), and audio output switching (`IMMDeviceEnumerator` + `IPolicyConfig`).
- **Bluetooth battery indicator (Pro)**: Supports Apple AirPods / Beats via Windows WinRT BLE Proximity Pairing advertisements (`L` / `R` and charging case levels when broadcast) and standard Bluetooth headsets via Windows `cfgmgr32` device properties (no PowerShell polling). Battery clears when disconnected and is only shown for active Bluetooth audio outputs.
- **Discord Rich Presence**: Optional local named-pipe client (`\\.\pipe\discord-ipc-0`) showing track, artist, album art, and elapsed/remaining time. Ads are skipped so Discord keeps the last real track.
- **Friends & Listen Together (Pro)**: `@nick` linked to your license, friend requests with Accept / Decline / Cancel / Remove, retry on connection errors, privacy toggle (*"Share what I'm listening to"*), live timestamp/progress bar, pending request and invite counter badge, Windows background notification that opens Friends on click, and invite-based Listen Together rooms (up to 5 invitees; host controls playback).
- **Auto-updater (Pro)**: Checks GitHub Releases at startup and once a day (retries every 15 minutes on network failure), verifies the SHA-256 digest from the release metadata before replacing the binary, and restarts automatically.

</details>

---

## Performance

In **v1.7.0**, hardware-accelerated GPU rendering is enabled for WebView2 so scrolling stays smooth on high-refresh-rate displays (measured on a 240 Hz test PC).

- **Memory usage**: Approximately **590 MB** total private memory during active music playback (with GPU memory capped via `--force-gpu-mem-available-mb=96`).
- **Background behavior**: When minimized or hidden to the tray, the app lowers WebView2 memory usage level and trims the working set periodically.

---

## FAQ

**Does YT Wave Music block ads?**
No. It displays the official `https://music.youtube.com` web app and does not block ads, bypass DRM, or alter YouTube Music subscriptions.

**Do I need YouTube Music Premium?**
No. You can use it with either a free or Premium account, and YouTube Music's own rules and limitations apply.

**Why does Windows SmartScreen show a warning?**
The executable is an open-source, unsigned binary. Windows SmartScreen warns about apps without a paid code-signing certificate. Click **More info → Run anyway** if you trust the release downloaded from this repository.

**Where is my data stored?**
Your Google session and preferences stay locally on your computer (`%LOCALAPPDATA%\ytm-desktop\webview`). If you use Pro features, license verification and optional Friends/Listen Together data are sent to Supabase. Update checks contact GitHub. See [Privacy](#privacy) and [PRIVACY.md](PRIVACY.md) for details.

**How does the 30-day free trial work?**
In **v2.0.0 or later**, open **Settings → YT Wave Pro** or the **Friends** panel and click **Try Pro free for 30 days**. It unlocks all Pro features with no card, account, or email (one trial per PC). It does not renew or charge; when it ends, Pro features turn off and the free app keeps working. A trial cannot be moved to another PC. If you buy a paid license on the same PC during or after the trial, your `@nick` and friends list move to it.

**How do I move my Pro license to a new PC?**
You can move a paid Pro license to a new PC once every **30 days** (a free trial cannot be moved to another PC). Enter your license key in **Settings → YT Wave Pro** on the new machine to restore your Pro access, `@nick`, and friends list.

---

## Privacy

- **Local Google session**: When you sign in to `https://music.youtube.com`, your cookies and browser storage stay on your computer in `%LOCALAPPDATA%\ytm-desktop\webview`. Your Google password and email are not read or uploaded by this app.
- **Local preferences**: Theme, language, hotkeys, and window placement are stored locally.
- **Pro license verification (Supabase)**: Activating or verifying a **YT Wave Pro** key sends your license key and a local device ID to **Supabase** solely to verify the license and enforce device limits.
- **Optional 30-day free trial (Supabase)**: This information is sent only when you start a trial. Starting a trial sends the local device ID and a SHA-256 hash made from Windows' machine ID with an app-specific prefix (the raw machine ID never leaves your PC), used only to allow one trial per PC. It is stored in Supabase with the trial's start and end dates, and the hash is kept after the trial so it cannot be started again. A trial's `@nick`, profile, and friends list are deleted some time after 90 days past the trial end if no license was bought.
- **Optional Friends & Listen Together (Supabase)**: Only when you are a Pro or trial user and create a `@nick`, your `@nick`, online status, and — if sharing is turned on — your currently playing track (title, artist, public artwork URL, play/pause state) are sent to **Supabase** (`eu-central-1`). You can turn off *"Share what I'm listening to"* anytime in the Friends panel. While you are in a **Listen Together** room, its current track, playback position, and member list are also stored there so everyone stays in sync, even if activity sharing is off.
- **Purchases (Shopier)**: Payments are handled by Shopier. The order number, buyer name, and email may be stored in Supabase to deliver your license key.
- **Update checks (GitHub)**: The app checks GitHub Releases (`api.github.com`) for new versions.
- **Local-only integrations**: Bluetooth battery readings and audio device lists stay on your PC. When enabled, Discord Rich Presence talks only to your local Discord desktop client.
- **No analytics or ad trackers**: There are no telemetry SDKs, crash reporters, or ad trackers in this app.

See [PRIVACY.md](PRIVACY.md) for the full English & Turkish (KVKK) privacy policy.

---

<details>
<summary><strong>Build from Source (For Developers)</strong></summary>

Requirements:
- Windows 10 / 11 (WebView2 Runtime)
- [Rust](https://rustup.rs/) (`cargo`)
- Visual Studio 2022 C++ Build Tools

```powershell
git clone https://github.com/northywonder/yt-wave-music.git
cd yt-wave-music
cargo build --release
```

Output binary: `target\release\ytm-desktop.exe` (distributed in releases as **`YT-Wave-Music.exe`**).

</details>

---

## Support

For help, license questions, or privacy requests, email **support@northywonder.download**.

If you would like to support development, you can send a tip to:

- **Network**: `Tron (TRX) / TRC20`
- **Token**: `USDT` or `TRX`
- **Address**:
  ```text
  TGDoHF1M3GgmZhuGWW9odNDRuXGV88Eb2e
  ```

---

## Author

**NorthyWonder**

## License & Legal

- Open-source core: [MIT License](LICENSE)
- Legal disclaimer & trademarks: [DISCLAIMER.md](DISCLAIMER.md)
- YT Wave Pro terms: [TERMS.md](TERMS.md)
- Privacy policy (KVKK / GDPR): [PRIVACY.md](PRIVACY.md)

## Legal Disclaimer

This project is an independent, unofficial open-source project and is **not** affiliated with, endorsed by, sponsored by, or connected to **YouTube**, **Google LLC**, **Spotify AB**, **SoundCloud Limited**, or **Microsoft Corporation**. It does **not** host, store, download, or redistribute copyrighted content, nor does it bypass ads, DRM, or subscriptions. It simply displays the official `https://music.youtube.com` web application inside a native Windows WebView2 window. See [DISCLAIMER.md](DISCLAIMER.md) for full details.

---

## Türkçe

**YT Wave Music**, Windows 10/11 için Rust ve WebView2 ile geliştirilmiş, resmi olmayan bir YouTube Music masaüstü istemcisidir.

### Öne çıkan özellikler

- **Ortak Dinle (davetli)**: Arkadaşlarınızı davet edip aynı şarkıyı aynı anda dinleyin (en çok 5 davetli). Ev sahibi oynatmayı yönetir; şarkı, konum ve durdur/devam tüm katılımcılarda eşitlenir. İki tarafta da aktif **YT Wave Pro** lisansı veya ücretsiz deneme gerekir. Ücretli kullanıcılar için **v1.7.0 veya sonrası**, 30 günlük ücretsiz deneme için **v2.0.0 veya sonrası** gerekir. Davet edilen arkadaş ödeme yapmadan denemeyi başlatıp katılabilir.
- **Akıcı arayüz**: Donanım hızlandırmalı çizim sayesinde yüksek yenileme hızlı ekranlarda kaydırma akıcıdır (v1.7.0'da çalarken yaklaşık 590 MB toplam özel bellek; 240 Hz test PC'sinde ölçüldü).
- **Mini oynatıcı ve bildirim**: Sistem tepsisindeyken tek tıkla (veya `Ctrl + Alt + Y` ile) üstte kalan mini oynatıcı açılır; arka planda şarkı değişince odak çalmayan 3 saniyelik bildirim görünür.
- **Arkadaşlar ve bildirim sayacı**: `@nick` ile arkadaşlarınızın ne dinlediğini görün; bekleyen arkadaşlık istekleri ve Ortak Dinle davetleri tek sayaçla gösterilir, pencere arka plandayken Windows bildirimi gelir.
- **Bluetooth pil göstergesi (Pro)**: Bağlı kulaklıkların pil yüzdesi (AirPods/Beats için `L` / `R` ve yayınlanıyorsa kutu pili dahil) üst çubukta, mini oynatıcıda ve tepsi ipucunda gösterilir.
- **Windows entegrasyonu**: Sistem tepsisi, görev çubuğu düğmeleri, Windows medya kartı, küresel kısayollar, ses çıkış değiştirici ve isteğe bağlı Discord Rich Presence.
- **Canlı dil ve tema desteği**: Yeniden başlatmadan `TR` / `EN` dil değişimi ve `Wave` / `Yeşil` / `Turuncu` temaları.

### Kurulum

1. GitHub **[Son Sürüm](https://github.com/northywonder/yt-wave-music/releases/latest)** sayfasını açın.
2. **`YT-Wave-Music.exe`** (`~1.2 MB`) dosyasını indirin.
3. Dosyaya çift tıklayarak çalıştırın (kurulum gerekmez). Uygulama Başlat menüsüne bir kısayol ekler; Windows medya kartında adını gösterebilmek için buna ihtiyaç duyar.

> **SmartScreen uyarısı**: Uygulama açık kaynaklı ve imzasız olduğu için Windows SmartScreen uyarı gösterebilir. **Daha fazla bilgi → Yine de çalıştır** seçeneğini kullanın.

> **v1.3.0 veya daha eski sürümden güncelleme**: Eski sürümlerdeki güncelleyici yeni sürüm yerine eski dosyayı geri yüklediği için **`YT-Wave-Music.exe`** dosyasını bir kez elle indirip eskisinin yerine koyun.

### YT Wave Pro

- **30 günlük ücretsiz deneme (v2.0.0+)**: **Ayarlar → YT Wave Pro** veya **Arkadaşlar** panelinden **Pro'yu 30 gün ücretsiz dene** düğmesine tıklayarak tüm Pro özelliklerini deneyebilirsiniz. Kart, hesap veya e-posta gerekmez. Bilgisayar başına bir deneme verilir; yenilenmez ve ücret kesilmez. Süre dolunca Pro özellikleri kapanır, ücretsiz uygulama çalışmaya devam eder. Deneme başka bilgisayara taşınamaz. Deneme sırasında veya sonrasında aynı bilgisayarda lisans satın alırsanız `@nick` ve arkadaş listeniz ücretli lisansa taşınır.
- **Tek seferlik lisans**: İsteğe bağlı ve tek seferlik **100 TL** (yaklaşık $2) lisans ([Shopier](https://www.shopier.com/northwonder/54418032)), yalnızca geliştiricinin ek özelliklerini (**Arkadaşlar**, **Ortak Dinle**, **Bluetooth pil göstergesi** ve **uygulama içi otomatik güncelleyici**) açar. YouTube Music içeriği, reklam kaldırma veya Google hizmetleri için ücret alınmaz. Ücretli lisans, 30 günde bir yeni bir bilgisayara taşınabilir.
- **Gizlilik özeti**: Bu bilgiler yalnızca deneme başlatılırsa gönderilir. Deneme başlatıldığında yerel cihaz kimliği ve Windows makine kimliğinden uygulamaya özel bir ön ekle üretilen SHA-256 özeti (ham makine kimliği bilgisayardan çıkmaz) yalnızca bilgisayar başına tek deneme izni için Supabase'e gönderilir ve deneme başlangıç/bitiş tarihiyle saklanır. Özet, deneme tekrar başlatılmasın diye süre sonunda da tutulur. Lisans alınmazsa deneme `@nick`'i, profili ve arkadaş listesi deneme bitiminden 90 gün sonra bir süre içinde silinir.
- **Destek**: Yardım, lisans ve gizlilik talepleri için **support@northywonder.download** adresine yazabilirsiniz. Ayrıntılar için [TERMS.md](TERMS.md) ve [PRIVACY.md](PRIVACY.md) dosyalarına bakın.
