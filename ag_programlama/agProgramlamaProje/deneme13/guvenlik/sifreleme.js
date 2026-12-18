const crypto = require("node:crypto");

const KRIPTO_SOZLESMESI = Object.freeze({
    cipher: "AES-256-GCM",
    aesKeyBytes: 32,
    ivBytes: 12,
    authTagBytes: 16,
    keyWrap: "RSA-OAEP-SHA256 (MGF1-SHA256)",
    hashAlgorithm: "SHA-256",
    hashFormat: "hex (lowercase)",
    hashInputFormat: "${ciphertext}:${iv}:${authTag}",
    signatureAlgorithm: "RSASSA-PKCS1-v1_5 / SHA-256",
    binaryEncoding: "Base64 (RFC 4648)"
});

function sha256Hash(veri) {
    return crypto.createHash("sha256").update(String(veri), "utf8").digest("hex");
}

function mesajOzetiHesapla(ciphertext, iv, authTag) {
    return sha256Hash(`${ciphertext}:${iv}:${authTag}`);
}


function imzaVerisiOlustur({
    messageHash,
    encryptedKeys,
    sender = "",
    targetType = "",
    targetId = null,
    clientMessageId = null
}) {
    const siraliAnahtarlar = {};
    for (const alici of Object.keys(encryptedKeys || {}).sort()) {
        siraliAnahtarlar[alici] = encryptedKeys[alici];
    }

    return JSON.stringify({
        messageHash,
        encryptedKeys: siraliAnahtarlar,
        sender: sender || "",
        targetType: targetType || "",
        targetId: targetId ?? null,
        clientMessageId: clientMessageId ?? null
    });
}

function mesajSifrele(duzMetin, aliciPublicKeyleri, gonderenPrivateKeyPem, ustVeri = {}) {
    if (!gonderenPrivateKeyPem) {
        throw new Error("GONDEREN OZEL ANAHTARI ZORUNLUDUR!");
    }
    if (!aliciPublicKeyleri || Object.keys(aliciPublicKeyleri).length === 0) {
        throw new Error("EN AZ BIR ALICI ACIK ANAHTARI ZORUNLUDUR!");
    }

    const aesAnahtari = crypto.randomBytes(KRIPTO_SOZLESMESI.aesKeyBytes);
    const iv = crypto.randomBytes(KRIPTO_SOZLESMESI.ivBytes);

    const cipher = crypto.createCipheriv("aes-256-gcm", aesAnahtari, iv);
    const sifreliBuffer = Buffer.concat([
        cipher.update(duzMetin, "utf8"),
        cipher.final()
    ]);
    const authTag = cipher.getAuthTag();

    const ciphertext = sifreliBuffer.toString("base64");
    const ivB64 = iv.toString("base64");
    const authTagB64 = authTag.toString("base64");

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

    const messageHash = mesajOzetiHesapla(ciphertext, ivB64, authTagB64);
    const imzaVerisi = imzaVerisiOlustur({
        messageHash,
        encryptedKeys,
        sender: ustVeri.sender,
        targetType: ustVeri.targetType,
        targetId: ustVeri.targetId ?? ustVeri.groupId ?? null,
        clientMessageId: ustVeri.clientMessageId ?? null
    });

    const imzaBuffer = crypto.sign(
        "sha256",
        Buffer.from(imzaVerisi, "utf8"),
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

function mesajCoz(sifreliPaket, aliciAdi, aliciPrivateKeyPem, gonderenPublicKeyPem, ustVeri = null) {
    const { ciphertext, iv, authTag, encryptedKeys, messageHash, signature } = sifreliPaket;

    const ivBuf = Buffer.from(String(iv || ""), "base64");
    const authTagBuf = Buffer.from(String(authTag || ""), "base64");
    if (ivBuf.length !== KRIPTO_SOZLESMESI.ivBytes) {
        throw new Error("GECERSIZ IV UZUNLUGU! (12 bayt olmali)");
    }
    if (authTagBuf.length !== KRIPTO_SOZLESMESI.authTagBytes) {
        throw new Error("GECERSIZ AUTH TAG UZUNLUGU! (16 bayt olmali)");
    }

    
    const hesaplananHash = mesajOzetiHesapla(ciphertext, iv, authTag);
    if (hesaplananHash !== messageHash) {
        throw new Error("MESAJ BUTUNLUGU BOZULMUS! (SHA-256 hash eslesmedi)");
    }

    
    if (!gonderenPublicKeyPem || !signature) {
        throw new Error("DIJITAL IMZA VE GONDEREN ACIK ANAHTARI ZORUNLUDUR!");
    }

    const meta = ustVeri || sifreliPaket;
    const imzaVerisi = imzaVerisiOlustur({
        messageHash,
        encryptedKeys,
        sender: meta.sender,
        targetType: meta.targetType,
        targetId: meta.targetId ?? meta.groupId ?? null,
        clientMessageId: meta.clientMessageId ?? null
    });

    const imzaGecerli = crypto.verify(
        "sha256",
        Buffer.from(imzaVerisi, "utf8"),
        gonderenPublicKeyPem,
        Buffer.from(signature, "base64")
    );
    if (!imzaGecerli) {
        throw new Error("DIJITAL IMZA GECERSIZ! (Gonderen veya mesaj ustverileri dogrulanamadi)");
    }

   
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

    if (aesAnahtari.length !== KRIPTO_SOZLESMESI.aesKeyBytes) {
        throw new Error("GECERSIZ AES ANAHTAR UZUNLUGU! (32 bayt olmali)");
    }

   
    const decipher = crypto.createDecipheriv("aes-256-gcm", aesAnahtari, ivBuf);
    decipher.setAuthTag(authTagBuf);

    const cozulmus = Buffer.concat([
        decipher.update(Buffer.from(ciphertext, "base64")),
        decipher.final()
    ]);

    return {
        duzMetin: cozulmus.toString("utf8"),
        hashDogru: true,
        imzaDogru: true
    };
}

module.exports = {
    KRIPTO_SOZLESMESI,
    sha256Hash,
    mesajOzetiHesapla,
    imzaVerisiOlustur,
    mesajSifrele,
    mesajCoz
};