const crypto = require("node:crypto");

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

    const aesAnahtari = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);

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
        imzaDogru: true
    };
}

module.exports = {
    sha256Hash,
    mesajOzetiHesapla,
    imzaVerisiOlustur,
    mesajSifrele,
    mesajCoz
};