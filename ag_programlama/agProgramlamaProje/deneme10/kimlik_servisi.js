"use strict";

const { kimlikIsteginiDogrula } = require("./kimlik_paketleri");

// Bagimlilik disaridan verilir: Gercek db.js gelene kadar sahte DB ile test edilebilir.
function kimlikServisiOlustur(db) {
  if (!db || typeof db.kayitOl !== "function" ||
      typeof db.girisYap !== "function") {
    throw new TypeError("kayitOl ve girisYap fonksiyonlari gerekli");
  }

  function kayitVeyaGiris(paket) {
    const kontrol = kimlikIsteginiDogrula(paket);
    if (!kontrol.ok) {
      return { ok: false, error: kontrol.code };
    }

    const bilgi = {
      username: kontrol.username,
      password: paket.password
    };

    // Kayit isleminde publicKey -> Fatima'nin bekledigi publicKeyPem.
    if (paket.type === "register" && paket.publicKey !== undefined) {
      bilgi.publicKeyPem = paket.publicKey;
    }

    // Giriste publicKeyPem gondermiyoruz: anahtar degisimini ayri islem ele alacak.
    let sonuc;
    try {
      sonuc = paket.type === "register"
        ? db.kayitOl(bilgi)
        : db.girisYap(bilgi);
    } catch (_) {
      return { ok: false, error: "AUTH_SERVICE_ERROR" };
    }

    if (!sonuc || sonuc.ok !== true) {
      return { ok: false, error: sonuc?.error || "AUTH_FAILED" };
    }

    // Gercek DB cevap formatini dogruluyoruz; eksik kimligi uydurmuyoruz.
    const user = sonuc.user;
    if (!user || typeof user.userId !== "string" || !user.userId ||
        typeof user.username !== "string" || !user.username ||
        typeof sonuc.token !== "string" || !sonuc.token ||
        typeof sonuc.expiresAt !== "string" || !sonuc.expiresAt) {
      return { ok: false, error: "INVALID_AUTH_RESULT" };
    }

    return {
      ok: true,
      action: paket.type,
      user: { userId: user.userId, username: user.username },
      token: sonuc.token,
      expiresAt: sonuc.expiresAt
    };
  }

  return { kayitVeyaGiris };
}

module.exports = { kimlikServisiOlustur };
