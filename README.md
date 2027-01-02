<div align="center">
  <img src="assets/icon.svg" alt="Wavella logo" width="128" />
  <h1>Wavella</h1>
  <p>A lightweight ~<!--release:size-mb-->1.6<!--/release:size-mb--> MB unofficial YouTube Music app for Windows 10/11 (Rust + WebView2).</p>
  <p>Listen to the same song with friends (guests join free with a code), use a 5-band equalizer, and see your AirPods or headset battery.</p>

  <p>
    <a href="https://github.com/northywonder/wavella/releases/latest/download/Wavella.exe">
      <img src="https://img.shields.io/badge/Download_for_Windows-Wavella.exe-1DB954?style=for-the-badge" alt="Download Wavella for Windows" />
    </a>
  </p>

  <p><sub>v<!--release:version-->4.5.0<!--/release:version--> · ~<!--release:size-mb-->1.6<!--/release:size-mb--> MB (<!--release:size-bytes-->1648128<!--/release:size-bytes--> bytes) · MIT core · Unsigned exe (Windows SmartScreen may warn) · SHA-256: <code><!--release:sha256-->236E3FCAE237A7732D638473F42E207F31A8F9B68E3978FE14CE99004E0B9A33<!--/release:sha256--></code></sub></p>
  <p><sub>Pro has a 30-day free trial, no card. <a href="#download">Verification &amp; SmartScreen details</a>.</sub></p>

  <p>
    <a href="https://github.com/northywonder/wavella/releases/latest">
      <img src="https://img.shields.io/github/v/release/northywonder/wavella?style=flat-square&color=1DB954&label=release" alt="Latest release" />
    </a>
    <img src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4?style=flat-square" alt="Platform Windows 10/11" />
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
  <sub>Unofficial open-source client - not affiliated with, endorsed by, or sponsored by YouTube or Google LLC. See the <a href="#legal-disclaimer">legal disclaimer</a> below.</sub>
</p>

![Wavella main window showing an album page](docs/v300-hero.png)

<p align="center"><a href="https://northywonder.github.io/wavella/wavella-video.mp4"><b>&#9654; Watch the 23-second video</b></a> &middot; <a href="https://northywonder.github.io/wavella/">Website</a> &middot; <a href="https://northywonder.github.io/wavella/listen-together/">Listen Together guide</a> &middot; <a href="https://northywonder.github.io/wavella/airpods-battery-windows/">AirPods battery</a> &middot; <a href="https://northywonder.github.io/wavella/compare/">Compare</a></p>

---

## Highlights

<table>
  <tr>
    <td width="33%" valign="top"><strong>Listen Together</strong><br />Host a room and share a 6-character code. Guests join free - no Pro, trial, or nickname needed.</td>
    <td width="33%" valign="top"><strong>Smooth interface</strong><br />Hardware-accelerated rendering keeps scrolling responsive during playback.</td>
    <td width="33%" valign="top"><strong>Mini-player</strong><br />A compact always-on-top player with seek bar, like button, and track notifications.</td>
  </tr>
  <tr>
    <td valign="top"><strong>Friends &amp; notifications</strong><br />See what friends are playing. A counter badge shows waiting requests and invites.</td>
    <td valign="top"><strong>Bluetooth battery</strong><br />AirPods and headset battery level in the top bar, mini-player, and tray tooltip.</td>
    <td valign="top"><strong>Windows integration</strong><br />Tray, taskbar buttons, media overlay, global hotkeys, audio switcher, and Discord status.</td>
  </tr>
</table>

---

## Listen Together

Listen to the same YouTube Music track with friends in real time. **Guests join free in v3.0.0 or later.**

![Wavella Listen Together host and invited guest view](docs/v300-listen-together.png)

### Join with a code (free for guests)

1. The **host** needs **Wavella Pro** (paid or the 30-day free trial) and starts a room to get a **6-character room code**.
2. A **guest** opens the **Friends** panel, chooses **Join with a code** (*Kodla katıl*), enters a name and the code, and joins - or opens the host's invite link (`https://northywonder.github.io/wavella/join.html#CODE` / `wavella://join/CODE`) and confirms. No Pro, no trial, no nickname, and no friend request needed.
3. Up to **5 guests by code** can join a room, plus up to **5 invited friends** as before.
4. Everyone in the room can change tracks, pause, resume, and seek. Track changes, position, and play/pause stay synchronized. The code stops working when the room ends.
5. **Invite reward (+7 days Pro):** When a new friend joins by code and listens together for at least 2 minutes, the friend gets **+7 days of Pro** (if they have not started the 30-day trial yet, they get 37 days total), and if the host is on a trial, the host gets **+7 days** too (up to **3 friends**; paid licenses are unchanged). Claiming stores a SHA-256 hash of the Windows machine ID to allow one reward per PC.

### Invite friends from your list (Pro or trial)

Friends who have Pro (or an active trial) can still be invited directly from the friends list (up to **5 invitees** per session). They see the pending counter badge on the Friends button - and a Windows notification if the window is in the background - and click **Join**.

---

## Mini-Player & Track Notifications

Click the system tray icon (or press `Ctrl + Alt + Y`) to switch to the compact always-on-top mini-player. When a new track starts while the app is hidden in the tray, a 3-second non-intrusive notification appears in the bottom-right corner without stealing focus.

![Wavella mini-player and 3-second track-change notification](docs/v300-mini.png)

---

## Bluetooth Headset Battery

The device name and battery level appear in the top bar, the mini-player, and the tray tooltip. AirPods and Beats show separate left and right levels, plus the case when it is broadcast. Requires **Wavella Pro**.

![Top bar showing Mert's AirPods with left and right battery at 90%](docs/v300-battery.png)

---

## Settings, Themes & Language

The app speaks **12 languages**: English, Türkçe, Español, Português (Brasil), Français, Deutsch, Русский, العربية, हिन्दी, Bahasa Indonesia, 日本語, and 简体中文. On first start it follows your Windows display language (English if yours is not in the list), and you can change it any time in Settings without restarting. The translations are machine-made; corrections are welcome as an [issue](https://github.com/northywonder/wavella/issues). Choose between **Wave**, **Green**, and **Orange** accent themes, toggle dynamic album-art ambient colors, configure the sleep timer, rebind global hotkeys, manage **Discord Rich Presence**, and activate **Wavella Pro**.

![Wavella settings panel with themes, language, hotkeys, and Pro options](docs/v400-settings.png)

---

## Windows Integration

Control playback and switch audio outputs without leaving your current window.

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/v300-audio-output.png" alt="Audio output menu above the player bar with two devices" /><br /><strong>Audio output switcher</strong><br />Switch the default output when 2+ devices are connected.</td>
    <td width="50%" valign="top"><img src="docs/v300-discord.png" alt="Discord status showing the current track with its cover" /><br /><strong>Discord Rich Presence</strong><br />Show the current track, artwork, and progress on Discord.</td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/v300-taskbar.png" alt="Taskbar preview with previous, pause and next buttons" /><br /><strong>Taskbar controls</strong><br />Hover the taskbar icon for Previous, Play/Pause, and Next.</td>
    <td valign="top"><img src="docs/v300-tray.png" alt="System tray menu" /><br /><strong>System tray menu</strong><br />Quick access to playback, Settings, and Quit.</td>
  </tr>
</table>

---

## Download

No installer, Rust toolchain, or setup is required. Windows 10 and Windows 11 usually include the WebView2 Runtime; if it is missing, the app tells you on startup.

1. Open the **[Latest Release](https://github.com/northywonder/wavella/releases/latest)** page on GitHub.
2. Download **`Wavella.exe`** (`~1.5 MB`).
3. Double-click **`Wavella.exe`** to launch. The app adds a Start menu shortcut, which Windows needs to show its name on the media card.

> **Windows SmartScreen note**: Because the executable is open-source and unsigned, Windows may show a SmartScreen warning on first launch. Click **More info → Run anyway**.

> **v2.0.0 or older**: Download **`Wavella.exe`** manually once from the latest release.

Verify the download in PowerShell before running:

```powershell
Get-FileHash .\Wavella.exe -Algorithm SHA256
# Expected (v<!--release:version-->4.5.0<!--/release:version-->): <!--release:sha256-->236E3FCAE237A7732D638473F42E207F31A8F9B68E3978FE14CE99004E0B9A33<!--/release:sha256-->
```

---

## Free vs Pro

| Feature | Free | Wavella Pro (30-day free trial, or about $2 / 100 TL one-time) |
| :--- | :---: | :---: |
| Portable Windows app, themes, **5-band equalizer & presets** & ambient color | ✅ | ✅ |
| Mini-player & 3-second track-change notification | ✅ | ✅ |
| Global hotkeys, Windows media controls, tray & taskbar buttons | ✅ | ✅ |
| Discord Rich Presence, audio output switcher & offline info banner | ✅ | ✅ |
| Sleep timer, audio compressor, window memory, 12-language UI & update notifications | ✅ | ✅ |
| **Join Listen Together with a room code** *(or invite link)* | ✅ | ✅ |
| **Host Listen Together rooms** *(code for up to 5 guests + up to 5 invited friends)* | - | ✅ |
| **Friends list & friends' activity** (`@nick` & live listening status) | - | ✅ |
| **Bluetooth / AirPods battery indicator** | - | ✅ |
| **One-click in-app updates** *(SHA-256 verified)* | - | ✅ |

### How to Activate Wavella Pro

**Option 1 - Start the 30-day free trial (v2.0.0+):**

1. Open **Wavella → Settings → Wavella Pro** (or open the **Friends** panel in the top bar).
2. Click **Try Pro free for 30 days**. No card, no account, and no email are required.
3. All Pro features unlock for 30 days (one trial per PC). The trial does not renew and never charges; when it ends, Pro features turn off and the free app keeps working. A trial cannot be moved to another PC.

**Option 2 - Buy a one-time license key:**

1. Purchase a one-time license key (about **$2 USD**, charged as **100 TL** on **[Shopier](https://www.shopier.com/54418032)** - 1 account / 1 device). The store page is in Turkish: **Hemen al** means *Buy now*.
2. Open **Wavella → Settings → Wavella Pro** (or click the **Friends** icon in the top bar).
3. Paste your key and click **Activate**. Buying during or after the trial on the same PC keeps your `@nick` and friends list (the nick moves to the paid license). Your `@nick` and friends list are tied to the license and return when you enter it again after a reinstall. A paid license can be moved to a new PC once every 30 days.

> **Important**: Wavella Pro is a one-time fee strictly for optional independent companion features developed by the author (**hosting Listen Together rooms**, **friends list and friends' activity**, **Bluetooth/AirPods battery**, and **in-app updates**) - **not** for YouTube Music content, ad removal, or Google services. See [TERMS.md](TERMS.md) for full license terms.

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

- **Portable binary**: Single `~1.5 MB` Windows executable (`Wavella.exe`) built with Rust, `tao`, and `wry` over WebView2. Tells you on startup if WebView2 Runtime is missing.
- **Appearance & audio**: Dark hybrid theme with **Wave**, **Green**, and **Orange** accents; optional inline animated equalizer; dynamic album-art ambient tint; optional Web Audio `DynamicsCompressorNode` volume leveler.
- **Playback helpers**: Sleep timer (`15–120` minutes or end of track); optional auto-dismiss for the *"Still listening?"* prompt (off by default); remembers window size, position, and maximized state; optional start with Windows (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`).
- **Mini-player & tray**: Docked in the bottom-right corner with draggable seek bar, like button, elapsed/remaining/total time, marquee titles, and rounded corners (`DWMWA_WINDOW_CORNER_PREFERENCE`). Tray click toggles between main window, mini-player, and tray. 3-second track popup uses `SW_SHOWNOACTIVATE` so it never steals focus.
- **Windows shell integration**: Native media controls via `SystemMediaTransportControls` (title, artist, album, cover art, seekable timeline), taskbar thumbnail buttons (`ITaskbarList3`), global hotkeys (`RegisterHotKey`), and audio output switching (`IMMDeviceEnumerator` + `IPolicyConfig`).
- **Bluetooth battery indicator (Pro)**: Supports Apple AirPods / Beats via Windows WinRT BLE Proximity Pairing advertisements (`L` / `R` and charging case levels when broadcast) and standard Bluetooth headsets via Windows `cfgmgr32` device properties (no PowerShell polling). Battery clears when disconnected and is only shown for active Bluetooth audio outputs.
- **Discord Rich Presence**: Optional local named-pipe client (`\\.\pipe\discord-ipc-0`) showing track, artist, album art, and elapsed/remaining time. Ads are skipped so Discord keeps the last real track.
- **Friends & Listen Together**: Hosting Listen Together rooms and the Friends list/activity require Pro (or active trial): `@nick` linked to your license, friend requests with Accept / Decline / Cancel / Remove, retry on connection errors, privacy toggle (*"Share what I'm listening to"*), live timestamp/progress bar, pending request and invite counter badge, Windows background notification that opens Friends on click, and rooms for up to 5 guests by 6-character code (free in v3.0.0+) plus up to 5 invited friends with Pro/trial. Everyone in the room can change tracks, pause, resume, and seek.
- **In-app updates (Pro) & v3.0.0 hardening**: Checks GitHub Releases at startup and once a day (retries every 15 minutes on network failure), verifies the SHA-256 digest from the release metadata before replacing the binary, and restarts automatically. v3.0.0 includes safer in-app updates, fewer background requests, and keeps license data hidden from other programs on the PC while it is being checked.

</details>

---

## Performance

In **v1.7.0**, hardware-accelerated GPU rendering is enabled for WebView2 so scrolling stays smooth on high-refresh-rate displays (measured on a 240 Hz test PC).

- **Memory usage**: Approximately **590 MB** total private memory during active music playback (with GPU memory capped via `--force-gpu-mem-available-mb=96`).
- **Background behavior**: When minimized or hidden to the tray, the app lowers WebView2 memory usage level and throttles background DOM updates without affecting playback, Listen Together sync, or Discord status.
- **Less background traffic (v3.0.0)**: Fewer background requests than earlier versions.

---

## FAQ

**Does Wavella block ads?**
No. It displays the official `https://music.youtube.com` web app and does not block ads, bypass DRM, or alter YouTube Music subscriptions.

**Do I need YouTube Music Premium?**
No. You can use it with either a free or Premium account, and YouTube Music's own rules and limitations apply.

**Do my friends need Pro to join Listen Together?**
No. In **v3.0.0 or later**, guests join free using the host's 6-character room code (**Friends → Join with a code** / *Kodla katıl*). Only the host needs Pro (or the 30-day free trial). Guests do not need Pro, a trial, a nickname, or a friend request. Friends with Pro can still be invited from the friends list.

**Why does Windows SmartScreen show a warning?**
The executable is an open-source, unsigned binary. Windows SmartScreen warns about apps without a paid code-signing certificate. Click **More info → Run anyway** if you trust the release downloaded from this repository.

**Where is my data stored?**
Your Google session and preferences stay locally on your computer (`%LOCALAPPDATA%\ytm-desktop\webview`). If you use Pro features or join a Listen Together room, the relevant data is sent to Supabase. Update checks contact GitHub. See [Privacy](#privacy) and [PRIVACY.md](PRIVACY.md) for details.

**How does the 30-day free trial work?**
In **v2.0.0 or later**, open **Settings → Wavella Pro** or the **Friends** panel and click **Try Pro free for 30 days**. It unlocks all Pro features with no card, account, or email (one trial per PC). It does not renew or charge; when it ends, Pro features turn off and the free app keeps working. A trial cannot be moved to another PC. If you buy a paid license on the same PC during or after the trial, your `@nick` and friends list move to it.

**How do I move my Pro license to a new PC?**
You can move a paid Pro license to a new PC once every **30 days** (a free trial cannot be moved to another PC). Enter your license key in **Settings → Wavella Pro** on the new machine to restore your Pro access, `@nick`, and friends list.

---

## Privacy

- **Local Google session**: When you sign in to `https://music.youtube.com`, your cookies and browser storage stay on your computer in `%LOCALAPPDATA%\ytm-desktop\webview`. Your Google password and email are not read or uploaded by this app.
- **Local preferences**: Theme, language, hotkeys, and window placement are stored locally.
- **Pro license verification (Supabase)**: Activating or verifying a **Wavella Pro** key sends your license key and a local device ID to **Supabase** solely to verify the license and enforce device limits. In v3.0.0+, license data is no longer visible to other programs on the PC while it is being checked.
- **Optional 30-day free trial (Supabase)**: This information is sent only when you start a trial. Starting a trial sends the local device ID and a SHA-256 hash made from Windows' machine ID with an app-specific prefix (the raw machine ID never leaves your PC), used only to allow one trial per PC. It is stored in Supabase with the trial's start and end dates, and the hash is kept after the trial so it cannot be started again. A trial's `@nick`, profile, and friends list are deleted some time after 90 days past the trial end if no license was bought.
- **Optional Friends & Listen Together (Supabase)**: Only when you are a Pro or trial user and create a `@nick`, your `@nick`, online status, and - if sharing is turned on - your currently playing track (title, artist, public artwork URL, play/pause state) are sent to **Supabase** (`eu-central-1`). You can turn off *"Share what I'm listening to"* anytime in the Friends panel. While you are in a **Listen Together** room, its current track, playback position, and member list are also stored there so everyone stays in sync, even if activity sharing is off.
- **Joining Listen Together by code (Supabase)**: When a guest joins with a room code, Supabase stores the entered display name, a hashed random secret, and the guest's last-seen time while in the room. This data is deleted when the room ends or shortly after leaving. When a guest explicitly clicks to claim the **+7 days Pro invite reward (v4.3.0+)**, a SHA-256 hash of the Windows machine ID is stored to enforce one reward per PC (never sent silently; the raw ID never leaves your PC).
- **Database backups**: The database has daily backups kept for up to **14 days**, so deleted data can remain in them for that long.
- **Purchases (Shopier)**: Payments are handled by Shopier. The order number, buyer name, and email may be stored in Supabase to deliver your license key.
- **Update checks (GitHub)**: The app checks GitHub Releases (`api.github.com`) for new versions.
- **Local-only integrations**: Bluetooth battery readings and audio device lists stay on your PC. When enabled, Discord Rich Presence talks only to your local Discord desktop client.
- **No anonymous usage tracking**: There are no telemetry SDKs, crash reporters, or ad trackers in this app.

See [PRIVACY.md](PRIVACY.md) for the full English & Turkish (KVKK) privacy policy.

---

<details>
<summary><strong>Build from Source (For Developers)</strong></summary>

Requirements:
- Windows 10 / 11 (WebView2 Runtime)
- [Rust](https://rustup.rs/) (`cargo`)
- Visual Studio 2022 C++ Build Tools

```powershell
git clone https://github.com/northywonder/wavella.git
cd wavella
cargo build --release
```

Output binary: `target\release\ytm-desktop.exe` (distributed in releases as **`Wavella.exe`**).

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
- Wavella Pro terms: [TERMS.md](TERMS.md)
- Privacy policy (KVKK / GDPR): [PRIVACY.md](PRIVACY.md)

## Legal Disclaimer

This project is an independent, unofficial open-source project and is **not** affiliated with, endorsed by, sponsored by, or connected to **YouTube**, **Google LLC**, **Spotify AB**, **SoundCloud Limited**, or **Microsoft Corporation**. It does **not** host, store, download, or redistribute copyrighted content, nor does it bypass ads, DRM, or subscriptions. It simply displays the official `https://music.youtube.com` web application inside a native Windows WebView2 window. See [DISCLAIMER.md](DISCLAIMER.md) for full details.

---

## Türkçe

**Wavella**, Windows 10/11 için resmi olmayan bir YouTube Music uygulamasıdır: arkadaşlarınızla aynı şarkıyı dinleyin (misafirler kodla ücretsiz katılır) ve AirPods veya kulaklık pilinizi görün.

### Öne çıkan özellikler

- **Ortak Dinle (misafirler için ücretsiz)**: Oda sahibi **Wavella Pro** (ücretli veya 30 günlük ücretsiz deneme) ile 6 karakterli bir oda kodu alır. **v3.0.0 veya sonraki** sürümdeki bir misafir, **Arkadaşlar** panelinden **Kodla katıl** seçeneğine girip bir ad ve kod yazar - veya **v4.1.0+** ile davet bağlantısını (`https://northywonder.github.io/wavella/join.html#KOD` / `wavella://join/KOD`) açıp onaylar; Pro, deneme, `@nick` veya arkadaşlık isteği gerekmez. Kodla en fazla **5 misafir**, ek olarak önceki gibi en fazla **5 davetli arkadaş** katılabilir. Pro sahibi arkadaşlar listeden davet edilmeye devam edilebilir. Odadaki herkes şarkı değiştirebilir, duraklatıp devam ettirebilir ve sarabilir; oda bitince kod geçersiz olur. **v4.3.0+** ile yeni bir misafir oda sahibiyle en az 2 dakika birlikte dinleyip **+7 gün Pro'yu al** düğmesine tıkladığında deneme süresine +7 gün eklenir (deneme başlamamışsa 37 gün olur); deneme kullanan oda sahibi de +7 gün kazanır (en çok 3 arkadaş). Ödülü alırken cihaz kimliğinin SHA-256 özeti saklanır.
- **Akıcı arayüz**: Donanım hızlandırmalı çizim sayesinde yüksek yenileme hızlı ekranlarda kaydırma akıcıdır (v1.7.0'da çalarken yaklaşık 590 MB toplam özel bellek; 240 Hz test PC'sinde ölçüldü).
- **Mini oynatıcı ve bildirim**: Sistem tepsisindeyken tek tıkla (veya `Ctrl + Alt + Y` ile) üstte kalan mini oynatıcı açılır; arka planda şarkı değişince odak çalmayan 3 saniyelik bildirim görünür.
- **Arkadaşlar ve bildirim sayacı**: `@nick` ile arkadaşlarınızın ne dinlediğini görün; bekleyen arkadaşlık istekleri ve Ortak Dinle davetleri tek sayaçla gösterilir, pencere arka plandayken Windows bildirimi gelir.
- **Bluetooth / AirPods pil göstergesi (Pro)**: Bağlı kulaklıkların pil yüzdesi (AirPods/Beats için `L` / `R` ve yayınlanıyorsa kutu pili dahil) üst çubukta, mini oynatıcıda ve tepsi ipucunda gösterilir.
- **Windows entegrasyonu**: Sistem tepsisi, görev çubuğu düğmeleri, Windows medya kartı, küresel kısayollar, ses çıkış değiştirici ve isteğe bağlı Discord Rich Presence.
- **Dil ve tema**: 12 dil var. İlk açılışta Windows'un dilinde açılır (dil listede yoksa İngilizce); **Ayarlar**'dan yeniden başlatmadan dil ve `Wave` / `Yeşil` / `Turuncu` temaları değiştirilebilir.
- **v3.0.0 iyileştirmeleri**: WebView2 eksikse uygulama bunu bildirir. Daha güvenli uygulama içi güncellemeler, daha az arka plan isteği ve lisans doğrulaması sırasında lisans verilerinin bilgisayardaki diğer programlara görünmemesi sağlanmıştır.

### Kurulum

1. GitHub **[Son Sürüm](https://github.com/northywonder/wavella/releases/latest)** sayfasını açın.
2. **`Wavella.exe`** (`~1.5 MB`) dosyasını indirin.
3. Dosyaya çift tıklayarak çalıştırın (kurulum gerekmez). WebView2 eksikse uygulama açılışta uyarır. Uygulama Başlat menüsüne bir kısayol ekler; Windows medya kartında adını gösterebilmek için buna ihtiyaç duyar.

> **SmartScreen uyarısı**: Uygulama açık kaynaklı ve imzasız olduğu için Windows SmartScreen uyarı gösterebilir. **Daha fazla bilgi → Yine de çalıştır** seçeneğini kullanın.

> **v2.0.0 veya daha eski sürüm**: **`Wavella.exe`** dosyasını bir kez elle indirin.

### Wavella Pro

- **30 günlük ücretsiz deneme (v2.0.0+)**: **Ayarlar → Wavella Pro** veya **Arkadaşlar** panelinden **Pro'yu 30 gün ücretsiz dene** düğmesine tıklayarak tüm Pro özelliklerini deneyebilirsiniz. Kart, hesap veya e-posta gerekmez. Bilgisayar başına bir deneme verilir; yenilenmez ve ücret kesilmez. Süre dolunca Pro özellikleri kapanır, ücretsiz uygulama çalışmaya devam eder. Deneme başka bilgisayara taşınamaz. Deneme sırasında veya sonrasında aynı bilgisayarda lisans satın alırsanız `@nick` ve arkadaş listeniz ücretli lisansa taşınır.
- **Tek seferlik lisans**: İsteğe bağlı ve tek seferlik **100 TL** (≈ $2) lisans ([Shopier](https://www.shopier.com/54418032)), yalnızca geliştiricinin ek özelliklerini (**Ortak Dinle odası açma**, **arkadaş listesi ve arkadaş aktivitesi**, **Bluetooth/AirPods pil göstergesi** ve **tek tıkla uygulama içi güncellemeler**) açar. Ücretsiz sürümde 5 bantlı ekolayzır, çevrimdışı bilgi bandı ve yeni sürüm bildirimi (indirme sayfasını açar) dahildir. YouTube Music içeriği, reklam kaldırma veya Google hizmetleri için ücret alınmaz. Ücretli lisans, 30 günde bir yeni bir bilgisayara taşınabilir.
- **Rehber sayfaları**: [Ana site (TR)](https://northywonder.github.io/wavella/tr/) · [Ortak Dinle](https://northywonder.github.io/wavella/tr/ortak-dinle/) · [AirPods Pili](https://northywonder.github.io/wavella/tr/windows-airpods-pil-gostergesi/) · [Karşılaştırma](https://northywonder.github.io/wavella/tr/karsilastirma/)
- **Gizlilik özeti**: Kodla odaya katıldığında girilen ad, özetlenmiş (hash) rastgele bir gizli anahtar ve son görülme zamanı oda süresince saklanır; oda bitince veya ayrıldıktan kısa süre sonra silinir. Veritabanının günlük yedekleri en fazla 14 gün tutulur, bu nedenle silinen veriler yedeklerde bu süre kadar kalabilir. Anonim kullanım takibi yoktur. Deneme başlatıldığında yerel cihaz kimliği ve Windows makine kimliğinden uygulamaya özel bir ön ekle üretilen SHA-256 özeti (ham makine kimliği bilgisayardan çıkmaz) yalnızca bilgisayar başına tek deneme izni için Supabase'e gönderilir ve deneme başlangıç/bitiş tarihiyle saklanır; lisans alınmazsa deneme `@nick`'i, profili ve arkadaş listesi deneme bitiminden 90 gün sonra bir süre içinde silinir.
- **Destek**: Yardım, lisans ve gizlilik talepleri için **support@northywonder.download** adresine yazabilirsiniz. Ayrıntılar için [TERMS.md](TERMS.md) ve [PRIVACY.md](PRIVACY.md) dosyalarına bakın.
