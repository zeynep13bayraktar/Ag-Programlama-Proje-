"use strict";
// 44.8A/1: Flutter'in gerektirdigi salt-okunur kullanici ve public key erisimi.
// Gizli bilgiler (email, telefon, oturum/ozel anahtar) HICBIR ZAMAN donulmez.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KOMUTLAR = new Set(["list_users", "get_public_keys"]);
function kullaniciDiziniOlustur(db) {
  if (typeof db?.tumKullanicilariGetir !== "function" ||
      typeof db?.kullaniciGetirById !== "function") {
    throw new TypeError("Son db.js kullanici sorgu fonksiyonlari eksik");
  }
  function islemYap(paket, kimlik) {
    if (!KOMUTLAR.has(paket.type)) return null;
    if (!kimlik || !UUID_V4.test(kimlik.userId)) throw new Error("Oturum dogrulanmamis");
    if (paket.type === "list_users") {
      // Flutter'in mevcut user_list alicisi sadece online kisileri bekliyor.
      // Offline kullanicilarin kesfi protokolde ayrica ele alinacak.
      const users = db.tumKullanicilariGetir()
        .filter(u => Boolean(u.is_online) && u.user_id !== kimlik.userId)
        .map(u => ({userId:u.user_id, username:u.username, isOnline:true}));
      return {type:"user_list", users, requestId:paket.requestId};
    }
    if (!Array.isArray(paket.userIds) || paket.userIds.length > 50 ||
        paket.userIds.some(id => typeof id !== "string" || !UUID_V4.test(id))) {
      return {type:"error", code:"INVALID_USER_IDS", requestId:paket.requestId,
        message:"En fazla 50 gecerli kullanici UUID'si gonderilmeli."};
    }
    const keys = {}, missingUserIds = [];
    for (const id of new Set(paket.userIds)) {
      const u = db.kullaniciGetirById(id);
      if (u && typeof u.public_key_pem === "string" && u.public_key_pem.length) {
        keys[id] = u.public_key_pem;
      } else missingUserIds.push(id);
    }
    return {type:"public_keys", keys, missingUserIds, requestId:paket.requestId};
  }
  return {islemYap, komutlar:KOMUTLAR};
}
module.exports = {kullaniciDiziniOlustur};
