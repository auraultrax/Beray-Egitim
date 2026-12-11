
import {
    auth, db, functions, supabaseClient, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY,
    LIBERTAG_SUPABASE_URL, LIBERTAG_SUPABASE_PUBLISHABLE_KEY,
    onAuthStateChanged, signInWithEmailAndPassword,
    createUserWithEmailAndPassword, updateProfile,
    sendPasswordResetEmail, deleteUser, signOut,
    collection, doc, getDoc, getDocs, setDoc, addDoc,
    updateDoc, deleteDoc, runTransaction, query, where,
    orderBy, limit, serverTimestamp, httpsCallable
} from "./supabase-compat.js";
import { READY_CURRICULUM, READY_COURSES, READY_TESTS } from "./curriculum.js";


/* =========================================================
   BERAY - ORTAK YARDIMCILAR
========================================================= */

const $ = (id) => document.getElementById(id);

const path = window.location.pathname.toLowerCase();

const isIndex =
    path.endsWith("index.html") ||
    path === "/" ||
    path.endsWith("/");

const isStudent = path.endsWith("student.html");
const isTeacher = path.endsWith("teacher.html");

const callFunction = async (name, data = {}) => {
    try {
        return await httpsCallable(functions, name)(data);
    } catch (error) {
        const rawCode = String(error?.code || "").replace(/^functions\//, "");
        const defaultMessages = {
            "unauthenticated": "Oturumun doğrulanamadı. Çıkış yapıp yeniden giriş yap.",
            "permission-denied": "Bu işlem için yetki yok. Supabase rolünü ve RLS kurallarını kontrol et.",
            "not-found": "İstenen kayıt bulunamadı.",
            "failed-precondition": error?.message && error.message !== "internal" ? error.message : "Supabase Eğitim kurulumu veya Edge Function eksik. Kurulum dosyalarını kontrol et.",
            "invalid-argument": error?.message && error.message !== "internal" ? error.message : "Gönderilen bilgiler geçersiz.",
            "resource-exhausted": "Çok fazla deneme yapıldı. Biraz sonra tekrar dene."
        };
        let message = defaultMessages[rawCode] || error?.message || "Sunucu işlemi tamamlanamadı.";
        if (rawCode === "internal" || message.toLowerCase() === "internal") {
            if (["getReadyTest", "checkReadyTest"].includes(name)) {
                message = "Hazır test sunucuda açılamadı. Supabase education-actions Edge Function'ını yayımla ve hazır test bankasının function paketinde bulunduğunu doğrula.";
            } else if (["updateStudentProfile", "setStudentGrade"].includes(name)) {
                message = "Profil güncellemesi tamamlanamadı. Supabase education-actions Edge Function günlüklerini ve RLS izinlerini kontrol et.";
            } else if (name === "auraxSignIn") {
                message = "Libertag oturumu doğrulandı ancak Eğitim profili açılamadı. Supabase Eğitim SQL kurulumunu ve kullanıcı profilini kontrol et.";
            } else {
                message = "Sunucu tarafında beklenmeyen bir hata oluştu. Supabase education-actions Edge Function günlüklerini kontrol et.";
            }
        }
        const wrapped = new Error(message);
        wrapped.code = error?.code || rawCode || "unknown";
        wrapped.cause = error;
        console.error(`Supabase Edge Function hatası (${name}):`, error);
        throw wrapped;
    }
};

const CLASS_OPTIONS = ["5","6","7","8","9","10","11","12"];
const LIBERTAG_URL = LIBERTAG_SUPABASE_URL;
const LIBERTAG_KEY = LIBERTAG_SUPABASE_PUBLISHABLE_KEY;
const AVATAR_OPTIONS = {
    "owl-blue": { emoji: "🦉", label: "Mavi baykuş" },
    "cat-white": { emoji: "🐱", label: "Beyaz kedi" },
    "bird-gray": { emoji: "🐦", label: "Gri kuş" },
    "panda-pink": { emoji: "🐼", label: "Panda" },
    "fox-orange": { emoji: "🦊", label: "Tilki" },
    "frog-green": { emoji: "🐸", label: "Kurbağa" }
};
let studentMeetingTicker = null;

function normalizeUsername(value) {
    return String(value || "").trim().toLowerCase();
}

function validUsername(value) {
    return /^[a-zA-Z0-9._-]{3,24}$/.test(String(value || ""));
}

async function checkLibertagUsernameAvailability(username) {
    try {
        const response = await fetch(`${LIBERTAG_URL}/functions/v1/username-available`, {
            method: "POST",
            headers: { "Content-Type": "application/json", apikey: LIBERTAG_KEY, Authorization: `Bearer ${LIBERTAG_KEY}` },
            body: JSON.stringify({ username })
        });
        if (!response.ok) {
            console.warn("Libertag kullanıcı adı kontrolü yapılamadı:", response.status);
            return null;
        }
        const result = await response.json();
        return typeof result?.available === "boolean" ? result.available : null;
    } catch (error) {
        console.warn("Libertag kullanıcı adı kontrolü yapılamadı:", error);
        return null;
    }
}


function avatarInfo(profile = {}) {
    const id = AVATAR_OPTIONS[profile.avatarId] ? profile.avatarId : "";
    return id ? { id, ...AVATAR_OPTIONS[id] } : { id: "", emoji: String(profile.name || "B").trim().charAt(0).toUpperCase() || "B", label: "Beray öğrencisi" };
}

function applyAvatar(element, profile = {}, baseClass = "avatar") {
    if (!element) return;
    const info = avatarInfo(profile);
    element.className = `${baseClass}${info.id ? ` ${info.id}` : ""}`;
    element.textContent = info.emoji;
    element.setAttribute("aria-label", info.label);
}

function turkishDateTime(value) {
    const date = value?.toDate ? value.toDate() : (value instanceof Date ? value : new Date(value));
    if (Number.isNaN(date.getTime())) return "Tarih belirtilmedi";
    return new Intl.DateTimeFormat("tr-TR", {
        timeZone: "Europe/Istanbul", dateStyle: "full", timeStyle: "short"
    }).format(date);
}

function meetingMillis(meeting) {
    const value = meeting?.startsAt;
    const date = value?.toDate ? value.toDate() : (value instanceof Date ? value : new Date(value));
    return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function openPdfPreview(url, title = "PDF Ön İzleme") {
    let parsed;
    try { parsed = new URL(String(url || "")); } catch { toast("PDF bağlantısı geçerli değil."); return; }
    if (parsed.protocol !== "https:") { toast("PDF bağlantısı yalnızca HTTPS olabilir."); return; }
    const modal = $("pdfPreviewModal");
    const frame = $("pdfPreviewFrame");
    const titleElement = $("pdfPreviewTitle");
    const fallback = $("pdfPreviewFallback");
    if (!modal || !frame || !fallback) {
        window.open(parsed.href, "_blank", "noopener,noreferrer");
        return;
    }
    titleElement.textContent = title || "PDF Ön İzleme";
    fallback.href = parsed.href;
    frame.src = `https://docs.google.com/gview?embedded=1&url=${encodeURIComponent(parsed.href)}`;
    show(modal);
}

function studentBadges(profile = {}) {
    const badges = [];
    const points = Number(profile.points || 0);
    const testCount = Array.isArray(profile.completedTests) ? profile.completedTests.length : Number(profile.completedTestsCount || 0);
    const lessonCount = Array.isArray(profile.completedLessons) ? profile.completedLessons.length : Number(profile.completedLessonsCount || 0);
    if (points >= 100) badges.push("⭐ Puan Avcısı");
    if (points >= 500) badges.push("🏆 Yıldız Öğrenci");
    if (testCount >= 10) badges.push("📝 Test Ustası");
    if (lessonCount >= 10) badges.push("📚 İstikrarlı Öğrenci");
    if (!badges.length) badges.push("🌱 Yeni Başlangıç");
    return badges.slice(0, 3);
}

function classLabel(value) {
    return value ? `${value}. Sınıf` : "Tüm Sınıflar";
}

function courseMatchesStudent(item) {
    const grade = String(item.grade || "");
    const selected = String(studentState.profile?.grade || "");
    return !grade || !selected || grade === selected;
}


function show(element) {
    if (element) element.classList.remove("hidden");
}


function hide(element) {
    if (element) element.classList.add("hidden");
}


function escapeHTML(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

// Savunma katmanı: bağlantılar yalnızca https olabilir (javascript:, data: vb. engellenir).
function safeUrl(value) {
    try {
        const u = new URL(String(value ?? ""));
        return u.protocol === "https:" ? escapeHTML(u.href) : "#";
    } catch {
        return "#";
    }
}

function authErrorMessage(error) {

    const messages = {

        "auth/invalid-credential":
            "E-posta veya şifre yanlış.",

        "auth/email-already-in-use":
            "Bu e-posta zaten kayıtlı.",

        "auth/invalid-email":
            "Geçerli bir e-posta adresi gir.",

        "auth/weak-password":
            "Şifre en az 6 karakter olmalı.",

        "auth/network-request-failed":
            "İnternet bağlantısını kontrol et.",

        "auth/too-many-requests":
            "Çok fazla deneme yapıldı. Biraz sonra tekrar dene.",

        "auth/operation-not-allowed":
            "Supabase Authentication ayarlarında e-posta/şifre girişi etkin değil.",
        "auth/email-not-confirmed":
            "E-posta doğrulaması gerekli. Gelen kutundaki bağlantıyı açıp sonra giriş yap.",

        "auth/api-key-not-valid":
            "Supabase bağlantı anahtarı geçersiz. supabase-compat.js ayarlarını kontrol et.",

        "auth/internal-error":
            "Giriş sunucusu beklenmeyen bir hata döndürdü. Supabase Authentication ayarlarını kontrol et.",

    };

    const code = String(error?.code || "").toLowerCase();
    const supabaseMessages = {
        "invalid_credentials": "E-posta veya şifre yanlış.",
        "email_not_confirmed": "E-posta doğrulaması gerekli. Gelen kutundaki bağlantıyı açıp sonra giriş yap.",
        "email_exists": "Bu e-posta zaten kayıtlı. Giriş yapmayı veya şifre yenilemeyi dene.",
        "user_already_exists": "Bu e-posta zaten kayıtlı. Giriş yapmayı veya şifre yenilemeyi dene.",
        "weak_password": "Şifre en az 6 karakter olmalı ve daha güçlü seçilmeli.",
        "signup_disabled": "Supabase Authentication kayıt işlemini kapatmış. E-posta/şifre kayıt ayarını kontrol et.",
        "over_email_send_rate_limit": "Çok fazla doğrulama e-postası istendi. Biraz bekleyip tekrar dene.",
        "email_address_invalid": "Geçerli bir e-posta adresi gir.",
        "user_banned": "Bu hesap şu anda giriş yapamıyor. Destekle iletişime geç."
    };
    if (error?.code === "username/already-exists") return error.message;
    if (code.includes("permission-denied") && /username/i.test(String(error?.message || ""))) return "Bu kullanıcı adı zaten seçilmiş. Başka bir ad dene.";
    return messages[error.code]
        || supabaseMessages[code]
        || error.message
        || "Bir hata oluştu.";

}


function toast(message, area = "student") {

    const element =
        area === "teacher"
            ? $("teacherToast")
            : $("studentToast");

    if (!element) return;

    element.textContent = message;

    element.classList.add("show");

    clearTimeout(element._timer);

    element._timer = setTimeout(() => {
        element.classList.remove("show");
    }, 2800);

}


/* =========================================================
   INDEX - GİRİŞ / KAYIT
========================================================= */

if (isIndex && $("loginForm")) {

    const loginTab = $("loginTab");
    const registerTab = $("registerTab");
    const loginForm = $("loginForm");
    const registerForm = $("registerForm");

    loginTab?.addEventListener("click", () => {

        loginTab.classList.add("active");
        registerTab.classList.remove("active");

        show(loginForm);
        hide(registerForm);

        if ($("authTitle")) {
            $("authTitle").textContent = "Hoş Geldin";
        }

        if ($("authDesc")) {
            $("authDesc").textContent =
                "Beray Eğitim Platformu'na giriş yap";
        }

    });


    registerTab?.addEventListener("click", () => {

        registerTab.classList.add("active");
        loginTab.classList.remove("active");

        hide(loginForm);
        show(registerForm);

        if ($("authTitle")) {
            $("authTitle").textContent = "Hesap Oluştur";
        }

        if ($("authDesc")) {
            $("authDesc").textContent =
                "Beray ailesine katıl";
        }

    });


    /* GİRİŞ */

    loginForm.addEventListener("submit", async (event) => {

        event.preventDefault();

        const errorBox = $("loginError");

        hide(errorBox);

        const email =
            $("loginEmail")
                ?.value
                .trim()
                .toLowerCase();

        const password =
            $("loginPassword")
                ?.value || "";


        if (!email || !password) {

            if (errorBox) {

                errorBox.textContent =
                    "E-posta ve şifre gerekli.";

                show(errorBox);

            }

            return;
        }


        try {

            await signInWithEmailAndPassword(
                auth,
                email,
                password
            );

        } catch (error) {

            console.error(
                "Giriş hatası:",
                error
            );

            if (errorBox) {

                errorBox.textContent =
                    authErrorMessage(error);

                show(errorBox);

            }

        }

    });


    /* KAYIT */

    registerForm.addEventListener("submit", async (event) => {

        event.preventDefault();

        const errorBox = $("authMessage");
        hide(errorBox);

        // Alanları doğrudan form üzerinden oku; böylece ID/value uyuşmazlığına karşı daha dayanıklı olur.
        const getValue = (id) => {
            const field = $(id);
            return field ? String(field.value ?? "").trim() : "";
        };

        const name = getValue("registerName");
        const username = getValue("registerUsername");
        const usernameLower = normalizeUsername(username);
        const email = getValue("registerEmail").toLowerCase();
        const password = $("registerPassword")?.value ?? "";
        const confirmPassword = $("registerPasswordConfirm")?.value ?? "";
        const terms = $("terms");
        const privacyConsent = $("privacyConsent");

        const showError = (message, field = null) => {
            if (errorBox) {
                errorBox.textContent = message;
                show(errorBox);
            }
            field?.focus();
        };

        if (!name) {
            showError("Ad Soyad alanını doldur.", $("registerName"));
            return;
        }

        if (!validUsername(username)) {
            showError("Kullanıcı adı 3–24 karakter olmalı; yalnızca harf, sayı, nokta, tire ve alt çizgi kullan.", $("registerUsername"));
            return;
        }

        if (!email) {
            showError("E-posta alanını doldur.", $("registerEmail"));
            return;
        }

        if (!password) {
            showError("Şifre alanını doldur.", $("registerPassword"));
            return;
        }

        if (!confirmPassword) {
            showError("Şifre Tekrar alanını doldur.", $("registerPasswordConfirm"));
            return;
        }

        if (!terms?.checked) {
            showError("Kayıt olmak için kullanım şartlarını kabul et.", terms);
            return;
        }

        if (!privacyConsent?.checked) {
            showError("Devam etmek için KVKK Aydınlatma Bildirimini okuduğunu onayla.", privacyConsent);
            return;
        }

        if (name.length < 2) {
            showError("Ad soyad en az 2 karakter olmalı.", $("registerName"));
            return;
        }

        if (password.length < 6) {
            showError("Şifre en az 6 karakter olmalı.", $("registerPassword"));
            return;
        }

        if (password !== confirmPassword) {
            showError("Şifreler eşleşmiyor.", $("registerPasswordConfirm"));
            return;
        }

        let newCredential = null;
        try {
            // Beray ve Libertag aynı hesap havuzunu kullanır; kullanıcı adı Libertag kayıtlarına karşı kontrol edilir.
            // Kontrol erişilemiyorsa aynı adın iki platformda ayrışmaması için kayıt güvenli biçimde durdurulur.
            const foreverAvailable = await checkLibertagUsernameAvailability(usernameLower);
            if (foreverAvailable === false) {
                showError("Bu kullanıcı adı zaten alınmış (Libertag'de kayıtlı olabilir). Libertag hesabın varsa Libertag ile giriş yap.", $("registerUsername"));
                return;
            }
            if (foreverAvailable === null) {
                showError("Kullanıcı adı kontrolü şu anda yapılamıyor. Biraz sonra tekrar dene.", $("registerUsername"));
                return;
            }

            window.__BERAY_SIGNUP_IN_PROGRESS = true;
            newCredential = await createUserWithEmailAndPassword(auth, email, password, {
                displayName: name, username, usernameLower,
                educationSignup: true, termsAccepted: true, privacyNoticeAccepted: true,
                termsVersion: "beray-terms-v1", privacyNoticeVersion: "beray-kvkk-v3"
            });
            const supabaseUser = newCredential.user;
            if (newCredential.needsEmailConfirmation || !supabaseUser) {
                window.__BERAY_SIGNUP_IN_PROGRESS = false;
                if (errorBox) {
                    errorBox.textContent = "Kayıt başlatıldı. E-posta adresine gönderilen doğrulama bağlantısını aç; ardından aynı e-posta ve şifreyle giriş yap. Gelen kutusunda yoksa spam klasörünü de kontrol et.";
                    show(errorBox);
                }
                return;
            }
            await updateProfile(supabaseUser, { displayName: name });
            // The education_create_profile_for_auth_user SQL trigger prepares the profile and
            // username claim securely when the Auth account is created.
            await setDoc(doc(db, "users", supabaseUser.uid), {
                uid: supabaseUser.uid, name, username, usernameLower, email,
                role: "student", points: 0, completedLessons: [], completedTests: [],
                avatarId: "owl-blue", createdAt: serverTimestamp()
            }, { merge: true });

            window.__BERAY_SIGNUP_IN_PROGRESS = false;
            window.location.href = "./student.html";
        } catch (error) {
            window.__BERAY_SIGNUP_IN_PROGRESS = false;
            console.error("Kayıt hatası:", error);
            if (newCredential?.user) {
                // Kullanıcı adı veya profil yazımı başarısızsa yetim Auth kaydı bırakma.
                await deleteUser(newCredential.user).catch((cleanupError) => console.warn("Yetim hesap temizlenemedi:", cleanupError));
            }
            if (errorBox) {
                errorBox.textContent = error?.code === "username/already-exists"
                    ? error.message
                    : authErrorMessage(error);
                show(errorBox);
            }
        }

    });


    /* ŞİFRE GÖSTER */

    $("showLoginPassword")?.addEventListener(
        "click",
        () => {

            const input =
                $("loginPassword");

            input.type =
                input.type === "password"
                    ? "text"
                    : "password";

        }
    );


    $("showRegisterPassword")?.addEventListener(
        "click",
        () => {

            const input =
                $("registerPassword");

            input.type =
                input.type === "password"
                    ? "text"
                    : "password";

        }
    );


    /* ŞİFRE SIFIRLAMA MODALI */

    $("forgotPassword")?.addEventListener(
        "click",
        () => {

            show($("forgotModal"));

            const email =
                $("loginEmail")
                    ?.value
                    ?.trim();

            if (email && $("resetEmail")) {
                $("resetEmail").value = email;
            }

        }
    );


    $("closeForgotModal")?.addEventListener(
        "click",
        () => hide($("forgotModal"))
    );


    $("forgotModal")?.addEventListener(
        "click",
        (event) => {

            if (
                event.target ===
                $("forgotModal")
            ) {

                hide($("forgotModal"));

            }

        }
    );


    $("resetButton")?.addEventListener(
        "click",
        async () => {

            const email =
                $("resetEmail")
                    ?.value
                    ?.trim()
                    ?.toLowerCase();


            if (!email) {

                $("resetMessage").textContent =
                    "E-posta adresini gir.";

                return;

            }


            try {

                await sendPasswordResetEmail(
                    auth,
                    email
                );


                $("resetMessage").textContent =
                    "Şifre yenileme bağlantısı gönderildi.";

            } catch (error) {

                $("resetMessage").textContent =
                    authErrorMessage(error);

            }

        }
    );

}



/* =========================================================
   MEVCUT HESAPLAR İÇİN KVKK BİLDİRİMİ VE ONAY KAYDI
========================================================= */
const privacyAcknowledgementOverlay = $("privacyAcknowledgementOverlay");
const privacyAcknowledgementButton = $("savePrivacyAcknowledgement");

privacyAcknowledgementButton?.addEventListener("click", async () => {
    const termsAccepted = $("privacyAckTerms")?.checked === true;
    const noticeAcknowledged = $("privacyAckRead")?.checked === true;
    const errorBox = $("privacyAckError");

    if (!termsAccepted || !noticeAcknowledged) {
        if (errorBox) errorBox.textContent = "Devam etmek için iki kutuyu da ayrı ayrı işaretlemelisin.";
        return;
    }

    privacyAcknowledgementButton.disabled = true;
    privacyAcknowledgementButton.textContent = "Kayıt ediliyor...";
    if (errorBox) errorBox.textContent = "";

    try {
        const { error } = await supabaseClient.rpc("education_acknowledge_consent", {
            p_terms_version: "beray-terms-v1",
            p_privacy_notice_version: "beray-kvkk-v3",
            p_terms_accepted: true,
            p_privacy_notice_acknowledged: true
        });
        if (error) throw error;
        window.location.reload();
    } catch (error) {
        console.error("KVKK aydınlatma kaydı yazılamadı:", error);
        if (errorBox) errorBox.textContent = "Onay kaydı Supabase'e yazılamadı. Bağlantı ve izinler kontrol edilmeden devam edemezsin.";
        privacyAcknowledgementButton.disabled = false;
        privacyAcknowledgementButton.textContent = "Yeniden dene";
    }
});

async function ensureEducationPrivacyAcknowledgement(user) {
    if (!privacyAcknowledgementOverlay) return true;
    const errorBox = $("privacyAckError");
    const { data, error } = await supabaseClient
        .from("education_consent_logs")
        .select("id")
        .eq("auth_uid", user.uid)
        .eq("privacy_notice_version", "beray-kvkk-v3")
        .maybeSingle();

    if (error) {
        privacyAcknowledgementOverlay.classList.remove("hidden");
        if (errorBox) errorBox.textContent = "KVKK kayıt durumu doğrulanamadı. Güvenlik nedeniyle uygulama açılmadı; bağlantıyı kontrol edip tekrar dene.";
        const button = $("savePrivacyAcknowledgement");
        if (button) button.disabled = true;
        return false;
    }

    if (data) {
        privacyAcknowledgementOverlay.classList.add("hidden");
        return true;
    }

    privacyAcknowledgementOverlay.classList.remove("hidden");
    const button = $("savePrivacyAcknowledgement");
    if (button) button.disabled = false;
    return false;
}

/* =========================================================
   OTURUM KONTROLÜ
========================================================= */

onAuthStateChanged(
    auth,
    async (user) => {

        if (window.__BERAY_SIGNUP_IN_PROGRESS) return;

        try {

            if (window.__auraxBusy) return;

            if (!user) {

                if (isStudent) {
                    hide($("studentApp"));
                    hide($("studentLoading"));
                    location.href = "./index.html";
                }

                if (isTeacher) {
                    hide($("teacherApp"));
                    hide($("teacherLoading"));
                    location.href = "./index.html";
                }

                return;

            }


            // Every existing account must explicitly acknowledge the active notice version.
            // The database records the checked boxes, exact notice hash and server-side timestamp.
            const privacyAcknowledged = await ensureEducationPrivacyAcknowledgement(user);
            if (!privacyAcknowledged) return;

            const userSnapshot =
                await getDoc(
                    doc(
                        db,
                        "users",
                        user.uid
                    )
                );


            /*
             * Eski kullanıcıda profil yoksa
             * oluşturmayı dene.
             */
            if (!userSnapshot.exists()) {
                // Aura X hesabı aynı Supabase Auth kimliğini kullanır. Eski Aura X kullanıcılarında
                // eğitim profili henüz yoksa, güvenli RPC ile bağlı Aura X profilini getir ve bağla.
                let linkedProfile = null;
                try {
                    const { data, error } = await supabaseClient.rpc("aurax_get_linked_profile");
                    if (!error && data && typeof data === "object") linkedProfile = data;
                } catch (linkError) {
                    console.warn("Aura X profil bağlantısı kontrol edilemedi:", linkError);
                }

                if (linkedProfile || isIndex) {
                    const linkedName = String(linkedProfile?.displayName || linkedProfile?.name || user.displayName || "Değerli Öğrencimiz").slice(0, 80);
                    await setDoc(
                        doc(db, "users", user.uid),
                        {
                            uid: user.uid,
                            name: linkedName,
                            email: user.email || linkedProfile?.authEmail || "",
                            ...(linkedProfile?.username ? { username: linkedProfile.username, usernameLower: String(linkedProfile.username).toLowerCase(), auraxUsername: linkedProfile.username, provider: "aurax" } : {}),
                            role: "student",
                            points: 0,
                            completedLessons: [],
                            completedTests: [],
                            avatarId: "owl-blue",
                            createdAt: serverTimestamp()
                        }
                    );
                    if (isIndex) {
                        location.href = "./student.html";
                        return;
                    }
                    // Profil yeni oluşturuldu; aşağıdaki normal rol kontrolü ve başlatma devam etsin.
                    await initializeStudent(user, { uid: user.uid, name: linkedName, email: user.email || "", role: "student", points: 0, completedLessons: [], completedTests: [], avatarId: "owl-blue", ...(linkedProfile?.username ? { username: linkedProfile.username, auraxUsername: linkedProfile.username } : {}) });
                    return;
                }

                await signOut(auth);
                return;
            }


            let profile = userSnapshot.data();
            // Aura X sign-up creates the Auth identity before the username profile. Enrich the default
            // Education profile on first login without overwriting an assigned teacher/admin role or points.
            try {
                if (!profile?.username || profile?.provider !== "aurax") {
                    const { data: linked } = await supabaseClient.rpc("aurax_get_linked_profile");
                    if (linked && typeof linked === "object" && linked.username) {
                        profile = {
                            ...profile,
                            uid: user.uid,
                            name: String(linked.displayName || profile.name || user.displayName || linked.username).slice(0, 80),
                            email: user.email || linked.authEmail || profile.email || "",
                            username: linked.username,
                            usernameLower: String(linked.username).toLowerCase(),
                            auraxUsername: linked.username,
                            provider: "aurax"
                        };
                        await setDoc(doc(db, "users", user.uid), profile, { merge: true });
                    }
                }
            } catch (linkError) {
                console.warn("Aura X profil bilgileri eşitlenemedi; mevcut Eğitim profili kullanılacak:", linkError);
            }

            /* GİRİŞ SAYFASINDAN */

            if (isIndex) {

                if (
                    profile.role === "teacher" ||
                    profile.role === "admin"
                ) {

                    location.href =
                        "./teacher.html";

                } else {

                    location.href =
                        "./student.html";

                }

                return;

            }


            /* ÖĞRENCİ */

            if (isStudent) {

                if (
                    profile.role !==
                    "student"
                ) {

                    location.href =
                        "./teacher.html";

                    return;

                }

                await initializeStudent(
                    user,
                    profile
                );

                return;

            }


            /* ÖĞRETMEN / ADMİN */

            if (isTeacher) {

                if (
                    profile.role !== "teacher" &&
                    profile.role !== "admin"
                ) {

                    location.href =
                        "./student.html";

                    return;

                }

                await initializeTeacher(
                    user,
                    profile
                );

            }

        } catch (error) {

            console.error(
                "Auth state hatası:",
                error
            );

            if (isStudent) {
                hide($("studentLoading"));
            }

            if (isTeacher) {
                hide($("teacherLoading"));
            }

            // Sessiz beyaz sayfa yerine gerçek hatayı göster.
            if (isStudent || isTeacher) showFatalError(error);

        }

    }
);

function showFatalError(error) {
    try {
        if ($("beray-fatal")) return;
        const box = document.createElement("div");
        box.id = "beray-fatal";
        box.style.cssText = "position:fixed;inset:0;z-index:99999;display:grid;place-items:center;background:#f5f3ff;padding:24px;font-family:Nunito,system-ui,sans-serif";
        const msg = String(error?.message || error || "Bilinmeyen hata");
        box.innerHTML = `<div style="max-width:520px;background:#fff;border-radius:18px;padding:28px;box-shadow:0 10px 40px rgba(60,40,160,.15);color:#1b1646">
            <h2 style="margin:0 0 8px">Sayfa açılamadı</h2>
            <p style="margin:0 0 12px;color:#5b5780">Bir hata oluştu. Aşağıdaki mesajı destek için kopyalayabilirsin.</p>
            <pre style="white-space:pre-wrap;word-break:break-word;background:#f3f1ff;border-radius:10px;padding:12px;font-size:13px;margin:0 0 16px"></pre>
            <button id="beray-fatal-retry" style="padding:10px 16px;border:0;border-radius:10px;background:#6c4cf5;color:#fff;font-weight:800;cursor:pointer">Yeniden dene</button>
            <button id="beray-fatal-out" style="padding:10px 16px;border:0;border-radius:10px;background:#e9e6ff;color:#1b1646;font-weight:800;cursor:pointer;margin-left:8px">Çıkış yap</button>
        </div>`;
        box.querySelector("pre").textContent = `${msg}${error?.code ? `\n(kod: ${error.code})` : ""}`;
        document.body.appendChild(box);
        $("beray-fatal-retry").onclick = () => location.reload();
        $("beray-fatal-out").onclick = async () => { try { await signOut(auth); } catch (_) {} location.href = "./index.html"; };
    } catch (_) { /* son çare: sessiz kal */ }
}

window.addEventListener("error", (event) => {
    if ((isStudent || isTeacher) && event?.error) showFatalError(event.error);
});
window.addEventListener("unhandledrejection", (event) => {
    if (isStudent || isTeacher) console.error("İşlenmeyen söz hatası:", event.reason);
});


/* =========================================================
   ÖĞRENCİ STATE
========================================================= */

const studentState = {

    user:null,

    profile:null,

    courses:[],

    lessons:[],

    tests:[],

    results:[],

    announcements:[],

    notifications:[],

    meetings:[],

    social:{ friends:[], incoming:[], outgoing:[], transfers:[], searchResults:[] }

};


/* =========================================================
   ÖĞRENCİ BAŞLAT
========================================================= */

async function initializeStudent(
    user,
    profile
) {

    hide($("studentLoading"));

    show($("studentApp"));

    studentState.user =
        user;

    studentState.profile =
        profile;


    const name =
        profile.name ||
        user.displayName ||
        (user.email ? user.email.split("@")[0] : "") ||
        "Değerli Öğrencimiz";


    const initial =
        name
            .charAt(0)
            .toUpperCase();


    if ($("studentName")) {

        $("studentName")
            .textContent =
            name;

    }


    applyAvatar($("studentAvatar"), profile, "avatar");
    applyAvatar($("profileAvatar"), profile, "profile-avatar");
    renderAvatarChoices(profile.avatarId || "owl-blue");


    if ($("profileName")) {

        $("profileName")
            .textContent =
            name;

    }


    if ($("profileEmail")) {

        $("profileEmail")
            .textContent =
            user.email || "";

    }


    if ($("profileEditName")) {
        $("profileEditName").value = profile.name || name || "";
    }
    if ($("profileEditGrade")) {
        $("profileEditGrade").value = profile.grade || "";
    }

    if ($("welcomeName")) {

        $("welcomeName")
            .textContent =
            name;

    }


    const updateStudentIdentity = () => {
        const currentProfile = studentState.profile || {};
        const displayName = currentProfile.name || studentState.user?.displayName || "Öğrenci";
        if ($("studentName")) $("studentName").textContent = displayName;
        if ($("profileName")) $("profileName").textContent = displayName;
        if ($("profileEmail")) $("profileEmail").textContent = studentState.user?.email || "";
        applyAvatar($("studentAvatar"), currentProfile, "avatar");
        applyAvatar($("profileAvatar"), currentProfile, "profile-avatar");
        renderAvatarChoices(currentProfile.avatarId || "owl-blue");
    };

    function renderAvatarChoices(selectedId) {
        document.querySelectorAll("[data-avatar-choice]").forEach((button) => {
            const selected = button.dataset.avatarChoice === selectedId;
            button.setAttribute("aria-pressed", selected ? "true" : "false");
        });
    }

    let selectedAvatarId = AVATAR_OPTIONS[profile.avatarId] ? profile.avatarId : "owl-blue";
    renderAvatarChoices(selectedAvatarId);
    document.querySelectorAll("[data-avatar-choice]").forEach((button) => {
        button.onclick = () => {
            selectedAvatarId = AVATAR_OPTIONS[button.dataset.avatarChoice] ? button.dataset.avatarChoice : "owl-blue";
            renderAvatarChoices(selectedAvatarId);
            toast(`${AVATAR_OPTIONS[selectedAvatarId].label} seçildi. Kaydetmeyi unutma.`, "student");
        };
    });

    const renderClassControls = () => {
        const selected = String(studentState.profile?.grade || "");
        const setup = $("studentClassSetup");
        const select = $("studentClassSelect");
        const courseFilter = $("courseFilter");
        if (select) select.value = selected;
        if (setup) setup.classList.toggle("hidden", !!selected);
        if (courseFilter) {
            courseFilter.innerHTML = `<option value="">${escapeHTML(selected ? classLabel(selected) : "Sınıfım")}</option>` +
                CLASS_OPTIONS.filter(v => v !== selected).map(v => `<option value="${v}">${escapeHTML(classLabel(v))}</option>`).join("") +
                `<option value="all">Tüm Sınıflar</option>`;
            courseFilter.value = selected || "";
        }
    };

    $("saveProfile")?.addEventListener("click", async () => {
        const name = $("profileEditName")?.value?.trim() || "";
        const grade = $("profileEditGrade")?.value || "";
        if (!name || !CLASS_OPTIONS.includes(grade)) {
            toast("Ad soyad ve sınıfı doldur.");
            return;
        }
        try {
            const result = await callFunction("updateStudentProfile", { name, grade, avatarId: selectedAvatarId });
            studentState.profile = { ...studentState.profile, name: result.data.name, grade: result.data.grade, avatarId: result.data.avatarId || selectedAvatarId };
            updateStudentIdentity();
            renderStudentCourses();
            renderStudentTests("all");
            toast("Profilin güncellendi. ✅");
        } catch (error) {
            console.error("Profil güncelleme:", error);
            toast(error?.message || "Profil güncellenemedi.");
        }
    });

    $("studentSearchButton")?.addEventListener("click", searchStudentDirectory);
    $("studentSearchQuery")?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            searchStudentDirectory();
        }
    });

    $("saveStudentClass")?.addEventListener("click", async () => {
        const grade = $("studentClassSelect")?.value || "";
        if (!CLASS_OPTIONS.includes(grade)) { toast("Önce sınıfını seç."); return; }
        try {
            await callFunction("setStudentGrade", { grade });
            studentState.profile = { ...studentState.profile, grade };
            renderClassControls();
            renderStudentCourses();
            renderStudentTests("all");
            toast(`${classLabel(grade)} seçildi.`);
        } catch (error) {
            console.error("Sınıf seçimi:", error);
            toast(error?.message || "Sınıf kaydedilemedi.");
        }
    });

    $("courseFilter")?.addEventListener("change", renderStudentCourses);
    document.querySelectorAll("[data-class-filter]").forEach(button => {
        button.onclick = () => {
            document.querySelectorAll("[data-class-filter]").forEach(b => b.classList.remove("active"));
            button.classList.add("active");
            renderStudentTests("all", button.dataset.classFilter);
        };
    });

    $("closePdfPreview")?.addEventListener("click", () => {
        hide($("pdfPreviewModal"));
        if ($("pdfPreviewFrame")) $("pdfPreviewFrame").src = "about:blank";
    });
    $("pdfPreviewModal")?.addEventListener("click", (event) => {
        if (event.target === $("pdfPreviewModal")) {
            hide($("pdfPreviewModal"));
            if ($("pdfPreviewFrame")) $("pdfPreviewFrame").src = "about:blank";
        }
    });

    $("studentLogout").onclick =
        () => signOut(auth);


    $("studentMenu").onclick =
        () => {

            $("studentSidebar")
                ?.classList
                .toggle("open");

        };


    document
        .querySelectorAll(".student-nav")
        .forEach(button => {

            button.onclick = () => {

                openStudentPage(
                    button.dataset.page,
                    button
                );

            };

        });


    document
        .querySelectorAll("[data-go-page]")
        .forEach(button => {

            button.onclick = () => {

                openStudentPage(
                    button.dataset.goPage
                );

            };

        });


    $("backFromQuiz")?.addEventListener(
        "click",
        () => openStudentPage("tests")
    );


    $("courseSearch")?.addEventListener(
        "input",
        renderStudentCourses
    );


    document
        .querySelectorAll("[data-test-filter]")
        .forEach(button => {

            button.onclick = () => {

                document
                    .querySelectorAll(
                        "[data-test-filter]"
                    )
                    .forEach(
                        b =>
                            b.classList
                            .remove("active")
                    );


                button
                    .classList
                    .add("active");


                renderStudentTests(
                    button.dataset.testFilter
                );

            };

        });


    $("notificationButton")?.addEventListener("click", async () => {
        show($("notificationPanel"));
        const unread = studentState.notifications.some(item => item.read !== true);
        if (!unread || !auth.currentUser) return;
        try {
            await callFunction("markStudentNotificationsRead", {});
            studentState.notifications = studentState.notifications.map(item => ({ ...item, read: true }));
            updateStudentNotifications();
        } catch (error) {
            console.warn("Bildirimler okundu olarak işaretlenemedi:", error);
        }
    });


    $("closeNotificationPanel")
        ?.addEventListener(
            "click",
            () =>
                hide(
                    $("notificationPanel")
                )
        );


    await refreshStudent();

}


/* =========================================================
   ÖĞRENCİ SAYFALARI
========================================================= */

function openStudentPage(
    pageName,
    button = null
) {

    document
        .querySelectorAll(".student-page")
        .forEach(section => {

            section.classList
                .remove("active");

        });


    const section =
        $("student-" + pageName);


    if (section) {

        section
            .classList
            .add("active");

    }


    document
        .querySelectorAll(".student-nav")
        .forEach(item => {

            item.classList
                .remove("active");

        });


    if (button) {

        button
            .classList
            .add("active");

    } else {

        document
            .querySelector(
                `.student-nav[data-page="${pageName}"]`
            )
            ?.classList
            .add("active");

    }


    const titles = {

        dashboard:
            "Ana Sayfa",

        courses:
            "Dersler",

        tests:
            "Testler",

        results:
            "Sonuçlarım",

        announcements:
            "Duyurular",

        meetings:
            "Toplantılar",

        friends:
            "Arkadaşlar",

        profile:
            "Profilim",

        quiz:
            "Test"

    };


    if ($("studentPageTitle")) {

        $("studentPageTitle")
            .textContent =
            titles[pageName] ||
            "Beray";

    }


    $("studentSidebar")
        ?.classList
        .remove("open");

}


/* =========================================================
   ÖĞRENCİ VERİLERİNİ ÇEK
========================================================= */

async function refreshStudent() {

    const uid =
        auth.currentUser?.uid;


    if (!uid) return;


    try {

        const userSnapshot =
            await getDoc(
                doc(
                    db,
                    "users",
                    uid
                )
            );


        if (!userSnapshot.exists()) {
            await signOut(auth);
            return;
        }


        studentState.profile =
            userSnapshot.data();


        const coursesSnapshot =
            await getDocs(
                query(
                    collection(
                        db,
                        "courses"
                    ),
                    orderBy(
                        "createdAt",
                        "desc"
                    ),
                    limit(100)
                )
            );


        const lessonsSnapshot =
            await getDocs(
                query(
                    collection(
                        db,
                        "lessons"
                    ),
                    orderBy(
                        "createdAt",
                        "desc"
                    ),
                    limit(200)
                )
            );


        const testsSnapshot =
            await getDocs(
                query(
                    collection(
                        db,
                        "tests"
                    ),
                    orderBy(
                        "createdAt",
                        "desc"
                    ),
                    limit(100)
                )
            );


        const resultsSnapshot =
            await getDocs(
                query(
                    collection(
                        db,
                        "results"
                    ),
                    where(
                        "studentId",
                        "==",
                        uid
                    ),
                    limit(200)
                )
            );


        const announcementSnapshot =
            await getDocs(
                query(
                    collection(
                        db,
                        "announcements"
                    ),
                    orderBy(
                        "createdAt",
                        "desc"
                    ),
                    limit(50)
                )
            );

        const meetingsSnapshot = await getDocs(query(collection(db, "meetings"), orderBy("startsAt", "asc"), limit(100)));
        const notificationsSnapshot = await getDocs(query(collection(db, "notifications"), where("userId", "==", uid), limit(50)));


        studentState.courses =
            coursesSnapshot.docs.map(
                item => ({
                    id:item.id,
                    ...item.data()
                })
            );


        studentState.lessons =
            lessonsSnapshot.docs.map(
                item => ({
                    id:item.id,
                    ...item.data()
                })
            );


        studentState.tests =
            testsSnapshot.docs.map(
                item => ({
                    id:item.id,
                    ...item.data()
                })
            );


        studentState.results =
            resultsSnapshot.docs
                .map(
                    item => ({
                        id:item.id,
                        ...item.data()
                    })
                )
                .sort(
                    (a,b) =>
                        (
                            b.createdAt?.seconds || 0
                        )
                        -
                        (
                            a.createdAt?.seconds || 0
                        )
                );


        studentState.announcements =
            announcementSnapshot.docs.map(
                item => ({
                    id:item.id,
                    ...item.data()
                })
            );

        studentState.meetings = meetingsSnapshot.docs.map(item => ({ id: item.id, ...item.data() }));
        studentState.notifications = notificationsSnapshot.docs.map(item => ({ id: item.id, ...item.data() }))
            .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

        updateStudentDashboard();

        const setup = $("studentClassSetup");
        const classSelect = $("studentClassSelect");
        const selectedGrade = String(studentState.profile?.grade || "");
        if (setup && classSelect) { classSelect.value = selectedGrade; setup.classList.toggle("hidden", !!selectedGrade); }
        const courseFilter = $("courseFilter");
        if (courseFilter) {
            courseFilter.innerHTML = `<option value="">${escapeHTML(selectedGrade ? classLabel(selectedGrade) : "Sınıfım")}</option>` +
                CLASS_OPTIONS.filter(v => v !== selectedGrade).map(v => `<option value="${v}">${escapeHTML(classLabel(v))}</option>`).join("") +
                `<option value="all">Tüm Sınıflar</option>`;
            courseFilter.value = selectedGrade || "";
        }
        renderStudentCourses();

        renderStudentTests("all");

        renderStudentResults();

        renderStudentAnnouncements();
        renderStudentMeetings();
        updateStudentNotifications();
        await refreshStudentSocial();

    } catch (error) {

        console.error(
            "Öğrenci verileri:",
            error
        );

        toast(
            "Veriler yüklenirken hata oluştu."
        );

    }

}


/* =========================================================
   ÖĞRENCİ DASHBOARD
========================================================= */

function updateStudentDashboard() {

    const profile =
        studentState.profile || {};


    const lessons =
        (
            profile.completedLessons ||
            []
        ).length;


    const tests =
        (
            profile.completedTests ||
            []
        ).length;


    const results =
        studentState.results;


    const average =
        results.length
            ? Math.round(
                results.reduce(
                    (sum,item) =>
                        sum +
                        Number(
                            item.score || 0
                        ),
                    0
                ) /
                results.length
            )
            : 0;


    const values = {

        dashboardLessons:
            lessons,

        dashboardTests:
            tests,

        dashboardAverage:
            average + "%",

        dashboardPoints:
            profile.points || 0,

        profilePoints:
            profile.points || 0,

        profileLessons:
            lessons,

        profileTests:
            tests

    };


    Object
        .entries(values)
        .forEach(
            ([id,value]) => {

                if ($(id)) {

                    $(id)
                        .textContent =
                        value;

                }

            }
        );

    if ($("profileBadges")) {
        $("profileBadges").innerHTML = studentBadges(profile).map(badge => `<span class="profile-badge">${escapeHTML(badge)}</span>`).join("");
    }

}


/* =========================================================
   HAZIR MÜFREDAT
========================================================= */

function renderReadyCurriculumCard(item) {
    const topics = item.topics.map(topic => `<li>${escapeHTML(topic)}</li>`).join("");
    const quiz = (item.quiz || []).map((q, i) => `
        <div class="card" style="padding:12px;margin-top:8px">
            <strong>${i + 1}. ${escapeHTML(q[0])}</strong>
            <details style="margin-top:6px">
                <summary>Cevabı göster</summary>
                <p class="muted" style="margin:8px 0 0">${escapeHTML(q[1])}</p>
            </details>
        </div>`).join("");
    return `
        <article class="card ready-course-card">
            <div class="card-icon">📘</div>
            <span class="eyebrow">${escapeHTML(classLabel(item.grade))} · ${escapeHTML(item.unit)} · ${escapeHTML(item.subject)}</span>
            <h3>${escapeHTML(item.title)}</h3>
            <p class="muted">${escapeHTML(item.summary)}</p>
            ${item.funTip ? `<div class="card" style="padding:10px;margin-top:8px"><strong>${escapeHTML(item.funTip)}</strong></div>` : ""}

            <details open>
                <summary><strong>🧠 Beray'ın Kolay Anlatımı</strong></summary>
                <p class="muted" style="margin-top:10px">${escapeHTML(item.explanation)}</p>
                <strong>Bilmen gerekenler</strong>
                <ul class="muted" style="padding-left:20px">${topics}</ul>
                <strong>💡 Mini örnekler</strong>
                <p class="muted" style="margin-top:6px">${escapeHTML(item.example || "")}</p>
                ${(item.examples || []).slice(0, 6).map((example, i) => `<div class="card" style="padding:10px;margin-top:6px"><strong>${i + 1}.</strong> ${escapeHTML(example)}</div>`).join("")}
            </details>

            <details>
                <summary><strong>📝 Mini Test</strong></summary>
                <div style="margin-top:8px">${quiz || '<p class="muted">Bu ünite için doğrulanmış mini test henüz eklenmedi.</p>'}</div>
            </details>

            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
                <a class="ghost-button" href="${safeUrl(item.source)}" target="_blank" rel="noopener noreferrer">📚 MEB Programı</a>
                ${item.videoUrl ? `<a class="ghost-button" href="${safeUrl(item.videoUrl)}" target="_blank" rel="noopener noreferrer">▶ Resmî Videolar</a>` : ""}
                ${item.fileUrl ? `<a class="ghost-button" href="${safeUrl(item.fileUrl)}" target="_blank" rel="noopener noreferrer">📄 Resmî Ders Kitapları</a>` : ""}
            </div>
            <small class="muted" style="display:block;margin-top:10px">Resmî PDF/video dosyasına özel bağlantı doğrulanmadığında tahmin yapılmaz; düğmeler MEB'in resmî kataloglarına gider.</small>
        </article>`;
}

/* =========================================================
   DERSLER
========================================================= */

function renderStudentCourses() {

    const container =
        $("studentCourses");


    if (!container) return;


    const search =
        (
            $("courseSearch")
                ?.value ||
            ""
        )
        .trim()
        .toLowerCase();


    const selectedFilter = $("courseFilter")?.value || String(studentState.profile?.grade || "");
    const courses =
        studentState.courses
            .filter(course => {
                const F = window.BERAY_FOLDERS?.courses;
                if (F?.subject) return String(course.grade || F.grade) === F.grade && (!course.subject || course.subject === F.subject);
                const grade = String(course.grade || "");
                return selectedFilter === "all" || !selectedFilter || !grade || grade === selectedFilter;
            })
            .filter(
                course => {

                    const title =
                        String(
                            course.title || ""
                        )
                        .toLowerCase();


                    const description =
                        String(
                            course.description || ""
                        )
                        .toLowerCase();


                    return !search ||
                        title.includes(search) ||
                        description.includes(search);

                }
            );


    const completed =
        studentState.profile
            ?.completedLessons ||
        [];


    const makeCard =
        course => `

        <article class="card">

            <div class="card-icon">
                ${escapeHTML(course.icon || "📚")}
            </div>
            <span class="eyebrow">${escapeHTML(classLabel(course.grade))}</span>
            <h3>
                ${escapeHTML(
                    course.title ||
                    "Ders"
                )}
            </h3>

            <p class="muted">
                ${escapeHTML(
                    course.description ||
                    ""
                )}
            </p>

            ${
                course.videoUrl
                    ? `
                    <a
                        class="ghost-button"
                        href="${safeUrl(course.videoUrl)}"
                        target="_blank"
                        rel="noopener noreferrer">

                        ▶ Videoyu Aç

                    </a>
                    `
                    : ""
            }

            ${
                course.fileUrl
                    ? `
                    <button type="button" class="ghost-button" data-pdf-url="${safeUrl(course.fileUrl)}" data-pdf-title="${escapeHTML(course.title || "Ders PDF'i")}">📄 Bu PDF Aç</button>
                    `
                    : ""
            }

            ${course.wordwallUrl ? `<a class="ghost-button" href="${safeUrl(course.wordwallUrl)}" target="_blank" rel="noopener noreferrer">🎮 Wordwall</a>` : ""}

            ${(() => { const courseLessons = studentState.lessons.filter(lesson => lesson.courseId === course.id); return courseLessons.length ? `<details class="course-unit-list"><summary>📚 Üniteler / Konular (${courseLessons.length})</summary><div class="stack" style="margin-top:10px">${courseLessons.map(lesson => `<article class="card unit-mini-card"><strong>${escapeHTML(lesson.unit || lesson.title || "Konu")}</strong>${lesson.body ? `<p class="muted">${escapeHTML(lesson.body)}</p>` : ""}${lesson.fileUrl ? `<button type="button" class="ghost-button" data-pdf-url="${safeUrl(lesson.fileUrl)}" data-pdf-title="${escapeHTML(lesson.unit || lesson.title || "Konu PDF'i")}">📄 Bu PDF Aç</button>` : ""}${lesson.videoUrl ? `<a class="ghost-button" href="${safeUrl(lesson.videoUrl)}" target="_blank" rel="noopener noreferrer">▶ Videoyu Aç</a>` : ""}</article>`).join("")}</div></details>` : ""; })()}

            <button
                class="ghost-button"
                data-complete-course="${course.id}">

                ${
                    completed.includes(course.id)
                        ? "Tamamlandı ✓"
                        : "Dersi Tamamla"
                }

            </button>

        </article>

    `;


    const ready = READY_CURRICULUM.filter(item => {
        const F = window.BERAY_FOLDERS?.courses;
        if (F?.subject) return String(item.grade) === F.grade && item.subject === F.subject;
        if (selectedFilter !== "all" && selectedFilter && String(item.grade) !== String(selectedFilter)) return false;
        return !search || item.title.toLowerCase().includes(search) || item.summary.toLowerCase().includes(search) || item.subject.toLowerCase().includes(search);
    });

    const courseItems = [
        ...courses.map(course => ({ grade: String(course.grade || ""), html: makeCard(course) })),
        ...ready.map(item => ({ grade: String(item.grade || ""), html: renderReadyCurriculumCard(item) }))
    ];
    const groups = {};
    courseItems.forEach(item => { (groups[item.grade || "all"] ||= []).push(item); });
    const groupKeys = Object.keys(groups).sort((a, b) => {
        if (a === "all") return 1;
        if (b === "all") return -1;
        return Number(a) - Number(b);
    });
    container.innerHTML =
        groupKeys.map(key => `
            <div style="grid-column:1/-1">
                <div class="section-head" style="margin-top:16px;margin-bottom:4px">
                    <div><span class="kicker">🎓 SINIF</span><h2>${escapeHTML(key === "all" ? "Tüm Sınıflar" : classLabel(key))}</h2></div>
                </div>
            </div>
            ${groups[key].map(item => item.html).join("")}
        `).join("")
        ||
        `
        <div class="card">

            <h3>
                Ders bulunamadı
            </h3>

            <p class="muted">
                Henüz yayınlanmış ders bulunmuyor.
            </p>

        </div>
        `;


    if ($("dashboardCourses")) {

        $("dashboardCourses").innerHTML =
            studentState.courses
                .slice(0,3)
                .map(makeCard)
                .join("")
            ||
            `
            <div class="card">

                <h3>
                    Henüz ders yok
                </h3>

                <p class="muted">
                    Öğretmenin ders eklediğinde
                    burada görünecek.
                </p>

            </div>
            `;

    }


    document.querySelectorAll("[data-pdf-url]").forEach(button => {
        button.onclick = () => openPdfPreview(button.dataset.pdfUrl, button.dataset.pdfTitle || "PDF Ön İzleme");
    });

    document
        .querySelectorAll(
            "[data-complete-course]"
        )
        .forEach(
            button => {

                button.onclick =
                    () =>
                        completeStudentCourse(
                            button
                                .dataset
                                .completeCourse
                        );

            }
        );

}


async function completeStudentCourse(courseId) {

    if (!auth.currentUser?.uid || !courseId) return;

    try {
        const result = await callFunction("completeCourse", { courseId });
        toast(
            result.data?.alreadyCompleted
                ? "Bu ders zaten tamamlandı."
                : "Ders tamamlandı. +10 puan ⭐"
        );
        await refreshStudent();
    } catch (error) {
        console.error("Ders tamamlama:", error);
        toast(error?.message || "Ders tamamlanamadı.");
    }
}


/* =========================================================
   TESTLER
========================================================= */

function renderStudentTests(
    filter = "all",
    classMode = "mine"
) {

    const container =
        $("studentTests");


    if (!container) return;


    const results =
        studentState.results;


    const savedTests = Array.isArray(studentState.tests) ? studentState.tests : []; // Veriler Supabase education_records içinden gelir.
    const selectedGrade = String(studentState.profile?.grade || "");
    const FT = window.BERAY_FOLDERS?.tests;
    const readyTests = READY_TESTS.filter(test => FT?.subject ? (String(test.grade) === FT.grade && test.subject === FT.subject) : (!selectedGrade || String(test.grade) === selectedGrade));
    const mergedTests = [...readyTests, ...savedTests];

    let tests = mergedTests.filter(test => {
        if (FT?.subject) return String(test.grade || FT.grade) === FT.grade && (!test.subject || test.subject === FT.subject);
        const grade = String(test.grade || "");
        const selected = String(studentState.profile?.grade || "");
        return classMode !== "mine" || !selected || !grade || grade === selected;
    });


    if (filter === "new") {
        tests = tests.filter(test => !results.some(result => result.testId === test.id));
    }

    if (filter === "done") {
        tests = tests.filter(test => results.some(result => result.testId === test.id));
    }


    container.innerHTML =
        tests
            .map(
                test => {

                    const previous =
                        results.find(
                            result =>
                                result.testId ===
                                test.id
                        );


                    return `

                    <article class="test-item">

                        <div>

                            <span class="eyebrow">
                                BERAY TEST
                            </span>

                            <h3>
                                ${escapeHTML(
                                    `${test.isReadyCurriculumTest ? "🧠 " : ""}${test.title || "Test"}`
                                )}
                            </h3>

                            <p class="muted">
                                ${escapeHTML(
                                    test.description ||
                                    ""
                                )}
                            </p>

                            <small class="muted">

                                ${
                                    (
                                        test.questions ||
                                        []
                                    ).length
                                }
                                soru

                            </small>

                        </div>


                        <div
                            class="test-action">

                            ${
                                previous
                                ?
                                `
                                <span class="score-pill">

                                    Sonuç:
                                    ${previous.score}%

                                </span>
                                `
                                :
                                ""
                            }


                            <button
                                class="primary-button"
                                data-start-test="${test.id}">

                                ${
                                    previous
                                        ? "Tekrar Çöz"
                                        : "Teste Başla"
                                }

                            </button>

                        </div>

                    </article>

                    `;

                }
            )
            .join("")
        ||
        `
        <div class="card">

            <h3>
                Test bulunamadı
            </h3>

            <p class="muted">
                Henüz yayınlanmış test yok.
            </p>

        </div>
        `;


    document
        .querySelectorAll(
            "[data-start-test]"
        )
        .forEach(button => {

            button.onclick =
                () => {

                    const test =
                        [...READY_TESTS, ...studentState.tests]
                            .find(
                                item =>
                                    item.id ===
                                    button.dataset
                                        .startTest
                            );


                    startStudentQuiz(
                        test
                    );

                };

        });


    if ($("dashboardTestsList")) {

        $("dashboardTestsList")
            .innerHTML =
            [...READY_TESTS, ...studentState.tests]
                .filter(test => !studentState.profile?.grade || String(test.grade || "") === String(studentState.profile.grade || ""))
                .slice(0,3)
                .map(
                    test => `

                    <article
                        class="test-item">

                        <div>

                            <h3>
                                ${escapeHTML(
                                    `${test.isReadyCurriculumTest ? "🧠 " : ""}${test.title}`
                                )}
                            </h3>

                            <p class="muted">
                                ${
                                    (
                                        test.questions
                                        || []
                                    ).length
                                } soru
                            </p>

                        </div>

                        <button
                            class="primary-button"
                            data-dashboard-test="${test.id}">

                            Başla

                        </button>

                    </article>

                    `
                )
                .join("");

        document
            .querySelectorAll(
                "[data-dashboard-test]"
            )
            .forEach(button => {

                button.onclick =
                    () => {

                        const test =
                            [...READY_TESTS, ...studentState.tests]
                                .find(
                                    item =>
                                        item.id ===
                                        button.dataset
                                            .dashboardTest
                                );

                        startStudentQuiz(test);

                    };

            });

    }

}


/* =========================================================
   QUIZ
========================================================= */

async function startStudentQuiz(test) {

    const isReadyTest = Boolean(test?.isReadyCurriculumTest);

    if (test && isReadyTest) {
        try {
            const res = await callFunction("getReadyTest", { testId: test.id });
            test = { ...test, questions: res.data?.questions || [] };
        } catch (err) {
            console.error("Hazır test açma:", err);
            toast(err?.message || "Test yüklenemedi. Supabase education-actions Edge Function ve hazır test bankası kurulumunu kontrol et.");
            return;
        }
    }

    if (!test || !Array.isArray(test.questions) || !test.questions.length) {
        toast("Bu testte henüz soru yok.");
        return;
    }

    openStudentPage("quiz");

    let currentQuestion = 0;
    const answers = [];
    let locked = false;

    const renderQuestion = () => {
        locked = false;
        const question = test.questions[currentQuestion];
        const total = test.questions.length;

        $("quizBox").innerHTML = `
            <div class="quiz-top">
                <div>
                    <span class="eyebrow">TEST</span>
                    <h1>${escapeHTML(test.title)}</h1>
                    ${test.joke ? `<p class="muted" style="margin-top:6px">🥶 ${escapeHTML(test.joke)}</p>` : ""}
                </div>
                <strong>${currentQuestion + 1} / ${total}</strong>
            </div>
            <div class="quiz-progress">
                <div class="quiz-progress-bar" style="width:${((currentQuestion + 1) / total) * 100}%;"></div>
            </div>
            <div class="quiz-question">
                <h2>${escapeHTML(question.question)}</h2>
                <div class="quiz-answers">
                    ${(question.options || []).map((option, index) => `
                        <button class="answer" data-answer="${index}">
                            <span>${String.fromCharCode(65 + index)}</span>
                            ${escapeHTML(option)}
                        </button>
                    `).join("")}
                </div>
            </div>
        `;

        document.querySelectorAll("[data-answer]").forEach(button => {
            button.onclick = () => {
                if (locked) return;
                locked = true;

                const selected = Number(button.dataset.answer);
                answers[currentQuestion] = selected;

                document.querySelectorAll("[data-answer]").forEach(item => {
                    item.disabled = true;
                    if (Number(item.dataset.answer) === selected) item.classList.add("selected");
                });

                const next = document.createElement("button");
                next.className = "primary-button";
                next.style.marginTop = "20px";
                next.textContent = currentQuestion === total - 1 ? "Testi Bitir" : "Sonraki Soru";
                next.onclick = () => {
                    currentQuestion++;
                    if (currentQuestion < total) renderQuestion();
                    else finishQuiz();
                };
                $("quizBox").appendChild(next);
            };
        });
    };

    const finishQuiz = async () => {
        const total = test.questions.length;
        if (!auth.currentUser?.uid) return;

        try {
            $("quizBox").innerHTML = `
                <div class="quiz-result">
                    <div class="result-icon">⏳</div>
                    <h1>Sonuç hesaplanıyor…</h1>
                    <p class="muted">Cevapların güvenli şekilde kontrol ediliyor.</p>
                </div>
            `;

            let data;
            if (isReadyTest) {
                const result = await callFunction("checkReadyTest", { testId: test.id, answers });
                data = result.data || {};
            } else {
                const result = await callFunction("submitTest", { testId: test.id, answers });
                data = result.data || {};
            }
            const score = Number(data.score || 0);
            const correct = Number(data.correct || 0);
            const pointsAwarded = Number(data.pointsAwarded || 0);
            const wrongFocus = isReadyTest ? (Array.isArray(data.wrongFocus) ? data.wrongFocus : []) : [];

            const feedback = score >= 90
                ? "🔥 Konuyu çok sağlam kavramışsın. Şimdi zorlayıcı sorulara geçebilirsin."
                : score >= 80
                    ? "💪 Temel çok iyi. Birkaç ayrıntıyı daha oturtursan konu iyice kapanır."
                    : score >= 60
                        ? "🧠 Konunun ana fikri var ama bazı noktalar karışıyor. Özellikle yanlış yaptığın başlıklara tekrar bak."
                        : "📚 Bu konu için kısa bir tekrar şart. Önce özet noktaları oku, sonra testi yeniden çöz.";
            const focusText = wrongFocus.length
                ? `<p class="muted" style="margin-top:10px"><strong>🔎 Şunlara iyi bak:</strong> ${escapeHTML(wrongFocus.slice(0, 4).join(" • "))}</p>`
                : `<p class="muted" style="margin-top:10px">✅ Yanlış odak alanı çıkmadı. Konuyu bir kez daha kendi cümlelerinle anlatmayı dene.</p>`;

            $("quizBox").innerHTML = `
                <div class="quiz-result">
                    <div class="result-icon">${score >= 80 ? "🏆" : score >= 50 ? "⭐" : "📚"}</div>
                    <h1>Test Tamamlandı</h1>
                    <p class="muted">${correct} / ${total} doğru cevap • ${total - correct} yanlış</p>
                    <strong class="big-score">${score}%</strong>
                    <p>${escapeHTML(feedback)}</p>
                    ${focusText}
                    ${test.joke ? `<p class="yellow-text">🥶 ${escapeHTML(test.joke)}</p>` : ""}
                    ${isReadyTest ? '<p class="yellow-text">🧠 Öğrenme testi — amaç konuyu gerçekten kavramanı görmek.</p>' : `<p class="yellow-text">+${pointsAwarded} puan</p>`}
                    <button id="quizReturn" class="primary-button">Testlere Dön</button>
                </div>
            `;

            $("quizReturn").onclick = async () => {
                await refreshStudent();
                openStudentPage("tests");
            };
        } catch (error) {
            console.error("Test gönderme:", error);
            $("quizBox").innerHTML = `
                <div class="quiz-result">
                    <div class="result-icon">⚠️</div>
                    <h1>Test gönderilemedi</h1>
                    <p class="muted">${escapeHTML(error?.message || "Beklenmeyen bir hata oluştu.")}</p>
                    <button id="quizRetry" class="primary-button">Tekrar Dene</button>
                </div>
            `;
            $("quizRetry").onclick = renderQuestion;
        }
    };

    renderQuestion();
}


/* =========================================================
   SONUÇLAR
========================================================= */

function renderStudentResults() {

    const results =
        studentState.results;


    const scores =
        results.map(
            result =>
                Number(
                    result.score || 0
                )
        );


    const average =
        scores.length
            ? Math.round(
                scores.reduce(
                    (a,b)=>a+b,
                    0
                ) /
                scores.length
            )
            : 0;


    const best =
        scores.length
            ? Math.max(...scores)
            : 0;


    if ($("resultAverage")) {
        $("resultAverage")
            .textContent =
            average + "%";
    }


    if ($("resultBest")) {
        $("resultBest")
            .textContent =
            best + "%";
    }


    if ($("resultTotal")) {
        $("resultTotal")
            .textContent =
            results.length;
    }


    if (!$("studentResults")) {
        return;
    }


    $("studentResults").innerHTML =
        results
            .map(
                result => `

                <article
                    class="test-item">

                    <div>

                        <h3>
                            ${escapeHTML(
                                result.testTitle
                            )}
                        </h3>

                        <p class="muted">

                            ${result.correct || 0}
                            doğru ·

                            ${result.wrong || 0}
                            yanlış

                        </p>

                    </div>

                    <strong>
                        ${result.score || 0}%
                    </strong>

                </article>

            `
            )
            .join("")
        ||
        `
        <div class="card">

            <h3>
                Henüz sonuç yok
            </h3>

            <p class="muted">
                Bir test çözdüğünde sonuçların burada görünecek.
            </p>

        </div>
        `;

}


/* =========================================================
   DUYURULAR
========================================================= */

function renderStudentAnnouncements() {

    if (!$("studentAnnouncements")) {
        return;
    }


    $("studentAnnouncements").innerHTML =
        studentState.announcements
            .map(
                item => `

                <article
                    class="announcement-card">

                    <div
                        class="announcement-icon">

                        📢

                    </div>

                    <div>

                        <h3>
                            ${escapeHTML(
                                item.title
                            )}
                        </h3>

                        <p>
                            ${escapeHTML(
                                item.body
                            )}
                        </p>

                    </div>

                </article>

            `
            )
            .join("")
        ||
        `
        <div class="card">
            <h3>Henüz duyuru yok</h3>
        </div>
        `;

}


function updateStudentNotifications() {
    const announcements = Array.isArray(studentState.announcements) ? studentState.announcements : [];
    const notifications = Array.isArray(studentState.notifications) ? studentState.notifications : [];
    const unreadCount = notifications.filter(item => item.read !== true).length;

    if ($("announcementBadge")) {
        $("announcementBadge").textContent = announcements.length;
        $("announcementBadge").classList.toggle("hidden", announcements.length === 0);
    }
    if ($("notificationCount")) {
        $("notificationCount").textContent = unreadCount;
        $("notificationCount").classList.toggle("hidden", unreadCount === 0);
    }
    if ($("notificationList")) {
        const rows = [
            ...notifications.map(item => ({ ...item, isNotification: true, sortTime: item.createdAt?.seconds || 0 })),
            ...announcements.map(item => ({ ...item, isAnnouncement: true, sortTime: item.createdAt?.seconds || 0 }))
        ].sort((a,b) => b.sortTime - a.sortTime).slice(0, 15);
        $("notificationList").innerHTML = rows.map(item => `
            <div class="notification-item ${item.isNotification && item.read !== true ? "notification-unread" : ""}">
                <strong>${escapeHTML(item.title || (item.isAnnouncement ? "Duyuru" : "Bildirim"))}</strong>
                <p>${escapeHTML(item.body || "")}</p>
                <small>${item.isAnnouncement ? "📢 Duyuru" : escapeHTML(turkishDateTime(item.createdAt))}</small>
            </div>
        `).join("") || `<div class="notification-empty">Bildirim yok. 📭</div>`;
    }
}

function renderStudentSocial() {
    const social = studentState.social || { friends: [], incoming: [], outgoing: [], transfers: [], searchResults: [] };
    const card = (student, footer = "") => {
        const avatar = avatarInfo(student);
        const badges = (Array.isArray(student.badges) ? student.badges : ["🌱 Yeni Başlangıç"]).slice(0, 3);
        return `<article class="student-social-card"><div class="social-avatar ${escapeHTML(avatar.id)}">${escapeHTML(avatar.emoji)}</div><div class="social-person"><strong>${escapeHTML(student.name || "Öğrenci")}</strong><small>@${escapeHTML(student.username || "kullanici")}</small><div class="social-badges">${badges.map(b => `<span>${escapeHTML(b)}</span>`).join("")}</div><small>⭐ ${Number(student.points || 0)} puan</small></div><div class="social-actions">${footer}</div></article>`;
    };
    const searchResults = social.searchResults || [];
    $("studentSearchResults") && ($("studentSearchResults").innerHTML = searchResults.map(student => {
        const alreadyPending = (social.outgoing || []).some(item => item.student?.uid === student.uid);
        const alreadyFriend = (social.friends || []).some(item => item.uid === student.uid);
        const action = alreadyFriend ? `<span class="muted">Arkadaşsınız ✅</span>` : alreadyPending ? `<span class="muted">İstek gönderildi ⏳</span>` : `<button class="primary-button" data-follow-student="${escapeHTML(student.uid)}">Takip İsteği Gönder</button>`;
        return card(student, action);
    }).join("") || `<div class="social-empty">Aradığın öğrenci burada görünür. En az iki karakter yazıp ara. 🔎</div>`);

    $("studentFollowRequests") && ($("studentFollowRequests").innerHTML = (social.incoming || []).map(item => card(item.student || {}, `<button class="primary-button" data-respond-follow="${escapeHTML(item.id)}" data-decision="accept">Kabul Et</button><button class="secondary-button" data-respond-follow="${escapeHTML(item.id)}" data-decision="reject">Reddet</button>`)).join("") || `<div class="social-empty">Bekleyen takip isteği yok. 📭</div>`);
    $("studentOutgoingRequests") && ($("studentOutgoingRequests").innerHTML = (social.outgoing || []).map(item => card(item.student || {}, `<span class="muted">İstek bekliyor ⏳</span>`)).join("") || `<div class="social-empty">Gönderdiğin bekleyen istek yok.</div>`);
    $("studentFriendsList") && ($("studentFriendsList").innerHTML = (social.friends || []).map(friend => card(friend, `<label class="share-select-label">Puan<select data-share-amount="${escapeHTML(friend.uid)}"><option value="20">20</option><option value="40">40</option><option value="60">60</option><option value="80">80</option><option value="100">100</option></select></label><button class="primary-button" data-share-points="${escapeHTML(friend.uid)}">Puan Paylaş</button>`)).join("") || `<div class="social-empty">Kabul edilmiş arkadaşların burada görünür. Önce bir takip isteğini kabul edin. 🤝</div>`);
    $("studentPointHistory") && ($("studentPointHistory").innerHTML = (social.transfers || []).map(item => `<article class="point-history-row"><strong>${item.direction === "out" ? "📤 Gönderildi" : "📥 Alındı"}</strong><span>${escapeHTML(item.other?.name || "Öğrenci")}</span><b>${item.direction === "out" ? "−" : "+"}${Number(item.amount || 0)} puan</b><small>${escapeHTML(turkishDateTime(item.createdAt))}</small></article>`).join("") || `<div class="social-empty">Henüz puan hareketi yok. ✨</div>`);

    document.querySelectorAll("[data-follow-student]").forEach(button => button.onclick = () => requestFollowFromUI(button.dataset.followStudent));
    document.querySelectorAll("[data-respond-follow]").forEach(button => button.onclick = () => respondFollowFromUI(button.dataset.respondFollow, button.dataset.decision));
    document.querySelectorAll("[data-share-points]").forEach(button => button.onclick = () => {
        const uid = button.dataset.sharePoints;
        const selected = document.querySelector(`[data-share-amount="${CSS.escape(uid)}"]`);
        sharePointsFromUI(uid, Number(selected?.value || 20));
    });
}

async function refreshStudentSocial() {
    if (!auth.currentUser || !isStudent) return;
    try {
        const result = await callFunction("getStudentSocial", {});
        const data = result.data || {};
        studentState.social = {
            ...(studentState.social || {}),
            me: data.me || {},
            friends: Array.isArray(data.friends) ? data.friends : [],
            incoming: Array.isArray(data.incoming) ? data.incoming : [],
            outgoing: Array.isArray(data.outgoing) ? data.outgoing : [],
            transfers: Array.isArray(data.transfers) ? data.transfers : [],
            searchResults: studentState.social?.searchResults || []
        };
        if (data.me && studentState.profile) {
            studentState.profile = { ...studentState.profile, points: data.me.points, avatarId: data.me.avatarId || studentState.profile.avatarId };
            if ($("profilePoints")) $("profilePoints").textContent = Number(data.me.points || 0);
        }
        renderStudentSocial();
    } catch (error) {
        console.warn("Öğrenci sosyal bilgileri yüklenemedi:", error);
        ["studentSearchResults", "studentFollowRequests", "studentOutgoingRequests", "studentFriendsList", "studentPointHistory"].forEach(id => {
            const node = $(id); if (node && !node.innerHTML.trim()) node.innerHTML = `<div class="social-empty">Bu alanı yüklemek için Supabase Edge Function güncellenmeli.</div>`;
        });
    }
}

async function searchStudentDirectory() {
    const queryText = $("studentSearchQuery")?.value?.trim() || "";
    if (queryText.length < 2) { toast("Aramak için en az iki karakter yaz."); return; }
    const button = $("studentSearchButton");
    if (button) { button.disabled = true; button.textContent = "Aranıyor…"; }
    try {
        const result = await callFunction("searchStudents", { query: queryText });
        studentState.social = { ...(studentState.social || {}), searchResults: Array.isArray(result.data?.results) ? result.data.results : [] };
        renderStudentSocial();
        if (!studentState.social.searchResults.length) toast("Bu aramayla eşleşen öğrenci bulunamadı.");
    } catch (error) {
        toast(error?.message || "Öğrenciler aranamadı.");
    } finally {
        if (button) { button.disabled = false; button.textContent = "Ara"; }
    }
}

async function requestFollowFromUI(targetUid) {
    try {
        await callFunction("requestFollow", { targetUid });
        toast("Takip isteğin gönderildi. 📬");
        await refreshStudentSocial();
        if ((studentState.social.searchResults || []).length) renderStudentSocial();
    } catch (error) { toast(error?.message || "Takip isteği gönderilemedi."); }
}

async function respondFollowFromUI(requestId, decision) {
    try {
        await callFunction("respondFollow", { requestId, decision });
        toast(decision === "accept" ? "Takip isteği kabul edildi. Artık puan paylaşabilirsiniz! 🤝" : "Takip isteği reddedildi.");
        await refreshStudentSocial();
        await refreshStudent();
    } catch (error) { toast(error?.message || "Takip isteği yanıtlanamadı."); }
}

async function sharePointsFromUI(targetUid, amount) {
    try {
        const result = await callFunction("sharePoints", { targetUid, amount });
        if (studentState.profile) studentState.profile.points = Number(result.data?.senderPoints ?? studentState.profile.points ?? 0);
        if ($("profilePoints")) $("profilePoints").textContent = Number(studentState.profile?.points || 0);
        toast(`${amount} puan paylaşıldı. ⭐`);
        await refreshStudentSocial();
        await refreshStudent();
    } catch (error) { toast(error?.message || "Puan paylaşılamadı."); }
}

/* =========================================================
   ÖĞRETMEN STATE
========================================================= */

const teacherState = {
    profile: null,
    courses: [],
    lessons: [],
    tests: [],
    students: [],
    results: [],
    announcements: [],
    meetings: [],
    users: []
};


/* =========================================================
   ÖĞRETMEN BAŞLAT
========================================================= */

async function initializeTeacher(user, profile) {

    hide($("teacherLoading"));
    show($("teacherApp"));

    teacherState.profile = profile;

    const name = profile.name || user.displayName || "Öğretmen";
    const initial = name.charAt(0).toUpperCase();

    $("teacherName").textContent = name;
    $("dashboardTeacherName").textContent = name.split(" ")[0];
    $("teacherAvatar").textContent = initial;
    $("sidebarTeacherAvatar").textContent = initial;
    $("sidebarTeacherName").textContent = name;

    const role = profile.role === "admin" ? "Admin" : "Öğretmen";
    $("teacherRole").textContent = role;
    $("sidebarTeacherRole").textContent = role;
    $("teacherRoleLabel").textContent = profile.role === "admin" ? "ADMİN PANELİ" : "ÖĞRETMEN PANELİ";

    if (profile.role === "admin") {
        show($("adminUsersNav"));
    }

    $("teacherLogout").onclick = () => signOut(auth);

    $("teacherMenu").onclick = () => $("teacherSidebar")?.classList.toggle("open");

    document.querySelectorAll(".teacher-nav").forEach(button => {
        button.onclick = () => openTeacherPage(button.dataset.page, button);
    });

    document.querySelectorAll("[data-modal]").forEach(button => {
        button.onclick = () => openTeacherModal(button.dataset.modal);
    });

    $("closeModal")?.addEventListener("click", () => hide($("modal")));

    $("refreshTeacherResults")?.addEventListener("click", async () => {
        try {
            await refreshTeacher();
            toast("Sonuçlar yenilendi. ✅", "teacher");
        } catch (error) {
            toast(error?.message || "Sonuçlar yenilenemedi.", "teacher");
        }
    });

    try {
        await refreshTeacher();
    } catch (error) {
        // Veri yüklenemese bile panel açılsın; boş beyaz sayfa yerine hata gösterilsin.
        console.error("Öğretmen verileri yüklenemedi:", error);
        toast(error?.message || "Öğretmen verileri yüklenemedi.", "teacher");
    }
}


/* =========================================================
   ÖĞRETMEN SAYFALARI
========================================================= */

function openTeacherPage(
    pageName,
    button = null
) {

    document
        .querySelectorAll(".teacher-page")
        .forEach(
            page =>
                page.classList
                    .remove("active")
        );


    $("teacher-" + pageName)
        ?.classList
        .add("active");


    document
        .querySelectorAll(".teacher-nav")
        .forEach(
            item =>
                item.classList
                    .remove("active")
        );


    if (button) {

        button.classList
            .add("active");

    }


    const titles = {

        dashboard:
            "Genel Bakış",

        courses:
            "Dersler",

        lessons:
            "Konular",

        tests:
            "Testler",

        students:
            "Öğrenciler",

        results:
            "Sonuçlar",

        announcements:
            "Duyurular",

        meetings:
            "Toplantılar",

        users:
            "Kullanıcılar"

    };


    $("teacherPageTitle")
        .textContent =
        titles[pageName] ||
        "Beray";


    if (pageName === "results") {
        refreshTeacher().catch(error => console.error("Sonuç yenileme:", error));
    }

    $("teacherSidebar")
        ?.classList
        .remove("open");

}


/* =========================================================
   ÖĞRETMEN VERİLERİ
========================================================= */

async function refreshTeacher() {

    const [
        coursesSnap,
        lessonsSnap,
        testsSnap,
        studentsSnap,
        resultsSnap,
        announcementsSnap,
        meetingsSnap
    ] = await Promise.all([


        getDocs(
            query(
                collection(
                    db,
                    "courses"
                ),
                orderBy(
                    "createdAt",
                    "desc"
                ),
                limit(100)
            )
        ),


        getDocs(
            query(
                collection(
                    db,
                    "lessons"
                ),
                orderBy(
                    "createdAt",
                    "desc"
                ),
                limit(200)
            )
        ),


        getDocs(
            query(
                collection(
                    db,
                    "tests"
                ),
                orderBy(
                    "createdAt",
                    "desc"
                ),
                limit(100)
            )
        ),


        getDocs(
            query(
                collection(
                    db,
                    "users"
                ),
                where(
                    "role",
                    "==",
                    "student"
                ),
                limit(500)
            )
        ),


        getDocs(
            query(
                collection(
                    db,
                    "results"
                ),
                limit(500)
            )
        ),


        getDocs(
            query(
                collection(
                    db,
                    "announcements"
                ),
                orderBy(
                    "createdAt",
                    "desc"
                ),
                limit(100)
            )
        ),

        getDocs(query(collection(db, "meetings"), orderBy("startsAt", "asc"), limit(200)))

    ]);


    teacherState.courses =
        coursesSnap.docs.map(
            item=>({
                id:item.id,
                ...item.data()
            })
        );


    teacherState.lessons =
        lessonsSnap.docs.map(
            item=>({
                id:item.id,
                ...item.data()
            })
        );


    teacherState.tests =
        testsSnap.docs.map(
            item=>({
                id:item.id,
                ...item.data()
            })
        );


    teacherState.students =
        studentsSnap.docs.map(
            item=>({
                id:item.id,
                ...item.data()
            })
        );


    teacherState.results =
        resultsSnap.docs
            .map(
                item=>({
                    id:item.id,
                    ...item.data()
                })
            )
            .sort(
                (a,b)=>
                    (
                        b.createdAt?.seconds ||
                        0
                    )
                    -
                    (
                        a.createdAt?.seconds ||
                        0
                    )
            );


    teacherState.announcements =
        announcementsSnap.docs.map(
            item=>({
                id:item.id,
                ...item.data()
            })
        );
    teacherState.meetings = meetingsSnap.docs.map(item => ({ id: item.id, ...item.data() }));


    updateTeacherStats();

    renderTeacherCourses();

    renderTeacherLessons();

    renderTeacherTests();

    renderTeacherStudents();

    renderTeacherResults();

    renderTeacherAnnouncements();
    renderTeacherMeetings();


    if (
        teacherState.profile?.role ===
        "admin"
    ) {

        await loadAdminUsers();

    }

}


/* =========================================================
   ÖĞRETMEN İSTATİSTİK
========================================================= */

function updateTeacherStats() {

    $("adminStudentCount")
        .textContent =
        teacherState.students.length;


    $("adminCourseCount")
        .textContent =
        teacherState.courses.length;


    $("adminTestCount")
        .textContent =
        teacherState.tests.length;


    $("adminResultCount")
        .textContent =
        teacherState.results.length;

}


/* =========================================================
   ÖĞRETMEN DERSLER
========================================================= */

function renderTeacherCourses() {

    const container =
        $("teacherCourses");


    if (!container) return;


    container.innerHTML =
        teacherState.courses
            .map(
                course => `

                <article class="card">

                    <div class="card-icon">

                        ${escapeHTML(
                            course.icon ||
                            "📚"
                        )}

                    </div>


                    <h3>
                        ${escapeHTML(
                            course.title
                        )}
                    </h3>


                    <p class="muted">
                        ${escapeHTML(
                            course.description ||
                            ""
                        )}
                    </p>


                    <button
                        class="ghost-button danger"
                        data-delete-course="${course.id}">

                        Dersi Sil

                    </button>

                </article>

            `
            )
            .join("")
        ||
        `
        <div class="card">

            <h3>
                Henüz ders yok
            </h3>

        </div>
        `;


    document
        .querySelectorAll(
            "[data-delete-course]"
        )
        .forEach(
            button => {

                button.onclick =
                    async () => {

                        if (
                            !confirm(
                                "Bu ders silinsin mi?"
                            )
                        ) return;


                        try {
                            await callFunction("deleteCourse", { courseId: button.dataset.deleteCourse });
                            toast("Ders ve bağlı konular silindi.", "teacher");
                            await refreshTeacher();
                        } catch (error) {
                            console.error("Ders silme:", error);
                            toast(error?.message || "Ders silinemedi.", "teacher");
                        }

                    };

            }
        );

}


/* =========================================================
   ÖĞRETMEN KONULARI
========================================================= */

function renderTeacherLessons() {

    const container =
        $("teacherLessons");


    if (!container) return;


    container.innerHTML =
        teacherState.lessons
            .map(
                lesson => {

                    const course =
                        teacherState.courses
                            .find(
                                item =>
                                    item.id ===
                                    lesson.courseId
                            );


                    return `

                    <article class="test-item">

                        <div>

                            <span class="eyebrow">

                                ${escapeHTML(
                                    course?.title ||
                                    "Ders"
                                )}

                            </span>


                            <h3>
                                ${escapeHTML(
                                    lesson.title
                                )}
                            </h3>


                            <p class="muted">
                                ${escapeHTML(
                                    lesson.body ||
                                    ""
                                )}
                            </p>


                            ${
                                lesson.videoUrl
                                ?
                                `
                                <a
                                    class="ghost-button"
                                    href="${safeUrl(lesson.videoUrl)}"
                                    target="_blank"
                                    rel="noopener noreferrer">

                                    ▶ Video

                                </a>
                                `
                                :
                                ""
                            }


                            ${
                                lesson.fileUrl
                                ?
                                `
                                <a
                                    class="ghost-button"
                                    href="${safeUrl(lesson.fileUrl)}"
                                    target="_blank"
                                    rel="noopener noreferrer">

                                    📄 PDF

                                </a>
                                `
                                :
                                ""
                            }

                            ${lesson.wordwallUrl ? `<a class="ghost-button" href="${safeUrl(lesson.wordwallUrl)}" target="_blank" rel="noopener noreferrer">🎮 Wordwall</a>` : ""}

                        </div>


                        <button
                            class="ghost-button danger"
                            data-delete-lesson="${lesson.id}">

                            Sil

                        </button>

                    </article>

                    `;

                }
            )
            .join("")
        ||
        `
        <div class="card">
            <h3>Henüz konu yok.</h3>
        </div>
        `;


    document
        .querySelectorAll(
            "[data-delete-lesson]"
        )
        .forEach(
            button => {

                button.onclick =
                    async () => {

                        if (
                            !confirm(
                                "Bu konu silinsin mi?"
                            )
                        ) return;


                        try {
                            await callFunction("deleteLesson", { lessonId: button.dataset.deleteLesson });
                            toast("Konu silindi.", "teacher");
                            await refreshTeacher();
                        } catch (error) {
                            console.error("Konu silme:", error);
                            toast(error?.message || "Konu silinemedi.", "teacher");
                        }

                    };

            }
        );

}


/* =========================================================
   ÖĞRETMEN TESTLER
========================================================= */

function renderTeacherTests() {

    const container =
        $("teacherTests");


    if (!container) return;


    container.innerHTML =
        teacherState.tests
            .map(
                test => `

                <article class="test-item">

                    <div>

                        <span class="eyebrow">
                            TEST
                        </span>

                        <h3>
                            ${escapeHTML(
                                test.title
                            )}
                        </h3>


                        <p class="muted">
                            ${escapeHTML(
                                test.description ||
                                ""
                            )}
                        </p>


                        <small>
                            ${
                                (
                                    test.questions ||
                                    []
                                ).length
                            }
                            soru
                        </small>

                    </div>


                    <button
                        class="ghost-button danger"
                        data-delete-test="${test.id}">

                        Testi Sil

                    </button>

                </article>

            `
            )
            .join("")
        ||
        `
        <div class="card">
            <h3>Henüz test yok.</h3>
        </div>
        `;


    document
        .querySelectorAll(
            "[data-delete-test]"
        )
        .forEach(
            button => {

                button.onclick =
                    async () => {

                        if (
                            !confirm(
                                "Bu test silinsin mi?"
                            )
                        ) return;


                        await callFunction("deleteTest", { testId: button.dataset.deleteTest });


                        toast(
                            "Test silindi.",
                            "teacher"
                        );


                        refreshTeacher();

                    };

            }
        );

}


/* =========================================================
   ÖĞRENCİLER
========================================================= */

function renderTeacherStudents() {

    const container =
        $("teacherStudents");


    if (!container) return;


    container.innerHTML = `

        <table>

            <thead>

                <tr>

                    <th>
                        Öğrenci
                    </th>

                    <th>
                        E-posta
                    </th>

                    <th>
                        Puan
                    </th>

                    <th>
                        Ders
                    </th>

                    <th>
                        Test
                    </th>

                </tr>

            </thead>


            <tbody>

                ${
                    teacherState.students
                        .map(
                            student => `

                            <tr>

                                <td>
                                    ${escapeHTML(
                                        student.name
                                    )}
                                </td>

                                <td>
                                    ${escapeHTML(
                                        student.email
                                    )}
                                </td>

                                <td>
                                    ${student.points || 0}
                                </td>

                                <td>
                                    ${
                                        (
                                            student.completedLessons
                                            ||
                                            []
                                        ).length
                                    }
                                </td>

                                <td>
                                    ${
                                        (
                                            student.completedTests
                                            ||
                                            []
                                        ).length
                                    }
                                </td>

                            </tr>

                        `
                        )
                        .join("")
                }

            </tbody>

        </table>

    `;

}


/* =========================================================
   SONUÇLAR
========================================================= */

function renderTeacherResults() {

    const container =
        $("teacherResults");


    if (!container) return;


    const scores =
        teacherState.results
            .map(
                result =>
                    Number(
                        result.score || 0
                    )
            );


    const average =
        scores.length
            ? Math.round(
                scores.reduce(
                    (a,b)=>a+b,
                    0
                ) /
                scores.length
            )
            : 0;


    const best =
        scores.length
            ? Math.max(...scores)
            : 0;


    $("teacherAverage")
        .textContent =
        average + "%";


    $("teacherBest")
        .textContent =
        best + "%";


    $("teacherTotalResults")
        .textContent =
        teacherState.results.length;


    container.innerHTML = `

        <table>

            <thead>

                <tr>

                    <th>
                        Öğrenci
                    </th>

                    <th>
                        Test
                    </th>

                    <th>
                        Doğru
                    </th>

                    <th>
                        Yanlış
                    </th>

                    <th>
                        Başarı
                    </th>

                </tr>

            </thead>


            <tbody>

                ${
                    teacherState.results
                        .map(
                            result => `

                            <tr>

                                <td>
                                    ${escapeHTML(
                                        result.studentName
                                    )}
                                </td>

                                <td>
                                    ${escapeHTML(
                                        result.testTitle
                                    )}
                                </td>

                                <td>
                                    ${result.correct || 0}
                                </td>

                                <td>
                                    ${result.wrong || 0}
                                </td>

                                <td>
                                    <strong>
                                        ${result.score || 0}%
                                    </strong>
                                </td>

                            </tr>

                        `
                        )
                        .join("")
                }

            </tbody>

        </table>

    `;

}


/* =========================================================
   DUYURULAR
========================================================= */

function renderTeacherAnnouncements() {

    const container =
        $("teacherAnnouncements");


    if (!container) return;


    container.innerHTML =
        teacherState.announcements
            .map(
                announcement => `

                <article
                    class="announcement-card">

                    <div
                        class="announcement-icon">

                        📢

                    </div>

                    <div>

                        <h3>
                            ${escapeHTML(
                                announcement.title
                            )}
                        </h3>

                        <p>
                            ${escapeHTML(
                                announcement.body
                            )}
                        </p>

                    </div>

                </article>

            `
            )
            .join("")
        ||
        `
        <div class="card">
            <h3>Henüz duyuru yok.</h3>
        </div>
        `;

}


/* =========================================================
   ADMIN KULLANICILAR
========================================================= */

async function loadAdminUsers() {

    const snapshot =
        await getDocs(
            collection(
                db,
                "users"
            )
        );


    teacherState.users =
        snapshot.docs.map(
            item => ({
                id:item.id,
                ...item.data()
            })
        );


    renderAdminUsers();

    $("migrateLegacyTests")?.addEventListener("click", async () => {
        const button = $("migrateLegacyTests");
        if (!button) return;
        if (!confirm("Eski testlerdeki cevap anahtarları güvenli alana taşınsın mı?")) return;

        button.disabled = true;
        button.textContent = "Taşınıyor…";
        try {
            const result = await callFunction("migrateLegacyTests");
            const count = Number(result.data?.migrated || 0);
            toast(`${count} eski test güvenli hale getirildi.`, "teacher");
        } catch (error) {
            console.error("Test migration:", error);
            toast(error?.message || "Migration başarısız.", "teacher");
        } finally {
            button.disabled = false;
            button.textContent = "🔒 Eski Testleri Güvenli Hale Getir";
        }
    });

}


function renderAdminUsers() {

    const container =
        $("teacherUsers");


    if (!container) return;


    container.innerHTML = `

        <table>

            <thead>

                <tr>

                    <th>
                        Ad
                    </th>

                    <th>
                        E-posta
                    </th>

                    <th>
                        Rol
                    </th>

                    <th>
                        İşlem
                    </th>

                </tr>

            </thead>


            <tbody>

                ${
                    teacherState.users
                        .map(
                            user => `

                            <tr>

                                <td>
                                    ${escapeHTML(
                                        user.name
                                    )}
                                </td>

                                <td>
                                    ${escapeHTML(
                                        user.email
                                    )}
                                </td>

                                <td>
                                    ${escapeHTML(
                                        user.role
                                    )}
                                </td>

                                <td>

                                    ${
                                        user.id === auth.currentUser.uid
                                            ? "Mevcut hesap"
                                            : user.role === "admin"
                                                ? "Admin hesabı"
                                                : `
                                                <button
                                                    class="ghost-button"
                                                    data-change-role="${user.id}"
                                                    data-role="${user.role}">
                                                    ${user.role === "teacher" ? "Öğrenci Yap" : "Öğretmen Yap"}
                                                </button>
                                                `
                                    }

                                </td>

                            </tr>

                        `
                        )
                        .join("")
                }

            </tbody>

        </table>

    `;


    document
        .querySelectorAll(
            "[data-change-role]"
        )
        .forEach(
            button => {

                button.onclick =
                    async () => {

                        const newRole =
                            button.dataset.role ===
                            "teacher"
                                ? "student"
                                : "teacher";


                        try {
                            await callFunction("setUserRole", {
                                userId: button.dataset.changeRole,
                                role: newRole
                            });

                            toast(
                                "Kullanıcı rolü güncellendi.",
                                "teacher"
                            );

                            await loadAdminUsers();
                        } catch (error) {
                            console.error("Rol değiştirme:", error);
                            toast(error?.message || "Rol değiştirilemedi.", "teacher");
                        }

                    };

            }
        );

}


/* =========================================================
   TEACHER MODAL
========================================================= */

function openTeacherModal(type) {

    show($("modal"));


    /* DERS */

    if (type === "course") {

        $("modalBody").innerHTML = `

            <span class="eyebrow">
                İÇERİK
            </span>

            <h2>
                Yeni Ders
            </h2>


            <label>
                Ders adı

                <input
                    id="newCourseTitle"
                    maxlength="120">

            </label>


            <label>
                İkon

                <input
                    id="newCourseIcon"
                    value="📚"
                    maxlength="4">

            </label>


            <label>
                Açıklama

                <textarea
                    id="newCourseDescription">
                </textarea>

            </label>


            <label>
                Sınıf
                <select id="newCourseGrade">
                    <option value="">Tüm sınıflar</option>
                    ${CLASS_OPTIONS.map(v => `<option value="${v}">${escapeHTML(classLabel(v))}</option>`).join("")}
                </select>
            </label>

            <label>
                Video URL

                <input
                    id="newCourseVideo"
                    placeholder="https://...">

            </label>


            <label>
                PDF URL

                <input
                    id="newCourseFile"
                    placeholder="https://...">

            </label>

            <label>
                🎮 Wordwall bağlantısı (etkinliği siz oluşturduktan sonra ekleyin)

                <input
                    id="newCourseWordwall"
                    placeholder="https://wordwall.net/...">

            </label>


            <button
                id="saveCourse"
                class="primary-button full">

                Dersi Yayınla

            </button>

        `;


        $("saveCourse").onclick =
            saveTeacherCourse;

    }


    /* KONU */

    if (type === "lesson") {

        if (!teacherState.courses.length) {

            $("modalBody").innerHTML = `

                <h2>
                    Önce ders oluştur
                </h2>

                <p class="muted">
                    Konu eklemek için önce bir ders oluştur.
                </p>

            `;

            return;

        }


        $("modalBody").innerHTML = `

            <span class="eyebrow">
                DERS İÇERİĞİ
            </span>

            <h2>
                Yeni Konu
            </h2>


            <label>
                Ders

                <select
                    id="lessonCourse">

                    ${
                        teacherState.courses
                            .map(
                                course => `

                                <option
                                    value="${course.id}">

                                    ${escapeHTML(
                                        course.title
                                    )}

                                </option>

                            `
                            )
                            .join("")
                    }

                </select>

            </label>


            <label>
                Konu adı

                <input
                    id="lessonTitle"
                    maxlength="150">

            </label>


            <label>
                Konu anlatımı

                <textarea
                    id="lessonBody">
                </textarea>

            </label>


            <label>
                Video URL

                <input
                    id="lessonVideo">

            </label>


            <label>
                PDF URL

                <input
                    id="lessonFile"
                    placeholder="https://...">

            </label>

            <label>
                🎮 Wordwall bağlantısı (sen oluşturduktan sonra ekle)

                <input
                    id="lessonWordwall"
                    placeholder="https://wordwall.net/...">

            </label>


            <button
                id="saveLesson"
                class="primary-button full">

                Konuyu Yayınla

            </button>

        `;


        $("saveLesson").onclick =
            saveTeacherLesson;

    }


    /* DUYURU */

    if (type === "announcement") {

        $("modalBody").innerHTML = `

            <span class="eyebrow">
                İLETİŞİM
            </span>

            <h2>
                Yeni Duyuru
            </h2>


            <label>
                Başlık

                <input
                    id="announcementTitle"
                    maxlength="120">

            </label>


            <label>
                Mesaj

                <textarea
                    id="announcementBody">
                </textarea>

            </label>


            <button
                id="saveAnnouncement"
                class="primary-button full">

                Duyuruyu Yayınla

            </button>

        `;


        $("saveAnnouncement").onclick =
            saveTeacherAnnouncement;

    }


    /* TEST */

    if (type === "test") {

        buildTestModal();

    }

    /* ZOOM TOPLANTISI */
    if (type === "meeting") {
        const courseOptions = teacherState.courses.map(course => `<option value="${escapeHTML(course.id)}">${escapeHTML(course.title)} (${escapeHTML(classLabel(course.grade))})</option>`).join("");
        $("modalBody").innerHTML = `
            <span class="eyebrow">CANLI DERS</span>
            <h2>Yeni Zoom Toplantısı</h2>
            <label>Toplantı başlığı<input id="meetingTitle" maxlength="150" placeholder="Örn. 7. sınıf matematik soru çözümü" required></label>
            <label>Zoom bağlantısı<input id="meetingUrl" type="url" placeholder="https://zoom.us/j/..." required></label>
            <label>Tarih ve saat <small>(Türkiye saati — Europe/Istanbul, UTC+3)</small><input id="meetingDateTime" type="datetime-local" required></label>
            <label>Sınıf<select id="meetingGrade"><option value="">Tüm sınıflar</option>${CLASS_OPTIONS.map(v => `<option value="${v}">${escapeHTML(classLabel(v))}</option>`).join("")}</select></label>
            <label>Ders (isteğe bağlı)<select id="meetingCourse"><option value="">Ders seçilmedi</option>${courseOptions}</select></label>
            <label>Ünite / konu (isteğe bağlı)<input id="meetingUnit" maxlength="160" placeholder="Örn. Oran-orantı"></label>
            <button id="saveMeeting" class="primary-button full" type="button">🎥 Toplantıyı Yayınla</button>
        `;
        $("saveMeeting").onclick = saveTeacherMeeting;
    }

}


/* =========================================================
   DERS KAYDET
========================================================= */

async function saveTeacherCourse() {

    const title =
        $("newCourseTitle")
        .value
        .trim();


    if (!title) {

        toast(
            "Ders adı gerekli.",
            "teacher"
        );

        return;

    }


    try {

        await addDoc(
            collection(
                db,
                "courses"
            ),
            {

                title,

                icon:
                    $("newCourseIcon")
                    .value
                    .trim()
                    ||
                    "📚",

                description:
                    $("newCourseDescription")
                    .value
                    .trim(),

                grade:
                    $("newCourseGrade")
                    .value,

                videoUrl:
                    $("newCourseVideo")
                    .value
                    .trim(),

                fileUrl:
                    $("newCourseFile")
                    .value
                    .trim(),

                wordwallUrl:
                    $("newCourseWordwall")
                    .value
                    .trim(),

                teacherId:
                    auth.currentUser.uid,

                teacherName:
                    auth.currentUser
                        .displayName ||
                    stateName(),

                createdAt:
                    serverTimestamp()

            }
        );


        hide($("modal"));


        toast(
            "Ders yayınlandı ✓",
            "teacher"
        );


        await refreshTeacher();


    } catch (error) {

        console.error(error);

        toast(
            "Ders kaydedilemedi: " +
            error.message,
            "teacher"
        );

    }

}


/* =========================================================
   KONU KAYDET
========================================================= */

async function saveTeacherLesson() {

    const title =
        $("lessonTitle")
        .value
        .trim();


    if (!title) {

        toast(
            "Konu adı gerekli.",
            "teacher"
        );

        return;

    }


    try {

        await addDoc(
            collection(
                db,
                "lessons"
            ),
            {

                courseId:
                    $("lessonCourse")
                    .value,

                grade:
                    teacherState.courses.find(course => course.id === $("lessonCourse").value)?.grade || "",

                title,

                unit: title,

                body:
                    $("lessonBody")
                    .value
                    .trim(),

                videoUrl:
                    $("lessonVideo")
                    .value
                    .trim(),

                fileUrl:
                    $("lessonFile")
                    .value
                    .trim(),

                wordwallUrl:
                    $("lessonWordwall")
                    .value
                    .trim(),

                teacherId:
                    auth.currentUser.uid,

                teacherName:
                    auth.currentUser
                        .displayName ||
                    stateName(),

                createdAt:
                    serverTimestamp()

            }
        );


        hide($("modal"));


        toast(
            "Konu yayınlandı ✓",
            "teacher"
        );


        await refreshTeacher();

    } catch (error) {

        console.error(error);

        toast(
            "Konu kaydedilemedi: " +
            error.message,
            "teacher"
        );

    }

}


/* =========================================================
   ZOOM TOPLANTILARI
========================================================= */
function renderTeacherMeetings() {
    const container = $("teacherMeetings");
    if (!container) return;
    const meetings = [...(teacherState.meetings || [])].sort((a, b) => meetingMillis(a) - meetingMillis(b));
    container.innerHTML = meetings.map(meeting => `
        <article class="meeting-card">
          <div class="meeting-card-main">
            <span class="eyebrow">${escapeHTML(meeting.grade ? classLabel(meeting.grade) : "Tüm Sınıflar")}</span>
            <h3>${escapeHTML(meeting.title || "Zoom Toplantısı")}</h3>
            <div class="meeting-meta"><span>🕒 ${escapeHTML(turkishDateTime(meeting.startsAt))}</span>${meeting.courseTitle ? `<span>📚 ${escapeHTML(meeting.courseTitle)}</span>` : ""}${meeting.unit ? `<span>📖 ${escapeHTML(meeting.unit)}</span>` : ""}</div>
            <small class="muted">Yayınlayan: ${escapeHTML(meeting.teacherName || "Öğretmen")}</small>
          </div>
          <div class="meeting-actions"><button type="button" class="ghost-button danger" data-delete-meeting="${escapeHTML(meeting.id)}">Toplantıyı Sil</button></div>
        </article>`).join("") || `<div class="social-empty">Henüz toplantı yayımlanmadı. “Toplantı Ekle” ile başlayabilirsin.</div>`;
    container.querySelectorAll("[data-delete-meeting]").forEach(button => {
        button.onclick = async () => {
            if (!confirm("Bu toplantıyı silmek istiyor musun?")) return;
            try {
                await deleteDoc(doc(db, "meetings", button.dataset.deleteMeeting));
                toast("Toplantı silindi.", "teacher");
                await refreshTeacher();
            } catch (error) {
                console.error("Toplantı silme:", error);
                toast(error?.message || "Toplantı silinemedi.", "teacher");
            }
        };
    });
}

function renderStudentMeetings() {
    if (!studentMeetingTicker) {
        studentMeetingTicker = setInterval(() => {
            if (isStudent && document.visibilityState !== "hidden" && $("student-meetings")?.classList.contains("active")) renderStudentMeetings();
        }, 15000);
    }
    const container = $("studentMeetings");
    if (!container) return;
    const grade = String(studentState.profile?.grade || "");
    const meetings = [...(studentState.meetings || [])]
        .filter(item => !item.grade || !grade || String(item.grade) === grade)
        .sort((a, b) => meetingMillis(a) - meetingMillis(b));
    container.innerHTML = meetings.map(meeting => {
        const started = Date.now() >= meetingMillis(meeting);
        return `<article class="meeting-card">
          <div class="meeting-card-main">
            <span class="eyebrow">${escapeHTML(meeting.grade ? classLabel(meeting.grade) : "Tüm Sınıflar")}</span>
            <h3>${escapeHTML(meeting.title || "Zoom Toplantısı")}</h3>
            <div class="meeting-meta"><span>🕒 ${escapeHTML(turkishDateTime(meeting.startsAt))}</span>${meeting.courseTitle ? `<span>📚 ${escapeHTML(meeting.courseTitle)}</span>` : ""}${meeting.unit ? `<span>📖 ${escapeHTML(meeting.unit)}</span>` : ""}</div>
            <span class="meeting-state ${started ? "ready" : ""}">${started ? "🟢 Toplantı saati geldi" : "⏳ Başlama saati bekleniyor"}</span>
            <p class="muted small-note" style="margin-top:8px">${escapeHTML(meeting.description || "")}</p>
          </div>
          <div class="meeting-actions">${started ? `<a class="primary-button" href="${safeUrl(meeting.url)}" target="_blank" rel="noopener noreferrer">🎥 Toplantıya Katıl</a>` : `<button class="primary-button meeting-action-disabled" type="button" disabled>🎥 Toplantıya Katıl</button>`}</div>
        </article>`;
    }).join("") || `<div class="social-empty">Sınıfına uygun yayımlanmış toplantı bulunmuyor.</div>`;
}

async function saveTeacherMeeting() {
    const title = $("meetingTitle")?.value?.trim() || "";
    const url = $("meetingUrl")?.value?.trim() || "";
    const dateTime = $("meetingDateTime")?.value || "";
    const grade = $("meetingGrade")?.value || "";
    const courseId = $("meetingCourse")?.value || "";
    const unit = $("meetingUnit")?.value?.trim() || "";
    let parsedUrl;
    try { parsedUrl = new URL(url); } catch { toast("Geçerli bir Zoom bağlantısı gir.", "teacher"); return; }
    if (!/^https:$/.test(parsedUrl.protocol) || !/(^|\.)zoom\.(us|com)$/i.test(parsedUrl.hostname) && !/\.zoom\.(us|com)$/i.test(parsedUrl.hostname)) {
        toast("Zoom bağlantısı https://...zoom.us veya zoom.com alan adından olmalı.", "teacher");
        return;
    }
    if (!title || !dateTime) { toast("Başlık, Zoom bağlantısı ve tarih/saat gerekli.", "teacher"); return; }
    // datetime-local değerini kullanıcının bilgisayar saat dilimine değil, sabit Türkiye UTC+3 saatine göre yorumla.
    const startsAt = new Date(`${dateTime}:00+03:00`);
    if (Number.isNaN(startsAt.getTime())) { toast("Toplantı tarihi geçerli değil.", "teacher"); return; }
    const course = teacherState.courses.find(item => item.id === courseId);
    try {
        await addDoc(collection(db, "meetings"), {
            title: title.slice(0, 150),
            url: parsedUrl.href,
            startsAt,
            grade: grade || (course?.grade || ""),
            courseId: courseId || "",
            courseTitle: course?.title || "",
            unit: unit.slice(0, 160),
            teacherId: auth.currentUser.uid,
            teacherName: teacherState.profile?.name || auth.currentUser.displayName || "Öğretmen",
            createdAt: serverTimestamp()
        });
        hide($("modal"));
        toast("Zoom toplantısı öğrencilere yayımlandı. ✅", "teacher");
        await refreshTeacher();
    } catch (error) {
        console.error("Toplantı yayınlama:", error);
        toast(error?.message || "Toplantı yayımlanamadı. Supabase meetings izinlerini kontrol et.", "teacher");
    }
}


/* =========================================================
   DUYURU KAYDET
========================================================= */

async function saveTeacherAnnouncement() {

    const title =
        $("announcementTitle")
        .value
        .trim();


    const body =
        $("announcementBody")
        .value
        .trim();


    if (!title || !body) {

        toast(
            "Başlık ve mesaj gerekli.",
            "teacher"
        );

        return;

    }


    try {

        await addDoc(
            collection(
                db,
                "announcements"
            ),
            {

                title,

                body,

                teacherId:
                    auth.currentUser.uid,

                teacherName:
                    auth.currentUser
                        .displayName ||
                    stateName(),

                createdAt:
                    serverTimestamp()

            }
        );


        hide($("modal"));


        toast(
            "Duyuru yayınlandı ✓",
            "teacher"
        );


        await refreshTeacher();

    } catch (error) {

        console.error(error);

        toast(
            "Duyuru kaydedilemedi: " +
            error.message,
            "teacher"
        );

    }

}


/* =========================================================
   TEST OLUŞTURMA
========================================================= */

function buildTestModal() {

    $("modalBody").innerHTML = `

        <span class="eyebrow">
            SINAV
        </span>

        <h2>
            Yeni Test
        </h2>


        <label>

            Test adı

            <input
                id="testTitle"
                maxlength="120">

        </label>


        <label>

            Açıklama

            <textarea
                id="testDescription">
            </textarea>

        </label>

        <label>
            Sınıf
            <select id="testGrade">
                <option value="">Tüm sınıflar</option>
                ${CLASS_OPTIONS.map(v => `<option value="${v}">${escapeHTML(classLabel(v))}</option>`).join("")}
            </select>
        </label>

        <div
            id="questionEditors">
        </div>


        <button
            id="addQuestion"
            class="ghost-button">

            ＋ Soru Ekle

        </button>


        <button
            id="saveTest"
            class="primary-button full"
            style="margin-top:15px">

            Testi Yayınla

        </button>

    `;


    let questionNumber = 0;


    function addQuestion() {

        questionNumber++;


        const wrapper =
            document.createElement(
                "div"
            );


        wrapper.className =
            "question-editor";


        wrapper.innerHTML = `

            <div
                class="question-editor-title">

                Soru ${questionNumber}

            </div>


            <input
                class="question-text"
                placeholder="Soruyu yaz">


            <div class="option-grid">

                <input
                    class="question-a"
                    placeholder="A şıkkı">

                <input
                    class="question-b"
                    placeholder="B şıkkı">

                <input
                    class="question-c"
                    placeholder="C şıkkı">

                <input
                    class="question-d"
                    placeholder="D şıkkı">

            </div>


            <select
                class="question-correct">

                <option value="0">
                    Doğru cevap: A
                </option>

                <option value="1">
                    Doğru cevap: B
                </option>

                <option value="2">
                    Doğru cevap: C
                </option>

                <option value="3">
                    Doğru cevap: D
                </option>

            </select>

        `;


        $("questionEditors")
            .appendChild(wrapper);

    }


    $("addQuestion").onclick =
        addQuestion;


    addQuestion();


    $("saveTest").onclick =
        async () => {

            const title =
                $("testTitle")
                .value
                .trim();


            if (!title) {

                toast(
                    "Test adı gerekli.",
                    "teacher"
                );

                return;

            }


            const rows =
                [
                    ...
                    document
                        .querySelectorAll(
                            ".question-editor"
                        )
                ];


            if (!rows.length) {

                toast(
                    "En az bir soru ekle.",
                    "teacher"
                );

                return;

            }


            const questions =
                rows.map(
                    row => ({

                        question:
                            row
                                .querySelector(
                                    ".question-text"
                                )
                                .value
                                .trim(),

                        options: [

                            row
                                .querySelector(
                                    ".question-a"
                                )
                                .value
                                .trim(),

                            row
                                .querySelector(
                                    ".question-b"
                                )
                                .value
                                .trim(),

                            row
                                .querySelector(
                                    ".question-c"
                                )
                                .value
                                .trim(),

                            row
                                .querySelector(
                                    ".question-d"
                                )
                                .value
                                .trim()

                        ],

                        correctAnswer:
                            Number(
                                row
                                    .querySelector(
                                        ".question-correct"
                                    )
                                    .value
                            )

                    })
                );


            const invalid =
                questions.some(
                    question =>
                        !question.question ||
                        question.options.some(
                            option =>
                                !option
                        )
                );


            if (invalid) {

                toast(
                    "Soruları eksiksiz doldur.",
                    "teacher"
                );

                return;

            }

            try {

                await callFunction("createTest", {
                    title,
                    description: $("testDescription").value.trim(),
                    grade: $("testGrade").value,
                    questions: questions.map(question => ({
                        question: question.question,
                        options: question.options
                    })),
                    answers: questions.map(question => Number(question.correctAnswer))
                });

                hide($("modal"));
                toast("Test yayınlandı ✓", "teacher");
                await refreshTeacher();


            } catch (error) {

                console.error(error);

                toast(
                    "Test kaydedilemedi: " +
                    error.message,
                    "teacher"
                );

            }

        };

}




if (isTeacher && $("seedCurriculumButton")) {
    $("seedCurriculumButton").onclick = async () => {
        if (!confirm("5–12 sınıf müfredat dersleri, konuları ve hazır testleri Supabase'a yükleyelim mi?")) return;
        try {
            const result = await callFunction("seedCurriculum", {});
            toast(`Müfredat yüklendi: ${result.data?.courses || 0} ders, ${result.data?.lessons || 0} konu, ${result.data?.tests || 0} test.`, "teacher");
            await refreshTeacher();
        } catch (error) {
            console.error("Müfredat yükleme:", error);
            toast(error?.message || "Müfredat yüklenemedi.", "teacher");
        }
    };
}

/* =========================================================
   YARDIMCI
========================================================= */

function stateName() {

    return (
        teacherState
            .profile
            ?.name
        ||
        "Beray Öğretmeni"
    );

}


/* =========================================================
   BERAY PWA - KURULUM
   Mevcut uygulama mantığına dokunmaz.
========================================================= */
let berayDeferredInstallPrompt = null;

function updatePWAInstallButton() {
    const button = $("installPWAButton");
    if (!button) return;

    const isStandalone =
        window.matchMedia?.("(display-mode: standalone)")?.matches ||
        window.navigator.standalone === true;

    if (isStandalone) {
        hide(button);
    } else {
        show(button);
    }
}

window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    berayDeferredInstallPrompt = event;
    updatePWAInstallButton();
});

window.addEventListener("appinstalled", () => {
    berayDeferredInstallPrompt = null;
    hide($("installPWAButton"));
    toast("Beray uygulaması yüklendi ✓", "student");
});

if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch((error) => {
            console.warn("PWA Service Worker kaydı başarısız:", error);
        });
    });
}

const pwaInstallButton = $("installPWAButton");
pwaInstallButton?.addEventListener("click", async () => {
    if (berayDeferredInstallPrompt) {
        berayDeferredInstallPrompt.prompt();
        const choice = await berayDeferredInstallPrompt.userChoice;
        if (choice?.outcome === "accepted") {
            toast("Uygulama yükleniyor…", "student");
        }
        berayDeferredInstallPrompt = null;
        updatePWAInstallButton();
        return;
    }

    toast("Tarayıcının menüsünden 'Uygulamayı yükle' seçeneğini kullanabilirsin.", "student");
});

window.matchMedia?.("(display-mode: standalone)")?.addEventListener?.("change", updatePWAInstallButton);
updatePWAInstallButton();


/* =========================================================
   SINIF / DERS KLASÖRLERİ
========================================================= */
window.BERAY_FOLDERS = { courses: null, tests: null };
const FOLDER_PAGES = {
    courses: { host: "folderNavCourses", list: "studentCourses", render: () => renderStudentCourses() },
    tests: { host: "folderNavTests", list: "studentTests", render: () => renderStudentTests("all", "all") }
};
const subjectIcon = (s) => { const l = s.toLocaleLowerCase("tr-TR");
    return l.includes("matematik") ? "🧮" : l.includes("fizik") ? "⚛️" : l.includes("kimya") ? "🧪" : l.includes("biyoloji") ? "🧬" :
    l.includes("fen") ? "🔬" : l.includes("ingilizce") ? "🇬🇧" : l.includes("tarih") || l.includes("inkılap") ? "🏛️" : l.includes("coğrafya") ? "🗺️" :
    l.includes("sosyal") ? "🌍" : l.includes("din") ? "📖" : l.includes("felsefe") ? "🧠" : "📚"; };
const folderCard = (i, icon, title, sub, attr) => `<button type="button" class="folder-card ${i % 2 ? "dark" : "light"}" ${attr}><span class="folder-icon">${icon}</span><strong>${escapeHTML(title)}</strong><small>${escapeHTML(sub)}</small></button>`;

function renderFolderNav(page) {
    const cfg = FOLDER_PAGES[page], host = $(cfg.host), list = $(cfg.list);
    if (!host || !list) return;
    const f = window.BERAY_FOLDERS[page];
    let html = "";
    if (!f) {
        const grades = [...new Set(READY_CURRICULUM.map(u => String(u.grade)))].sort((a, b) => a - b);
        html = `<h2 class="folder-title">📁 Sınıfını seç</h2><div class="folder-grid">${grades.map((g, i) =>
            folderCard(i, "📁", `${g}. Sınıf`, `${new Set(READY_CURRICULUM.filter(u => String(u.grade) === g).map(u => u.subject)).size} ders`, `data-fg="${g}"`)).join("")}</div>`;
    } else if (!f.subject) {
        const subs = [...new Set(READY_CURRICULUM.filter(u => String(u.grade) === f.grade).map(u => u.subject))].sort((a, b) => a.localeCompare(b, "tr"));
        html = `<button type="button" class="folder-back" data-fback>← Sınıflar</button><h2 class="folder-title">📂 ${f.grade}. Sınıf dersleri</h2><div class="folder-grid">${subs.map((s, i) =>
            folderCard(i, subjectIcon(s), s, `${READY_CURRICULUM.filter(u => String(u.grade) === f.grade && u.subject === s).length} ünite`, `data-fs="${escapeHTML(s)}"`)).join("")}</div>`;
    } else {
        html = `<button type="button" class="folder-back" data-fback>← ${f.grade}. Sınıf dersleri</button><h2 class="folder-title">${subjectIcon(f.subject)} ${f.grade}. Sınıf ${escapeHTML(f.subject)}</h2>`;
    }
    host.innerHTML = html;
    list.style.display = f?.subject ? "" : "none";
    if (f?.subject) cfg.render();
}

Object.keys(FOLDER_PAGES).forEach(page => {
    const host = $(FOLDER_PAGES[page].host);
    host?.addEventListener("click", (e) => {
        const g = e.target.closest("[data-fg]"), s = e.target.closest("[data-fs]"), b = e.target.closest("[data-fback]");
        const f = window.BERAY_FOLDERS[page];
        if (g) window.BERAY_FOLDERS[page] = { grade: g.dataset.fg };
        else if (s) window.BERAY_FOLDERS[page] = { grade: f.grade, subject: s.dataset.fs };
        else if (b) window.BERAY_FOLDERS[page] = f?.subject ? { grade: f.grade } : null;
        else return;
        renderFolderNav(page);
    });
    renderFolderNav(page);
});
