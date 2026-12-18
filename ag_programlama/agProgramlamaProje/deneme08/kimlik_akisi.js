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

    // 43.9: Daha once alinmis, hala gecerli tokenla YENI baglanti kur.
    // Sunucu kullanici adini istemciden almaz; DB sonucuna guvenir.
    function oturumuDevamEttir(socket, istek) {
        if (!socket || typeof socket !== "object") {
            return kimlikYanitiHazirla(istek, {ok:false,error:"INVALID_SOCKET"});
        }

        const onceki = oturumlar.dogrula(socket);
        if (onceki.ok) {
            return kimlikYanitiHazirla(istek, {ok:false,error:"ALREADY_AUTHENTICATED"});
        }
        if (onceki.error !== "NOT_AUTHENTICATED") {
            return kimlikYanitiHazirla(istek, {ok:false,error:"SESSION_INVALID"});
        }

        const token = istek?.token;
        // Fatima: randomBytes(32).toString("hex") -> 64 hex karakter.
        if (typeof token !== "string" || !/^[0-9a-f]{64}$/i.test(token)) {
            return kimlikYanitiHazirla(istek, {ok:false,error:"INVALID_TOKEN_FORMAT"});
        }

        let dogrulama;
        try {
            dogrulama = db.oturumDogrula(token);
        } catch (_) {
            return kimlikYanitiHazirla(istek, {ok:false,error:"SESSION_CHECK_FAILED"});
        }

        if (dogrulama?.ok !== true) {
            const hata = dogrulama?.error === "SESSION_EXPIRED"
                ? "SESSION_EXPIRED" : "INVALID_TOKEN";
            return kimlikYanitiHazirla(istek, {ok:false,error:hata});
        }

        if (typeof dogrulama.user?.userId !== "string" ||
            !dogrulama.user.userId ||
            typeof dogrulama.user?.username !== "string" ||
            !dogrulama.user.username ||
            typeof dogrulama.expiresAt !== "string" ||
            !Number.isFinite(Date.parse(dogrulama.expiresAt))) {
            return kimlikYanitiHazirla(istek, {ok:false,error:"INVALID_AUTH_RESULT"});
        }

        if (Date.parse(dogrulama.expiresAt) <= Date.now()) {
            return kimlikYanitiHazirla(istek, {ok:false,error:"SESSION_EXPIRED"});
        }

        const baglama = oturumlar.bagla(socket, {
            ok: true, token, user: dogrulama.user
        });
        if (!baglama.ok) {
            return kimlikYanitiHazirla(istek, {ok:false,error:baglama.error});
        }

        // Token zaten Flutter'da var; gereksiz yere tekrar geri gonderme.
        return kimlikYanitiHazirla(istek, {
            ok: true, user: dogrulama.user, expiresAt: dogrulama.expiresAt
        });
    }

    return {
        istekIsle,
        oturumuDevamEttir,
        oturumuDogrula: oturumlar.dogrula,
        baglantiTemizle: oturumlar.temizle,
        oturumuKapat: oturumlar.oturumKapat
    };
}

module.exports = { kimlikAkisiOlustur };
