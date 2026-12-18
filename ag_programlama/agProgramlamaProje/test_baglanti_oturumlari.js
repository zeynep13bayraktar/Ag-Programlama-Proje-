
"use strict";

const assert = require("node:assert/strict");

const {
    baglantiOturumlariOlustur
} = require("./baglanti_oturumlari");

const user = {
    userId: "11111111-1111-4111-8111-111111111111",
    username: "zeynep"
};

const token = "SAHTE_TEST_TOKEN";

let tokenGecerli = true;

// Fatima'nin DB fonksiyonunu taklit ediyoruz.
const sahteDb = {
    oturumDogrula(gelenToken) {

        if (!tokenGecerli || gelenToken !== token) {
            return {
                ok: false,
                error: "INVALID_TOKEN"
            };
        }

        return {
            ok: true,
            user: user
        };
    }
};

const oturumlar = baglantiOturumlariOlustur(sahteDb);

const socket = {};

// TEST 1: Giris yapilmadan islem yapilamaz.
assert.equal(
    oturumlar.dogrula(socket).error,
    "NOT_AUTHENTICATED"
);

// TEST 2: Gecersiz token reddedilmeli.
const hatali = oturumlar.bagla(socket, {
    ok: true,
    token: "YANLIS",
    user: user
});

assert.equal(hatali.ok, false);

assert.equal(
    oturumlar.dogrula(socket).error,
    "NOT_AUTHENTICATED"
);

// TEST 3: Dogru tokenla oturum baglanmali.
const sonuc = oturumlar.bagla(socket, {
    ok: true,
    token: token,
    user: user
});

assert.equal(sonuc.ok, true);

assert.deepEqual(
    oturumlar.dogrula(socket),
    {
        ok: true,
        userId: user.userId,
        username: user.username
    }
);

// TEST 4: Ayni baglanti ikinci kez kimlik degistiremez.
const tekrar = oturumlar.bagla(socket, {
    ok: true,
    token: token,
    user: user
});

assert.equal(
    tekrar.error,
    "ALREADY_AUTHENTICATED"
);

// TEST 5: Token iptal edilirse oturum reddedilmeli.
tokenGecerli = false;

assert.equal(
    oturumlar.dogrula(socket).error,
    "SESSION_INVALID"
);

// TEST 6: Baglanti oturumu temizlenmeli.
assert.equal(
    oturumlar.temizle(socket),
    true
);

assert.equal(
    oturumlar.dogrula(socket).error,
    "NOT_AUTHENTICATED"
);

console.log(
    "43.2 baglanti oturumu testleri basarili!"
);
