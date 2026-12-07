const { randomUUID } = require("node:crypto");
const sertifika = require("./guvenlik/sertifika");
const sifreleme = require("./guvenlik/sifreleme");
const db = require("./veritabani/db");

async function testEt() {
    console.log("=== 1. SERTIFIKA VE TLS ALTYAPISI ===");
    sertifika.sunucuSertifikasiHazirla();
    const fatima = sertifika.kullaniciSertifikasiHazirla("fatima");
    const zeynep = sertifika.kullaniciSertifikasiHazirla("zeynep");
    const merve = sertifika.kullaniciSertifikasiHazirla("merve");

    console.log("Fatima sertifika dogrulama:", sertifika.sertifikaDogrula(fatima.certificatePem, "fatima").gecerli);
    console.log("Sahte isim dogrulama (false olmali):", sertifika.sertifikaDogrula(fatima.certificatePem, "baskasi").gecerli);

    console.log("\n=== 2. SQLITE VERITABANI BASLATMA ===");
    await db.baslat();
    db.kullaniciKaydet("fatima", fatima.publicKeyPem, fatima.certificatePem);
    db.kullaniciKaydet("zeynep", zeynep.publicKeyPem, zeynep.certificatePem);
    db.kullaniciKaydet("merve", merve.publicKeyPem, merve.certificatePem);
    console.log("Kayitli kullanici sayisi:", db.tumKullanicilariGetir().length);

    console.log("\n=== 3. OZEL MESAJ (E2EE + HASH + DB) ===");
    const ozelId = randomUUID();
    const ozelPaket = sifreleme.mesajSifrele(
        "Selam Zeynep, bu mesaj uctan uca sifreli!",
        { zeynep: zeynep.publicKeyPem },
        fatima.privateKeyPem
    );
    db.mesajKaydet({
        messageId: ozelId,
        sender: "fatima",
        targetType: "private",
        targetId: "zeynep",
        ...ozelPaket,
        recipients: ["zeynep"]
    });
    const cozulmusOzel = sifreleme.mesajCoz(ozelPaket, "zeynep", zeynep.privateKeyPem, fatima.publicKeyPem);
    db.teslimEdildiIsaretle(ozelId, "zeynep");
    console.log("Zeynep cozdu:", cozulmusOzel);

    console.log("\n=== 4. GRUP MESAJI & CEVRIMDISI TESLIMAT ===");
    const grupId = randomUUID();
    const grupPaket = sifreleme.mesajSifrele(
        "Kizlar toplanti saat 14:00'te!",
        { zeynep: zeynep.publicKeyPem, merve: merve.publicKeyPem },
        fatima.privateKeyPem
    );
    db.mesajKaydet({
        messageId: grupId,
        sender: "fatima",
        targetType: "group",
        targetId: "proje_grubu",
        ...grupPaket,
        recipients: ["zeynep", "merve"]
    });
    
    db.teslimEdildiIsaretle(grupId, "zeynep");

    const merveBekleyenler = db.cevrimdisiMesajlariGetir("merve");
    console.log("Merve cevrimici oldu! Bekleyen mesaj sayisi:", merveBekleyenler.length);
    for (const m of merveBekleyenler) {
        const sonuc = sifreleme.mesajCoz(m, "merve", merve.privateKeyPem, fatima.publicKeyPem);
        console.log("Merve offline mesaji cozdu:", sonuc.duzMetin);
        db.teslimEdildiIsaretle(m.messageId, "merve");
    }

    console.log("\n=== 5. VERITABANI HASH BUTUNLUK DENETIMI ===");
    console.table(db.butunlukDenetimiYap());
}

testEt().catch(console.error);