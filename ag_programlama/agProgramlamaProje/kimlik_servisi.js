
"use strict";

const {
    kimlikIsteginiDogrula
} = require("./kimlik_paketleri");

function kimlikServisiOlustur(db) {

    if (!db ||
        typeof db.kayitOl !== "function" ||
        typeof db.girisYap !== "function") {

        throw new TypeError(
            "kayitOl ve girisYap fonksiyonlari gerekli"
        );
    }

    function kayitVeyaGiris(paket) {

        // 1. Gelen paketi kontrol et.
        const kontrol = kimlikIsteginiDogrula(paket);

        if (!kontrol.ok) {
            return {
                ok: false,
                error: kontrol.code
            };
        }

        // 2. DB'ye aktarilacak bilgileri hazirla.
        const bilgi = {
            username: kontrol.username,
            password: paket.password
        };

        // Kayitta Flutter publicKey gonderir.
        // Fatima'nin fonksiyonu publicKeyPem bekler.
        if (paket.type === "register" &&
            paket.publicKey !== undefined) {

            bilgi.publicKeyPem = paket.publicKey;
        }

        // 3. Dogru DB fonksiyonunu cagir.
        let sonuc;

        try {
            sonuc = paket.type === "register"
                ? db.kayitOl(bilgi)
                : db.girisYap(bilgi);

        } catch (_) {
            return {
                ok: false,
                error: "AUTH_SERVICE_ERROR"
            };
        }

        // 4. DB isleminin sonucunu kontrol et.
        if (!sonuc || sonuc.ok !== true) {
            return {
                ok: false,
                error: sonuc?.error || "AUTH_FAILED"
            };
        }

        // 5. Kalici kullanici kimligi var mi?
        const user = sonuc.user;

        if (!user ||
            typeof user.userId !== "string" ||
            !user.userId ||
            typeof user.username !== "string" ||
            !user.username ||
            typeof sonuc.token !== "string" ||
            !sonuc.token ||
            typeof sonuc.expiresAt !== "string" ||
            !sonuc.expiresAt) {

            return {
                ok: false,
                error: "INVALID_AUTH_RESULT"
            };
        }

        // 6. Dogrulanmis hesap bilgilerini dondur.
        return {
            ok: true,
            action: paket.type,

            user: {
                userId: user.userId,
                username: user.username
            },

            token: sonuc.token,
            expiresAt: sonuc.expiresAt
        };
    }

    return { kayitVeyaGiris };
}

module.exports = { kimlikServisiOlustur };
