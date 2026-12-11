# Beray Eğitim — Libertag + Supabase

Öğrenci ve öğretmen panelli eğitim platformu. Firebase kullanılmaz. Beray Eğitim verileri kendi Supabase projesinde, Libertag hesap kimliği ise Libertag Supabase projesinde tutulur.

## Supabase bağlantı mimarisi

- **Beray Eğitim veri projesi:** `gfuewsdkytfssumxwyxz`. `supabase-compat.js` içindeki `SUPABASE_URL` ve `SUPABASE_PUBLISHABLE_KEY` bu projeye aittir. Eğitim profilleri, eğitim kayıtları ve KVKK onayları burada tutulur.
- **Libertag kimlik projesi:** `zblbsjmtituericpmazj`. `LIBERTAG_SUPABASE_URL` ve `LIBERTAG_SUPABASE_PUBLISHABLE_KEY` yalnızca Libertag Edge Function çağrılarında kullanılır. Bu anahtar herkese açık publishable anahtardır; service-role anahtarı değildir.
- Projelerin JWT oturumları birbirine doğrudan yüklenmez. Libertag girişi önce `username-login` ile ZBLBS üzerinde doğrulanır; sonra ZBLBS üzerindeki `aurax-login-bridge` fonksiyonu GFUE tarafında eşlenmiş bir oturum hazırlar. Beray istemcisi dönen tek kullanımlık magic-link hash değerini kendi GFUE oturumunda doğrular.

## Giriş ve kayıt

- E-posta/şifre kayıtları Beray Eğitim'in GFUE Auth alanında oluşturulur.
- Kayıt sırasında kullanıcı adı, Libertag'ın `username-available` fonksiyonuyla kontrol edilir.
- Kullanım şartları ve KVKK aydınlatma bildirimi ayrı ayrı onaylanır. Auth tetikleyicisi onay sürümlerini, aydınlatma metni hash'ini ve sunucu zamanını `education_consent_logs` tablosuna yazar.
- Libertag ile giriş, `username-login` ve `aurax-login-bridge` fonksiyonları üzerinden yürür; parola GFUE'ye kopyalanmaz.

## Kurulum

1. `supabase-compat.js` içindeki GFUE URL/publishable key ile Libertag ZBLBS URL/publishable key değerlerini değiştirmeyin; ikisi farklı amaçlarla kullanılır.
2. GFUE projesinde eğitim temel SQL kurulumu uygulanmış olmalı. Ardından `education_kvkk_consent_setup.sql` dosyasını **GFUE SQL Editor** üzerinde bir kez çalıştırın. Bu script kullanıcı kayıtlarını silmez; onay tablosu, RLS ve onay fonksiyonunu hazırlar.
3. GFUE Auth > URL Configuration bölümüne canlı sitenin tam HTTPS adresini (ör. GitHub Pages adresinizin `/index.html` yolu) Site URL/Redirect URLs listesine ekleyin.
4. GFUE Auth > Sign In / Providers bölümünde e-posta/şifre sağlayıcısının açık olduğunu doğrulayın. Üretim ortamında e-posta doğrulaması için özel SMTP yapılandırın; varsayılan deneme e-posta servisi üretim trafiği için uygun değildir.
5. ZBLBS projesinde `username-login`, `username-available` ve `aurax-login-bridge` fonksiyonları yayımlı olmalı. `aurax-login-bridge` fonksiyonunun `SUPABASE_URL` ve `SUPABASE_SERVICE_ROLE_KEY` secrets değerleri GFUE projesini göstermelidir. Service-role anahtarı asla tarayıcı koduna yazılmaz.
6. `education-actions` GFUE projesinde yayımlı olmalı. `supabase/config.toml` bu nedenle GFUE project ref'ini kullanır.

## İlk öğretmen/admin yetkisi

Yeni hesaplar `student` rolüyle başlar. İlk yönetici yetkisini yalnızca kendi hesabının gerçek Supabase Auth UUID'sini doğruladıktan sonra SQL Editor'de ver:

```sql
update public.education_records
set data = jsonb_set(data, '{role}', '"admin"'::jsonb, true)
where collection_name = 'users' and id = 'AUTH_USER_UUID';
```

## Güvenlik notları

- Tarayıcıda yalnızca publishable anahtarlar bulunur; service-role anahtarı sunucu secrets alanında kalır.
- Test cevap anahtarları tarayıcıya gönderilmez.
- Aydınlatma metnindeki veri sorumlusu iletişim bilgileri, hukuki aktarım dayanağı ve saklama süreleri işletmeci tarafından gerçek bilgilerle tamamlanmadan metin hukuki açıdan nihai kabul edilmemelidir.
