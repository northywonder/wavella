# Privacy Policy / Gizlilik ve Kişisel Verilerin Korunması Politikası

*Last updated / Son güncelleme: 2027-01-02 (v4.5.0)*

## English

This Privacy Policy explains how **Wavella** (developed by **NorthyWonder**) handles data.

1. **Google / YouTube Music Session (Local Only)**:
   - When you sign in to `https://music.youtube.com`, your session cookies and browser storage remain on your own computer inside `%LOCALAPPDATA%\ytm-desktop\webview`.
   - Wavella does not collect your Google password, email, or account credentials. The YouTube Music website itself communicates with Google under Google's own privacy policy.
2. **Local Preferences**:
   - Theme, language (follows the Windows display language on first start), hotkey bindings, and window preferences are stored locally and are not uploaded.
3. **Optional Pro License Verification & Free Trial (`Wavella Pro`)**:
   - If you activate a Pro license key, the **license key** (`YTW-...`) and a **device ID** (`dev-...`) are sent to our Supabase backend when you activate, at startup, and about once a day, to verify the license and enforce the device limit. In v3.0.0+, license data is no longer visible to other programs on the PC while it is being checked.
   - The device ID is created once on your PC as a hash of the computer name, Windows user name, and creation time. The computer name and user name themselves are not sent.
   - The license record holds the key, the activated device ID, activation dates, and the linked `@nick`.
   - **30-day free trial (v2.0.0+)**: This information is sent only when you start a trial. When you start a trial, the app sends your local device ID and a SHA-256 hash made from Windows' machine ID with an app-specific prefix. The raw machine ID never leaves your PC. The hash is used only to allow one trial per PC and is stored in Supabase with the trial's start and end dates. The hash is kept after the trial so it cannot be started again. If no license is bought, the trial's `@nick`, profile, and friends list are deleted some time after 90 days past the trial end.
4. **Purchases**:
   - Payments are handled by **Shopier** under its own privacy policy. We do not receive your card details.
   - To deliver your key, the order number, product, buyer name, buyer email, and issued license key may be stored in Supabase. The app itself cannot read these order records.
5. **Optional Friends Feature (Pro or active trial)**:
   - Only when you are a Pro or active trial user **and** create a `@nick`, the following is stored in Supabase (EU region, `eu-central-1`):
     - Your `@nick`, your friend list and friend requests, and a hashed sign-in secret for your device
     - Your sharing preference and the time you were last online
     - While sharing is ON: the current song's title, artist, artwork URL, YouTube video ID, position, duration, and play/pause state
   - Your friends can see this activity. Only the latest song is kept; there is no listening history.
   - You can turn off **"Share what I'm listening to"** at any time inside the Friends panel.
6. **Optional Listen Together Feature (Host: Pro or active trial; Guest by code: free in v3.0.0+)**:
   - While you host a room, the current song's title, artist, artwork URL, YouTube video ID, position, and play/pause state are stored in Supabase and shared with the people in the room, **even if activity sharing is turned off**.
   - The room stores its 6-character room code (valid only while the room is active), as well as the `@nick` and status of each invited friend.
   - **Guests joining with a room code (v3.0.0+)**: When a guest chooses **Join with a code** (*Kodla katıl*), Supabase stores the entered display name, a hashed random secret, and the guest's last-seen time while in the room. This data is deleted when the room ends or shortly after leaving.
   - **Invite reward (v4.3.0+)**: When a new guest explicitly clicks **Claim +7 days Pro**, the app sends a SHA-256 hash of the Windows machine ID (never sent silently, and the raw ID never leaves your PC). This hash is stored in Supabase to grant the +7-day reward once per PC and enforce the host limit (up to 3 friends per license). No host `@nick` is stored in the reward record.
   - Room data is deleted when the room ends. Abandoned rooms expire after about 90 seconds and are removed at the next automatic clean-up.
7. **Database Backups**:
   - The Supabase database has daily backups kept for up to **14 days**. Because of this, deleted data can remain in backups for up to 14 days before it is overwritten or purged.
8. **Update Checks (GitHub)**:
   - At startup and about once a day, the app asks GitHub (`api.github.com`) for the latest version. Updates are downloaded from GitHub Releases. No license key, `@nick`, or device ID is included.
9. **Network Information**:
   - Like any internet service, Supabase and GitHub receive your IP address when the app contacts them and may keep it in their own logs. To prevent abuse of free trial creation, the backend stores only a short-lived salted SHA-256 hash of the IP address when a new trial is started and deletes it after 24 hours. Raw IP addresses are not stored in Wavella's database tables.
10. **Bluetooth Battery Reader & Audio Switcher (Local Only)**:
    - Bluetooth headset battery readings and Windows audio output device lists are processed on your PC and are not sent over the internet.
11. **Discord Rich Presence (Optional)**:
    - When toggled ON, track metadata is passed to the Discord desktop client on your PC (`\\.\pipe\discord-ipc-0`), and Discord shows it on your profile under its own privacy policy.
12. **No Anonymous Usage Tracking**:
    - Wavella adds no anonymous usage tracking, telemetry, crash reporters, analytics SDKs, or advertising trackers.
13. **Data Deletion & Privacy Requests**:
    - To request deletion of your `@nick`, friendship, license, trial, or order data, or for any privacy question, email **support@northywonder.download**. You can also contact the author (**NorthyWonder**) via GitHub Issues on `https://github.com/northywonder/wavella` — Issues are public, so do not post your license key or email address there.

---

## Türkçe (6698 sayılı KVKK Bilgilendirmesi)

Bu metin, **NorthyWonder** tarafından geliştirilen **Wavella** masaüstü uygulamasının veri işleme ilkelerini açıklar.

1. **Google / YouTube Music Oturumu (Yalnızca Yerel)**:
   - `https://music.youtube.com` hesabınıza giriş yaptığınızda oturum çerezleriniz ve tarayıcı verileriniz kendi bilgisayarınızda (`%LOCALAPPDATA%\ytm-desktop\webview`) tutulur.
   - Uygulama Google şifrenizi, e-posta adresinizi veya oturum bilgilerinizi toplamaz. YouTube Music sitesinin kendisi, Google'ın gizlilik politikası kapsamında Google ile iletişim kurar.
2. **Yerel Ayarlar**:
   - Tema, dil (ilk açılışta Windows'un görüntü dili), kısayol tuşları ve pencere tercihleri cihazınızda saklanır, sunucuya gönderilmez.
3. **İsteğe Bağlı Pro Lisans Doğrulaması ve Ücretsiz Deneme (`Wavella Pro`)**:
   - Pro lisans anahtarı etkinleştirdiğinizde **lisans anahtarı** (`YTW-...`) ve **cihaz kimliği** (`dev-...`); etkinleştirme sırasında, uygulama açılışında ve yaklaşık günde bir kez, lisansı doğrulamak ve cihaz sınırını uygulamak için Supabase sunucusuna gönderilir. v3.0.0 ve sonrasında lisans verileri doğrulama sırasında bilgisayardaki diğer programlara görünmez.
   - Cihaz kimliği, bilgisayar adı, Windows kullanıcı adı ve oluşturulma zamanından özet (hash) olarak bilgisayarınızda bir kez üretilir. Bilgisayar adınız ve kullanıcı adınız gönderilmez.
   - Lisans kaydında anahtar, etkin cihaz kimliği, etkinleştirme tarihleri ve bağlı `@nick` bulunur.
   - **30 günlük ücretsiz deneme (v2.0.0+)**: Bu bilgiler yalnızca deneme başlatırsanız gönderilir. Deneme başlattığınızda uygulama yerel cihaz kimliğini ve Windows makine kimliğinden uygulamaya özel bir ön ekle üretilen SHA-256 özetini gönderir. Ham makine kimliği bilgisayarınızdan çıkmaz. Özet yalnızca bilgisayar başına tek deneme izni için kullanılır ve deneme başlangıç/bitiş tarihiyle birlikte Supabase'de saklanır. Deneme tekrar başlatılmasın diye süre sonunda da tutulur. Lisans alınmazsa deneme `@nick`'i, profili ve arkadaş listesi deneme bitiminden 90 gün sonra bir süre içinde silinir.
4. **Satın Alma**:
   - Ödemeler, kendi gizlilik politikası kapsamında **Shopier** tarafından alınır. Kart bilgileriniz bize ulaşmaz.
   - Anahtarınızı teslim edebilmek için sipariş numarası, ürün, alıcı adı, alıcı e-postası ve verilen lisans anahtarı Supabase'de saklanabilir. Uygulama bu sipariş kayıtlarını okuyamaz.
5. **İsteğe Bağlı Arkadaşlar Özelliği (Pro veya aktif deneme)**:
   - Yalnızca Pro veya aktif deneme kullanıcısıysanız **ve** bir `@nick` oluşturursanız Supabase (`eu-central-1`, AB) üzerinde şu veriler tutulur:
     - `@nick`, arkadaş listeniz ve istekleriniz, cihazınıza ait özetlenmiş (hash) giriş anahtarı
     - Paylaşım tercihiniz ve son çevrimiçi olduğunuz zaman
     - Paylaşım açıkken çalan şarkının adı, sanatçısı, kapak bağlantısı, YouTube video kimliği, konumu, süresi ve oynat/duraklat durumu
   - Bu bilgileri arkadaşlarınız görebilir. Yalnızca son şarkı tutulur, dinleme geçmişi saklanmaz.
   - Arkadaşlar panelindeki dinlediğini paylaşma seçeneğini istediğiniz an kapatabilirsiniz.
6. **İsteğe Bağlı Ortak Dinle Özelliği (Oda sahibi: Pro veya aktif deneme; Kodla misafir: v3.0.0+'da ücretsiz)**:
   - Bir odayı yönettiğiniz sürece çalan şarkının adı, sanatçısı, kapak bağlantısı, YouTube video kimliği, konumu ve oynat/duraklat durumu Supabase'de tutulur ve odadaki kişilerle paylaşılır. Bu, **dinlediğini paylaşma seçeneği kapalı olsa bile** geçerlidir.
   - Odada, yalnızca oda aktifken geçerli olan 6 karakterli oda kodu ile davet edilen arkadaşların `@nick` bilgisi ve durumu tutulur.
   - **Oda koduyla katılan misafirler (v3.0.0+)**: Bir misafir **Kodla katıl** seçeneğini kullandığında, Supabase'de girilen ad, özetlenmiş (hash) rastgele bir gizli anahtar ve misafirin son görülme zamanı oda süresince saklanır. Bu veriler oda bitince veya ayrıldıktan kısa süre sonra silinir.
   - **Davet ödülü (v4.3.0+)**: Yeni bir misafir **+7 gün Pro'yu al** düğmesine açıkça tıkladığında, uygulama Windows makine kimliğinin SHA-256 özetini gönderir (sessizce gönderilmez ve ham kimlik bilgisayardan çıkmaz). Bu özet, bilgisayar başına tek kez +7 gün ödülü vermek ve oda sahibi sınırını (lisans başına en çok 3 arkadaş) uygulamak için Supabase'de saklanır. Ödül kaydında oda sahibinin `@nick` bilgisi tutulmaz.
   - Oda verileri oda bitince silinir. Terk edilen odalar yaklaşık 90 saniye sonra geçersiz olur ve bir sonraki otomatik temizlikte silinir.
7. **Veritabanı Yedekleri**:
   - Supabase veritabanının günlük yedekleri en fazla **14 gün** saklanır. Bu nedenle silinen veriler yedeklerde bu süre boyunca kalabilir.
8. **Güncelleme Denetimi (GitHub)**:
   - Uygulama açılışta ve yaklaşık günde bir kez GitHub'a (`api.github.com`) son sürümü sorar. Güncellemeler GitHub Releases üzerinden indirilir. Bu isteklerde lisans anahtarı, `@nick` veya cihaz kimliği bulunmaz.
9. **Ağ Bilgileri**:
   - Her internet hizmetinde olduğu gibi, uygulama bağlandığında Supabase ve GitHub IP adresinizi görür ve kendi kayıtlarında tutabilir. Ücretsiz deneme kötüye kullanımını önlemek için sunucu, yeni bir deneme başlatıldığında IP adresinin yalnızca tuzlanmış (salted) SHA-256 özetini kısa süreliğine saklar ve 24 saat sonra siler. Ham IP adresi Wavella veritabanı tablolarında saklanmaz.
10. **Bluetooth Şarj Okuyucu ve Ses Çıkış Değiştirici (Yalnızca Yerel)**:
    - Kulaklık şarj bilgileri ve ses çıkış cihazları bilgisayarınızda işlenir, internete gönderilmez.
11. **Discord Rich Presence (İsteğe Bağlı)**:
    - Açık olduğunda şarkı bilgisi bilgisayarınızdaki Discord uygulamasına (`\\.\pipe\discord-ipc-0`) iletilir. Discord bunu kendi gizlilik politikası kapsamında profilinizde gösterir.
12. **Anonim Kullanım Takibi Yok**:
    - Wavella anonim kullanım takibi, analitik, telemetri, çökme raporlayıcı veya reklam takipçisi eklemez.
13. **Veri Silme ve Gizlilik Talepleri**:
    - `@nick`, arkadaşlık, lisans, deneme veya sipariş verilerinizin silinmesi ya da gizlilikle ilgili sorularınız için **support@northywonder.download** adresine e-posta gönderebilirsiniz. İsterseniz `https://github.com/northywonder/wavella` deposundaki Issues bölümünden geliştirici (**NorthyWonder**) ile de iletişime geçebilirsiniz; bu bölüm herkese açık olduğundan lisans anahtarınızı veya e-posta adresinizi oraya yazmayın.
