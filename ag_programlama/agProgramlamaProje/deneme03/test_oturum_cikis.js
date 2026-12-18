"use strict";

const assert = require("node:assert/strict");
const { baglantiOturumlariOlustur } = require("./baglanti_oturumlari");

const user = {
    userId: "11111111-1111-4111-8111-111111111111",
    username: "zeynep"
};
const tokenlar = new Set(["TEST_TOKEN_1", "TEST_TOKEN_2"]);
const cikisCagrilari = [];
let dbHatasi = false;
const db = {
    oturumDogrula(token) {
        return tokenlar.has(token)
            ? { ok: true, user }
            : { ok: false, error: "INVALID_TOKEN" };
    },
    cikisYap(token, username) {
        cikisCagrilari.push({ token, username });
        if (dbHatasi) throw new Error("DB erisilemiyor");
        tokenlar.delete(token);
        return { ok: true };
    }
};
const oturumlar = baglantiOturumlariOlustur(db);

// 1 - Giris yapilmamis baglanti logout yapamaz.
const bos = {};
assert.equal(oturumlar.oturumKapat(bos).error, "NOT_AUTHENTICATED");

// 2 - Normal baglanti temizligi tokeni iptal ETMEZ.
const a = {};
assert.equal(oturumlar.bagla(a, { ok: true, token: "TEST_TOKEN_1", user }).ok, true);
assert.equal(oturumlar.temizle(a), true);
assert.equal(tokenlar.has("TEST_TOKEN_1"), true);

// 3 - Acikca logout denirse yalnizca o token iptal edilir.
const b = {};
assert.equal(oturumlar.bagla(b, { ok: true, token: "TEST_TOKEN_1", user }).ok, true);
assert.equal(oturumlar.oturumKapat(b).ok, true);
assert.equal(tokenlar.has("TEST_TOKEN_1"), false);
assert.equal(tokenlar.has("TEST_TOKEN_2"), true);
assert.equal(oturumlar.dogrula(b).error, "NOT_AUTHENTICATED");
assert.deepEqual(cikisCagrilari[0], { token: "TEST_TOKEN_1", username: undefined });

// 4 - Iptal edilen token ile yeni oturum acilamaz.
assert.equal(oturumlar.bagla({}, {
    ok: true, token: "TEST_TOKEN_1", user
}).error, "SESSION_INVALID");

// 5 - DB hata verirse cikis basarili sayilmaz, tokenin
// iptal edildigi iddia edilmez.
const c = {};
assert.equal(oturumlar.bagla(c, { ok: true, token: "TEST_TOKEN_2", user }).ok, true);
dbHatasi = true;
assert.equal(oturumlar.oturumKapat(c).error, "LOGOUT_FAILED");
assert.equal(oturumlar.dogrula(c).ok, true);
dbHatasi = false;
assert.equal(oturumlar.oturumKapat(c).ok, true);

console.log("43.8: Oturum sonlandirma birim testleri BASARILI (5 kontrol).");
