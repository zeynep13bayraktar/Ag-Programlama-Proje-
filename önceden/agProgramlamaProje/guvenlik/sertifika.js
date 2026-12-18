const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const forge = require("node-forge");

const SERTIFIKA_KLASORU = path.join(__dirname, "..", "sertifikalar");
const KULLANICI_KLASORU = path.join(SERTIFIKA_KLASORU, "kullanicilar");

function klasorleriHazirla() {
    fs.mkdirSync(KULLANICI_KLASORU, { recursive: true });
}

function seriNoUret() {
    return "01" + crypto.randomBytes(8).toString("hex");
}

// 1) Kök Sertifika Otoritesi (CA) oluştur veya diskten oku
function caHazirla() {
    klasorleriHazirla();
    const caCertYolu = path.join(SERTIFIKA_KLASORU, "ca.crt");
    const caKeyYolu = path.join(SERTIFIKA_KLASORU, "ca.key");

    if (fs.existsSync(caCertYolu) && fs.existsSync(caKeyYolu)) {
        const caCertPem = fs.readFileSync(caCertYolu, "utf8");
        const caKeyPem = fs.readFileSync(caKeyYolu, "utf8");
        return {
            caCertPem,
            caKeyPem,
            caCert: forge.pki.certificateFromPem(caCertPem),
            caKey: forge.pki.privateKeyFromPem(caKeyPem)
        };
    }

    const keys = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = seriNoUret();
    cert.validity.notBefore = new Date();
    cert.validity.notAfter = new Date();
    cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 2);

    const attrs = [
        { name: "commonName", value: "BSM451-Root-CA" },
        { name: "organizationName", value: "Sakarya Universitesi Ag Programlama" },
        { name: "countryName", value: "TR" }
    ];
    cert.setSubject(attrs);
    cert.setIssuer(attrs);
    cert.setExtensions([
        { name: "basicConstraints", cA: true },
        { name: "keyUsage", keyCertSign: true, digitalSignature: true, cRLSign: true }
    ]);

    cert.sign(keys.privateKey, forge.md.sha256.create());

    const caCertPem = forge.pki.certificateToPem(cert);
    const caKeyPem = forge.pki.privateKeyToPem(keys.privateKey);

    fs.writeFileSync(caCertYolu, caCertPem);
    fs.writeFileSync(caKeyYolu, caKeyPem);

    return { caCertPem, caKeyPem, caCert: cert, caKey: keys.privateKey };
}

// 2) WebSocket TLS (wss://) için Sunucu Sertifikası
function sunucuSertifikasiHazirla() {
    const { caCertPem, caCert, caKey } = caHazirla();
    const certYolu = path.join(SERTIFIKA_KLASORU, "server.crt");
    const keyYolu = path.join(SERTIFIKA_KLASORU, "server.key");

    if (fs.existsSync(certYolu) && fs.existsSync(keyYolu)) {
        return {
            ca: caCertPem,
            cert: fs.readFileSync(certYolu, "utf8"),
            key: fs.readFileSync(keyYolu, "utf8")
        };
    }

    const keys = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = seriNoUret();
    cert.validity.notBefore = new Date();
    cert.validity.notAfter = new Date();
    cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);

    cert.setSubject([
        { name: "commonName", value: "localhost" },
        { name: "organizationName", value: "BSM451 Mesajlasma Sunucusu" }
    ]);
    cert.setIssuer(caCert.subject.attributes);
    cert.setExtensions([
        { name: "basicConstraints", cA: false },
        { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
        { name: "extKeyUsage", serverAuth: true },
        {
            name: "subjectAltName",
            altNames: [
                { type: 2, value: "localhost" },
                { type: 7, ip: "127.0.0.1" }
            ]
        }
    ]);

    cert.sign(caKey, forge.md.sha256.create());

    const certPem = forge.pki.certificateToPem(cert);
    const keyPem = forge.pki.privateKeyToPem(keys.privateKey);

    fs.writeFileSync(certYolu, certPem);
    fs.writeFileSync(keyYolu, keyPem);

    return { ca: caCertPem, cert: certPem, key: keyPem };
}

// 3) Her kullanıcı için X.509 Sertifikası ve RSA Anahtar Çifti
function kullaniciSertifikasiHazirla(kullaniciAdi) {
    const { caCert, caKey } = caHazirla();
    const certYolu = path.join(KULLANICI_KLASORU, `${kullaniciAdi}.crt`);
    const keyYolu = path.join(KULLANICI_KLASORU, `${kullaniciAdi}.key`);

    if (fs.existsSync(certYolu) && fs.existsSync(keyYolu)) {
        const certificatePem = fs.readFileSync(certYolu, "utf8");
        const privateKeyPem = fs.readFileSync(keyYolu, "utf8");
        const parsed = forge.pki.certificateFromPem(certificatePem);
        return {
            username: kullaniciAdi,
            certificatePem,
            privateKeyPem,
            publicKeyPem: forge.pki.publicKeyToPem(parsed.publicKey)
        };
    }

    const keys = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = seriNoUret();
    cert.validity.notBefore = new Date();
    cert.validity.notAfter = new Date();
    cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);

    cert.setSubject([
        { name: "commonName", value: kullaniciAdi },
        { name: "organizationName", value: "BSM451 Guvenli Mesajlasma" }
    ]);
    cert.setIssuer(caCert.subject.attributes);
    cert.setExtensions([
        { name: "basicConstraints", cA: false },
        { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
        { name: "extKeyUsage", clientAuth: true }
    ]);

    cert.sign(caKey, forge.md.sha256.create());

    const certificatePem = forge.pki.certificateToPem(cert);
    const privateKeyPem = forge.pki.privateKeyToPem(keys.privateKey);
    const publicKeyPem = forge.pki.publicKeyToPem(keys.publicKey);

    fs.writeFileSync(certYolu, certificatePem);
    fs.writeFileSync(keyYolu, privateKeyPem);

    return { username: kullaniciAdi, certificatePem, privateKeyPem, publicKeyPem };
}

// 4) Sertifika Doğrulama (CA imzası + Geçerlilik Tarihi + CN eşleşmesi)
function sertifikaDogrula(certificatePem, beklenenKullaniciAdi = null) {
    try {
        const { caCert } = caHazirla();
        const userCert = forge.pki.certificateFromPem(certificatePem);

        const imzaGecerli = caCert.verify(userCert);
        if (!imzaGecerli) {
            return { gecerli: false, neden: "Sertifika CA tarafindan imzalanmamis!" };
        }

        const simdi = new Date();
        if (simdi < userCert.validity.notBefore || simdi > userCert.validity.notAfter) {
            return { gecerli: false, neden: "Sertifikanin suresi dolmus veya henuz baslamamis!" };
        }

        const cnAlani = userCert.subject.getField("CN");
        const sertifikaKullanicisi = cnAlani ? cnAlani.value : null;

        if (beklenenKullaniciAdi && sertifikaKullanicisi !== beklenenKullaniciAdi) {
            return { gecerli: false, neden: "Sertifika sahibi (CN) kullanici adi ile eslesmiyor!" };
        }

        return {
            gecerli: true,
            username: sertifikaKullanicisi,
            publicKeyPem: forge.pki.publicKeyToPem(userCert.publicKey),
            serialNumber: userCert.serialNumber
        };
    } catch (hata) {
        return { gecerli: false, neden: "Gecersiz sertifika formati: " + hata.message };
    }
}

module.exports = {
    caHazirla,
    sunucuSertifikasiHazirla,
    kullaniciSertifikasiHazirla,
    sertifikaDogrula
};