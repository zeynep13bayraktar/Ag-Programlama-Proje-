"use strict";

// Gercek db.js geldiginde de ayni arayuz kullanilacak.
function baglantiOturumlariOlustur(db) {
    if (!db || typeof db.oturumDogrula !== "function") {
        throw new TypeError("db.oturumDogrula fonksiyonu gerekli");
    }

    // Tokenlar istemcinin okuyabilecegi socket alanlarina yazilmaz.
    const oturumlar = new WeakMap();

    function dogrula(socket) {
        const kayit = socket && oturumlar.get(socket);
        if (!kayit) return { ok: false, error: "NOT_AUTHENTICATED" };

        try {
            const sonuc = db.oturumDogrula(kayit.token);
            if (sonuc?.ok !== true ||
                sonuc.user?.userId !== kayit.userId ||
                sonuc.user?.username !== kayit.username) {
                return { ok: false, error: "SESSION_INVALID" };
            }
            return { ok: true, userId: kayit.userId, username: kayit.username };
        } catch (_) {
            return { ok: false, error: "SESSION_CHECK_FAILED" };
        }
    }

    function bagla(socket, authSonucu) {
        if (!socket || typeof socket !== "object") {
            return { ok: false, error: "INVALID_SOCKET" };
        }
        if (oturumlar.has(socket)) {
            return { ok: false, error: "ALREADY_AUTHENTICATED" };
        }
        if (authSonucu?.ok !== true ||
            typeof authSonucu.token !== "string" || !authSonucu.token ||
            typeof authSonucu.user?.userId !== "string" || !authSonucu.user.userId ||
            typeof authSonucu.user?.username !== "string" || !authSonucu.user.username) {
            return { ok: false, error: "INVALID_AUTH_RESULT" };
        }

        oturumlar.set(socket, {
            token: authSonucu.token,
            userId: authSonucu.user.userId,
            username: authSonucu.user.username
        });
        const kontrol = dogrula(socket);
        if (!kontrol.ok) {
            oturumlar.delete(socket);
            return kontrol;
        }
        return kontrol;
    }

    function temizle(socket) {
        if (!socket || !oturumlar.has(socket)) return false;
        // Baglanti kapanmasi 7 gunluk tokeni iptal etmez.
        // Logout isleminde ayrica db.cikisYap gerekir.
        return oturumlar.delete(socket);
    }

    // Acikca "cikis yap" denildiginde sadece BU baglantinin
    // tokenini iptal et. Normal baglanti kopmasi tokeni iptal etmez.
    function oturumKapat(socket) {
        const kayit = socket && oturumlar.get(socket);
        if (!kayit) {
            return { ok: false, error: "NOT_AUTHENTICATED" };
        }

        if (typeof db.cikisYap !== "function") {
            return { ok: false, error: "LOGOUT_FAILED" };
        }

        try {
            // Username GONDERMIYORUZ: Fatima'nin db.cikisYap
            // fonksiyonu username verilirse is_online=0 yaziyor.
            // Birden fazla oturum varsa bu bilgi yanlis olur.
            const sonuc = db.cikisYap(kayit.token);
            if (sonuc?.ok !== true) {
                return { ok: false, error: "LOGOUT_FAILED" };
            }

            oturumlar.delete(socket);
            return { ok: true, userId: kayit.userId,
                     username: kayit.username };
        } catch (_) {
            return { ok: false, error: "LOGOUT_FAILED" };
        }
    }

    return { bagla, dogrula, temizle, oturumKapat };
}

module.exports = { baglantiOturumlariOlustur };
