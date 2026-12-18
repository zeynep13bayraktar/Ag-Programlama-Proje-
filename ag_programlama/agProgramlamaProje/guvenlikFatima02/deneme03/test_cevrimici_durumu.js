"use strict";

const assert = require("node:assert/strict");
const {cevrimiciDurumuOlustur} = require("./cevrimici_durumu");
const olaylar = [];
const db = { kullaniciDurumGuncelle(username, online) {
    olaylar.push([username, online]);
    return {ok:true};
} };
const takip = cevrimiciDurumuOlustur(db);
const user = {userId:"11111111-1111-4111-8111-111111111111",username:"zeynep"};
const s1 = {}, s2 = {};

// 1) Baslangicta baglanti yok.
assert.equal(takip.aktifBaglantiSayisi(user.userId),0);
// 2) Ilk baglanti DB'ye online yazar.
assert.equal(takip.bagla(s1,user).ok,true);
assert.deepEqual(olaylar,[["zeynep",true]]);
// 3) Ikinci socket, ayni hesaba baglanabilir. DB'ye ikinci kez online yazmaz.
assert.equal(takip.bagla(s2,user).aktifBaglanti,2);
assert.equal(olaylar.length,1);
// 4) Tek baglanti ayrilinca halen online.
assert.equal(takip.ayir(s1).aktifBaglanti,1);
assert.equal(olaylar.length,1);
// 5) Son baglanti ayrilinca offline olur.
assert.equal(takip.ayir(s2).aktifBaglanti,0);
assert.deepEqual(olaylar,[["zeynep",true],["zeynep",false]]);
// 6) Ayni socketi tekrar temizlemek DB'yi degistirmez.
assert.equal(takip.ayir(s2).degisti,false);
assert.equal(olaylar.length,2);
// 7) Ayni socket iki kez kaydedilemez.
assert.equal(takip.bagla(s1,user).ok,true);
assert.equal(takip.bagla(s1,user).error,"SOCKET_ALREADY_TRACKED");
assert.equal(takip.ayir(s1).ok,true);
// 8) DB hata verirse sahte online kaydi olusturulmaz.
const hata = cevrimiciDurumuOlustur({kullaniciDurumGuncelle() {throw new Error("db yok");}});
assert.equal(hata.bagla({},user).error,"PRESENCE_DB_ERROR");
assert.equal(hata.aktifBaglantiSayisi(user.userId),0);

console.log("43.10: Cevrimici durum birim testleri BASARILI (8 kontrol).");
