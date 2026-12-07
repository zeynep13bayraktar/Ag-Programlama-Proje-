const fs = require("node:fs");
const path = require("node:path");
const initSqlJs = require("sql.js");
const { mesajOzetiHesapla } = require("../guvenlik/sifreleme");

const DB_DOSYASI = path.join(__dirname, "mesajlasma.db");
let db = null;

function diskeKaydet() {
    if (!db) return;
    const veri = db.export();
    fs.writeFileSync(DB_DOSYASI, Buffer.from(veri));
}

function sorguCalistir(sql, params = []) {
    if (!db) {
        throw new Error("Veritabani henuz baslatilmadi! Once await db.baslat() cagrilmali.");
    }
    const stmt = db.prepare(sql);
    stmt.bind(params);
    const sonuclar = [];
    while (stmt.step()) {
        sonuclar.push(stmt.getAsObject());
    }
    stmt.free();
    return sonuclar;
}

async function baslat() {
    if (db) return db;

    const SQL = await initSqlJs();
    if (fs.existsSync(DB_DOSYASI)) {
        const dosya = fs.readFileSync(DB_DOSYASI);
        db = new SQL.Database(dosya);
    } else {
        db = new SQL.Database();
    }

    db.run(`
        CREATE TABLE IF NOT EXISTS users (
            username TEXT PRIMARY KEY,
            public_key_pem TEXT NOT NULL,
            certificate_pem TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_seen DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS groups (
            group_id TEXT PRIMARY KEY,
            created_by TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS group_members (
            group_id TEXT NOT NULL,
            username TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'member',
            PRIMARY KEY (group_id, username)
        );

        CREATE TABLE IF NOT EXISTS messages (
            message_id TEXT PRIMARY KEY,
            sender TEXT NOT NULL,
            target_type TEXT NOT NULL CHECK(target_type IN ('private', 'group', 'broadcast')),
            target_id TEXT,
            ciphertext TEXT NOT NULL,
            iv TEXT NOT NULL,
            auth_tag TEXT NOT NULL,
            encrypted_keys TEXT NOT NULL,
            message_hash TEXT NOT NULL,
            signature TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS message_deliveries (
            message_id TEXT NOT NULL,
            recipient TEXT NOT NULL,
            is_delivered INTEGER NOT NULL DEFAULT 0,
            delivered_at DATETIME,
            PRIMARY KEY (message_id, recipient)
        );
    `);

    diskeKaydet();
    return db;
}

function kullaniciKaydet(username, publicKeyPem, certificatePem) {
    db.run(
        `INSERT INTO users (username, public_key_pem, certificate_pem, last_seen)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(username) DO UPDATE SET
            public_key_pem = excluded.public_key_pem,
            certificate_pem = excluded.certificate_pem,
            last_seen = CURRENT_TIMESTAMP`,
        [username, publicKeyPem, certificatePem]
    );
    diskeKaydet();
}

function kullaniciGetir(username) {
    const satirlar = sorguCalistir("SELECT * FROM users WHERE username = ?", [username]);
    return satirlar[0] || null;
}

function tumKullanicilariGetir() {
    return sorguCalistir("SELECT username, public_key_pem, certificate_pem FROM users");
}

function grupKaydet(groupId, createdBy, uyeler, sahipler) {
    db.run(
        `INSERT OR REPLACE INTO groups (group_id, created_by) VALUES (?, ?)`,
        [groupId, createdBy]
    );
    db.run(`DELETE FROM group_members WHERE group_id = ?`, [groupId]);

    const sahipSeti = new Set(sahipler);
    for (const uye of uyeler) {
        db.run(
            `INSERT INTO group_members (group_id, username, role) VALUES (?, ?, ?)`,
            [groupId, uye, sahipSeti.has(uye) ? "owner" : "member"]
        );
    }
    diskeKaydet();
}

function grupSil(groupId) {
    db.run(`DELETE FROM group_members WHERE group_id = ?`, [groupId]);
    db.run(`DELETE FROM groups WHERE group_id = ?`, [groupId]);
    diskeKaydet();
}

function mesajKaydet({
    messageId,
    sender,
    targetType,
    targetId = null,
    ciphertext,
    iv,
    authTag,
    encryptedKeys,
    messageHash,
    signature = null,
    recipients = []
}) {
    const anahtarlarJson =
        typeof encryptedKeys === "string" ? encryptedKeys : JSON.stringify(encryptedKeys);

    db.run(
        `INSERT OR IGNORE INTO messages
         (message_id, sender, target_type, target_id, ciphertext, iv, auth_tag, encrypted_keys, message_hash, signature)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [messageId, sender, targetType, targetId, ciphertext, iv, authTag, anahtarlarJson, messageHash, signature]
    );

    for (const alici of recipients) {
        db.run(
            `INSERT OR IGNORE INTO message_deliveries (message_id, recipient, is_delivered)
             VALUES (?, ?, 0)`,
            [messageId, alici]
        );
    }
    diskeKaydet();
}

function teslimEdildiIsaretle(messageId, recipient) {
    db.run(
        `UPDATE message_deliveries
         SET is_delivered = 1, delivered_at = CURRENT_TIMESTAMP
         WHERE message_id = ? AND recipient = ?`,
        [messageId, recipient]
    );
    diskeKaydet();
}

function cevrimdisiMesajlariGetir(username) {
    const satirlar = sorguCalistir(
        `SELECT m.*
         FROM messages m
         INNER JOIN message_deliveries d ON m.message_id = d.message_id
         WHERE d.recipient = ? AND d.is_delivered = 0
         ORDER BY m.created_at ASC`,
        [username]
    );

    return satirlar.map((satir) => ({
        messageId: satir.message_id,
        sender: satir.sender,
        targetType: satir.target_type,
        groupId: satir.target_type === "group" ? satir.target_id : null,
        ciphertext: satir.ciphertext,
        iv: satir.iv,
        authTag: satir.auth_tag,
        encryptedKeys: JSON.parse(satir.encrypted_keys),
        messageHash: satir.message_hash,
        signature: satir.signature,
        createdAt: satir.created_at
    }));
}

function butunlukDenetimiYap() {
    const mesajlar = sorguCalistir(
        "SELECT message_id, sender, target_type, ciphertext, iv, auth_tag, message_hash FROM messages"
    );
    return mesajlar.map((m) => {
        const hesaplanan = mesajOzetiHesapla(m.ciphertext, m.iv, m.auth_tag);
        return {
            messageId: m.message_id,
            sender: m.sender,
            targetType: m.target_type,
            kayitliHash: m.message_hash,
            butunlukGecerli: hesaplanan === m.message_hash
        };
    });
}

module.exports = {
    baslat,
    kullaniciKaydet,
    kullaniciGetir,
    tumKullanicilariGetir,
    grupKaydet,
    grupSil,
    mesajKaydet,
    teslimEdildiIsaretle,
    cevrimdisiMesajlariGetir,
    butunlukDenetimiYap
};