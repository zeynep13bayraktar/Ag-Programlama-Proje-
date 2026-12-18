
"use strict";

function baglantiOturumlariOlustur(db) {

    if (!db ||
        typeof db.oturumDogrula !== "function") {

        throw new TypeError(
            "db.oturumDogrula fonksiyonu gerekli"
        );
    }

    // Her socket icin dogrulanmis oturum kaydi.
    const oturumlar = new WeakMap();

    function dogrula(socket) {

        const kayit = socket && oturumlar.get(socket);

        if (!kayit) {
            return {
                ok: false,
                error: "NOT_AUTHENTICATED"
            };
        }

        try {
            const sonuc = db.oturumDogrula(kayit.token);

            if (sonuc?.ok !== true ||
                sonuc.user?.userId !== kayit.userId ||
                sonuc.user?.username !== kayit.username) {

                return {
                    ok: false,
                    error: "SESSION_INVALID"
                };
            }

            return {
                ok: true,
                userId: kayit.userId,
                username: kayit.username
            };

        } catch (_) {
            return {
                ok: false,
                error: "SESSION_CHECK_FAILED"
            };
        }
    }

    function bagla(socket, authSonucu) {

        if (!socket || typeof socket !== "object") {
            return {
                ok: false,
                error: "INVALID_SOCKET"
            };
        }

        if (oturumlar.has(socket)) {
            return {
                ok: false,
                error: "ALREADY_AUTHENTICATED"
            };
        }

        if (authSonucu?.ok !== true ||
            typeof authSonucu.token !== "string" ||
            !authSonucu.token ||
            typeof authSonucu.user?.userId !== "string" ||
            !authSonucu.user.userId ||
            typeof authSonucu.user?.username !== "string" ||
            !authSonucu.user.username) {

            return {
                ok: false,
                error: "INVALID_AUTH_RESULT"
            };
        }

        oturumlar.set(socket, {
            token: authSonucu.token,
            userId: authSonucu.user.userId,
            username: authSonucu.user.username
        });

        // Tokeni DB uzerinden tekrar kontrol et.
        const kontrol = dogrula(socket);

        if (!kontrol.ok) {
            oturumlar.delete(socket);
            return kontrol;
        }

        return kontrol;
    }

    function temizle(socket) {

        if (!socket || !oturumlar.has(socket)) {
            return false;
        }

        return oturumlar.delete(socket);
    }

    return { bagla, dogrula, temizle };
}

module.exports = { baglantiOturumlariOlustur };
