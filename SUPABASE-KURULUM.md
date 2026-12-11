# Beray Eğitim — Supabase bağlantı ve kurulum kontrolü

## Projeler

- Beray Eğitim veri/Auth: `gfuewsdkytfssumxwyxz`.
- Libertag kimlik doğrulama: `zblbsjmtituericpmazj`.
- Bu iki proje farklıdır. Bir projeden alınan JWT diğer projenin istemcisine `setSession` ile yüklenmez.

## Giriş

Libertag kullanıcı adı/şifresi önce ZBLBS üzerindeki `username-login` Edge Function'ında doğrulanır. Ardından `aurax-login-bridge` fonksiyonu doğrulanmış Libertag oturumunu kontrol eder, GFUE içinde eşlenmiş Beray hesabını bulur/oluşturur ve tek kullanımlık magic-link hash döndürür. Beray Eğitim bu hash'i kendi GFUE istemcisinde `verifyOtp` ile doğrular.

ZBLBS üzerinde aktif olması gerekenler:
- `username-login` (verify_jwt=false; kullanıcı adı/şifresi Auth ile doğrular)
- `username-available` (kullanıcı adı uygunluğu kontrolü)
- `aurax-login-bridge` (verify_jwt=true; ZBLBS oturum tokenı ister)

`aurax-login-bridge` Edge Function secrets:
- `SUPABASE_URL`: GFUE proje URL'si
- `SUPABASE_SERVICE_ROLE_KEY`: GFUE service-role secret (yalnızca sunucuda)

## Kayıt / e-posta doğrulaması

- GFUE Auth e-posta/şifre sağlayıcısı açık olmalı.
- Site URL ve Redirect URLs içine canlı sitenin HTTPS adresi eklenmeli. Uygulama kayıt e-postasına mevcut `index.html` adresini redirect olarak gönderir.
- Doğrulama e-postaları gerçek kullanıcılara gidecekse GFUE projesinde özel SMTP yapılandırılmalı; Supabase'in varsayılan deneme e-posta servisi üretim trafiği için sınırlıdır.
- E-posta doğrulaması açıksa kullanıcı gelen bağlantıyı açıp aynı e-posta/şifreyle giriş yapar.

## KVKK kayıt tablosu

1. Önce `supabase_education_setup.sql` ile eğitim temel tabloları ve Auth profil tetikleyicisi kurulmuş olmalı.
2. Ardından `education_kvkk_consent_setup.sql` dosyasını **GFUE SQL Editor** ekranında çalıştır. Script:
   - `education_consent_versions` ile metin sürümü ve hash'ini saklar.
   - `education_consent_logs` ile ayrı kullanım şartı/KVKK onayını ve sunucu zamanını kaydeder.
   - RLS ile kullanıcıların yalnızca kendi onay kayıtlarını görmesini sağlar.
   - Yeni kayıtların onay kaydını Auth tetikleyicisinde oluşturur.
   - Mevcut hesapların onayını `education_acknowledge_consent` RPC'si üzerinden kaydeder.

Bu konuşmadaki bağlı Supabase yetkisi GFUE projesini listelemiyor; dolayısıyla canlı GFUE veritabanına bu SQL doğrudan uygulanmış değildir. Kullanıcı verileri silinmeden, GFUE SQL Editor'de bir defa uygulanmalıdır.

## Güvenlik

- `education-actions` GFUE projesinde yayımlanmalı; `supabase/config.toml` GFUE project ref kullanır.
- Libertag Edge Function'ları ZBLBS projesinde kalır.
- Hiçbir service-role secret tarayıcıya veya herkese açık Git deposuna konulmamalıdır.
