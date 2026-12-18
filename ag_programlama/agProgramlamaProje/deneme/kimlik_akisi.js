"use strict";

const { kimlikServisiOlustur } = require("./kimlik_servisi");
const { baglantiOturumlariOlustur } = require("./baglanti_oturumlari");
const { kimlikYanitiHazirla } = require("./kimlik_yanitlari");

function kimlikAkisiOlustur(db) {
    if (!db || typeof db.cikisYap !== "function") {
        throw new TypeError("db.cikisYap fonksiyonu gerekli");
    }

    const servis = kimlikServisiOlustur(db);
    const oturumlar = baglantiOturumlariOlustur(db);

    function istekIsle(socket, istek) {
        if (!socket || typeof socket !== "object") {
            return kimlikYanitiHazirla(istek, {
                ok: false, error: "INVALID_SOCKET"
            });
        }

        const onceki = oturumlar.dogrula(socket);

        if (onceki.ok) {
            return kimlikYanitiHazirla(istek, {
                ok: false, error: "ALREADY_AUTHENTICATED"
            });
        }

        // Eskiden baglanmis ama artik gecersiz olan oturumla
        // ayni baglantida tekrar giris yapilmasina izin verme.
        if (onceki.error !== "NOT_AUTHENTICATED") {
            return kimlikYanitiHazirla(istek, {
                ok: false, error: onceki.error
            });
        }

        const sonuc = servis.kayitVeyaGiris(istek);
        if (!sonuc.ok) return kimlikYanitiHazirla(istek, sonuc);

        const baglama = oturumlar.bagla(socket, sonuc);
        if (!baglama.ok) {
            // DB giris icin token uretmis olabilir. Basarisiz
            // baglantida o tokeni yetkisiz kullanim icin acik birakma.
            try {
                db.cikisYap(sonuc.token);
            } catch (_) {
                // Gercek entegrasyonda sunucu loguna gizli veri
                // yazmadan hata olayi kaydedilecek.
            }
            return kimlikYanitiHazirla(istek, {
                ok: false, error: baglama.error
            });
        }

        return kimlikYanitiHazirla(istek, sonuc);
    }

    return {
        istekIsle,
        oturumuDogrula: oturumlar.dogrula,
        baglantiTemizle: oturumlar.temizle,
        oturumuKapat: oturumlar.oturumKapat
    };
}

module.exports = { kimlikAkisiOlustur };
