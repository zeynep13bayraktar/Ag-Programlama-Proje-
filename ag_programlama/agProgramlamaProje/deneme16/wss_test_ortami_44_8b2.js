"use strict";
// Yalnizca bu izole deneme klasoru icindeki test sertifikalari kullanilir.
// Bu dosya normal test acilisinda hassas bir veriyi ekrana basmaz.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const {sunucuSertifikasiHazirla} = require("./guvenlik/sertifika");

const certDir = path.join(__dirname, "sertifikalar");
const shareDir = path.join(__dirname, "paylasim_icin");
const names = ["ca.crt", "ca.key", "server.crt", "server.key"];

function sertifikalariHazirlaVeDogrula() {
    // Kismi/tutarsiz key pair varsa otomatik ustune yazmak yerine dur.
    for (const pair of [["ca.crt", "ca.key"],["server.crt", "server.key"]]) {
        const existing = pair.map(n => fs.existsSync(path.join(certDir, n)));
        if (existing[0] !== existing[1]) throw new Error(
            `Eksik sertifika/key cifti (${pair.join(", ")}). Elle incele; ozel anahtari kaybetme.`);
    }
    const tls = sunucuSertifikasiHazirla();
    const ca = new crypto.X509Certificate(tls.ca);
    const server = new crypto.X509Certificate(tls.cert);
    const now = Date.now();
    const valid = c => now >= Date.parse(c.validFrom) && now <= Date.parse(c.validTo);
    if (!valid(ca) || !valid(server)) throw new Error("CA/sunucu sertifikasinin suresi uygun degil.");
    if (!server.verify(ca.publicKey)) throw new Error("Sunucu sertifikasini CA imzalamamis.");
    if (server.checkIP("127.0.0.1") !== "127.0.0.1")
        throw new Error("Sunucu sertifikasinda 127.0.0.1 SAN:IP eksik.");
    const pubFromKey = crypto.createPublicKey(tls.key).export({type:"spki",format:"der"});
    const pubFromCert = server.publicKey.export({type:"spki",format:"der"});
    if (!pubFromKey.equals(pubFromCert)) throw new Error("Server cert/key uyusmuyor.");
    if (!ca.ca) throw new Error("Paylasilacak sertifika CA degil.");
    // Sadece acik CA sertifikasini secilen klasore kopyala.
    fs.mkdirSync(shareDir, {recursive:true});
    const sharePath = path.join(shareDir, "test_ca.pem");
    fs.writeFileSync(sharePath, tls.ca, {encoding:"utf8",mode:0o644});
    const exported = new crypto.X509Certificate(fs.readFileSync(sharePath));
    if (exported.fingerprint256 !== ca.fingerprint256) throw new Error("CA disari aktarma hatasi.");
    return {tls,sharePath,caFingerprint:ca.fingerprint256,serverFingerprint:server.fingerprint256};
}
module.exports = {sertifikalariHazirlaVeDogrula};
