
"use strict";

const assert = require("node:assert/strict");
const { kimlikServisiOlustur } = require("./kimlik_servisi");

const cagrilar = [];

const sahteDb = {
    kayitOl: (bilgi) => {
        cagrilar.push({ fonksiyon: "kayitOl", bilgi });

        return {
            ok: true,
            token: "TEST_TOKEN_KESINLIKLE_GERCEK_DEGIL",
            expiresAt: "2026-12-17T00:00:00.000Z",
            user: {
                userId: "11111111-1111-4111-8111-111111111111",
                username: bilgi.username
            }
        };
    },

    girisYap: (bilgi) => {
        cagrilar.push({ fonksiyon: "girisYap", bilgi });

        if (bilgi.password !== "test-parolasi") {
            return {
                ok: false,
                error: "INVALID_CREDENTIALS"
            };
        }

        return {
            ok: true,
            token: "TEST_TOKEN_KESINLIKLE_GERCEK_DEGIL",
            expiresAt: "2026-12-17T00:00:00.000Z",
            user: {
                userId: "11111111-1111-4111-8111-111111111111",
                username: bilgi.username
            }
        };
    }
};

const servis = kimlikServisiOlustur(sahteDb);

// TEST 1: Kayit islemi
const kayit = servis.kayitVeyaGiris({
    type: "register",
    username: "zeynep",
    password: "test-parolasi",
    publicKey: "SAHTE_PEM"
});

assert.equal(kayit.ok, true);
assert.equal(
    kayit.user.userId,
    "11111111-1111-4111-8111-111111111111"
);
assert.equal(cagrilar[0].fonksiyon, "kayitOl");
assert.equal(cagrilar[0].bilgi.publicKeyPem, "SAHTE_PEM");

// TEST 2: Giris islemi
const giris = servis.kayitVeyaGiris({
    type: "login",
    username: "zeynep",
    password: "test-parolasi"
});

assert.equal(giris.ok, true);
assert.equal(cagrilar[1].fonksiyon, "girisYap");

assert.deepEqual(
    Object.keys(cagrilar[1].bilgi).sort(),
    ["password", "username"]
);

// TEST 3: Gecersiz kullanici adi
const gecersiz = servis.kayitVeyaGiris({
    type: "login",
    username: "z",
    password: "test-parolasi"
});

assert.equal(gecersiz.error, "INVALID_USERNAME");
assert.equal(
    cagrilar.length,
    2,
    "Gecersiz istek DB'ye gitmemeli"
);

// TEST 4: Hatali parola
const hataliParola = servis.kayitVeyaGiris({
    type: "login",
    username: "zeynep",
    password: "yanlis"
});

assert.equal(hataliParola.error, "INVALID_CREDENTIALS");

// TEST 5: Eksik userId
const eksikAlanDb = {
    kayitOl: () => ({
        ok: true,
        token: "test",
        expiresAt: "test",
        user: { username: "zeynep" }
    }),

    girisYap: () => ({
        ok: true,
        token: "test",
        expiresAt: "test",
        user: { username: "zeynep" }
    })
};

assert.equal(
    kimlikServisiOlustur(eksikAlanDb).kayitVeyaGiris({
        type: "login",
        username: "zeynep",
        password: "test"
    }).error,
    "INVALID_AUTH_RESULT"
);

console.log("43.1 kimlik servisi testleri basarili!");
