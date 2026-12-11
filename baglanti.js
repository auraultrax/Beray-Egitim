/* Beray Eğitim <-> Libertag oturum köprüsü.
 * Libertag kimliği ZBLBS projesinde doğrulanır.
 * aurax-login-bridge, doğrulanmış Libertag kimliğini Beray Eğitim projesindeki
 * eşlenmiş hesapla ilişkilendirir ve Beray'e ait tek kullanımlık magic-link
 * token hash döndürür. Projeler arası JWT doğrudan taşınmaz.
 */
import {
  LIBERTAG_SUPABASE_URL,
  LIBERTAG_SUPABASE_PUBLISHABLE_KEY,
  supabaseClient
} from './supabase-compat.js';

const $ = (id) => document.getElementById(id);

function showMessage(message) {
  const box = $('loginError') || $('authMessage');
  if (!box) return;
  box.textContent = String(message || 'Giriş yapılamadı.');
  box.classList.remove('hidden');
}

async function readJson(response) {
  return await response.json().catch(() => ({}));
}

$('auraxBtn')?.addEventListener('click', () => {
  const form = $('auraxForm');
  if (form) form.classList.toggle('hidden');
  $('auraxUser')?.focus();
});

$('auraxForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const username = String($('auraxUser')?.value || '').trim();
  const password = String($('auraxPass')?.value || '');
  $('loginError')?.classList.add('hidden');
  $('authMessage')?.classList.add('hidden');

  if (!username || !password) {
    showMessage('Libertag kullanıcı adı ve şifresi gerekli.');
    return;
  }

  if (button) {
    button.disabled = true;
    button.dataset.originalText ||= button.textContent;
    button.textContent = 'Libertag hesabı doğrulanıyor…';
  }

  try {
    // 1) Kimlik bilgileri yalnızca Libertag Auth servisine gönderilir.
    const loginResponse = await fetch(`${LIBERTAG_SUPABASE_URL}/functions/v1/username-login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: LIBERTAG_SUPABASE_PUBLISHABLE_KEY
      },
      body: JSON.stringify({ username, password })
    });
    const loginResult = await readJson(loginResponse);
    const libertagSession = loginResult?.session;

    if (!loginResponse.ok || !libertagSession?.access_token || !libertagSession?.refresh_token) {
      throw new Error(loginResult?.error?.message || loginResult?.error || 'Libertag kullanıcı adı veya şifresi doğrulanamadı.');
    }

    // 2) ZBLBS oturumu, GFUE projesine doğrudan setSession ile yüklenmez.
    //    Bridge; Libertag tokenını doğrular ve Beray oturumunu tek kullanımlık hash ile üretir.
    const bridgeResponse = await fetch(`${LIBERTAG_SUPABASE_URL}/functions/v1/aurax-login-bridge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: LIBERTAG_SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${libertagSession.access_token}`
      },
      body: JSON.stringify({ auraAccessToken: libertagSession.access_token, username })
    });
    const bridgeResult = await readJson(bridgeResponse);
    const bridgeData = bridgeResult?.data;

    if (!bridgeResponse.ok || !bridgeData?.tokenHash) {
      const bridgeMessage = bridgeResult?.error?.message || bridgeResult?.error || 'Libertag hesabı Beray Eğitim ile eşleştirilemedi.';
      throw new Error(bridgeMessage);
    }

    // 3) Tek kullanımlık token yalnızca Beray Eğitim'in kendi Supabase istemcisinde doğrulanır.
    const { data: verified, error: verifyError } = await supabaseClient.auth.verifyOtp({
      token_hash: bridgeData.tokenHash,
      type: 'magiclink'
    });
    if (verifyError) throw verifyError;
    if (!verified?.session?.access_token || !verified?.user) {
      throw new Error('Beray Eğitim oturumu oluşturulamadı. Yeniden giriş yap.');
    }

    $('auraxPass').value = '';
    showMessage('Libertag hesabın doğrulandı. Beray Eğitim açılıyor…');
    window.setTimeout(() => { window.location.href = './student.html'; }, 1200);
  } catch (error) {
    console.error('Libertag ile giriş:', error);
    const message = String(error?.message || error || '');
    if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
      showMessage('Libertag bağlantısına ulaşılamadı. İnternet bağlantını kontrol edip tekrar dene.');
    } else {
      showMessage(message || 'Libertag ile giriş yapılamadı.');
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = button.dataset.originalText || 'Libertag hesabımı doğrula →';
    }
  }
});

// Apple ile giriş / kayıt (Beray Eğitim Supabase projesinin OAuth sağlayıcısı)
$('appleBtn')?.addEventListener('click', async () => {
  try {
    const { error } = await supabaseClient.auth.signInWithOAuth({
      provider: 'apple',
      options: { redirectTo: window.location.origin + window.location.pathname }
    });
    if (error) throw error;
  } catch (error) {
    console.error('Apple giriş:', error);
    showMessage('Apple ile giriş başlatılamadı: ' + (error.message || 'Supabase Apple sağlayıcısını kontrol et.'));
  }
});
