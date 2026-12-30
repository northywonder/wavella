/* Wavella static site script: EN/TR language toggle + safe join code handler. */
(() => {
  "use strict";

  const LANG_KEY = "wavella_lang";
  // Exact room code alphabet and length from src/listen.js
  const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;

  const I18N = {
    en: {
      skip: "Skip to content",
      nav_listen: "Listen Together",
      nav_features: "Features",
      nav_pro: "Free vs Pro",
      nav_faq: "FAQ",
      nav_download: "Download",

      index_title: "Wavella - Unofficial YouTube Music Desktop App for Windows",
      index_desc: "Listen to the same song with friends using a 6-character code, use a compact mini-player, switch audio outputs, and see Bluetooth headset battery on Windows 10/11.",

      hero_eyebrow: "Unofficial Windows 10/11 desktop app",
      hero_h1_pre: "Music on your desktop, ",
      hero_h1_grad: "shared in real time.",
      hero_lead: "Wavella wraps the official YouTube Music web app in a fast, dark Windows window with Listen Together rooms, a compact mini-player, global hotkeys, and optional Bluetooth battery readouts.",
      hero_dl: "Download Wavella.exe",
      hero_secondary: "See how Listen Together works",
      hero_meta: "Windows 10/11 · Portable ~1.5 MB · Open-source MIT core",
      hero_smart_pre: "Unsigned open-source app - Windows SmartScreen may warn. ",
      hero_smart_link: "Why this happens",
      hero_img_alt: "Wavella main window displaying an album page and playback controls",

      vid_h2: "See it in 23 seconds.",
      vid_play: "Play video",
      vid_src: "wavella-video.mp4",
      vid_cta: "Watch on YouTube",
      vid_url: "https://youtu.be/vRxD-i703j8",
      vid_img: "video-en.jpg",
      vid_img_alt: "Wavella video: listen to the same song with a friend, they join free",

      lt_label: "Listen Together",
      lt_h2: "One room code. Everyone in sync.",
      lt_sub: "Play the same track with friends at the same moment. Everyone in the room can change, pause, and seek; guests join free with a 6-character code - no Pro, no trial, and no nickname needed.",
      lt_step1_b: "Host creates a room",
      lt_step1: " with Wavella Pro (or the 30-day free trial) and shares the 6-character code.",
      lt_step2_b: "Guests join free",
      lt_step2: " on v3.0.0+ via Friends → Join with a code (up to 5 code guests, plus up to 5 invited friends).",
      lt_step3_b: "Track, position, and play/pause",
      lt_step3: " stay synchronized automatically. The code stops working when the room ends.",
      lt_img_alt: "Wavella Listen Together host panel and guest invite notification",

      feat_label: "Built for Windows",
      feat_h2: "Real features, real screenshots.",
      feat_sub: "Everything runs inside a lightweight native WebView2 shell (~1.5 MB executable) with hardware-accelerated rendering.",
      mini_h3: "Mini-player & 3s track notifications",
      mini_p: "Toggle the compact always-on-top mini-player from the tray icon or Ctrl + Alt + Y. When hidden in the tray, new tracks show a 3-second corner popup without stealing focus.",
      mini_img_alt: "Wavella mini-player and 3-second track-change notification",
      set_h3: "Themes, 12 languages & global hotkeys",
      set_p: "Pick Wave, Green, or Orange accents, turn on ambient album-art tint, rebind system-wide shortcuts, set a sleep timer, or enable Discord Rich Presence.",
      set_img_alt: "Wavella settings panel showing language, themes, hotkeys, and Pro activation",
      bat_p: "AirPods, Beats (L/R and case when broadcast), and standard Bluetooth headset battery levels in the top bar, mini-player, and tray tooltip.",
      bat_img_alt: "Top bar showing AirPods left and right battery percentages",

      win_audio_h3: "Audio output switcher",
      win_audio_p: "Switch default playback device right from the player bar when 2+ outputs are connected.",
      win_audio_alt: "Audio output switcher popup above the player bar",
      win_discord_h3: "Discord Rich Presence",
      win_discord_p: "Optional local IPC status showing the current track, cover art, and progress on Discord.",
      win_discord_alt: "Discord Rich Presence card displaying the playing track",
      win_task_h3: "Taskbar controls",
      win_task_p: "Hover the taskbar icon for Previous, Play/Pause, and Next controls.",
      win_task_alt: "Windows taskbar preview with playback buttons",
      win_tray_h3: "System tray menu",
      win_tray_p: "Quick access to playback controls, Settings, and Quit from the tray.",
      win_tray_alt: "Wavella system tray context menu",

      pro_label: "Free vs Pro",
      pro_h2: "Use it free. Upgrade only if you host.",
      pro_sub: "Core desktop features and joining Listen Together rooms by code are free. Pro unlocks optional companion features developed independently.",
      free_title: "Free",
      free_badge: "Always free",
      free_price: "0 TL",
      free_note: "No account required for Wavella. Works with free or Premium YouTube Music accounts.",
      free_f1: "Portable Windows 10/11 app, themes, equalizer & ambient color",
      free_f2: "Mini-player & 3-second track-change notification",
      free_f3: "Global hotkeys, Windows media controls, tray & taskbar buttons",
      free_f4: "Discord Rich Presence & audio output switcher",
      free_f5: "Sleep timer, audio compressor, window memory & 12 languages",
      free_f6_b: "Join Listen Together",
      free_f6: " with a 6-character room code (v3.0.0+)",
      free_cta: "Download free",

      pro_title: "Wavella Pro",
      pro_badge: "One-time",
      pro_price: "100 TL (≈ $2)",
      pro_note: "One-time payment via Shopier (1 device, movable every 30 days) · 30-day free trial with no card.",
      pro_f1: "Everything in Free",
      pro_f2_b: "Host Listen Together rooms",
      pro_f2: " (code for up to 5 guests + up to 5 invited friends)",
      pro_f3_b: "Friends list & live activity",
      pro_f3: " (@nick & what friends are listening to)",
      pro_f4_b: "Bluetooth / AirPods battery",
      pro_f4: " indicator in top bar, mini-player & tray tooltip",
      pro_f5_b: "In-app updates",
      pro_f5: " with SHA-256 verification from GitHub Releases",
      pro_cta: "Get Pro on Shopier",
      pro_footnote: "Pro is a one-time fee strictly for optional companion features - not for YouTube Music content, ad removal, or Google services. The 30-day trial starts inside Settings → Wavella Pro or the Friends panel (one trial per PC, no card, never auto-charges).",

      faq_label: "FAQ",
      faq_h2: "Common questions",
      faq_q1: "Is Wavella an official Google or YouTube app?",
      faq_a1: "No. Wavella is an independent, unofficial open-source Windows client. It is not affiliated with, endorsed by, or sponsored by Google LLC or YouTube. It simply displays the official music.youtube.com web app inside a native WebView2 window.",
      faq_q2: "Does Wavella block ads?",
      faq_a2: "No. Wavella does not block ads, bypass DRM, or alter YouTube Music subscriptions. YouTube Music's own rules and limitations apply whether you sign in with a free or Premium account.",
      faq_q3: "Why does Windows SmartScreen show a warning?",
      faq_a3: "Because Wavella.exe is an open-source, unsigned binary without a paid code-signing certificate. Windows SmartScreen warns about unsigned executables on first launch. If you downloaded it from the official GitHub Releases page, click More info → Run anyway.",
      faq_q4: "How is my privacy handled?",
      faq_a4: "Your Google session stays locally in %LOCALAPPDATA%\\ytm-desktop\\webview; Wavella never reads or uploads your password or email. There are no telemetry SDKs, crash reporters, or ad trackers. Bluetooth battery and audio device lists stay local, and Discord Rich Presence only talks to your local Discord app. Optional Pro, trial, Friends, and Listen Together data are sent to Supabase (eu-central-1); update checks contact GitHub. Daily database backups are kept up to 14 days.",
      faq_q5: "Do friends need Pro to join a Listen Together room?",
      faq_a5: "No. Only the host needs Wavella Pro (or the 30-day free trial). Guests on v3.0.0+ join free using the 6-character room code.",

      cta_h2: "Ready for a calmer desktop music app?",
      cta_p: "Download the portable executable, double-click to launch, and keep your music one shortcut away.",

      join_title: "Join Listen Together - Wavella",
      join_desc: "Open a Wavella Listen Together room code on Windows.",
      join_h1_valid: "Join Listen Together",
      join_lead_valid: "Your friend invited you to listen in sync on Wavella for Windows. Opening the app only happens when you click the button below.",
      join_code_label: "Room code",
      join_open_btn: "Open in Wavella",
      join_copy_btn: "Copy code",
      join_copied: "Room code copied.",
      join_copy_fail: "Could not copy automatically. Select the code and press Ctrl+C.",
      join_nonwin: "Wavella is currently available for Windows 10/11 only. You can copy this code and enter it on a Windows PC.",
      join_ver_b: "Requires Wavella v4.1.0 or later",
      join_ver_p: " for the \"Open in Wavella\" button. On older versions (v3.0.0–4.0.x), open Wavella → Friends → Join with a code, enter a display name, and paste the code above.",

      join_h1_missing: "No room code found",
      join_lead_missing: "This invite link does not include a room code after the # sign. Ask your friend to send the full link again, or copy the 6-character code into Wavella manually.",

      join_h1_invalid: "Invalid room code",
      join_lead_invalid: "The code in this link is not in a valid format. Wavella room codes have 6 characters using letters A–Z and digits 2–9 (excluding 0, 1, I, L, and O).",

      join_err_hint: "Check the link you received or ask the host for a fresh code from their Listen Together panel.",

      join_install_h2: "Don't have Wavella? Download it free",
      join_s1_b: "Download Wavella.exe",
      join_s1: " from GitHub Releases (~1.5 MB, Windows 10/11, no installer needed).",
      join_s2_b: "Launch the app",
      join_s2: " (if SmartScreen appears, click More info → Run anyway).",
      join_s3_b: "Join the room",
      join_s3: " - click \"Open in Wavella\" above (v4.1.0+) or open Friends → Join with a code and enter the 6-character code.",
      join_home_btn: "Learn more about Wavella",

      footer_disclaimer: "Unofficial open-source project. Not affiliated with, endorsed by, or sponsored by Google LLC or YouTube.",
      footer_home: "Home",
      footer_github: "GitHub",
      footer_privacy: "Privacy",
      footer_terms: "Terms",
      footer_support: "Support",
    },

    tr: {
      skip: "İçeriğe atla",
      nav_listen: "Ortak Dinle",
      nav_features: "Özellikler",
      nav_pro: "Ücretsiz / Pro",
      nav_faq: "SSS",
      nav_download: "İndir",

      index_title: "Wavella - Windows için Resmi Olmayan YouTube Music Uygulaması",
      index_desc: "6 karakterli oda koduyla arkadaşlarınızla aynı şarkıyı dinleyin, mini oynatıcı kullanın, ses çıkışını değiştirin ve Bluetooth kulaklık pilini görün.",

      hero_eyebrow: "Windows 10/11 için bağımsız masaüstü uygulaması",
      hero_h1_pre: "Müzik masaüstünde, ",
      hero_h1_grad: "aynı anda herkesle.",
      hero_lead: "Wavella, resmi YouTube Music web uygulamasını koyu temalı hızlı bir Windows penceresinde sunar: Ortak Dinle odaları, mini oynatıcı, küresel kısayollar ve isteğe bağlı Bluetooth pil göstergesi.",
      hero_dl: "Wavella.exe indir",
      hero_secondary: "Ortak Dinle nasıl çalışır?",
      hero_meta: "Windows 10/11 · Taşınabilir ~1,5 MB · Açık kaynak MIT çekirdek",
      hero_smart_pre: "İmzasız açık kaynak uygulama - SmartScreen uyarı verebilir. ",
      hero_smart_link: "Neden çıkar?",
      hero_img_alt: "Wavella ana penceresinde albüm sayfası ve oynatma denetimleri",

      vid_h2: "23 saniyede Wavella.",
      vid_play: "Videoyu oynat",
      vid_src: "wavella-video-tr.mp4",
      vid_cta: "YouTube'da izle",
      vid_url: "https://youtu.be/saIwzrjXey8",
      vid_img: "video-tr.jpg",
      vid_img_alt: "Wavella videosu: arkadaşınla aynı şarkıyı dinle, o ücretsiz katılır",

      lt_label: "Ortak Dinle",
      lt_h2: "Tek oda kodu. Herkes senkron.",
      lt_sub: "Arkadaşlarınızla aynı şarkıyı aynı saniyede dinleyin. Odadaki herkes şarkı değiştirebilir, duraklatıp sarabilir; misafirler 6 karakterli kodla ücretsiz katılır - Pro, deneme veya kullanıcı adı gerekmez.",
      lt_step1_b: "Oda sahibi oda açar",
      lt_step1: " (Wavella Pro veya 30 günlük ücretsiz deneme ile) ve 6 karakterli kodu paylaşır.",
      lt_step2_b: "Misafirler ücretsiz katılır",
      lt_step2: " - v3.0.0+ sürümünde Arkadaşlar → Kodla katıl (kodla en fazla 5 misafir + 5 davetli arkadaş).",
      lt_step3_b: "Şarkı, konum ve oynat/duraklat",
      lt_step3: " otomatik senkron kalır. Oda kapandığında kod geçersiz olur.",
      lt_img_alt: "Wavella Ortak Dinle oda sahibi paneli ve misafir davet bildirimi",

      feat_label: "Windows için tasarlandı",
      feat_h2: "Gerçek özellikler, gerçek ekran görüntüleri.",
      feat_sub: "Donanım hızlandırmalı WebView2 penceresinde ~1,5 MB boyutunda, kurulumsuz çalışır.",
      mini_h3: "Mini oynatıcı ve 3 sn şarkı bildirimi",
      mini_p: "Tepsi simgesiyle veya Ctrl + Alt + Y ile üstte kalan mini oynatıcıya geçin. Arka plandayken şarkı değiştiğinde odak çalmayan 3 saniyelik bildirim görünür.",
      mini_img_alt: "Wavella mini oynatıcısı ve 3 saniyelik şarkı bildirimi",
      set_h3: "Temalar, 12 dil ve küresel kısayollar",
      set_p: "Wave, Yeşil veya Turuncu vurgularını seçin, kapak rengi ambiyansını açın, kısayolları değiştirin, uyku zamanlayıcısı veya Discord Rich Presence ayarlayın.",
      set_img_alt: "Dil, tema, kısayollar ve Pro etkinleştirme seçenekleriyle Wavella ayarları",
      bat_p: "AirPods, Beats (yayınlanıyorsa sol/sağ ve kutu) ile standart Bluetooth kulaklık pil düzeyleri üst çubukta, mini oynatıcıda ve tepsi ipucunda görünür.",
      bat_img_alt: "Üst çubukta AirPods sol ve sağ pil yüzdesi",

      win_audio_h3: "Ses çıkış değiştirici",
      win_audio_p: "2 veya daha fazla çıkış bağlıyken varsayılan cihazı doğrudan oynatma çubuğundan değiştirin.",
      win_audio_alt: "Oynatma çubuğu üzerinde açılan ses çıkış menüsü",
      win_discord_h3: "Discord Rich Presence",
      win_discord_p: "İsteğe bağlı yerel IPC bağlantısıyla çalan şarkıyı, kapağı ve süreyi Discord'da gösterir.",
      win_discord_alt: "Çalan şarkıyı gösteren Discord Rich Presence kartı",
      win_task_h3: "Görev çubuğu düğmeleri",
      win_task_p: "Görev çubuğu simgesinin üzerine gelerek Önceki, Oynat/Duraklat ve Sonraki düğmelerini kullanın.",
      win_task_alt: "Oynatma düğmeli Windows görev çubuğu önizlemesi",
      win_tray_h3: "Sistem tepsisi menüsü",
      win_tray_p: "Tepsiden oynatma denetimlerine, Ayarlar'a ve Çıkış'a hızlı erişim.",
      win_tray_alt: "Wavella sistem tepsisi menüsü",

      pro_label: "Ücretsiz ve Pro",
      pro_h2: "Ücretsiz kullan. Sadece oda açacaksan yükselt.",
      pro_sub: "Temel masaüstü özellikleri ve oda koduyla Ortak Dinle'ye katılmak ücretsizdir. Pro, bağımsız olarak geliştirilen ek özellikleri açar.",
      free_title: "Ücretsiz",
      free_badge: "Her zaman ücretsiz",
      free_price: "0 TL",
      free_note: "Wavella için hesap gerekmez. Ücretsiz veya Premium YouTube Music hesaplarıyla çalışır.",
      free_f1: "Taşınabilir Windows 10/11 uygulaması, temalar, ekolayzer ve ambiyans rengi",
      free_f2: "Mini oynatıcı ve 3 saniyelik şarkı bildirimi",
      free_f3: "Küresel kısayollar, Windows medya kartı, tepsi ve görev çubuğu düğmeleri",
      free_f4: "Discord Rich Presence ve ses çıkış değiştirici",
      free_f5: "Uyku zamanlayıcısı, ses sıkıştırıcı, pencere hafızası ve 12 dil",
      free_f6_b: "Ortak Dinle'ye katılma",
      free_f6: " - 6 karakterli oda koduyla (v3.0.0+)",
      free_cta: "Ücretsiz indir",

      pro_title: "Wavella Pro",
      pro_badge: "Tek seferlik",
      pro_price: "100 TL (≈ $2)",
      pro_note: "Shopier üzerinden tek seferlik ödeme (1 cihaz, 30 günde bir taşınabilir) · Kartsız 30 gün ücretsiz deneme.",
      pro_f1: "Ücretsiz plandaki her şey",
      pro_f2_b: "Ortak Dinle odası açma",
      pro_f2: " (kodla 5 misafir + 5 davetli arkadaş)",
      pro_f3_b: "Arkadaş listesi ve anlık aktivite",
      pro_f3: " (@nick ve arkadaşların dinlediği şarkılar)",
      pro_f4_b: "Bluetooth / AirPods pil göstergesi",
      pro_f4: " (üst çubuk, mini oynatıcı ve tepsi ipucu)",
      pro_f5_b: "Uygulama içi güncellemeler",
      pro_f5: " (GitHub Releases üzerinden SHA-256 doğrulamalı)",
      pro_cta: "Shopier'den Pro al",
      pro_footnote: "Pro, yalnızca geliştiricinin ek özellikleri için tek seferlik ücrettir - YouTube Music içeriği, reklam kaldırma veya Google hizmetleri için değildir. 30 günlük deneme Ayarlar → Wavella Pro veya Arkadaşlar panelinden başlatılır (bilgisayar başına 1 deneme, kart gerekmez, otomatik ücret kesmez).",

      faq_label: "SSS",
      faq_h2: "Sık sorulan sorular",
      faq_q1: "Wavella resmi bir Google veya YouTube uygulaması mı?",
      faq_a1: "Hayır. Wavella bağımsız, resmi olmayan ve açık kaynaklı bir Windows istemcisidir. Google LLC veya YouTube ile bağlantılı değildir. Resmi music.youtube.com web uygulamasını yerel bir WebView2 penceresinde görüntüler.",
      faq_q2: "Wavella reklam engelliyor mu?",
      faq_a2: "Hayır. Wavella reklam engellemez, DRM aşmaz ve YouTube Music abonelik kurallarını değiştirmez. Ücretsiz veya Premium hesabınızla giriş yaptığınızda YouTube Music'in kendi kuralları geçerlidir.",
      faq_q3: "Windows SmartScreen uyarısı neden çıkar?",
      faq_a3: "Wavella.exe açık kaynaklı ve ücretli kod imzalama sertifikası olmayan imzasız bir dosyadır. Windows SmartScreen imzasız uygulamalarda ilk çalıştırmada uyarı gösterir. Dosyayı resmi GitHub Releases sayfasından indirdiyseniz Daha fazla bilgi → Yine de çalıştır seçeneğini kullanabilirsiniz.",
      faq_q4: "Gizliliğim nasıl korunuyor?",
      faq_a4: "Google oturumunuz bilgisayarınızda (%LOCALAPPDATA%\\ytm-desktop\\webview) kalır; şifreniz veya e-postanız okunmaz ya da yüklenmez. Telemetri SDK'sı, çökme raporlayıcı veya reklam izleyicisi yoktur. Bluetooth pil ve ses cihazı verileri cihazda kalır; Discord bağlantısı yalnızca yerel Discord uygulamasıyla konuşur. İsteğe bağlı Pro, deneme, Arkadaşlar ve Ortak Dinle verileri Supabase'e (eu-central-1) gider; güncelleme denetimi GitHub'a bağlanır. Günlük veritabanı yedekleri en fazla 14 gün tutulur.",
      faq_q5: "Ortak Dinle'ye katılmak için arkadaşlarımın Pro alması gerekir mi?",
      faq_a5: "Hayır. Yalnızca oda sahibinin Wavella Pro'ya (veya 30 günlük ücretsiz denemeye) ihtiyacı vardır. v3.0.0+ sürümündeki misafirler 6 karakterli oda koduyla ücretsiz katılır.",

      cta_h2: "Daha sade bir masaüstü müzik deneyimi hazır.",
      cta_p: "Taşınabilir dosyayı indirip çift tıklayın; müziğiniz tek kısayol uzağınızda olsun.",

      join_title: "Ortak Dinle'ye Katıl - Wavella",
      join_desc: "Windows için Wavella Ortak Dinle oda kodunu açın.",
      join_h1_valid: "Ortak Dinle'ye Katıl",
      join_lead_valid: "Arkadaşınız sizi Wavella'da aynı anda müzik dinlemeye davet etti. Uygulama yalnızca aşağıdaki düğmeye tıkladığınızda açılır.",
      join_code_label: "Oda kodu",
      join_open_btn: "Wavella'da aç",
      join_copy_btn: "Kodu kopyala",
      join_copied: "Oda kodu kopyalandı.",
      join_copy_fail: "Otomatik kopyalanamadı. Kodu seçip Ctrl+C yapabilirsiniz.",
      join_nonwin: "Wavella şimdilik yalnızca Windows 10/11 içindir. Bu kodu kopyalayıp bir Windows bilgisayarda girebilirsiniz.",
      join_ver_b: "Wavella 4.1.0 veya sonrası gerekir",
      join_ver_p: " (\"Wavella'da aç\" düğmesi için). Eski sürümlerde (v3.0.0–4.0.x) Wavella → Arkadaşlar → Kodla katıl bölümünü açıp adınızı ve yukarıdaki kodu elle girin.",

      join_h1_missing: "Oda kodu bulunamadı",
      join_lead_missing: "Bu davet bağlantısında # işaretinden sonra bir oda kodu yer almıyor. Arkadaşınızdan bağlantıyı tekrar göndermesini isteyin veya 6 karakterli kodu Wavella'ya elle girin.",

      join_h1_invalid: "Geçersiz oda kodu",
      join_lead_invalid: "Bu bağlantıdaki kod geçerli bir biçimde değil. Wavella oda kodları A–Z harfleri ve 2–9 rakamlarından (0, 1, I, L ve O hariç) oluşan 6 karakterdir.",

      join_err_hint: "Aldığınız bağlantıyı kontrol edin veya oda sahibinden Ortak Dinle panelinden yeni bir kod isteyin.",

      join_install_h2: "Wavella yok mu? Ücretsiz indir",
      join_s1_b: "Wavella.exe indir",
      join_s1: " (GitHub Releases, ~1,5 MB, Windows 10/11, kurulum gerekmez).",
      join_s2_b: "Uygulamayı aç",
      join_s2: " (SmartScreen çıkarsa Daha fazla bilgi → Yine de çalıştır).",
      join_s3_b: "Odaya katıl",
      join_s3: " - yukarıdaki \"Wavella'da aç\" düğmesine tıklayın (4.1.0+) veya Arkadaşlar → Kodla katıl bölümüne 6 karakterli kodu yazın.",
      join_home_btn: "Wavella hakkında bilgi",

      footer_disclaimer: "Resmi olmayan açık kaynak proje. Google/YouTube ile bağlantılı değildir.",
      footer_home: "Ana sayfa",
      footer_github: "GitHub",
      footer_privacy: "Gizlilik",
      footer_terms: "Koşullar",
      footer_support: "Destek",
    },
  };

  function detectLang() {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (saved === "tr" || saved === "en") return saved;
    } catch (_) {}
    const list = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language || ""];
    for (let i = 0; i < list.length; i++) {
      const tag = String(list[i] || "").toLowerCase();
      if (tag.startsWith("tr")) return "tr";
      if (tag.startsWith("en")) return "en";
    }
    return "en";
  }

  let currentLang = detectLang();
  let joinState = "missing"; // "valid" | "missing" | "invalid"
  let validCode = "";

  function t(key) {
    const dict = I18N[currentLang] || I18N.en;
    return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : "";
  }

  function applyStaticI18n() {
    document.documentElement.lang = currentLang;
    const isJoin = Boolean(document.getElementById("join-card"));

    document.title = t(isJoin ? "join_title" : "index_title");
    const descMeta = document.querySelector('meta[name="description"]');
    if (descMeta) descMeta.setAttribute("content", t(isJoin ? "join_desc" : "index_desc"));

    const textNodes = document.querySelectorAll("[data-i18n]");
    for (let i = 0; i < textNodes.length; i++) {
      const el = textNodes[i];
      const val = t(el.getAttribute("data-i18n"));
      if (val !== "") el.textContent = val;
    }

    const altNodes = document.querySelectorAll("[data-i18n-alt]");
    for (let i = 0; i < altNodes.length; i++) {
      const el = altNodes[i];
      const val = t(el.getAttribute("data-i18n-alt"));
      if (val !== "") el.setAttribute("alt", val);
    }

    // Only these attributes, with values from the fixed dictionary above.
    // Unchanged values are skipped: setting src again would restart the video.
    ["href", "src", "poster", "aria-label"].forEach((attr) => {
      const nodes = document.querySelectorAll("[data-i18n-" + attr + "]");
      for (let i = 0; i < nodes.length; i++) {
        const val = t(nodes[i].getAttribute("data-i18n-" + attr));
        if (val !== "" && nodes[i].getAttribute(attr) !== val) nodes[i].setAttribute(attr, val);
      }
    });

    const langBtns = document.querySelectorAll(".lang-btn[data-lang]");
    for (let i = 0; i < langBtns.length; i++) {
      const btn = langBtns[i];
      btn.setAttribute("aria-pressed", btn.getAttribute("data-lang") === currentLang ? "true" : "false");
    }

    if (isJoin) renderJoinState();
  }

  function setLang(lang) {
    if (lang !== "tr" && lang !== "en") return;
    currentLang = lang;
    try { localStorage.setItem(LANG_KEY, lang); } catch (_) {}
    applyStaticI18n();
  }

  // --- Join page logic -------------------------------------------------------

  function parseRoomHash() {
    const rawHash = location.hash && location.hash.length > 1 ? location.hash.slice(1) : "";
    if (!rawHash.trim()) return { state: "missing", code: "" };
    let decoded = "";
    try {
      decoded = decodeURIComponent(rawHash);
    } catch (_) {
      return { state: "invalid", code: "" };
    }
    const cleaned = decoded.replace(/[\s-]+/g, "").toUpperCase();
    if (!cleaned) return { state: "missing", code: "" };
    if (!CODE_RE.test(cleaned)) return { state: "invalid", code: "" };
    return { state: "valid", code: cleaned };
  }

  function isNonWindowsDevice() {
    let platform = "";
    if (navigator.userAgentData && typeof navigator.userAgentData.platform === "string") {
      platform = navigator.userAgentData.platform;
    } else if (typeof navigator.platform === "string" && navigator.platform) {
      platform = navigator.platform;
    } else if (typeof navigator.userAgent === "string") {
      platform = navigator.userAgent;
    }
    if (!platform) return false;
    return !/win/i.test(platform);
  }

  function renderJoinState() {
    const heading = document.getElementById("join-heading");
    const lead = document.getElementById("join-lead");
    const codeBox = document.getElementById("code-box");
    const codeEl = document.getElementById("room-code");
    const actions = document.getElementById("join-actions");
    const openBtn = document.getElementById("open-app-btn");
    const copyBtn = document.getElementById("copy-code-btn");
    const errBox = document.getElementById("join-error-box");
    const verNote = document.getElementById("version-note");
    const nonWin = document.getElementById("non-win-note");
    const copyStatus = document.getElementById("copy-status");

    if (!heading || !lead || !codeEl || !openBtn || !copyBtn) return;

    if (nonWin) {
      nonWin.hidden = !isNonWindowsDevice();
    }

    if (joinState === "valid") {
      heading.textContent = t("join_h1_valid");
      lead.textContent = t("join_lead_valid");
      codeEl.textContent = validCode;
      codeBox.hidden = false;
      actions.hidden = false;
      openBtn.setAttribute("href", "wavella://join/" + validCode);
      openBtn.hidden = false;
      copyBtn.disabled = false;
      errBox.hidden = true;
      verNote.hidden = false;
    } else {
      const isMissing = joinState === "missing";
      heading.textContent = t(isMissing ? "join_h1_missing" : "join_h1_invalid");
      lead.textContent = t(isMissing ? "join_lead_missing" : "join_lead_invalid");
      codeEl.textContent = "";
      codeBox.hidden = true;
      actions.hidden = true;
      openBtn.removeAttribute("href");
      openBtn.hidden = true;
      copyBtn.disabled = true;
      errBox.textContent = t("join_err_hint");
      errBox.hidden = false;
      verNote.hidden = true;
      if (copyStatus) copyStatus.textContent = "";
    }
  }

  function updateFromHash() {
    const parsed = parseRoomHash();
    joinState = parsed.state;
    validCode = parsed.code;
    renderJoinState();
  }

  function copyRoomCode() {
    if (joinState !== "valid" || !validCode) return;
    const status = document.getElementById("copy-status");

    const done = (ok) => {
      if (!status) return;
      status.textContent = t(ok ? "join_copied" : "join_copy_fail");
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(validCode).then(
        () => done(true),
        () => fallbackCopy(done)
      );
    } else {
      fallbackCopy(done);
    }
  }

  function fallbackCopy(done) {
    try {
      const ta = document.createElement("textarea");
      ta.value = validCode;
      ta.setAttribute("readonly", "");
      ta.className = "sr-only";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      done(Boolean(ok));
    } catch (_) {
      done(false);
    }
  }

  function init() {
    const langBtns = document.querySelectorAll(".lang-btn[data-lang]");
    for (let i = 0; i < langBtns.length; i++) {
      langBtns[i].addEventListener("click", (e) => {
        setLang(e.currentTarget.getAttribute("data-lang"));
      });
    }

    if (document.getElementById("join-card")) {
      const parsed = parseRoomHash();
      joinState = parsed.state;
      validCode = parsed.code;
      const copyBtn = document.getElementById("copy-code-btn");
      if (copyBtn) copyBtn.addEventListener("click", copyRoomCode);
      window.addEventListener("hashchange", updateFromHash);
      applyStaticI18n();
    }

    const copyHashBtns = document.querySelectorAll("[data-copy-target]");
    for (let i = 0; i < copyHashBtns.length; i++) {
      copyHashBtns[i].addEventListener("click", (e) => {
        const btn = e.currentTarget;
        const targetId = btn.getAttribute("data-copy-target") || "";
        const targetEl = targetId ? document.getElementById(targetId) : null;
        const val = targetEl ? targetEl.textContent.trim() : "";
        const okLabel = btn.getAttribute("data-copied-label") || "Copied";
        const origLabel = btn.getAttribute("data-orig-label") || btn.textContent;
        btn.setAttribute("data-orig-label", origLabel);
        const finish = (ok) => {
          btn.textContent = ok ? okLabel : "Ctrl+C";
          window.setTimeout(() => { btn.textContent = origLabel; }, 1800);
        };
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          navigator.clipboard.writeText(val).then(() => finish(true), () => finish(false));
        } else {
          try {
            const ta = document.createElement("textarea");
            ta.value = val;
            ta.setAttribute("readonly", "");
            ta.className = "sr-only";
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand("copy");
            document.body.removeChild(ta);
            finish(Boolean(ok));
          } catch (_) {
            finish(false);
          }
        }
      });
    }

    const video = document.getElementById("intro-video");
    const playBtn = document.getElementById("video-play");
    if (video && playBtn) {
      // Cover = poster + one button. Without JS the native controls stay visible.
      const showCover = (on) => {
        playBtn.hidden = !on;
        video.controls = !on;
      };
      const start = () => {
        const started = video.play();
        if (started) started.catch(() => {});
        video.focus();
      };
      showCover(true);
      playBtn.addEventListener("click", start);
      video.addEventListener("click", () => { if (!video.controls) start(); });
      video.addEventListener("play", () => showCover(false));
      // The language switch swaps the file, so show the cover again.
      video.addEventListener("emptied", () => showCover(true));
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
