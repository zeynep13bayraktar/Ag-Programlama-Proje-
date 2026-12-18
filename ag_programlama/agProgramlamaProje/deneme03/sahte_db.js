"use strict";
// SADECE 127.0.0.1 UZERINDE TEST ICIN, gercek kullanici VERISI YOK.
// Parola RAM'de tutulur; bu nesne uretimde KESINLIKLE KULLANILAMAZ.
const { randomUUID, randomBytes } = require("node:crypto");
const hesaplar = new Map();
const tokenlar = new Map();
const cevrimiciDurumlar = new Map();
const TEST_TOKEN_TTL_MS = Number(process.env.MOCK_TOKEN_TTL_MS || 7 * 24 * 60 * 60 * 1000);

function oturumAc(hesap) {
    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + TEST_TOKEN_TTL_MS).toISOString();
    tokenlar.set(token, { hesap, expiresAt });
    return {
        ok: true, token,
        expiresAt,
        user: { userId: hesap.userId, username: hesap.username }
    };
}

function kayitOl({ username, password }) {
    const anahtar = username.toLowerCase();
    if (hesaplar.has(anahtar)) {
        return { ok: false, error: "USERNAME_TAKEN" };
    }
    const hesap = { userId: randomUUID(), username, password };
    hesaplar.set(anahtar, hesap);
    return oturumAc(hesap);
}

function girisYap({ username, password }) {
    const hesap = hesaplar.get(username.toLowerCase());
    if (!hesap || hesap.password !== password) {
        return { ok: false, error: "INVALID_CREDENTIALS" };
    }
    return oturumAc(hesap);
}

function oturumDogrula(token) {
    const kayit = tokenlar.get(token);
    if (!kayit) return { ok: false, error: "INVALID_TOKEN" };
    if (Date.parse(kayit.expiresAt) <= Date.now()) {
        return { ok: false, error: "SESSION_EXPIRED" };
    }
    return {
        ok: true,
        expiresAt: kayit.expiresAt,
        user: { userId: kayit.hesap.userId, username: kayit.hesap.username }
    };
}

function kullaniciDurumGuncelle(username, online) {
    cevrimiciDurumlar.set(username.toLowerCase(), Boolean(online));
    return {ok:true};
}

function cikisYap(token) {
    tokenlar.delete(token);
    return { ok: true };
}

module.exports = { kayitOl, girisYap, oturumDogrula, cikisYap, kullaniciDurumGuncelle };
