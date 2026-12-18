
"use strict";

const UUID_V4_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Sunucudan Flutter'a gidecek hata aciklamalari.
const HATA_MESAJLARI = {
    INVALID_PACKET: "Gecersiz istek paketi.",
    INVALID_REQUEST_ID: "Gecersiz istek kimligi.",
    INVALID_USERNAME: "Gecersiz kullanici adi.",
    INVALID_PASSWORD: "Gecersiz parola.",
    INVALID_PUBLIC_KEY: "Gecersiz acik anahtar alani.",
    USERNAME_TAKEN: "Bu kullanici adi kullaniliyor.",
    DUPLICATE_ENTRY: "Bu hesap bilgileri zaten kayitli.",
    AUTH_FAILED: "Kullanici adi veya parola hatali.",
    AUTH_SERVICE_ERROR: "Kimlik servisine erisilemedi.",
    INVALID_AUTH_RESULT: "Giris yaniti dogrulanamadi.",
    INVALID_SOCKET: "Gecersiz baglanti.",
    ALREADY_AUTHENTICATED: "Bu baglantida zaten giris yapildi.",
    SESSION_INVALID: "Oturum gecersiz veya suresi dolmus.",
    SESSION_CHECK_FAILED: "Oturum dogrulanamadi."

};

function kimlikYanitiHazirla(istek, sonuc) {

    const action = istek?.type;

    // Yalnizca kayit ve giris yaniti hazirliyoruz.
    if (action !== "register" && action !== "login") {
        return {
            type: "error",
            code: "UNSUPPORTED_AUTH_ACTION",
            message: "Desteklenmeyen kimlik islemi."
        };
    }

    // Istek ile cevabi eslestirmek icin ortak alanlar.
    const ortak = { action };

    if (typeof istek.requestId === "string" &&
        UUID_V4_REGEX.test(istek.requestId)) {
        ortak.requestId = istek.requestId;
    }

    // Islem basarisizsa JSON hata cevabi hazirla.
    if (sonuc?.ok !== true) {

        const ilkKod = sonuc?.error;

        const code = Object.hasOwn(HATA_MESAJLARI, ilkKod)
            ? ilkKod
            : "AUTH_FAILED";

        return {
            type: "error",
            ...ortak,
            code,
            message: HATA_MESAJLARI[code]
        };
    }

    // Basarili sonucun zorunlu alanlarini kontrol et.
    const user = sonuc.user;

    if (typeof user?.userId !== "string" ||
        !user.userId ||
        typeof user?.username !== "string" ||
        !user.username ||
        typeof sonuc.token !== "string" ||
        !sonuc.token ||
        typeof sonuc.expiresAt !== "string" ||
        !sonuc.expiresAt) {

        return {
            type: "error",
            ...ortak,
            code: "INVALID_AUTH_RESULT",
            message: HATA_MESAJLARI.INVALID_AUTH_RESULT
        };
    }

    // Gercek token iceren bu cevap yalnizca
    // guvenli WSS baglantisindan gonderilmeli.
    return {
        type: "success",
        ...ortak,

        code: action === "register"
            ? "ACCOUNT_CREATED"
            : "LOGIN_OK",

        message: action === "register"
            ? "Hesap olusturuldu ve oturum acildi."
            : "Giris basarili.",

        data: {
            user: {
                userId: user.userId,
                username: user.username
            },

            token: sonuc.token,
            expiresAt: sonuc.expiresAt
        }
    };
}

module.exports = { kimlikYanitiHazirla };
