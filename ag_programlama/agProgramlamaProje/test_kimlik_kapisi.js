
"use strict";

const assert = require("node:assert/strict");

const {
    kimlikAkisiOlustur
} = require("./kimlik_akisi");

const {
    kimlikKapisiOlustur
} = require("./kimlik_kapisi");

const user = {
    userId: "11111111-1111-4111-8111-111111111111",
    username: "zeynep"
};

const tokenlar = new Set();

let girisCagrisi = 0;
let yeniToken = 0;

function basariliOturum() {

    const token = "SAHTE_TOKEN_" + (++yeniToken);
    tokenlar.add(token);

    return {
        ok: true,
        token,
        expiresAt: "2030-01-01T00:00:00.000Z",
        user
    };
}

// Fatima'nin DB'sini taklit eden test nesnesi.
const sahteDb = {

    kayitOl({ username, password }) {

        assert.equal(username, "zeynep");
        assert.equal(password, "test123");

        return basariliOturum();
    },

    girisYap() {
        girisCagrisi++;
        return basariliOturum();
    },

    oturumDogrula(token) {

        return tokenlar.has(token)
            ? { ok: true, user }
            : { ok: false, error: "INVALID_TOKEN" };
    },

    cikisYap(token) {
        tokenlar.delete(token);
        return { ok: true };
    }
};

const akis = kimlikAkisiOlustur(sahteDb);
const kapi = kimlikKapisiOlustur(akis);

const socket = {};

// TEST 1: Giris oncesi mesaj gonderilemez.
assert.equal(
    kapi.paketiKontrolEt(socket, {
        type: "private_message",
        recipient: "elsa",
        content: "merhaba"
    }).yanit.code,
    "NOT_AUTHENTICATED"
);

// TEST 2: Parolasiz eski register reddedilir.
assert.equal(
    kapi.paketiKontrolEt(socket, {
        type: "register",
        username: "zeynep"
    }).yanit.code,
    "INVALID_PASSWORD"
);

// TEST 3: Hesap olusturma ve oturum acma.
const kayit = kapi.paketiKontrolEt(socket, {
    type: "register",
    username: "zeynep",
    password: "test123"
});

assert.equal(kayit.islemeDevam, false);
assert.equal(kayit.yanit.code, "ACCOUNT_CREATED");

// TEST 4: Dogrulanmis kullanici islem yapabilir.
const mesaj = kapi.paketiKontrolEt(socket, {
    type: "private_message",
    sender: "elsa",
    recipient: "anna",
    content: "merhaba"
});

assert.equal(mesaj.islemeDevam, true);
assert.deepEqual(mesaj.kimlik, user);

// TEST 5: Kullanici adi taklidi dikkate alinmaz.
socket.kullaniciAdi = "elsa";

const taklit = kapi.paketiKontrolEt(socket, {
    type: "broadcast",
    sender: "elsa",
    content: "merhaba"
});

assert.equal(taklit.kimlik.username, "zeynep");

// TEST 6: Ayni baglantida ikinci login engellenir.
assert.equal(
    kapi.paketiKontrolEt(socket, {
        type: "login",
        username: "zeynep",
        password: "test123"
    }).yanit.code,
    "ALREADY_AUTHENTICATED"
);

assert.equal(girisCagrisi, 0);

// TEST 7: Token iptal edilirse islem engellenir.
tokenlar.clear();

assert.equal(
    kapi.paketiKontrolEt(socket, {
        type: "group_create",
        groupId: "ekipp",
        members: []
    }).yanit.code,
    "SESSION_INVALID"
);

// TEST 8: Baglanti kaydi temizlenir.
assert.equal(akis.baglantiTemizle(socket), true);

assert.equal(
    kapi.paketiKontrolEt(socket, {
        type: "list_users"
    }).yanit.code,
    "NOT_AUTHENTICATED"
);

// TEST 9: Gecersiz paket reddedilir.
assert.equal(
    kapi.paketiKontrolEt(socket, []).yanit.code,
    "INVALID_PACKET"
);

console.log(
    "43.6 kimlik kapisi testleri basarili! (9 kontrol)"
);
