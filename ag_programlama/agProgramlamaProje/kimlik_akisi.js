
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
                ok: false,
                error: "INVALID_SOCKET"
            });
        }

        // 1. Bu baglantida daha once giris yapilmis mi?
        const onceki = oturumlar.dogrula(socket);

        if (onceki.ok) {
            return kimlikYanitiHazirla(istek, {
                ok: false,
                error: "ALREADY_AUTHENTICATED"
            });
        }

        // Gecersiz hale gelmis bir oturum varsa
        // ayni baglantidan yeniden girise izin verme.
        if (onceki.error !== "NOT_AUTHENTICATED") {
            return kimlikYanitiHazirla(istek, {
                ok: false,
                error: onceki.error
            });
        }

        // 2. Kayit veya giris islemini calistir.
        const sonuc = servis.kayitVeyaGiris(istek);

        if (!sonuc.ok) {
            return kimlikYanitiHazirla(istek, sonuc);
        }

        // 3. Dogrulanmis hesabi socket ile eslestir.
        const baglama = oturumlar.bagla(socket, sonuc);

        if (!baglama.ok) {

            // DB token uretmis olabilir.
            // Basarisiz baglantida iptal etmeyi dene.
            try {
                db.cikisYap(sonuc.token);
            } catch (_) {
                // Gercek entegrasyonda guvenli log tutulacak.
            }

            return kimlikYanitiHazirla(istek, {
                ok: false,
                error: baglama.error
            });
        }

        // 4. Ancak oturum baglandiktan sonra
        // Flutter'a basari cevabi hazirla.
        return kimlikYanitiHazirla(istek, sonuc);
    }

    return {
        istekIsle,
        oturumuDogrula: oturumlar.dogrula,
        baglantiTemizle: oturumlar.temizle
    };
}

module.exports = { kimlikAkisiOlustur };
