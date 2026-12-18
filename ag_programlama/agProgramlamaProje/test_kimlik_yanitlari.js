
"use strict";

const assert = require("node:assert/strict");

const {
    kimlikServisiOlustur
} = require("./kimlik_servisi");

const {
    kimlikYanitiHazirla
} = require("./kimlik_yanitlari");

const userId =
    "11111111-1111-4111-8111-111111111111";

const requestId =
    "22222222-2222-4222-8222-222222222222";

const token = "SAHTE_TEST_TOKEN";

const expiresAt = "2026-12-17T00:00:00.000Z";

// Fatima'nin DB'sini taklit ediyoruz.
const sahteDb = {

    kayitOl: ({ username }) => ({
        ok: true,

        user: {
            userId,
            username,
            password_hash: "GIZLI"
        },

        token,
        expiresAt
    }),

    girisYap: ({ username, password }) => {

        if (password !== "dogru-parola") {
            return {
                ok: false,
                error: "INVALID_CREDENTIALS"
            };
        }

        return {
            ok: true,
            user: { userId, username },
            token,
            expiresAt
        };
    }
};

const servis = kimlikServisiOlustur(sahteDb);

// TEST 1: Kayit
const kayitIstegi = {
    type: "register",
    username: "zeynep",
    password: "dogru-parola",
    requestId
};

const kayitYaniti = kimlikYanitiHazirla(
    kayitIstegi,
    servis.kayitVeyaGiris(kayitIstegi)
);

assert.equal(kayitYaniti.type, "success");
assert.equal(kayitYaniti.action, "register");
assert.equal(kayitYaniti.code, "ACCOUNT_CREATED");
assert.equal(kayitYaniti.requestId, requestId);
assert.equal(kayitYaniti.data.user.userId, userId);
assert.equal(kayitYaniti.data.token, token);
assert.equal(kayitYaniti.data.expiresAt, expiresAt);

// TEST 2: Basarili giris
const girisIstegi = {
    type: "login",
    username: "zeynep",
    password: "dogru-parola",
    requestId
};

const girisYaniti = kimlikYanitiHazirla(
    girisIstegi,
    servis.kayitVeyaGiris(girisIstegi)
);

assert.equal(girisYaniti.code, "LOGIN_OK");
assert.equal(girisYaniti.data.user.username, "zeynep");

// TEST 3: Hatali parola
const hataliIstegi = {
    type: "login",
    username: "zeynep",
    password: "yanlis"
};

const hataliYaniti = kimlikYanitiHazirla(
    hataliIstegi,
    servis.kayitVeyaGiris(hataliIstegi)
);

assert.equal(hataliYaniti.type, "error");
assert.equal(hataliYaniti.code, "AUTH_FAILED");
assert.equal("data" in hataliYaniti, false);

// TEST 4: Gecersiz kullanici adi
const gecersizIstegi = {
    type: "login",
    username: "z",
    password: "abc"
};

const gecersizYaniti = kimlikYanitiHazirla(
    gecersizIstegi,
    servis.kayitVeyaGiris(gecersizIstegi)
);

assert.equal(
    gecersizYaniti.code,
    "INVALID_USERNAME"
);

// TEST 5: Gecersiz requestId
const gecersizIdIstegi = {
    type: "login",
    username: "zeynep",
    password: "abc",
    requestId: "gecersiz"
};

const gecersizIdYaniti = kimlikYanitiHazirla(
    gecersizIdIstegi,
    servis.kayitVeyaGiris(gecersizIdIstegi)
);

assert.equal(
    gecersizIdYaniti.code,
    "INVALID_REQUEST_ID"
);

assert.equal(
    "requestId" in gecersizIdYaniti,
    false
);

// TEST 6: Eksik kullanici kimligi
const eksikYaniti = kimlikYanitiHazirla(
    girisIstegi,
    {
        ok: true,
        user: { username: "zeynep" },
        token,
        expiresAt
    }
);

assert.equal(
    eksikYaniti.code,
    "INVALID_AUTH_RESULT"
);

// TEST 7: Gizli alanlar disari cikmiyor.
assert.deepEqual(
    Object.keys(girisYaniti.data.user).sort(),
    ["userId", "username"]
);

assert.equal(
    JSON.stringify(girisYaniti).includes("password_hash"),
    false
);

assert.equal(
    JSON.stringify(girisYaniti).includes("dogru-parola"),
    false
);

// TEST 8: Bilinmeyen kimlik islemi
assert.equal(
    kimlikYanitiHazirla(
        { type: "sil" },
        { ok: true }
    ).code,
    "UNSUPPORTED_AUTH_ACTION"
);

console.log(
    "43.3 kimlik yaniti testleri basarili! (8 senaryo)"
);
