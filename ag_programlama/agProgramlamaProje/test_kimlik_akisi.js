
"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { kimlikAkisiOlustur } = require("./kimlik_akisi");

const hesaplar = new Map();
const tokenlar = new Map();

let sira = 0;
let girisSayisi = 0;
let uyusmazlik = false;
let iptalEdilenToken = null;

function oturumAc(hesap) {
    const token = "SAHTE_TOKEN_" + (++sira);
    tokenlar.set(token, hesap);

    return {
        ok: true,
        token,
        expiresAt: "2026-12-17T00:00:00.000Z",
        user: hesap.user
    };
}

// Fatima'nin veritabani fonksiyonlarinin taklidi.
const sahteDb = {
    kayitOl({ username, password }) {
        const anahtar = username.toLowerCase();

        if (hesaplar.has(anahtar)) {
            return { ok: false, error: "USERNAME_TAKEN" };
        }

        const hesap = {
            password,
            user: { userId: randomUUID(), username }
        };

        hesaplar.set(anahtar, hesap);
        return oturumAc(hesap);
    },

    girisYap({ username, password }) {
        girisSayisi++;

        const hesap = hesaplar.get(username.toLowerCase());

        if (!hesap || hesap.password !== password) {
            return {
                ok: false,
                error: "INVALID_CREDENTIALS"
            };
        }

        return oturumAc(hesap);
    },

    oturumDogrula(token) {
        const hesap = tokenlar.get(token);

        if (!hesap) {
            return { ok: false, error: "INVALID_TOKEN" };
        }

        return {
            ok: true,
            user: uyusmazlik
                ? { ...hesap.user, userId: randomUUID() }
                : hesap.user
        };
    },

    cikisYap(token) {
        iptalEdilenToken = token;
        tokenlar.delete(token);
        return { ok: true };
    }
};

const akis = kimlikAkisiOlustur(sahteDb);

const a = {};
const b = {};

// TEST 1: Giristen once oturum yok.
assert.equal(
    akis.oturumuDogrula(a).error,
    "NOT_AUTHENTICATED"
);

// TEST 2: Gecersiz istek DB'ye gitmez.
const hata = akis.istekIsle(a, {
    type: "login",
    username: "z",
    password: "x"
});

assert.equal(hata.code, "INVALID_USERNAME");
assert.equal(girisSayisi, 0);

// TEST 3: Kayit ve oturum baglama.
const kayit = akis.istekIsle(a, {
    type: "register",
    username: "zeynep",
    password: "test123"
});

assert.equal(kayit.code, "ACCOUNT_CREATED");
assert.equal(
    akis.oturumuDogrula(a).userId,
    kayit.data.user.userId
);

assert.ok(tokenlar.has(kayit.data.token));

// TEST 4: Ayni socket ikinci kez giris yapamaz.
const tekrar = akis.istekIsle(a, {
    type: "login",
    username: "zeynep",
    password: "test123"
});

assert.equal(tekrar.code, "ALREADY_AUTHENTICATED");
assert.equal(girisSayisi, 0);

// TEST 5: Yanlis parola reddedilir.
const yanlis = akis.istekIsle(b, {
    type: "login",
    username: "zeynep",
    password: "yanlis"
});

assert.equal(yanlis.code, "AUTH_FAILED");

assert.equal(
    akis.oturumuDogrula(b).error,
    "NOT_AUTHENTICATED"
);

// TEST 6: Diger socket dogru parolayla girer.
const dogru = akis.istekIsle(b, {
    type: "login",
    username: "zeynep",
    password: "test123"
});

assert.equal(dogru.code, "LOGIN_OK");

assert.equal(
    akis.oturumuDogrula(b).userId,
    kayit.data.user.userId
);

// TEST 7: Token iptal edilirse oturum gecersiz.
tokenlar.delete(dogru.data.token);

assert.equal(
    akis.oturumuDogrula(b).error,
    "SESSION_INVALID"
);

assert.equal(akis.baglantiTemizle(b), true);

assert.equal(
    akis.oturumuDogrula(b).error,
    "NOT_AUTHENTICATED"
);

// TEST 8: Baglanti kapaninca token iptal edilmez.
assert.equal(akis.baglantiTemizle(a), true);
assert.ok(tokenlar.has(kayit.data.token));

// TEST 9: DB kimligi tutarsizsa token iptal edilir.
uyusmazlik = true;

const c = {};

const reddedilen = akis.istekIsle(c, {
    type: "login",
    username: "zeynep",
    password: "test123"
});

assert.equal(reddedilen.code, "SESSION_INVALID");

assert.equal(
    akis.oturumuDogrula(c).error,
    "NOT_AUTHENTICATED"
);

assert.equal(tokenlar.has(iptalEdilenToken), false);
assert.equal("data" in reddedilen, false);

console.log(
    "43.4 kimlik akisi testleri basarili! (9 senaryo)"
);
