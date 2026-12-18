
"use strict";

// Tek WebSocket mesaj dinleyicisinde kullanilacak karar katmani.
// Bu modulu mevcut sunucu.js'ye henuz baglamiyoruz.
function kimlikKapisiOlustur(akis) {

    if (!akis ||
        typeof akis.istekIsle !== "function" ||
        typeof akis.oturumuDogrula !== "function") {

        throw new TypeError(
            "Gecerli kimlik akisi gerekli"
        );
    }

    function hata(code, message) {
        return {
            islemeDevam: false,
            yanit: {
                type: "error",
                code,
                message
            }
        };
    }

    function paketiKontrolEt(socket, paket) {

        // Gelen veri gecerli JSON nesnesi mi?
        if (!paket ||
            typeof paket !== "object" ||
            Array.isArray(paket) ||
            typeof paket.type !== "string") {

            return hata(
                "INVALID_PACKET",
                "Gecersiz istek paketi."
            );
        }

        // Kayit/giris isteklerini kimlik akisina yonlendir.
        if (paket.type === "register" ||
            paket.type === "login") {

            const yanit = akis.istekIsle(socket, paket);

            return {
                islemeDevam: false,
                yanit
            };
        }

        // Diger tum komutlarda oturumu dogrula.
        const oturum = akis.oturumuDogrula(socket);

        if (!oturum.ok) {

            if (oturum.error === "NOT_AUTHENTICATED") {
                return hata(
                    "NOT_AUTHENTICATED",
                    "Once giris yapmalisin."
                );
            }

            return hata(
                "SESSION_INVALID",
                "Oturum gecersiz veya suresi dolmus."
            );
        }

        // Kimlik bilgisi yalnizca dogrulanmis oturumdan gelir.
        return {
            islemeDevam: true,

            kimlik: {
                userId: oturum.userId,
                username: oturum.username
            }
        };
    }

    return { paketiKontrolEt };
}

module.exports = { kimlikKapisiOlustur };
