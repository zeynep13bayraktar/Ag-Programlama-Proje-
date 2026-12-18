
"use strict";

// 44.1 - Fatima'nin GERCEK db.js dosyasini
// bos, gecici SQLite veritabaniyla test eder.
// Asil mesajlasma.db dosyasina dokunulmaz.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const proje = __dirname;

const dbKaynak = path.join(
    proje, "veritabani", "db.js"
);

const sifrelemeKaynak = path.join(
    proje, "guvenlik", "sifreleme.js"
);

// Gerekli dosyalar var mi?
for (const dosya of [dbKaynak, sifrelemeKaynak]) {
    if (!fs.existsSync(dosya)) {
        console.error("Eksik kaynak dosya:", dosya);
        process.exit(1);
    }
}

// sql.js kutuphanesi kurulu mu?
try {
    require.resolve("sql.js", { paths: [proje] });
} catch (_) {
    console.error(
        "sql.js kurulu degil. " +
        "Proje klasorunde npm.cmd install sql.js calistir."
    );
    process.exit(1);
}

// Proje icinde gecici test klasoru olustur.
const gecici = fs.mkdtempSync(
    path.join(proje, "__izole_db_test_")
);

async function testEt() {

    const tempDbKlasoru = path.join(
        gecici, "veritabani"
    );

    const tempGuvenlikKlasoru = path.join(
        gecici, "guvenlik"
    );

    fs.mkdirSync(tempDbKlasoru);
    fs.mkdirSync(tempGuvenlikKlasoru);

    // Gercek kodlari gecici klasore kopyala.
    fs.copyFileSync(
        dbKaynak,
        path.join(tempDbKlasoru, "db.js")
    );

    fs.copyFileSync(
        sifrelemeKaynak,
        path.join(tempGuvenlikKlasoru, "sifreleme.js")
    );

    // Yalnizca gecici kopyayi yukle.
    const db = require(
        path.join(tempDbKlasoru, "db.js")
    );

    const {
        mesajOzetiHesapla
    } = require(
        path.join(tempGuvenlikKlasoru, "sifreleme.js")
    );

    // TEST 1: Bos veritabanini baslat.
    await db.baslat();

    const geciciDbDosyasi = path.join(
        tempDbKlasoru, "mesajlasma.db"
    );

    assert.ok(
        fs.existsSync(geciciDbDosyasi),
        "Gecici veritabani olusmadi"
    );

    console.log(
        "[1/7] Bos, izole SQLite baslatildi."
    );

    // TEST 2: Kullanici kaydi ve kalici UUID.
    const a = db.kayitOl({
        username: "izole_owner",
        password: "Sadece_Test_12345"
    });

    const b = db.kayitOl({
        username: "izole_uye",
        password: "Sadece_Test_67890"
    });

    assert.equal(
        a.ok, true, "Ilk kayit basarisiz"
    );

    assert.equal(
        b.ok, true, "Ikinci kayit basarisiz"
    );

    const uuid4 =
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    assert.match(a.user.userId, uuid4);
    assert.match(b.user.userId, uuid4);

    assert.notEqual(
        a.user.userId,
        b.user.userId
    );

    assert.equal(
        db.kullaniciGetirById(
            a.user.userId
        ).username,
        "izole_owner"
    );

    // SQLite NOCASE kontrolu.
    assert.equal(
        db.kayitOl({
            username: "IZOLE_OWNER",
            password: "Sadece_Test_12345"
        }).error,
        "USERNAME_TAKEN"
    );

    console.log(
        "[2/7] Kayit, benzersiz UUID ve NOCASE dogrulandi."
    );

    // TEST 3: Parola ve token.
    assert.equal(
        db.girisYap({
            username: "izole_owner",
            password: "yanlis"
        }).ok,
        false
    );

    const giris = db.girisYap({
        username: "IZOLE_OWNER",
        password: "Sadece_Test_12345"
    });

    assert.equal(
        giris.ok,
        true,
        "Dogru parolayla giris basarisiz"
    );

    assert.equal(
        giris.user.userId,
        a.user.userId
    );

    assert.match(
        giris.token,
        /^[a-f0-9]{64}$/i
    );

    assert.equal(
        db.oturumDogrula(
            giris.token
        ).user.userId,
        a.user.userId
    );

    db.cikisYap(giris.token);

    assert.equal(
        db.oturumDogrula(giris.token).ok,
        false
    );

    console.log(
        "[3/7] Parola, giris, token dogrulama ve iptal basarili."
    );

    // TEST 4: Grup ve owner kaydi.
    const groupId = crypto.randomUUID();

    const grup = db.grupOlustur({
        groupId,
        groupName: "izole_grup",
        createdBy: "izole_owner"
    });

    assert.equal(
        grup.ok,
        true,
        "Grup olusturulamadi"
    );

    assert.deepEqual(
        grup.group.owners,
        ["izole_owner"]
    );

    assert.equal(
        db.grupDurumuGetir(groupId).members.length,
        1
    );

    console.log(
        "[4/7] Grup, groupId ve owner kaydi basarili."
    );

    // TEST 5: Davet olusturma ve kabul.
    const davet = db.davetOlustur({
        groupId,
        inviter: "izole_owner",
        invitee: "izole_uye",
        sureDakika: 10
    });

    assert.equal(
        davet.ok,
        true,
        "Davet olusturulamadi"
    );

    assert.equal(
        db.bekleyenDavetleriGetir(
            "izole_uye"
        ).length,
        1
    );

    assert.equal(
        db.davetYanitla(
            davet.invite.inviteId,
            "izole_uye",
            true
        ).ok,
        true
    );

    assert.equal(
        db.grupDurumuGetir(groupId).members.length,
        2
    );

    console.log(
        "[5/7] Davet, kabul ve yeni grup uyeligi basarili."
    );

    // TEST 6: Kullanici engelleme.
    assert.equal(
        db.kullaniciEngelle(
            "izole_owner",
            "izole_uye"
        ).ok,
        true
    );

    assert.equal(
        db.engelliMi(
            "izole_owner",
            "izole_uye"
        ),
        true
    );

    console.log(
        "[6/7] Engel kaydi basarili."
    );

    // TEST 7: Mesaj kaydi ve teslim.
    // Bu gercek E2EE testi degildir.
    // Sahte ciphertext alanlari kullanilir.

    const messageId = crypto.randomUUID();

    const ciphertext = Buffer.from(
        "SAHTE SIFRELI VERI"
    ).toString("base64");

    const iv = crypto.randomBytes(12).toString("base64");

    const authTag = crypto.randomBytes(16).toString("base64");

    const messageHash = mesajOzetiHesapla(
        ciphertext,
        iv,
        authTag
    );

    db.mesajKaydet({
        messageId,
        sender: "izole_owner",
        targetType: "private",
        targetId: "izole_uye",
        ciphertext,
        iv,
        authTag,

        encryptedKeys: {
            izole_uye: "SAHTE_ANAHTAR"
        },

        messageHash,
        signature: "SAHTE_IMZA",

        recipients: ["izole_uye"]
    });

    // Aliciya teslim edilmemis mesaj var mi?
    assert.equal(
        db.cevrimdisiMesajlariGetir(
            "izole_uye"
        ).length,
        1
    );

    // Hash butunluk denetimi.
    const kontrol = db.butunlukDenetimiYap().find(
        x => x.messageId === messageId
    );

    assert.equal(
        kontrol?.butunlukGecerli,
        true
    );

    // Teslim edildi olarak isaretle.
    db.teslimEdildiIsaretle(
        messageId,
        "izole_uye"
    );

    assert.equal(
        db.cevrimdisiMesajlariGetir(
            "izole_uye"
        ).length,
        0
    );

    assert.ok(
        fs.statSync(geciciDbDosyasi).size > 0
    );

    console.log(
        "[7/7] Mesaj kaydi, hash, offline kuyruk ve ACK kaydi basarili."
    );

    console.log(
        "\n44.1 IZOLE GERCEK db.js TESTI: BASARILI (7 grup kontrol)"
    );

    console.log(
        "ASIL mesajlasma.db DOSYASINA DOKUNULMADI."
    );
}

// Test sonunda gecici klasoru sil.
(async () => {
    try {
        await testEt();
    } catch (hata) {
        console.error(
            "\n44.1 TEST BASARISIZ:",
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
