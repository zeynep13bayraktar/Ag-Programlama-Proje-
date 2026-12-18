"use strict";

// Tek WebSocket mesaj dinleyicisinde kullanilacak karar katmani.
// Bu modulu mevcut sunucu.js'ye henuz baglamiyoruz.
function kimlikKapisiOlustur(akis) {
    if (!akis ||
        typeof akis.istekIsle !== "function" ||
        typeof akis.oturumuDogrula !== "function" ||
        typeof akis.oturumuDevamEttir !== "function") {
        throw new TypeError("Gecerli kimlik akisi gerekli");
    }

    function hata(code, message) {
        return {
            islemeDevam: false,
            yanit: { type: "error", code, message }
        };
    }

    function paketiKontrolEt(socket, paket) {
        if (!paket || typeof paket !== "object" ||
            Array.isArray(paket) || typeof paket.type !== "string") {
            return hata("INVALID_PACKET", "Gecersiz istek paketi.");
        }

        // Kayit/giris disindaki hicbir paket oturum acamaz.
        if (paket.type === "register" || paket.type === "login") {
            const yanit = akis.istekIsle(socket, paket);
            return {
                islemeDevam: false,
                yanit
            };
        }

        // Yeni WebSocket baglantisinda gecerli tokenla oturumu devam ettir.
        if (paket.type === "resume") {
            return {
                islemeDevam: false,
                yanit: akis.oturumuDevamEttir(socket, paket)
            };
        }

        // Tum diger komutlar icin oturum yeniden dogrulanir.
        const oturum = akis.oturumuDogrula(socket);

        if (!oturum.ok) {
            if (oturum.error === "NOT_AUTHENTICATED") {
                return hata("NOT_AUTHENTICATED", "Once giris yapmalisin.");
            }
            return hata("SESSION_INVALID", "Oturum gecersiz veya suresi dolmus.");
        }

        // Kimlik SADECE dogrulanmis oturumdan gelir.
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
