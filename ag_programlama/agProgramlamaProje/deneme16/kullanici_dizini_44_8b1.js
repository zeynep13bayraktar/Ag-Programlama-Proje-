"use strict";
// 44.8B/1: Merve'nin lib2.zip dizin sozlesmesi; salt-okunur ve kimlikli.
// Sadece kullanici UUID, ad, online durumu ve PUBLIC PEM verilir.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KOMUTLAR = new Set(["list_users", "get_public_keys"]);
const EN_FAZLA_ID = 50;
function kullaniciDiziniOlustur(db) {
    for (const islev of ["tumKullanicilariGetir", "kullaniciGetirById", "engelliMi"]) {
        if (typeof db?.[islev] !== "function") throw new TypeError("DB fonksiyonu eksik: " + islev);
    }
    function yanit(paket,code, data) {
        return {type:"success", action:paket.type, code,
            ...(UUID_V4.test(paket.requestId||"") ? {requestId:paket.requestId} : {}), data};
    }
    function hata(paket,code,message) {
        return {type:"error",code,message,
            ...(UUID_V4.test(paket.requestId||"") ? {requestId:paket.requestId} : {})};
    }
    function gorebilirMi(ben, u) {
        if (u.username === ben.username) return true; // kendi anahtarini da kontrol edebilir
        return !db.engelliMi(ben.username,u.username) && !db.engelliMi(u.username,ben.username);
    }
    function acikKullanici(u) {
        return {userId:u.user_id,username:u.username,
            publicKey:typeof u.public_key_pem === "string" && u.public_key_pem.trim()
                ? u.public_key_pem : null,
            isOnline:Boolean(u.is_online)};
    }
    function islemYap(paket,kimlik) {
        if (!KOMUTLAR.has(paket?.type)) return null;
        if (!kimlik || !UUID_V4.test(kimlik.userId) || typeof kimlik.username!=="string") {
            return hata(paket,"NOT_AUTHENTICATED","Oturum dogrulanmamis.");
        }
        const ben={userId:kimlik.userId,username:kimlik.username};
        if (paket.type==="list_users") {
            const users=db.tumKullanicilariGetir()
                .filter(u=>u.user_id!==ben.userId && gorebilirMi(ben,u))
                .map(acikKullanici)
                .sort((a,b)=>a.username.localeCompare(b.username,"en"));
            return yanit(paket,"USER_LIST_OK",{users});
        }
        if (!Array.isArray(paket.userIds) || paket.userIds.length>EN_FAZLA_ID ||
            paket.userIds.some(id=>typeof id!=="string" || !UUID_V4.test(id))) {
            return hata(paket,"INVALID_USER_IDS","En fazla 50 gecerli kullanici UUID'si gonderilmeli.");
        }
        const users=[],missingUserIds=[];
        for(const id of new Set(paket.userIds)) {
            const u=db.kullaniciGetirById(id);
            if (!u || !gorebilirMi(ben,u)) {missingUserIds.push(id);continue;}
            if (!u.public_key_pem || !String(u.public_key_pem).trim()) {
                missingUserIds.push(id);continue;
            }
            users.push(acikKullanici(u));
        }
        return yanit(paket,"PUBLIC_KEYS_OK",{users,missingUserIds});
    }
    return {islemYap,komutlar:KOMUTLAR};
}
module.exports={kullaniciDiziniOlustur};
