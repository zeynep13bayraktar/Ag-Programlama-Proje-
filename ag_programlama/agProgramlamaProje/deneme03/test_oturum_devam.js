"use strict";

const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const { kimlikAkisiOlustur } = require("./kimlik_akisi");
const { kimlikKapisiOlustur } = require("./kimlik_kapisi");

const tokenlar = new Map();
const user = { userId: randomUUID(), username: "zeynep" };
const token = randomBytes(32).toString("hex");
const future = "2030-01-01T00:00:00.000Z";
const past = "2020-01-01T00:00:00.000Z";

function kayit(token, expiresAt) {
    tokenlar.set(token, { user, expiresAt });
}
kayit(token, future);

const db = {
    kayitOl: () => { throw new Error("Kullanilmamali"); },
    girisYap: () => { throw new Error("Kullanilmamali"); },
    oturumDogrula(token) {
        const s = tokenlar.get(token);
        if (!s) return { ok:false, error:"INVALID_TOKEN" };
        if (Date.parse(s.expiresAt) <= Date.now()) {
            return { ok:false, error:"SESSION_EXPIRED" };
        }
        return { ok:true, user:s.user, expiresAt:s.expiresAt };
    },
    cikisYap(token) {
        tokenlar.delete(token);
        return {ok:true};
    }
};

const akis = kimlikAkisiOlustur(db);
const kapi = kimlikKapisiOlustur(akis);
const a = {};
const b = {};

// 1. Token bicimi kontrolu
assert.equal(kapi.paketiKontrolEt(a,
    {type:"resume", token:"oops"}).yanit.code, "INVALID_TOKEN_FORMAT");

// 2. Dogru tokenla resume
const r = kapi.paketiKontrolEt(a, {type:"resume",token});
assert.equal(r.yanit.code, "SESSION_RESUMED");
assert.equal(r.yanit.data.user.userId, user.userId);
assert.equal("token" in r.yanit.data, false);

// 3. Ayni socket ikinci kez resume yapamaz
assert.equal(kapi.paketiKontrolEt(a,
    {type:"resume",token}).yanit.code,"ALREADY_AUTHENTICATED");

// 4. Kopma simule edilince yeni baglantida resume
assert.equal(akis.baglantiTemizle(a),true);
assert.equal(tokenlar.has(token),true);
assert.equal(kapi.paketiKontrolEt(b,
    {type:"resume",token}).yanit.code,"SESSION_RESUMED");

// 5. Oturumun suresi dolarsa, mevcut socket erisimi kaybeder
kayit(token,past);
assert.equal(kapi.paketiKontrolEt(b,
    {type:"list_users"}).yanit.code,"SESSION_INVALID");
assert.equal(akis.baglantiTemizle(b),true);
assert.equal(kapi.paketiKontrolEt({},
    {type:"resume",token}).yanit.code,"SESSION_EXPIRED");

// 6. Iptal edilmis token reddedilir
const t2 = randomBytes(32).toString("hex");
kayit(t2,future);
db.cikisYap(t2);
assert.equal(kapi.paketiKontrolEt({},
    {type:"resume",token:t2}).yanit.code,"INVALID_TOKEN");

// 7. DB hatasinda kullanici dogrulanmis kabul edilmez
const dbHata = { ...db, oturumDogrula() { throw new Error("DB kesildi"); }};
const hataAkis = kimlikAkisiOlustur(dbHata);
assert.equal(hataAkis.oturumuDevamEttir({},
    {type:"resume",token}).code,"SESSION_CHECK_FAILED");

console.log("43.9: Oturum devam birim testleri BASARILI (7 kontrol).");
