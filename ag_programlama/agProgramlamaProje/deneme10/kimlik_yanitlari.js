"use strict";

const UUID_V4_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
    SESSION_CHECK_FAILED: "Oturum dogrulanamadi.",
    SESSION_EXPIRED: "Oturum suresi doldu.",
    INVALID_TOKEN: "Gecersiz veya iptal edilmis oturum tokeni.",
    INVALID_TOKEN_FORMAT: "Gecersiz token bicimi."
};

function kimlikYanitiHazirla(istek, sonuc) {
    const action = istek?.type;
    if (action !== "register" && action !== "login" && action !== "resume") {
        return {
            type: "error",
            code: "UNSUPPORTED_AUTH_ACTION",
            message: "Desteklenmeyen kimlik islemi."
        };
    }

    const ortak = { action };
    if (typeof istek.requestId === "string" &&
        UUID_V4_REGEX.test(istek.requestId)) {
        ortak.requestId = istek.requestId;
    }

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

    // Resume cevabinda token YENIDEN gonderilmez.
    if (action === "resume") {
        const user = sonuc.user;
        if (typeof user?.userId !== "string" || !user.userId ||
            typeof user?.username !== "string" || !user.username ||
            typeof sonuc.expiresAt !== "string" || !sonuc.expiresAt) {
            return { type:"error", ...ortak, code:"INVALID_AUTH_RESULT",
                     message:HATA_MESAJLARI.INVALID_AUTH_RESULT };
        }
        return {
            type:"success", ...ortak, code:"SESSION_RESUMED",
            message:"Oturum devam ettirildi.",
            data:{
                user:{userId:user.userId,username:user.username},
                expiresAt:sonuc.expiresAt
            }
        };
    }

    const user = sonuc.user;
    if (typeof user?.userId !== "string" || !user.userId ||
        typeof user?.username !== "string" || !user.username ||
        typeof sonuc.token !== "string" || !sonuc.token ||
        typeof sonuc.expiresAt !== "string" || !sonuc.expiresAt) {
        return {
            type: "error",
            ...ortak,
            code: "INVALID_AUTH_RESULT",
            message: HATA_MESAJLARI.INVALID_AUTH_RESULT
        };
    }

    // Bu cevap gercek hesap bilgileriyle YALNIZCA WSS uzerinden gonderilmeli.
    return {
        type: "success",
        ...ortak,
        code: action === "register" ? "ACCOUNT_CREATED" : "LOGIN_OK",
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
