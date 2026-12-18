const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const initSqlJs = require("sql.js");
const { mesajOzetiHesapla } = require("../guvenlik/sifreleme");

const DB_DOSYASI = path.join(__dirname, "mesajlasma.db");
const USERNAME_REGEX = /^[a-zA-Z0-9_]{2,20}$/;
const OTURUM_SURESI_GUN = 7;
const VARSAYILAN_DAVET_SURESI_DK = 10;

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
    stmt.bind(params.map((p) => (p === undefined ? null : p)));
    const sonuclar = [];
    while (stmt.step()) {
        sonuclar.push(stmt.getAsObject());
    }
    stmt.free();
    return sonuclar;
}

function sutunVarMi(tabloAdi, sutunAdi) {
    const sutunlar = sorguCalistir(`PRAGMA table_info(${tabloAdi})`);
    return sutunlar.some((s) => s.name === sutunAdi);
}

function migrasyonlariUygula() {
    const userSutunlari = [
        ["user_id", "TEXT"],
        ["password_hash", "TEXT"],
        ["email", "TEXT"],
        ["phone", "TEXT"],
        ["cert_fingerprint", "TEXT"],
        ["is_online", "INTEGER NOT NULL DEFAULT 0"],
        ["invite_approval_required", "INTEGER NOT NULL DEFAULT 0"]
    ];
    for (const [ad, tip] of userSutunlari) {
        if (!sutunVarMi("users", ad)) {
            db.run(`ALTER TABLE users ADD COLUMN ${ad} ${tip}`);
        }
    }

    const idsizler = sorguCalistir("SELECT username FROM users WHERE user_id IS NULL OR user_id = ''");
    for (const k of idsizler) {
        db.run("UPDATE users SET user_id = ? WHERE username = ?", [crypto.randomUUID(), k.username]);
    }

    if (!sutunVarMi("groups", "group_name")) {
        db.run("ALTER TABLE groups ADD COLUMN group_name TEXT");
    }

    const memberSutunlari = [
        ["join_order", "INTEGER NOT NULL DEFAULT 0"],
        ["joined_at", "DATETIME"]
    ];
    for (const [ad, tip] of memberSutunlari) {
        if (!sutunVarMi("group_members", ad)) {
            db.run(`ALTER TABLE group_members ADD COLUMN ${ad} ${tip}`);
        }
    }

    if (!sutunVarMi("messages", "client_message_id")) {
        db.run("ALTER TABLE messages ADD COLUMN client_message_id TEXT");
    }

    const deliverySutunlari = [
        ["status", "TEXT NOT NULL DEFAULT 'pending'"],
        ["cancelled_at", "DATETIME"]
    ];
    for (const [ad, tip] of deliverySutunlari) {
        if (!sutunVarMi("message_deliveries", ad)) {
            db.run(`ALTER TABLE message_deliveries ADD COLUMN ${ad} ${tip}`);
        }
    }

    db.run(`UPDATE message_deliveries SET status = 'delivered' WHERE is_delivered = 1 AND status = 'pending'`);

    db.run(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_user_id ON users(user_id) WHERE user_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone ON users(phone) WHERE phone IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_cert_fp ON users(cert_fingerprint) WHERE cert_fingerprint IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_client_msg_id
            ON messages(sender, client_message_id) WHERE client_message_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_sessions_username ON user_sessions(username);
        CREATE INDEX IF NOT EXISTS idx_invites_invitee ON group_invites(invitee, status);
    `);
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

    db.run("PRAGMA foreign_keys = ON;");

    db.run(`
        CREATE TABLE IF NOT EXISTS users (
            username TEXT PRIMARY KEY COLLATE NOCASE,
            user_id TEXT UNIQUE NOT NULL,
            password_hash TEXT,
            email TEXT,
            phone TEXT,
            public_key_pem TEXT,
            certificate_pem TEXT,
            cert_fingerprint TEXT,
            is_online INTEGER NOT NULL DEFAULT 0,
            invite_approval_required INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_seen DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS user_sessions (
            session_id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            expires_at TEXT NOT NULL,
            is_revoked INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (username) REFERENCES users(username) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS groups (
            group_id TEXT PRIMARY KEY,
            group_name TEXT,
            created_by TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS group_members (
            group_id TEXT NOT NULL,
            username TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner', 'member')),
            join_order INTEGER NOT NULL DEFAULT 0,
            joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (group_id, username)
        );

        CREATE TABLE IF NOT EXISTS group_invites (
            invite_id TEXT PRIMARY KEY,
            group_id TEXT NOT NULL,
            inviter TEXT NOT NULL,
            invitee TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'rejected', 'expired')),
            expires_at TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS blocked_users (
            blocker TEXT NOT NULL,
            blocked TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (blocker, blocked)
        );

        CREATE TABLE IF NOT EXISTS messages (
            message_id TEXT PRIMARY KEY,
            client_message_id TEXT,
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
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'delivered', 'cancelled')),
            delivered_at DATETIME,
            cancelled_at DATETIME,
            PRIMARY KEY (message_id, recipient)
        );
    `);

    migrasyonlariUygula();
    diskeKaydet();
    return db;
}

function parolaOzetle(parola) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(parola, salt, 64).toString("hex");
    return `${salt}:${hash}`;
}

function parolaDogrula(parola, kayitliHash) {
    const [salt, orijinalHash] = String(kayitliHash || "").split(":");
    if (!salt || !orijinalHash) return false;
    const hesaplanan = crypto.scryptSync(parola, salt, 64);
    const orijinal = Buffer.from(orijinalHash, "hex");
    if (hesaplanan.length !== orijinal.length) return false;
    return crypto.timingSafeEqual(hesaplanan, orijinal);
}

function tokenOzetle(token) {
    return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function sertifikaParmakIzi(certPem) {
    if (!certPem) return null;
    return crypto.createHash("sha256").update(certPem).digest("hex");
}

function kullaniciFormatla(satir) {
    if (!satir) return null;
    return {
        id: satir.user_id,
        userId: satir.user_id,
        username: satir.username,
        email: satir.email ?? null,
        phone: satir.phone ?? null,
        publicKeyPem: satir.public_key_pem ?? null,
        certificatePem: satir.certificate_pem ?? null,
        certFingerprint: satir.cert_fingerprint ?? null,
        isOnline: Boolean(satir.is_online),
        inviteApprovalRequired: Boolean(satir.invite_approval_required),
        lastSeen: satir.last_seen ?? null
    };
}

function oturumOlustur(username) {
    const sessionId = crypto.randomUUID();
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = tokenOzetle(token);
    const expiresAt = new Date(Date.now() + OTURUM_SURESI_GUN * 86400 * 1000).toISOString();

    db.run(
        `INSERT INTO user_sessions (session_id, username, token_hash, expires_at)
         VALUES (?, ?, ?, ?)`,
        [sessionId, username, tokenHash, expiresAt]
    );

    return { token, expiresAt };
}

function grupSahibiMi(groupId, username) {
    const satir = sorguCalistir(
        `SELECT role FROM group_members WHERE group_id = ? AND username = ?`,
        [groupId, username]
    )[0];
    return satir?.role === "owner";
}

function siradakiJoinOrder(groupId) {
    const satir = sorguCalistir(
        `SELECT COALESCE(MAX(join_order), 0) AS max_order FROM group_members WHERE group_id = ?`,
        [groupId]
    )[0];
    return (satir?.max_order || 0) + 1;
}

function kayitOl({
    username,
    password,
    publicKeyPem = null,
    certificatePem = null,
    email = null,
    phone = null,
    inviteApprovalRequired = false
}) {
    const temizAd = String(username || "").trim();
    if (!USERNAME_REGEX.test(temizAd)) {
        return { ok: false, error: "INVALID_USERNAME" };
    }
    if (!password || String(password).length < 4) {
        return { ok: false, error: "INVALID_PASSWORD" };
    }

    const mevcut = sorguCalistir("SELECT username FROM users WHERE username = ?", [temizAd])[0];
    if (mevcut) {
        return { ok: false, error: "USERNAME_TAKEN" };
    }

    const userId = crypto.randomUUID();
    const passwordHash = parolaOzetle(password);
    const certFingerprint = sertifikaParmakIzi(certificatePem);

    try {
        db.run(
            `INSERT INTO users
             (username, user_id, password_hash, email, phone, public_key_pem, certificate_pem, cert_fingerprint, is_online, invite_approval_required, last_seen)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, CURRENT_TIMESTAMP)`,
            [
                temizAd,
                userId,
                passwordHash,
                email ?? null,
                phone ?? null,
                publicKeyPem ?? null,
                certificatePem ?? null,
                certFingerprint,
                inviteApprovalRequired ? 1 : 0
            ]
        );
    } catch (_) {
        return { ok: false, error: "DUPLICATE_ENTRY" };
    }

    const oturum = oturumOlustur(temizAd);
    diskeKaydet();

    const yeniKullanici = sorguCalistir("SELECT * FROM users WHERE username = ?", [temizAd])[0];
    return {
        ok: true,
        token: oturum.token,
        expiresAt: oturum.expiresAt,
        user: kullaniciFormatla(yeniKullanici)
    };
}

function girisYap({ username, password, publicKeyPem = null }) {
    const temizAd = String(username || "").trim();
    const satir = sorguCalistir("SELECT * FROM users WHERE username = ?", [temizAd])[0];

    if (!satir || !satir.password_hash || !parolaDogrula(password, satir.password_hash)) {
        return { ok: false, error: "INVALID_CREDENTIALS" };
    }

    if (publicKeyPem && publicKeyPem !== satir.public_key_pem) {
        db.run(
            `UPDATE users SET public_key_pem = ?, certificate_pem = NULL, cert_fingerprint = NULL WHERE username = ?`,
            [publicKeyPem, satir.username]
        );
        satir.public_key_pem = publicKeyPem;
        satir.certificate_pem = null;
        satir.cert_fingerprint = null;
    }

    db.run(`UPDATE users SET last_seen = CURRENT_TIMESTAMP WHERE username = ?`, [satir.username]);

    const oturum = oturumOlustur(satir.username);
    diskeKaydet();

    return {
        ok: true,
        token: oturum.token,
        expiresAt: oturum.expiresAt,
        user: kullaniciFormatla(satir)
    };
}

function sertifikaIleGiris(certFingerprint) {
    if (!certFingerprint) return { ok: false, error: "INVALID_CERTIFICATE" };

    const satir = sorguCalistir("SELECT * FROM users WHERE cert_fingerprint = ?", [certFingerprint])[0];
    if (!satir) {
        return { ok: false, error: "CERTIFICATE_NOT_REGISTERED" };
    }

    db.run(`UPDATE users SET last_seen = CURRENT_TIMESTAMP WHERE username = ?`, [satir.username]);

    const oturum = oturumOlustur(satir.username);
    diskeKaydet();

    return {
        ok: true,
        token: oturum.token,
        expiresAt: oturum.expiresAt,
        user: kullaniciFormatla(satir)
    };
}

function oturumDogrula(token) {
    if (!token) return { ok: false, error: "MISSING_TOKEN" };

    const satir = sorguCalistir(
        `SELECT u.*, s.expires_at, s.is_revoked
         FROM user_sessions s
         INNER JOIN users u ON u.username = s.username
         WHERE s.token_hash = ?`,
        [tokenOzetle(token)]
    )[0];

    if (!satir || satir.is_revoked === 1) {
        return { ok: false, error: "INVALID_TOKEN" };
    }
    if (new Date(satir.expires_at) < new Date()) {
        return { ok: false, error: "SESSION_EXPIRED" };
    }

    return {
        ok: true,
        expiresAt: satir.expires_at,
        user: kullaniciFormatla(satir)
    };
}

function cikisYap(token) {
    if (token) {
        const hash = tokenOzetle(token);
        db.run(`UPDATE user_sessions SET is_revoked = 1 WHERE token_hash = ?`, [hash]);
        diskeKaydet();
    }
    return { ok: true };
}

function publicKeyGuncelle(token, yeniPublicKeyPem, yeniCertificatePem = null) {
    const dogrulama = oturumDogrula(token);
    if (!dogrulama.ok) return dogrulama;

    const certFingerprint = sertifikaParmakIzi(yeniCertificatePem);
    db.run(
        `UPDATE users SET public_key_pem = ?, certificate_pem = ?, cert_fingerprint = ? WHERE username = ?`,
        [yeniPublicKeyPem, yeniCertificatePem ?? null, certFingerprint, dogrulama.user.username]
    );
    diskeKaydet();
    return { ok: true, username: dogrulama.user.username };
}

function kullaniciDurumGuncelle(username, isOnline) {
    db.run(
        `UPDATE users SET is_online = ?, last_seen = CURRENT_TIMESTAMP WHERE username = ?`,
        [isOnline ? 1 : 0, username]
    );
    diskeKaydet();
}

function tumKullanicilariCevrimdisiYap() {
    db.run(`UPDATE users SET is_online = 0`);
    diskeKaydet();
}

function kullaniciDavetTercihiAyarla(username, inviteApprovalRequired) {
    const mevcut = sorguCalistir("SELECT username FROM users WHERE username = ?", [username])[0];
    if (!mevcut) return { ok: false, error: "USER_NOT_FOUND" };

    db.run(
        `UPDATE users SET invite_approval_required = ? WHERE username = ?`,
        [inviteApprovalRequired ? 1 : 0, username]
    );
    diskeKaydet();
    return {
        ok: true,
        username,
        inviteApprovalRequired: Boolean(inviteApprovalRequired)
    };
}

function kullaniciDavetOnayiGerekliMi(username) {
    const satir = sorguCalistir(
        `SELECT invite_approval_required FROM users WHERE username = ?`,
        [username]
    )[0];
    return Boolean(satir?.invite_approval_required);
}

function kullaniciKaydet(username, publicKeyPem, certificatePem) {
    const mevcut = sorguCalistir("SELECT username, password_hash FROM users WHERE username = ?", [username])[0];
    const certFingerprint = sertifikaParmakIzi(certificatePem);

    if (mevcut && mevcut.password_hash) {
        return { ok: false, error: "AUTH_REQUIRED_FOR_KEY_UPDATE" };
    }

    if (mevcut) {
        db.run(
            `UPDATE users
             SET public_key_pem = ?, certificate_pem = ?, cert_fingerprint = ?, last_seen = CURRENT_TIMESTAMP
             WHERE username = ?`,
            [publicKeyPem ?? null, certificatePem ?? null, certFingerprint, username]
        );
    } else {
        const userId = crypto.randomUUID();
        db.run(
            `INSERT INTO users (username, user_id, public_key_pem, certificate_pem, cert_fingerprint, is_online, last_seen)
             VALUES (?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP)`,
            [username, userId, publicKeyPem ?? null, certificatePem ?? null, certFingerprint]
        );
    }
    diskeKaydet();
    return { ok: true };
}

function kullaniciGetir(username) {
    const satirlar = sorguCalistir(
        `SELECT user_id, username, email, phone, public_key_pem, certificate_pem, cert_fingerprint, is_online, invite_approval_required, created_at, last_seen
         FROM users WHERE username = ?`,
        [username]
    );
    return satirlar[0] || null;
}

function kullaniciGetirById(userId) {
    const satirlar = sorguCalistir(
        `SELECT user_id, username, email, phone, public_key_pem, certificate_pem, cert_fingerprint, is_online, invite_approval_required, created_at, last_seen
         FROM users WHERE user_id = ?`,
        [userId]
    );
    return satirlar[0] || null;
}

function tumKullanicilariGetir() {
    return sorguCalistir(
        `SELECT user_id, username, public_key_pem, certificate_pem, is_online, invite_approval_required, last_seen FROM users`
    );
}



function grupOlustur({ groupId, groupName = null, createdBy, initialMembers = [] }) {
    const mevcut = sorguCalistir("SELECT group_id FROM groups WHERE group_id = ?", [groupId])[0];
    if (mevcut) {
        return { ok: false, error: "GROUP_ALREADY_EXISTS" };
    }

    db.run(
        `INSERT INTO groups (group_id, group_name, created_by)
         VALUES (?, ?, ?)`,
        [groupId, groupName || groupId, createdBy]
    );

    const siraliUyeler = [createdBy, ...initialMembers.filter((u) => u && u !== createdBy)];
    const benzersizUyeler = [...new Set(siraliUyeler)];

    benzersizUyeler.forEach((uye, index) => {
        db.run(
            `INSERT INTO group_members (group_id, username, role, join_order, joined_at)
             VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
            [groupId, uye, uye === createdBy ? "owner" : "member", index + 1]
        );
    });

    diskeKaydet();
    return { ok: true, group: grupDurumuGetir(groupId) };
}

function grupDurumuGetir(groupId) {
    const grup = sorguCalistir("SELECT * FROM groups WHERE group_id = ?", [groupId])[0];
    if (!grup) return null;

    const uyeler = sorguCalistir(
        `SELECT username, role, join_order, joined_at
         FROM group_members
         WHERE group_id = ?
         ORDER BY join_order ASC, joined_at ASC`,
        [groupId]
    );

    return {
        groupId: grup.group_id,
        groupName: grup.group_name || grup.group_id,
        createdBy: grup.created_by,
        createdAt: grup.created_at,
        members: uyeler.map((u) => ({
            username: u.username,
            role: u.role,
            joinOrder: u.join_order,
            joinedAt: u.joined_at
        })),
        owners: uyeler.filter((u) => u.role === "owner").map((u) => u.username)
    };
}

function kullaniciGruplariniGetir(username) {
    const satirlar = sorguCalistir(
        `SELECT g.group_id
         FROM groups g
         INNER JOIN group_members gm ON g.group_id = gm.group_id
         WHERE gm.username = ?
         ORDER BY g.created_at DESC`,
        [username]
    );
    return satirlar.map((s) => grupDurumuGetir(s.group_id)).filter(Boolean);
}

function grubaUyeEkle(groupId, yeniUye, isteyenUsername = null) {
    const grup = sorguCalistir("SELECT * FROM groups WHERE group_id = ?", [groupId])[0];
    if (!grup) return { ok: false, error: "GROUP_NOT_FOUND" };

    if (isteyenUsername && !grupSahibiMi(groupId, isteyenUsername)) {
        return { ok: false, error: "OWNER_ONLY" };
    }

    if (isteyenUsername && engelliMi(yeniUye, isteyenUsername)) {
        return { ok: false, error: "USER_BLOCKED_YOU" };
    }

    const mevcutUye = sorguCalistir(
        `SELECT username FROM group_members WHERE group_id = ? AND username = ?`,
        [groupId, yeniUye]
    )[0];
    if (mevcutUye) return { ok: false, error: "ALREADY_MEMBER" };

    const sira = siradakiJoinOrder(groupId);
    db.run(
        `INSERT INTO group_members (group_id, username, role, join_order, joined_at)
         VALUES (?, ?, 'member', ?, CURRENT_TIMESTAMP)`,
        [groupId, yeniUye, sira]
    );

    diskeKaydet();
    return { ok: true, group: grupDurumuGetir(groupId) };
}

function gruptanUyeCikar(groupId, hedefUsername, isteyenUsername) {
    if (!grupSahibiMi(groupId, isteyenUsername)) {
        return { ok: false, error: "OWNER_ONLY" };
    }
    if (hedefUsername === isteyenUsername) {
        return { ok: false, error: "USE_LEAVE_GROUP" };
    }

    db.run(
        `DELETE FROM group_members WHERE group_id = ? AND username = ?`,
        [groupId, hedefUsername]
    );
    diskeKaydet();
    return { ok: true, group: grupDurumuGetir(groupId) };
}

function grupSahibiYap(groupId, hedefUsername, isteyenUsername) {
    if (!grupSahibiMi(groupId, isteyenUsername)) {
        return { ok: false, error: "OWNER_ONLY" };
    }

    const uye = sorguCalistir(
        `SELECT username FROM group_members WHERE group_id = ? AND username = ?`,
        [groupId, hedefUsername]
    )[0];
    if (!uye) return { ok: false, error: "MEMBER_NOT_FOUND" };

    db.run(
        `UPDATE group_members SET role = 'owner' WHERE group_id = ? AND username = ?`,
        [groupId, hedefUsername]
    );
    diskeKaydet();
    return { ok: true, group: grupDurumuGetir(groupId) };
}

function gruptanAyril(groupId, username) {
    const mevcut = sorguCalistir(
        `SELECT role FROM group_members WHERE group_id = ? AND username = ?`,
        [groupId, username]
    )[0];
    if (!mevcut) return { ok: false, error: "NOT_A_MEMBER" };

    db.run(`DELETE FROM group_members WHERE group_id = ? AND username = ?`, [groupId, username]);

    const kalanUyeler = sorguCalistir(
        `SELECT username, role FROM group_members
         WHERE group_id = ?
         ORDER BY join_order ASC, joined_at ASC`,
        [groupId]
    );

    if (kalanUyeler.length === 0) {
        db.run(`DELETE FROM group_invites WHERE group_id = ?`, [groupId]);
        db.run(`DELETE FROM groups WHERE group_id = ?`, [groupId]);
        diskeKaydet();
        return { ok: true, groupDeleted: true, newOwner: null };
    }

    let yeniSahip = null;
    const baskaSahipVarMi = kalanUyeler.some((u) => u.role === "owner");
    if (mevcut.role === "owner" && !baskaSahipVarMi) {
        yeniSahip = kalanUyeler[0].username;
        db.run(
            `UPDATE group_members SET role = 'owner' WHERE group_id = ? AND username = ?`,
            [groupId, yeniSahip]
        );
    }

    diskeKaydet();
    return {
        ok: true,
        groupDeleted: false,
        newOwner: yeniSahip,
        group: grupDurumuGetir(groupId)
    };
}

function grupKaydet(groupId, createdBy, uyeler, sahipler, groupName = null) {
    const eskiSiraMap = new Map(
        sorguCalistir("SELECT username, join_order FROM group_members WHERE group_id = ?", [groupId])
            .map((r) => [r.username, r.join_order])
    );

    db.run(
        `INSERT INTO groups (group_id, group_name, created_by)
         VALUES (?, ?, ?)
         ON CONFLICT(group_id) DO UPDATE SET
            group_name = COALESCE(excluded.group_name, groups.group_name)`,
        [groupId, groupName || groupId, createdBy]
    );
    db.run(`DELETE FROM group_members WHERE group_id = ?`, [groupId]);

    const sahipSeti = new Set(sahipler);
    let maxSira = Math.max(0, ...eskiSiraMap.values());

    for (const uye of uyeler) {
        const sira = eskiSiraMap.has(uye) ? eskiSiraMap.get(uye) : ++maxSira;
        db.run(
            `INSERT INTO group_members (group_id, username, role, join_order, joined_at)
             VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
            [groupId, uye, sahipSeti.has(uye) ? "owner" : "member", sira]
        );
    }
    diskeKaydet();
}

function grupSil(groupId, isteyenUsername = null) {
    if (isteyenUsername && !grupSahibiMi(groupId, isteyenUsername)) {
        return { ok: false, error: "OWNER_ONLY" };
    }
    db.run(`DELETE FROM group_invites WHERE group_id = ?`, [groupId]);
    db.run(`DELETE FROM group_members WHERE group_id = ?`, [groupId]);
    db.run(`DELETE FROM groups WHERE group_id = ?`, [groupId]);
    diskeKaydet();
    return { ok: true };
}



function suresiDolanDavetleriGuncelle() {
    const simdiIso = new Date().toISOString();
    db.run(
        `UPDATE group_invites
         SET status = 'expired'
         WHERE status = 'pending' AND expires_at <= ?`,
        [simdiIso]
    );
}

function davetOlustur({ groupId, inviter, invitee, sureDakika = VARSAYILAN_DAVET_SURESI_DK }) {
    suresiDolanDavetleriGuncelle();

    const grup = sorguCalistir("SELECT * FROM groups WHERE group_id = ?", [groupId])[0];
    if (!grup) return { ok: false, error: "GROUP_NOT_FOUND" };

    if (!grupSahibiMi(groupId, inviter)) {
        return { ok: false, error: "OWNER_ONLY" };
    }

    if (engelliMi(invitee, inviter)) {
        return { ok: false, error: "USER_BLOCKED_YOU" };
    }

    const zatenUye = sorguCalistir(
        `SELECT username FROM group_members WHERE group_id = ? AND username = ?`,
        [groupId, invitee]
    )[0];
    if (zatenUye) return { ok: false, error: "ALREADY_MEMBER" };

    const mevcutDavet = sorguCalistir(
        `SELECT invite_id FROM group_invites
         WHERE group_id = ? AND invitee = ? AND status = 'pending'`,
        [groupId, invitee]
    )[0];
    if (mevcutDavet) return { ok: false, error: "INVITE_ALREADY_PENDING" };

    const inviteId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + sureDakika * 60 * 1000).toISOString();

    db.run(
        `INSERT INTO group_invites (invite_id, group_id, inviter, invitee, status, expires_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`,
        [inviteId, groupId, inviter, invitee, expiresAt]
    );
    diskeKaydet();

    return {
        ok: true,
        invite: {
            inviteId,
            groupId,
            groupName: grup.group_name || grup.group_id,
            inviter,
            invitee,
            status: "pending",
            expiresAt
        }
    };
}

function bekleyenDavetleriGetir(username) {
    suresiDolanDavetleriGuncelle();
    diskeKaydet();

    return sorguCalistir(
        `SELECT i.invite_id, i.group_id, g.group_name, i.inviter, i.invitee, i.status, i.expires_at, i.created_at
         FROM group_invites i
         INNER JOIN groups g ON g.group_id = i.group_id
         WHERE i.invitee = ? AND i.status = 'pending'
         ORDER BY i.created_at DESC`,
        [username]
    ).map((d) => ({
        inviteId: d.invite_id,
        groupId: d.group_id,
        groupName: d.group_name || d.group_id,
        inviter: d.inviter,
        invitee: d.invitee,
        status: d.status,
        expiresAt: d.expires_at,
        createdAt: d.created_at
    }));
}

function davetYanitla(inviteId, username, kabulMu) {
    suresiDolanDavetleriGuncelle();

    const davet = sorguCalistir("SELECT * FROM group_invites WHERE invite_id = ?", [inviteId])[0];
    if (!davet || davet.invitee !== username) {
        return { ok: false, error: "INVITE_NOT_FOUND" };
    }
    if (davet.status === "expired") {
        diskeKaydet();
        return { ok: false, error: "INVITE_EXPIRED" };
    }
    if (davet.status !== "pending") {
        return { ok: false, error: "INVITE_ALREADY_HANDLED" };
    }

    const yeniDurum = kabulMu ? "accepted" : "rejected";
    db.run(`UPDATE group_invites SET status = ? WHERE invite_id = ?`, [yeniDurum, inviteId]);

    let grup = null;
    if (kabulMu) {
        const zatenUye = sorguCalistir(
            `SELECT username FROM group_members WHERE group_id = ? AND username = ?`,
            [davet.group_id, username]
        )[0];
        if (!zatenUye) {
            const sira = siradakiJoinOrder(davet.group_id);
            db.run(
                `INSERT INTO group_members (group_id, username, role, join_order, joined_at)
                 VALUES (?, ?, 'member', ?, CURRENT_TIMESTAMP)`,
                [davet.group_id, username, sira]
            );
        }
        grup = grupDurumuGetir(davet.group_id);
    }

    diskeKaydet();
    return { ok: true, status: yeniDurum, group: grup };
}



function bekleyenOzelMesajlariIptalEt(kullanici1, kullanici2) {
    const iptalEdilecekler = sorguCalistir(
        `SELECT d.message_id, d.recipient
         FROM message_deliveries d
         INNER JOIN messages m ON m.message_id = d.message_id
         WHERE m.target_type = 'private'
           AND d.is_delivered = 0
           AND d.status = 'pending'
           AND (
               (m.sender = ? AND d.recipient = ?)
               OR (m.sender = ? AND d.recipient = ?)
           )`,
        [kullanici1, kullanici2, kullanici2, kullanici1]
    );

    for (const kayit of iptalEdilecekler) {
        db.run(
            `UPDATE message_deliveries
             SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP
             WHERE message_id = ? AND recipient = ? AND is_delivered = 0 AND status = 'pending'`,
            [kayit.message_id, kayit.recipient]
        );
    }

    diskeKaydet();
    return iptalEdilecekler.map((k) => k.message_id);
}

function kullaniciEngelle(blocker, blocked) {
    if (!blocker || !blocked || blocker === blocked) {
        return { ok: false, error: "INVALID_BLOCK_TARGET" };
    }
    db.run(
        `INSERT OR IGNORE INTO blocked_users (blocker, blocked) VALUES (?, ?)`,
        [blocker, blocked]
    );
    const cancelledMessageIds = bekleyenOzelMesajlariIptalEt(blocker, blocked);
    return { ok: true, cancelledMessageIds };
}

function engelKaldir(blocker, blocked) {
    db.run(
        `DELETE FROM blocked_users WHERE blocker = ? AND blocked = ?`,
        [blocker, blocked]
    );
    diskeKaydet();
    return { ok: true };
}

function engelliMi(blocker, blocked) {
    const satir = sorguCalistir(
        `SELECT 1 AS var_mi FROM blocked_users WHERE blocker = ? AND blocked = ?`,
        [blocker, blocked]
    )[0];
    return Boolean(satir);
}

function engellenenleriGetir(username) {
    return sorguCalistir(
        `SELECT blocked, created_at FROM blocked_users WHERE blocker = ? ORDER BY created_at DESC`,
        [username]
    ).map((r) => ({ username: r.blocked, blockedAt: r.created_at }));
}



function mesajGetirByClientId(sender, clientMessageId) {
    if (!sender || !clientMessageId) return null;
    return (
        sorguCalistir(
            `SELECT * FROM messages WHERE sender = ? AND client_message_id = ?`,
            [sender, clientMessageId]
        )[0] || null
    );
}

function anahtarlarEsitMi(kayitliJson, yeniJson) {
    if (kayitliJson === yeniJson) return true;
    try {
        const a = JSON.parse(kayitliJson);
        const b = JSON.parse(yeniJson);
        const anahtarlarA = Object.keys(a).sort();
        const anahtarlarB = Object.keys(b).sort();
        if (anahtarlarA.length !== anahtarlarB.length) return false;
        return anahtarlarA.every((k, i) => k === anahtarlarB[i] && a[k] === b[k]);
    } catch (_) {
        return false;
    }
}

function mesajKaydet({
    messageId,
    clientMessageId = null,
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

    if (clientMessageId) {
        const mevcut = mesajGetirByClientId(sender, clientMessageId);
        if (mevcut) {
            const ayniMesajMi =
                mevcut.target_type === targetType &&
                (mevcut.target_id ?? null) === (targetId ?? null) &&
                mevcut.ciphertext === ciphertext &&
                mevcut.iv === iv &&
                mevcut.auth_tag === authTag &&
                mevcut.message_hash === messageHash &&
                (mevcut.signature ?? null) === (signature ?? null) &&
                anahtarlarEsitMi(mevcut.encrypted_keys, anahtarlarJson);

            if (!ayniMesajMi) {
                return {
                    ok: false,
                    error: "MESSAGE_ID_CONFLICT",
                    messageId: mevcut.message_id,
                    clientMessageId
                };
            }

            return {
                ok: true,
                duplicate: true,
                messageId: mevcut.message_id,
                clientMessageId
            };
        }
    }

    db.run(
        `INSERT OR IGNORE INTO messages
         (message_id, client_message_id, sender, target_type, target_id, ciphertext, iv, auth_tag, encrypted_keys, message_hash, signature)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            messageId,
            clientMessageId ?? null,
            sender,
            targetType,
            targetId,
            ciphertext,
            iv,
            authTag,
            anahtarlarJson,
            messageHash,
            signature
        ]
    );

    for (const alici of recipients) {
        db.run(
            `INSERT OR IGNORE INTO message_deliveries (message_id, recipient, is_delivered, status)
             VALUES (?, ?, 0, 'pending')`,
            [messageId, alici]
        );
    }

    diskeKaydet();
    return { ok: true, duplicate: false, messageId, clientMessageId };
}

function teslimEdildiIsaretle(messageId, recipient) {
    const satir = sorguCalistir(
        `SELECT status FROM message_deliveries WHERE message_id = ? AND recipient = ?`,
        [messageId, recipient]
    )[0];

    if (!satir) return { ok: false, error: "DELIVERY_NOT_FOUND" };
    if (satir.status === "cancelled") return { ok: false, error: "DELIVERY_CANCELLED" };

    db.run(
        `UPDATE message_deliveries
         SET is_delivered = 1, status = 'delivered', delivered_at = CURRENT_TIMESTAMP
         WHERE message_id = ? AND recipient = ? AND status = 'pending'`,
        [messageId, recipient]
    );
    diskeKaydet();
    return { ok: true };
}

function cevrimdisiMesajlariGetir(username) {
    const satirlar = sorguCalistir(
        `SELECT m.*
         FROM messages m
         INNER JOIN message_deliveries d ON m.message_id = d.message_id
         WHERE d.recipient = ? AND d.is_delivered = 0 AND d.status = 'pending'
         ORDER BY m.created_at ASC`,
        [username]
    );

    return satirlar.map((satir) => ({
        messageId: satir.message_id,
        clientMessageId: satir.client_message_id ?? null,
        sender: satir.sender,
        targetType: satir.target_type,
        targetId: satir.target_id ?? null,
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
    
    kayitOl,
    girisYap,
    sertifikaIleGiris,
    oturumDogrula,
    cikisYap,
    publicKeyGuncelle,
    kullaniciDurumGuncelle,
    tumKullanicilariCevrimdisiYap,
    kullaniciDavetTercihiAyarla,
    kullaniciDavetOnayiGerekliMi,
    kullaniciKaydet,
    kullaniciGetir,
    kullaniciGetirById,
    tumKullanicilariGetir,
    
    grupOlustur,
    grupDurumuGetir,
    kullaniciGruplariniGetir,
    grubaUyeEkle,
    gruptanUyeCikar,
    grupSahibiYap,
    gruptanAyril,
    grupKaydet,
    grupSil,
    
    suresiDolanDavetleriGuncelle,
    davetOlustur,
    bekleyenDavetleriGetir,
    davetYanitla,
    
    bekleyenOzelMesajlariIptalEt,
    kullaniciEngelle,
    engelKaldir,
    engelliMi,
    engellenenleriGetir,
    
    mesajGetirByClientId,
    mesajKaydet,
    teslimEdildiIsaretle,
    cevrimdisiMesajlariGetir,
    butunlukDenetimiYap
};