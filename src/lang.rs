use std::sync::atomic::{AtomicU8, Ordering};

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lang {
    En = 0,
    Tr = 1,
    Es = 2,
    Pt = 3,
    Fr = 4,
    De = 5,
    Ru = 6,
    Ar = 7,
    Hi = 8,
    Id = 9,
    Ja = 10,
    Zh = 11,
}

#[cfg(test)]
pub const ALL: [Lang; 12] = [
    Lang::En,
    Lang::Tr,
    Lang::Es,
    Lang::Pt,
    Lang::Fr,
    Lang::De,
    Lang::Ru,
    Lang::Ar,
    Lang::Hi,
    Lang::Id,
    Lang::Ja,
    Lang::Zh,
];

pub struct LangStrings {
    pub hk_play_pause: &'static str,
    pub hk_next: &'static str,
    pub hk_prev: &'static str,
    pub hk_mute: &'static str,
    pub hk_mini: &'static str,
    pub hk_vol_up: &'static str,
    pub hk_vol_down: &'static str,
    pub thumb_prev: &'static str,
    pub thumb_play: &'static str,
    pub thumb_pause: &'static str,
    pub thumb_next: &'static str,
    pub tray_show: &'static str,
    pub tray_play_pause: &'static str,
    pub tray_prev: &'static str,
    pub tray_next: &'static str,
    pub tray_settings: &'static str,
    pub tray_quit: &'static str,
    pub tray_hint: &'static str,
    pub hk_conflict: &'static str,
    pub webview2_missing: &'static str,
}

static CURRENT_LANG: AtomicU8 = AtomicU8::new(Lang::En as u8);

impl Lang {
    pub fn code(self) -> &'static str {
        match self {
            Lang::En => "en",
            Lang::Tr => "tr",
            Lang::Es => "es",
            Lang::Pt => "pt",
            Lang::Fr => "fr",
            Lang::De => "de",
            Lang::Ru => "ru",
            Lang::Ar => "ar",
            Lang::Hi => "hi",
            Lang::Id => "id",
            Lang::Ja => "ja",
            Lang::Zh => "zh",
        }
    }

    pub fn from_code(s: &str) -> Self {
        let base = s
            .trim()
            .to_ascii_lowercase();
        let prefix = base.split(['-', '_']).next().unwrap_or("");
        match prefix {
            "en" => Lang::En,
            "tr" => Lang::Tr,
            "es" => Lang::Es,
            "pt" => Lang::Pt,
            "fr" => Lang::Fr,
            "de" => Lang::De,
            "ru" => Lang::Ru,
            "ar" => Lang::Ar,
            "hi" => Lang::Hi,
            "id" => Lang::Id,
            "ja" => Lang::Ja,
            "zh" => Lang::Zh,
            _ => Lang::En,
        }
    }

    pub fn from_u8(v: u8) -> Self {
        match v {
            1 => Lang::Tr,
            2 => Lang::Es,
            3 => Lang::Pt,
            4 => Lang::Fr,
            5 => Lang::De,
            6 => Lang::Ru,
            7 => Lang::Ar,
            8 => Lang::Hi,
            9 => Lang::Id,
            10 => Lang::Ja,
            11 => Lang::Zh,
            _ => Lang::En,
        }
    }

    pub fn from_win_langid(langid: u16) -> Self {
        match langid & 0x3FF {
            0x09 => Lang::En,
            0x1F => Lang::Tr,
            0x0A => Lang::Es,
            0x16 => Lang::Pt,
            0x0C => Lang::Fr,
            0x07 => Lang::De,
            0x19 => Lang::Ru,
            0x01 => Lang::Ar,
            0x39 => Lang::Hi,
            0x21 => Lang::Id,
            0x11 => Lang::Ja,
            0x04 => Lang::Zh,
            _ => Lang::En,
        }
    }

    pub fn default_lang() -> Self {
        #[cfg(windows)]
        {
            #[link(name = "kernel32")]
            extern "system" {
                fn GetUserDefaultUILanguage() -> u16;
            }
            Self::from_win_langid(unsafe { GetUserDefaultUILanguage() })
        }
        #[cfg(not(windows))]
        {
            Lang::En
        }
    }

    pub fn set_current(lang: Lang) {
        CURRENT_LANG.store(lang as u8, Ordering::Relaxed);
    }

    pub fn current() -> Self {
        Self::from_u8(CURRENT_LANG.load(Ordering::Relaxed))
    }

    pub fn strings(self) -> &'static LangStrings {
        match self {
            Lang::En => &EN,
            Lang::Tr => &TR,
            Lang::Es => &ES,
            Lang::Pt => &PT,
            Lang::Fr => &FR,
            Lang::De => &DE,
            Lang::Ru => &RU,
            Lang::Ar => &AR,
            Lang::Hi => &HI,
            Lang::Id => &ID,
            Lang::Ja => &JA,
            Lang::Zh => &ZH,
        }
    }
}

pub fn default_lang_code() -> &'static str {
    Lang::default_lang().code()
}

pub fn normalize_code(s: &str) -> &'static str {
    Lang::from_code(s).code()
}

const EN: LangStrings = LangStrings {
    hk_play_pause: "Play/Pause",
    hk_next: "Next",
    hk_prev: "Previous",
    hk_mute: "Mute",
    hk_mini: "Mini-Player",
    hk_vol_up: "Volume Up",
    hk_vol_down: "Volume Down",
    thumb_prev: "Previous",
    thumb_play: "Play",
    thumb_pause: "Pause",
    thumb_next: "Next",
    tray_show: "Show / Open",
    tray_play_pause: "Play / Pause",
    tray_prev: "Previous Track",
    tray_next: "Next Track",
    tray_settings: "Settings",
    tray_quit: "Quit",
    tray_hint: "Minimized to the system tray. Playback continues in the background — you can disable this in Settings.",
    hk_conflict: "Conflict (failed to register): {list}",
    webview2_missing: "Microsoft Edge WebView2 Runtime is missing or could not be started.\n\nWould you like to open the download page?\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const TR: LangStrings = LangStrings {
    hk_play_pause: "Oynat/Duraklat",
    hk_next: "Sonraki",
    hk_prev: "Önceki",
    hk_mute: "Sessiz",
    hk_mini: "Mini Oynatıcı",
    hk_vol_up: "Sesi Aç",
    hk_vol_down: "Sesi Kıs",
    thumb_prev: "Önceki",
    thumb_play: "Oynat",
    thumb_pause: "Duraklat",
    thumb_next: "Sonraki",
    tray_show: "Göster / Aç",
    tray_play_pause: "Oynat / Duraklat",
    tray_prev: "Önceki Şarkı",
    tray_next: "Sonraki Şarkı",
    tray_settings: "Ayarlar",
    tray_quit: "Çıkış",
    tray_hint: "Uygulama sistem tepsisine küçültüldü. Arka planda çalmaya devam eder — bu ayarı Ayarlar'dan kapatabilirsiniz.",
    hk_conflict: "Çakışma (kayıt edilemedi): {list}",
    webview2_missing: "Microsoft Edge WebView2 çalışma zamanı bulunamadı veya başlatılamadı.\n\nİndirme sayfasını açmak ister misiniz?\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const ES: LangStrings = LangStrings {
    hk_play_pause: "Reproducir/Pausar",
    hk_next: "Siguiente",
    hk_prev: "Anterior",
    hk_mute: "Silenciar",
    hk_mini: "Mini reproductor",
    hk_vol_up: "Subir volumen",
    hk_vol_down: "Bajar volumen",
    thumb_prev: "Anterior",
    thumb_play: "Reproducir",
    thumb_pause: "Pausar",
    thumb_next: "Siguiente",
    tray_show: "Mostrar / Abrir",
    tray_play_pause: "Reproducir / Pausar",
    tray_prev: "Pista anterior",
    tray_next: "Pista siguiente",
    tray_settings: "Ajustes",
    tray_quit: "Salir",
    tray_hint: "Minimizado a la bandeja del sistema. Sigue reproduciéndose en segundo plano; puedes desactivarlo en Ajustes.",
    hk_conflict: "Conflicto (no se pudo registrar): {list}",
    webview2_missing: "Falta Microsoft Edge WebView2 Runtime o no se pudo iniciar.\n\n¿Quieres abrir la página de descarga?\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const PT: LangStrings = LangStrings {
    hk_play_pause: "Reproduzir/Pausar",
    hk_next: "Próxima",
    hk_prev: "Anterior",
    hk_mute: "Mudo",
    hk_mini: "Miniplayer",
    hk_vol_up: "Aumentar volume",
    hk_vol_down: "Diminuir volume",
    thumb_prev: "Anterior",
    thumb_play: "Reproduzir",
    thumb_pause: "Pausar",
    thumb_next: "Próxima",
    tray_show: "Mostrar / Abrir",
    tray_play_pause: "Reproduzir / Pausar",
    tray_prev: "Faixa anterior",
    tray_next: "Próxima faixa",
    tray_settings: "Configurações",
    tray_quit: "Sair",
    tray_hint: "Minimizado para a bandeja do sistema. Continua tocando em segundo plano — você pode desativar isso em Configurações.",
    hk_conflict: "Conflito (falha ao registrar): {list}",
    webview2_missing: "O Microsoft Edge WebView2 Runtime está ausente ou não pôde ser iniciado.\n\nDeseja abrir a página de download?\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const FR: LangStrings = LangStrings {
    hk_play_pause: "Lecture/Pause",
    hk_next: "Suivant",
    hk_prev: "Précédent",
    hk_mute: "Muet",
    hk_mini: "Mini-lecteur",
    hk_vol_up: "Volume +",
    hk_vol_down: "Volume -",
    thumb_prev: "Précédent",
    thumb_play: "Lire",
    thumb_pause: "Pause",
    thumb_next: "Suivant",
    tray_show: "Afficher / Ouvrir",
    tray_play_pause: "Lecture / Pause",
    tray_prev: "Piste précédente",
    tray_next: "Piste suivante",
    tray_settings: "Paramètres",
    tray_quit: "Quitter",
    tray_hint: "Réduit dans la zone de notification. La lecture continue en arrière-plan — vous pouvez désactiver cela dans les Paramètres.",
    hk_conflict: "Conflit (échec de l'enregistrement) : {list}",
    webview2_missing: "Microsoft Edge WebView2 Runtime est manquant ou n'a pas pu démarrer.\n\nVoulez-vous ouvrir la page de téléchargement ?\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const DE: LangStrings = LangStrings {
    hk_play_pause: "Wiedergabe/Pause",
    hk_next: "Weiter",
    hk_prev: "Zurück",
    hk_mute: "Stumm",
    hk_mini: "Mini-Player",
    hk_vol_up: "Lauter",
    hk_vol_down: "Leiser",
    thumb_prev: "Zurück",
    thumb_play: "Wiedergabe",
    thumb_pause: "Pause",
    thumb_next: "Weiter",
    tray_show: "Anzeigen / Öffnen",
    tray_play_pause: "Wiedergabe / Pause",
    tray_prev: "Vorheriger Titel",
    tray_next: "Nächster Titel",
    tray_settings: "Einstellungen",
    tray_quit: "Beenden",
    tray_hint: "In den Infobereich minimiert. Die Wiedergabe läuft im Hintergrund weiter — in den Einstellungen abschaltbar.",
    hk_conflict: "Konflikt (Registrierung fehlgeschlagen): {list}",
    webview2_missing: "Microsoft Edge WebView2 Runtime fehlt oder konnte nicht gestartet werden.\n\nMöchtest du die Download-Seite öffnen?\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const RU: LangStrings = LangStrings {
    hk_play_pause: "Воспроизвести/Пауза",
    hk_next: "Далее",
    hk_prev: "Назад",
    hk_mute: "Без звука",
    hk_mini: "Мини-плеер",
    hk_vol_up: "Громче",
    hk_vol_down: "Тише",
    thumb_prev: "Назад",
    thumb_play: "Воспроизвести",
    thumb_pause: "Пауза",
    thumb_next: "Далее",
    tray_show: "Показать / Открыть",
    tray_play_pause: "Воспроизвести / Пауза",
    tray_prev: "Предыдущий трек",
    tray_next: "Следующий трек",
    tray_settings: "Настройки",
    tray_quit: "Выход",
    tray_hint: "Свёрнуто в область уведомлений. Воспроизведение продолжается в фоне — это можно отключить в Настройках.",
    hk_conflict: "Конфликт (не удалось зарегистрировать): {list}",
    webview2_missing: "Среда выполнения Microsoft Edge WebView2 отсутствует или не удалось её запустить.\n\nОткрыть страницу загрузки?\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const AR: LangStrings = LangStrings {
    hk_play_pause: "تشغيل/إيقاف مؤقت",
    hk_next: "التالي",
    hk_prev: "السابق",
    hk_mute: "كتم الصوت",
    hk_mini: "المشغّل المصغّر",
    hk_vol_up: "رفع الصوت",
    hk_vol_down: "خفض الصوت",
    thumb_prev: "السابق",
    thumb_play: "تشغيل",
    thumb_pause: "إيقاف مؤقت",
    thumb_next: "التالي",
    tray_show: "إظهار / فتح",
    tray_play_pause: "تشغيل / إيقاف مؤقت",
    tray_prev: "المقطع السابق",
    tray_next: "المقطع التالي",
    tray_settings: "الإعدادات",
    tray_quit: "خروج",
    tray_hint: "تم التصغير إلى منطقة الإعلامات. يستمر التشغيل في الخلفية — يمكنك تعطيل ذلك من الإعدادات.",
    hk_conflict: "تعارض (تعذر التسجيل): {list}",
    webview2_missing: "بيئة تشغيل Microsoft Edge WebView2 مفقودة أو تعذر بدؤها.\n\nهل تريد فتح صفحة التنزيل؟\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const HI: LangStrings = LangStrings {
    hk_play_pause: "चलाएँ/रोकें",
    hk_next: "अगला",
    hk_prev: "पिछला",
    hk_mute: "म्यूट",
    hk_mini: "मिनी-प्लेयर",
    hk_vol_up: "आवाज़ बढ़ाएँ",
    hk_vol_down: "आवाज़ घटाएँ",
    thumb_prev: "पिछला",
    thumb_play: "चलाएँ",
    thumb_pause: "रोकें",
    thumb_next: "अगला",
    tray_show: "दिखाएँ / खोलें",
    tray_play_pause: "चलाएँ / रोकें",
    tray_prev: "पिछला ट्रैक",
    tray_next: "अगला ट्रैक",
    tray_settings: "सेटिंग्स",
    tray_quit: "बाहर निकलें",
    tray_hint: "सिस्टम ट्रे में छोटा किया गया। बैकग्राउंड में प्लेबैक जारी रहेगा — आप इसे सेटिंग्स में बंद कर सकते हैं।",
    hk_conflict: "टकराव (पंजीकृत नहीं हो सका): {list}",
    webview2_missing: "Microsoft Edge WebView2 Runtime उपलब्ध नहीं है या शुरू नहीं हो सका।\n\nक्या आप डाउनलोड पृष्ठ खोलना चाहते हैं?\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const ID: LangStrings = LangStrings {
    hk_play_pause: "Putar/Jeda",
    hk_next: "Berikutnya",
    hk_prev: "Sebelumnya",
    hk_mute: "Bisukan",
    hk_mini: "Pemutar Mini",
    hk_vol_up: "Volume Naik",
    hk_vol_down: "Volume Turun",
    thumb_prev: "Sebelumnya",
    thumb_play: "Putar",
    thumb_pause: "Jeda",
    thumb_next: "Berikutnya",
    tray_show: "Tampilkan / Buka",
    tray_play_pause: "Putar / Jeda",
    tray_prev: "Lagu sebelumnya",
    tray_next: "Lagu berikutnya",
    tray_settings: "Pengaturan",
    tray_quit: "Keluar",
    tray_hint: "Diperkecil ke baki sistem. Pemutaran berlanjut di latar belakang — kamu dapat menonaktifkannya di Pengaturan.",
    hk_conflict: "Konflik (gagal mendaftar): {list}",
    webview2_missing: "Microsoft Edge WebView2 Runtime tidak ditemukan atau gagal dijalankan.\n\nIngin membuka halaman unduhan?\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const JA: LangStrings = LangStrings {
    hk_play_pause: "再生/一時停止",
    hk_next: "次へ",
    hk_prev: "前へ",
    hk_mute: "ミュート",
    hk_mini: "ミニプレーヤー",
    hk_vol_up: "音量を上げる",
    hk_vol_down: "音量を下げる",
    thumb_prev: "前へ",
    thumb_play: "再生",
    thumb_pause: "一時停止",
    thumb_next: "次へ",
    tray_show: "表示 / 開く",
    tray_play_pause: "再生 / 一時停止",
    tray_prev: "前のトラック",
    tray_next: "次のトラック",
    tray_settings: "設定",
    tray_quit: "終了",
    tray_hint: "システムトレイに最小化しました。バックグラウンドで再生が続きます（設定で無効にできます）。",
    hk_conflict: "競合（登録できませんでした）: {list}",
    webview2_missing: "Microsoft Edge WebView2 Runtime が見つからないか、起動できませんでした。\n\nダウンロードページを開きますか？\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

const ZH: LangStrings = LangStrings {
    hk_play_pause: "播放/暂停",
    hk_next: "下一首",
    hk_prev: "上一首",
    hk_mute: "静音",
    hk_mini: "迷你播放器",
    hk_vol_up: "增大音量",
    hk_vol_down: "减小音量",
    thumb_prev: "上一首",
    thumb_play: "播放",
    thumb_pause: "暂停",
    thumb_next: "下一首",
    tray_show: "显示 / 打开",
    tray_play_pause: "播放 / 暂停",
    tray_prev: "上一曲",
    tray_next: "下一曲",
    tray_settings: "设置",
    tray_quit: "退出",
    tray_hint: "已最小化到系统托盘。后台将继续播放 — 可在设置中关闭此项。",
    hk_conflict: "冲突（注册失败）：{list}",
    webview2_missing: "缺少 Microsoft Edge WebView2 运行时或无法启动。\n\n是否打开下载页面？\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
};

#[cfg(test)]
mod tests {
    use super::*;

    fn extract_placeholders(s: &str) -> Vec<&str> {
        let mut out = Vec::new();
        let mut rest = s;
        while let Some(start) = rest.find('{') {
            if let Some(end) = rest[start..].find('}') {
                out.push(&rest[start..=start + end]);
                rest = &rest[start + end + 1..];
            } else {
                break;
            }
        }
        out.sort();
        out
    }

    #[test]
    fn win_langid_maps_all_supported_languages() {
        let cases = [
            (0x0409, Lang::En),
            (0x0809, Lang::En),
            (0x041F, Lang::Tr),
            (0x0C0A, Lang::Es),
            (0x0416, Lang::Pt),
            (0x0816, Lang::Pt),
            (0x040C, Lang::Fr),
            (0x0407, Lang::De),
            (0x0419, Lang::Ru),
            (0x0401, Lang::Ar),
            (0x0439, Lang::Hi),
            (0x0421, Lang::Id),
            (0x0411, Lang::Ja),
            (0x0804, Lang::Zh),
            (0x0404, Lang::Zh),
            (0x0410, Lang::En), // Italian -> fallback en
            (0x0412, Lang::En), // Korean -> fallback en
            (0x0000, Lang::En),
        ];
        for (id, expected) in cases {
            assert_eq!(Lang::from_win_langid(id), expected, "langid={id:#x}");
        }
    }

    #[test]
    fn unknown_codes_fall_back_to_en() {
        for bad in ["", "xx", "it", "ko", "123", "en_US", "EN"] {
            assert_eq!(normalize_code(bad), "en", "bad={bad}");
        }
        assert_eq!(normalize_code("pt-BR"), "pt");
        assert_eq!(normalize_code("zh_CN"), "zh");
        for l in ALL {
            assert_eq!(Lang::from_code(l.code()), l);
            assert_eq!(Lang::from_u8(l as u8), l);
        }
    }

    #[test]
    fn all_lang_strings_have_matching_placeholders_and_no_blanks() {
        let en = Lang::En.strings();
        for l in ALL {
            let s = l.strings();
            for field in [
                s.hk_play_pause, s.hk_next, s.hk_prev, s.hk_mute, s.hk_mini,
                s.hk_vol_up, s.hk_vol_down, s.thumb_prev, s.thumb_play,
                s.thumb_pause, s.thumb_next, s.tray_show, s.tray_play_pause,
                s.tray_prev, s.tray_next, s.tray_settings, s.tray_quit,
                s.tray_hint, s.hk_conflict, s.webview2_missing,
            ] {
                assert!(!field.trim().is_empty(), "empty string in {:?}", l);
            }
            assert_eq!(
                extract_placeholders(s.hk_conflict),
                extract_placeholders(en.hk_conflict),
                "hk_conflict placeholders mismatch in {:?}",
                l
            );
            assert!(
                s.webview2_missing.contains("https://developer.microsoft.com/microsoft-edge/webview2/"),
                "webview2_missing missing URL in {:?}",
                l
            );
        }
    }
}
