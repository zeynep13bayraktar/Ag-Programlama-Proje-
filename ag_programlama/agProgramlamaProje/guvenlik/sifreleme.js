const crypto = require("node:crypto");

// SHA-256 Hash hesaplama
function sha256Hash(veri) {
    return crypto.createHash("sha256").update(String(veri), "utf8").digest("hex");
}

// Şifreli paketin bütünlük özetini (SHA-256) hesaplar
function mesajOzetiHesapla(ciphertext, iv, authTag) {
    return sha256Hash(`${ciphertext}:${iv}:${authTag}`);
}

/**
 * Uçtan uca hibrit şifreleme:
 * - Mesaj AES-256-GCM ile şifrelenir.
 * - AES anahtarı her alıcının sertifikasındaki RSA Public Key ile ayrı ayrı şifrelenir.
 * - Paketin SHA-256 özeti alınıp gönderenin Private Key'i ile dijital olarak imzalanır.
 *
 * @param {string} duzMetin
 * @param {Object<string, string>} aliciPublicKeyleri - { kullaniciAdi: publicKeyPem }
 * @param {string} gonderenPrivateKeyPem
 */
function mesajSifrele(duzMetin, aliciPublicKeyleri, gonderenPrivateKeyPem) {
    const aesAnahtari = crypto.randomBytes(32); // 256-bit
    const iv = crypto.randomBytes(12);          // GCM için 96-bit nonce

    const cipher = crypto.createCipheriv("aes-256-gcm", aesAnahtari, iv);
    const sifreliBuffer = Buffer.concat([
        cipher.update(duzMetin, "utf8"),
        cipher.final()
    ]);
    const authTag = cipher.getAuthTag();

    const ciphertext = sifreliBuffer.toString("base64");
    const ivB64 = iv.toString("base64");
    const authTagB64 = authTag.toString("base64");

    // Her alıcı için AES anahtarını kendi RSA Public Key'i ile şifrele
    const encryptedKeys = {};
    for (const [aliciAdi, pubKeyPem] of Object.entries(aliciPublicKeyleri)) {
        const sifreliAnahtar = crypto.publicEncrypt(
            {
                key: pubKeyPem,
                padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
                oaepHash: "sha256"
            },
            aesAnahtari
        );
        encryptedKeys[aliciAdi] = sifreliAnahtar.toString("base64");
    }

    // SHA-256 Hash ve Dijital İmza
    const messageHash = mesajOzetiHesapla(ciphertext, ivB64, authTagB64);
    const imzaBuffer = crypto.sign(
        "sha256",
        Buffer.from(messageHash, "utf8"),
        gonderenPrivateKeyPem
    );

    return {
        ciphertext,
        iv: ivB64,
        authTag: authTagB64,
        encryptedKeys,
        messageHash,
        signature: imzaBuffer.toString("base64")
    };
}

/**
 * Alıcı tarafında hash kontrolü, dijital imza doğrulaması ve mesaj çözme
 */
function mesajCoz(sifreliPaket, aliciAdi, aliciPrivateKeyPem, gonderenPublicKeyPem) {
    const { ciphertext, iv, authTag, encryptedKeys, messageHash, signature } = sifreliPaket;

    // 1) SHA-256 Bütünlük Doğrulaması
    const hesaplananHash = mesajOzetiHesapla(ciphertext, iv, authTag);
    if (hesaplananHash !== messageHash) {
        throw new Error("MESAJ BUTUNLUGU BOZULMUS! (SHA-256 hash eslesmedi)");
    }

    // 2) Dijital İmza Doğrulaması (Gönderen gerçekten o kişi mi?)
    if (gonderenPublicKeyPem && signature) {
        const imzaGecerli = crypto.verify(
            "sha256",
            Buffer.from(messageHash, "utf8"),
            gonderenPublicKeyPem,
            Buffer.from(signature, "base64")
        );
        if (!imzaGecerli) {
            throw new Error("DIJITAL IMZA GECERSIZ! (Gonderen dogrulanamadi)");
        }
    }

    // 3) Alıcıya özel şifrelenmiş AES anahtarını Private Key ile çöz
    const sifreliAesB64 = encryptedKeys && encryptedKeys[aliciAdi];
    if (!sifreliAesB64) {
        throw new Error(`Bu mesaj '${aliciAdi}' icin sifrelenmemis!`);
    }

    const aesAnahtari = crypto.privateDecrypt(
        {
            key: aliciPrivateKeyPem,
            padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: "sha256"
        },
        Buffer.from(sifreliAesB64, "base64")
    );

    // 4) AES-256-GCM ile düz metni çöz
    const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        aesAnahtari,
        Buffer.from(iv, "base64")
    );
    decipher.setAuthTag(Buffer.from(authTag, "base64"));

    const cozulmus = Buffer.concat([
        decipher.update(Buffer.from(ciphertext, "base64")),
        decipher.final()
    ]);

    return {
        duzMetin: cozulmus.toString("utf8"),
        hashDogru: true,
        imzaDogru: Boolean(gonderenPublicKeyPem && signature)
    };
}

module.exports = {
    sha256Hash,
    mesajOzetiHesapla,
    mesajSifrele,
    mesajCoz
};