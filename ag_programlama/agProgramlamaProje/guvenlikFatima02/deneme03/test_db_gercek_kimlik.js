
"use strict";

// 44.2 - Gercek DB ile kimlik modullerini test eder.
// Asil mesajlasma.db dosyasini kullanmaz.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    kimlikAkisiOlustur
} = require("./kimlik_akisi");

const {
    kimlikKapisiOlustur
} = require("./kimlik_kapisi");

const proje = path.resolve(__dirname, "..");

const dbKaynak = path.join(
    proje, "veritabani", "db.js"
);

const sifrelemeKaynak = path.join(
    proje, "guvenlik", "sifreleme.js"
);

for (const dosya of [dbKaynak, sifrelemeKaynak]) {
    assert.ok(
        fs.existsSync(dosya),
        "Eksik dosya: " + dosya
    );
}

const gecici = fs.mkdtempSync(
    path.join(proje, "__test_44_2_")
);

async function testEt() {

    const vKlasor = path.join(gecici, "veritabani");
    const gKlasor = path.join(gecici, "guvenlik");

    fs.mkdirSync(vKlasor);
    fs.mkdirSync(gKlasor);

    fs.copyFileSync(
        dbKaynak,
        path.join(vKlasor, "db.js")
    );

    fs.copyFileSync(
        sifrelemeKaynak,
        path.join(gKlasor, "sifreleme.js")
    );

    const db = require(path.join(vKlasor, "db.js"));
    await db.baslat();

    const akis = kimlikAkisiOlustur(db);
    const kapi = kimlikKapisiOlustur(akis);

    const socketA = {};

    // 1. Girissiz islem engellenir.
    assert.equal(
        kapi.paketiKontrolEt(socketA, {
            type: "list_users"
        }).yanit.code,
        "NOT_AUTHENTICATED"
    );

    console.log("[1/8] Girissiz islem reddedildi.");

    // 2. Gercek DB ile hesap olustur.
    const kayit = kapi.paketiKontrolEt(socketA, {
        type: "register",
        username: "test_44z",
        password: "OrnekTestParolasi_123"
    });

    assert.equal(kayit.yanit.code, "ACCOUNT_CREATED");

    const { userId, username } = kayit.yanit.data.user;
    const token = kayit.yanit.data.token;

    const uuid4 =
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    assert.match(userId, uuid4);

    assert.equal(
        db.kullaniciGetirById(userId).username,
        username
    );

    assert.equal(
        akis.oturumuDogrula(socketA).userId,
        userId
    );

    console.log(
        "[2/8] Kayit, UUID ve socket oturumu basarili."
    );

    // 3. Ayni kullanici adi ikinci kez alinamaz.
    const socketB = {};

    assert.equal(
        kapi.paketiKontrolEt(socketB, {
            type: "register",
            username: "TEST_44Z",
            password: "BaskaTestParolasi_123"
        }).yanit.code,
        "USERNAME_TAKEN"
    );

    console.log(
        "[3/8] NOCASE hesap tekrari engellendi."
    );

    // 4. Baglanti kapaninca token korunur.
    assert.equal(
        akis.baglantiTemizle(socketA),
        true
    );

    assert.equal(
        db.oturumDogrula(token).ok,
        true
    );

    console.log(
        "[4/8] Baglanti kapaninca token korundu."
    );

    // 5. Yeni baglantida resume.
    const devam = kapi.paketiKontrolEt(socketB, {
        type: "resume",
        token
    });

    assert.equal(
        devam.yanit.code,
        "SESSION_RESUMED"
    );

    assert.equal(
        devam.yanit.data.user.userId,
        userId
    );

    assert.equal(
        akis.oturumuDogrula(socketB).username,
        username
    );

    console.log(
        "[5/8] Resume ile ayni userId korundu."
    );

    // 6. Istemci gonderen kimligini degistiremez.
    const mesajKarari = kapi.paketiKontrolEt(
        socketB,
        {
            type: "private_message",
            sender: "baska_biri",
            recipient: "elsa",
            content: "test"
        }
    );

    assert.equal(mesajKarari.islemeDevam, true);

    assert.equal(
        mesajKarari.kimlik.username,
        username
    );

    console.log(
        "[6/8] Gonderen kimligi oturumdan alindi."
    );

    // 7. Logout tokeni iptal eder.
    assert.equal(
        akis.oturumuKapat(socketB).ok,
        true
    );

    assert.equal(
        db.oturumDogrula(token).ok,
        false
    );

    const socketC = {};

    assert.equal(
        kapi.paketiKontrolEt(socketC, {
            type: "resume",
            token
        }).yanit.code,
        "INVALID_TOKEN"
    );

    console.log(
        "[7/8] Logout sonrasi eski token reddedildi."
    );

    // 8. Parola dogrulamasi ve kalici UUID.
    assert.equal(
        kapi.paketiKontrolEt(socketC, {
            type: "login",
            username: "test_44z",
            password: "yanlis"
        }).yanit.code,
        "AUTH_FAILED"
    );

    const giris = kapi.paketiKontrolEt(socketC, {
        type: "login",
        username: "TEST_44Z",
        password: "OrnekTestParolasi_123"
    });

    assert.equal(
        giris.yanit.code,
        "LOGIN_OK"
    );

    assert.equal(
        giris.yanit.data.user.userId,
        userId
    );

    assert.equal(
        akis.oturumuKapat(socketC).ok,
        true
    );

    console.log(
        "[8/8] Parola ve kalici UUID dogrulandi."
    );

    assert.ok(
        fs.existsSync(
            path.join(vKlasor, "mesajlasma.db")
        )
    );

    console.log(
        "\n44.2 GERCEK DB + KIMLIK AKISI: BASARILI (8 kontrol)"
    );

    console.log(
        "Ana mesajlasma.db kullanilmadi."
    );
}

(async () => {
    try {
        await testEt();
    } catch (hata) {
        console.error(
            "\n44.2 TEST BASARISIZ:",
            hata.message
        );

        process.exitCode = 1;
    } finally {
        fs.rmSync(gecici, {
            recursive: true,
            force: true
        });
    }
})();
