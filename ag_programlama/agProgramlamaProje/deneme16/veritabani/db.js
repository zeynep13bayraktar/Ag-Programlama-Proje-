const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const initSqlJs = require("sql.js");
const { mesajOzetiHesapla } = require("../guvenlik/sifreleme");
const {
    publicKeyIleSertifikaImzala,
    sertifikaDogrula,
    sertifikaParmakIzi,
    challengeOlustur,
    challengeDogrula
} = require("../guvenlik/sertifika");

const DB_DOSYASI = path.join(__dirname, "mesajlasma.db");
const USERNAME_REGEX = /^[a-zA-Z0-9_]{2,20}$/;
const OTURUM_SURESI_GUN = 7;
const VARSAYILAN_DAVET_SURESI_DK = 10;
const VARSAYILAN_CHALLENGE_SURESI_SN = 120;

let SqlModulu = null;
let db = null;
let islemDerinligi = 0;

class IslemIptalHatasi extends Error {
    constructor(sonuc) {
        super(sonuc?.error || "ISLEM_IPTAL");
        this.sonuc = sonuc;
    }
}

function diskeKaydet() {
    if (!db) return;
    const veri = db.export();
    const geciciDosya = `${DB_DOSYASI}.tmp`;
    try {
        fs.writeFileSync(geciciDosya, Buffer.from(veri));
        fs.renameSync(geciciDosya, DB_DOSYASI);
    } catch (hata) {
        try {
            if (fs.existsSync(geciciDosya)) fs.unlinkSync(geciciDosya);
        } catch (_) {}
        const diskHatasi = new Error("DISK_WRITE_ERROR: " + hata.message);
        diskHatasi.code = "DISK_WRITE_ERROR";
        throw diskHatasi;
    }
}

function transactionCalistir(fn) {
    if (!db) {
        throw new Error("Veritabani henuz baslatilmadi! Once await db.baslat() cagrilmali.");
    }

    if (islemDerinligi > 0) {
        return fn();
    }

    const oncekiSnapshot = db.export();
    islemDerinligi++;
    let commitEdildi = false;

    try {
        db.run("BEGIN TRANSACTION");
        const sonuc = fn();
        db.run("COMMIT");
        commitEdildi = true;
        diskeKaydet();
        return sonuc;
    } catch (hata) {
        if (!commitEdildi) {
            try {
                db.run("ROLLBACK");
            } catch (_) {}
        } else if (SqlModulu) {
           
            try {
                db.close();
            } catch (_) {}
            db = new SqlModulu.Database(oncekiSnapshot);
            db.run("PRAGMA foreign_keys = ON;");
        }

        if (hata instanceof IslemIptalHatasi) {
            return hata.sonuc;
        }
        throw hata;
    } finally {
        islemDerinligi--;
    }
}

function guvenliIslem(fn) {
    try {
        return transactionCalistir(fn);
    } catch (hata) {
        if (hata && hata.code === "DISK_WRITE_ERROR") {
            return { ok: false, error: "DISK_WRITE_ERROR", detail: hata.message };
        }
        return { ok: false, error: "DB_TRANSACTION_FAILED", detail: hata.message };
    }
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
        CREATE INDEX IF NOT EXISTS idx_invites_group ON group_invites(group_id, status);
        CREATE INDEX IF NOT EXISTS idx_challenges_username ON auth_challenges(username);
        CREATE INDEX IF NOT EXISTS idx_revoked_username ON revoked_certificates(username);
    `);
}

async function baslat() {
    if (db) return db;

    if (!SqlModulu) {
        SqlModulu = await initSqlJs();
    }

    if (fs.existsSync(DB_DOSYASI)) {
        const dosya = fs.readFileSync(DB_DOSYASI);
        db = new SqlModulu.Database(dosya);
    } else {
        db = new SqlModulu.Database();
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

        CREATE TABLE IF NOT EXISTS revoked_certificates (
            cert_fingerprint TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            reason TEXT NOT NULL DEFAULT 'KEY_ROTATED',
            revoked_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS auth_challenges (
            challenge_id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            nonce TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            used_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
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

function kapat() {
    if (db) {
        db.close();
        db = null;
    }
    islemDerinligi = 0;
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

function publicKeyNormalizeEt(pem) {
    if (!pem) return null;
    try {
        return crypto
            .createPublicKey(pem)
            .export({ type: "spki", format: "pem" })
            .trim();
    } catch (_) {
        return null;
    }
}

function sertifikaIptalEdilmisMi(certFingerprint) {
    if (!certFingerprint) return false;
    const satir = sorguCalistir(
        `SELECT 1 AS iptal FROM revoked_certificates WHERE cert_fingerprint = ?`,
        [certFingerprint]
    )[0];
    return Boolean(satir);
}

function sertifikaIptalKaydiEkle(certFingerprint, username, reason = "KEY_ROTATED") {
    if (!certFingerprint) return;
    db.run(
        `INSERT OR IGNORE INTO revoked_certificates (cert_fingerprint, username, reason)
         VALUES (?, ?, ?)`,
        [certFingerprint, username, reason]
    );
}

function anahtarVeSertifikaDogrula(username, publicKeyPem, certificatePem, otomatikImzala = false) {
    const temizKey = publicKeyNormalizeEt(publicKeyPem);
    if (!temizKey) {
        return { ok: false, error: "INVALID_PUBLIC_KEY" };
    }

    if (!certificatePem) {
        if (!otomatikImzala) {
            return {
                ok: true,
                publicKeyPem: temizKey,
                certificatePem: null,
                certFingerprint: null
            };
        }
        const imzali = publicKeyIleSertifikaImzala(username, temizKey);
        return {
            ok: true,
            publicKeyPem: temizKey,
            certificatePem: imzali.certificatePem,
            certFingerprint: imzali.certFingerprint
        };
    }

    const dogrulama = sertifikaDogrula(certificatePem, username);
    if (!dogrulama.gecerli) {
        return { ok: false, error: "INVALID_CERTIFICATE", detail: dogrulama.neden };
    }

    if (sertifikaIptalEdilmisMi(dogrulama.certFingerprint)) {
        return { ok: false, error: "CERTIFICATE_REVOKED" };
    }

    const certKey = publicKeyNormalizeEt(dogrulama.publicKeyPem);
    if (!certKey || certKey !== temizKey) {
        return { ok: false, error: "CERTIFICATE_KEY_MISMATCH" };
    }

    return {
        ok: true,
        publicKeyPem: temizKey,
        certificatePem,
        certFingerprint: dogrulama.certFingerprint
    };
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

    return guvenliIslem(() => {
        const mevcut = sorguCalistir("SELECT username FROM users WHERE username = ?", [temizAd])[0];
        if (mevcut) {
            throw new IslemIptalHatasi({ ok: false, error: "USERNAME_TAKEN" });
        }

        let temizPubKey = null;
        let gecerliCert = null;
        let certFp = null;

        if (publicKeyPem || certificatePem) {
            const dogrulama = anahtarVeSertifikaDogrula(temizAd, publicKeyPem, certificatePem, false);
            if (!dogrulama.ok) {
                throw new IslemIptalHatasi(dogrulama);
            }
            temizPubKey = dogrulama.publicKeyPem;
            gecerliCert = dogrulama.certificatePem;
            certFp = dogrulama.certFingerprint;
        }

        const userId = crypto.randomUUID();
        const passwordHash = parolaOzetle(password);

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
                    temizPubKey,
                    gecerliCert,
                    certFp,
                    inviteApprovalRequired ? 1 : 0
                ]
            );
        } catch (_) {
            throw new IslemIptalHatasi({ ok: false, error: "DUPLICATE_ENTRY" });
        }

        const oturum = oturumOlustur(temizAd);
        const yeniKullanici = sorguCalistir("SELECT * FROM users WHERE username = ?", [temizAd])[0];
        return {
            ok: true,
            token: oturum.token,
            expiresAt: oturum.expiresAt,
            user: kullaniciFormatla(yeniKullanici)
        };
    });
}

function girisYap({ username, password, publicKeyPem = null }) {
    const temizAd = String(username || "").trim();

    return guvenliIslem(() => {
        const satir = sorguCalistir("SELECT * FROM users WHERE username = ?", [temizAd])[0];
        if (!satir || !satir.password_hash || !parolaDogrula(password, satir.password_hash)) {
            throw new IslemIptalHatasi({ ok: false, error: "INVALID_CREDENTIALS" });
        }

        if (publicKeyPem) {
            const temizKey = publicKeyNormalizeEt(publicKeyPem);
            if (!temizKey) {
                throw new IslemIptalHatasi({ ok: false, error: "INVALID_PUBLIC_KEY" });
            }
            const mevcutKey = publicKeyNormalizeEt(satir.public_key_pem);
            if (temizKey !== mevcutKey) {
                if (satir.cert_fingerprint) {
                    sertifikaIptalKaydiEkle(satir.cert_fingerprint, satir.username, "KEY_CHANGED_ON_LOGIN");
                }
                const imzali = publicKeyIleSertifikaImzala(satir.username, temizKey);
                db.run(
                    `UPDATE users SET public_key_pem = ?, certificate_pem = ?, cert_fingerprint = ? WHERE username = ?`,
                    [temizKey, imzali.certificatePem, imzali.certFingerprint, satir.username]
                );
                satir.public_key_pem = temizKey;
                satir.certificate_pem = imzali.certificatePem;
                satir.cert_fingerprint = imzali.certFingerprint;
            }
        }

        db.run(`UPDATE users SET last_seen = CURRENT_TIMESTAMP WHERE username = ?`, [satir.username]);
        const oturum = oturumOlustur(satir.username);

        return {
            ok: true,
            token: oturum.token,
            expiresAt: oturum.expiresAt,
            user: kullaniciFormatla(satir)
        };
    });
}


function sertifikaChallengeOlustur(username, sureSaniye = VARSAYILAN_CHALLENGE_SURESI_SN) {
    const temizAd = String(username || "").trim();
    return guvenliIslem(() => {
        const satir = sorguCalistir(
            "SELECT username, cert_fingerprint FROM users WHERE username = ?",
            [temizAd]
        )[0];
        if (!satir) {
            throw new IslemIptalHatasi({ ok: false, error: "USER_NOT_FOUND" });
        }
        if (!satir.cert_fingerprint) {
            throw new IslemIptalHatasi({ ok: false, error: "CERTIFICATE_NOT_REGISTERED" });
        }

        const challengeId = crypto.randomUUID();
        const nonce = challengeOlustur();
        const expiresAt = new Date(Date.now() + sureSaniye * 1000).toISOString();

        db.run(
            `INSERT INTO auth_challenges (challenge_id, username, nonce, expires_at)
             VALUES (?, ?, ?, ?)`,
            [challengeId, satir.username, nonce, expiresAt]
        );

        return {
            ok: true,
            challengeId,
            username: satir.username,
            nonce,
            expiresAt
        };
    });
}


function sertifikaIleGiris(parametre) {
    if (!parametre || typeof parametre !== "object") {
        return { ok: false, error: "CHALLENGE_AUTH_REQUIRED" };
    }

    const { username, certificatePem, challengeId, signature } = parametre;
    const temizAd = String(username || "").trim();
    if (!temizAd || !certificatePem || !challengeId || !signature) {
        return { ok: false, error: "CHALLENGE_AUTH_REQUIRED" };
    }

    
    const challengeKontrol = guvenliIslem(() => {
        const ch = sorguCalistir(
            `SELECT * FROM auth_challenges WHERE challenge_id = ?`,
            [challengeId]
        )[0];

        if (!ch || ch.username.toLowerCase() !== temizAd.toLowerCase()) {
            throw new IslemIptalHatasi({ ok: false, error: "INVALID_CHALLENGE" });
        }
        if (ch.used_at) {
            throw new IslemIptalHatasi({ ok: false, error: "CHALLENGE_ALREADY_USED" });
        }
        if (new Date(ch.expires_at) <= new Date()) {
            db.run(`UPDATE auth_challenges SET used_at = CURRENT_TIMESTAMP WHERE challenge_id = ?`, [challengeId]);
            return { ok: false, error: "CHALLENGE_EXPIRED" };
        }

        db.run(`UPDATE auth_challenges SET used_at = CURRENT_TIMESTAMP WHERE challenge_id = ?`, [challengeId]);
        return { ok: true, challenge: ch };
    });

    if (!challengeKontrol.ok) {
        return challengeKontrol;
    }

    
    const parmakIzi = sertifikaParmakIzi(certificatePem);
    if (sertifikaIptalEdilmisMi(parmakIzi)) {
        return { ok: false, error: "CERTIFICATE_REVOKED" };
    }

    const certSonuc = challengeDogrula(
        certificatePem,
        challengeKontrol.challenge.nonce,
        signature,
        challengeKontrol.challenge.username
    );
    if (!certSonuc.gecerli) {
        return { ok: false, error: "INVALID_CHALLENGE_SIGNATURE", detail: certSonuc.neden };
    }

   
    return guvenliIslem(() => {
        const satir = sorguCalistir(
            "SELECT * FROM users WHERE username = ?",
            [challengeKontrol.challenge.username]
        )[0];

        if (!satir || !satir.cert_fingerprint || satir.cert_fingerprint !== certSonuc.certFingerprint) {
            throw new IslemIptalHatasi({ ok: false, error: "CERTIFICATE_NOT_REGISTERED" });
        }

        db.run(`UPDATE users SET last_seen = CURRENT_TIMESTAMP WHERE username = ?`, [satir.username]);
        const oturum = oturumOlustur(satir.username);

        return {
            ok: true,
            token: oturum.token,
            expiresAt: oturum.expiresAt,
            user: kullaniciFormatla(satir)
        };
    });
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
    if (!token) return { ok: true };
    return guvenliIslem(() => {
        const hash = tokenOzetle(token);
        db.run(`UPDATE user_sessions SET is_revoked = 1 WHERE token_hash = ?`, [hash]);
        return { ok: true };
    });
}

function publicKeyGuncelle(token, yeniPublicKeyPem, yeniCertificatePem = null) {
    const dogrulama = oturumDogrula(token);
    if (!dogrulama.ok) return dogrulama;

    return guvenliIslem(() => {
        const kullaniciAdi = dogrulama.user.username;
        const mevcut = sorguCalistir(
            "SELECT cert_fingerprint FROM users WHERE username = ?",
            [kullaniciAdi]
        )[0];

        const sonuc = anahtarVeSertifikaDogrula(
            kullaniciAdi,
            yeniPublicKeyPem,
            yeniCertificatePem,
            true
        );
        if (!sonuc.ok) {
            throw new IslemIptalHatasi(sonuc);
        }

        if (mevcut?.cert_fingerprint && mevcut.cert_fingerprint !== sonuc.certFingerprint) {
            sertifikaIptalKaydiEkle(mevcut.cert_fingerprint, kullaniciAdi, "KEY_ROTATED");
        }

        db.run(
            `UPDATE users SET public_key_pem = ?, certificate_pem = ?, cert_fingerprint = ? WHERE username = ?`,
            [sonuc.publicKeyPem, sonuc.certificatePem, sonuc.certFingerprint, kullaniciAdi]
        );

        return {
            ok: true,
            username: kullaniciAdi,
            publicKeyPem: sonuc.publicKeyPem,
            certificatePem: sonuc.certificatePem,
            certFingerprint: sonuc.certFingerprint,
            revokedPreviousCert: Boolean(
                mevcut?.cert_fingerprint && mevcut.cert_fingerprint !== sonuc.certFingerprint
            )
        };
    });
}

function kullaniciDurumGuncelle(username, isOnline) {
    return guvenliIslem(() => {
        db.run(
            `UPDATE users SET is_online = ?, last_seen = CURRENT_TIMESTAMP WHERE username = ?`,
            [isOnline ? 1 : 0, username]
        );
        return { ok: true };
    });
}

function tumKullanicilariCevrimdisiYap() {
    return guvenliIslem(() => {
        db.run(`UPDATE users SET is_online = 0`);
        return { ok: true };
    });
}

function kullaniciDavetTercihiAyarla(username, inviteApprovalRequired) {
    return guvenliIslem(() => {
        const mevcut = sorguCalistir("SELECT username FROM users WHERE username = ?", [username])[0];
        if (!mevcut) {
            throw new IslemIptalHatasi({ ok: false, error: "USER_NOT_FOUND" });
        }

        db.run(
            `UPDATE users SET invite_approval_required = ? WHERE username = ?`,
            [inviteApprovalRequired ? 1 : 0, username]
        );
        return {
            ok: true,
            username,
            inviteApprovalRequired: Boolean(inviteApprovalRequired)
        };
    });
}

function kullaniciDavetOnayiGerekliMi(username) {
    const satir = sorguCalistir(
        `SELECT invite_approval_required FROM users WHERE username = ?`,
        [username]
    )[0];
    return Boolean(satir?.invite_approval_required);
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


function grupOlustur({
    groupId = null,
    groupName = null,
    createdBy,
    directMembers = [],
    pendingInvitees = [],
    sureDakika = VARSAYILAN_DAVET_SURESI_DK
}) {
    if (!createdBy) {
        return { ok: false, error: "INVALID_CREATOR" };
    }

    const kesinGroupId = groupId || crypto.randomUUID();

    return guvenliIslem(() => {
        const mevcut = sorguCalistir("SELECT group_id FROM groups WHERE group_id = ?", [kesinGroupId])[0];
        if (mevcut) {
            throw new IslemIptalHatasi({ ok: false, error: "GROUP_ALREADY_EXISTS" });
        }

        const temizDirect = [...new Set(directMembers.filter((u) => u && u !== createdBy))];
        const temizPending = [
            ...new Set(pendingInvitees.filter((u) => u && u !== createdBy && !temizDirect.includes(u)))
        ];

        
        for (const uye of temizDirect) {
            if (engelliMi(uye, createdBy)) {
                throw new IslemIptalHatasi({ ok: false, error: "USER_BLOCKED_YOU", username: uye });
            }
            if (kullaniciDavetOnayiGerekliMi(uye)) {
                throw new IslemIptalHatasi({ ok: false, error: "INVITE_APPROVAL_REQUIRED", username: uye });
            }
        }

        for (const davetli of temizPending) {
            if (engelliMi(davetli, createdBy)) {
                throw new IslemIptalHatasi({ ok: false, error: "USER_BLOCKED_YOU", username: davetli });
            }
        }

        db.run(
            `INSERT INTO groups (group_id, group_name, created_by)
             VALUES (?, ?, ?)`,
            [kesinGroupId, groupName || kesinGroupId, createdBy]
        );

        const tumUyeler = [createdBy, ...temizDirect];
        tumUyeler.forEach((uye, index) => {
            db.run(
                `INSERT INTO group_members (group_id, username, role, join_order, joined_at)
                 VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                [kesinGroupId, uye, uye === createdBy ? "owner" : "member", index + 1]
            );
        });

        const olusturulanDavetler = [];
        const expiresAt = new Date(Date.now() + sureDakika * 60 * 1000).toISOString();
        for (const davetli of temizPending) {
            const inviteId = crypto.randomUUID();
            db.run(
                `INSERT INTO group_invites (invite_id, group_id, inviter, invitee, status, expires_at)
                 VALUES (?, ?, ?, ?, 'pending', ?)`,
                [inviteId, kesinGroupId, createdBy, davetli, expiresAt]
            );
            olusturulanDavetler.push({
                inviteId,
                groupId: kesinGroupId,
                groupName: groupName || kesinGroupId,
                inviter: createdBy,
                invitee: davetli,
                status: "pending",
                expiresAt
            });
        }

        return {
            ok: true,
            group: grupDurumuGetir(kesinGroupId),
            createdInvites: olusturulanDavetler
        };
    });
}

function grupDurumuGetir(groupId) {
    suresiDolanDavetleriGuncelle();

    const grup = sorguCalistir("SELECT * FROM groups WHERE group_id = ?", [groupId])[0];
    if (!grup) return null;

    const uyeler = sorguCalistir(
        `SELECT username, role, join_order, joined_at
         FROM group_members
         WHERE group_id = ?
         ORDER BY join_order ASC, joined_at ASC`,
        [groupId]
    );

    const bekleyenDavetler = sorguCalistir(
        `SELECT invite_id, inviter, invitee, expires_at, created_at
         FROM group_invites
         WHERE group_id = ? AND status = 'pending'
         ORDER BY created_at ASC`,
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
        owners: uyeler.filter((u) => u.role === "owner").map((u) => u.username),
        pendingInvites: bekleyenDavetler.map((d) => ({
            inviteId: d.invite_id,
            inviter: d.inviter,
            invitee: d.invitee,
            expiresAt: d.expires_at,
            createdAt: d.created_at
        }))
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
    return guvenliIslem(() => {
        const grup = sorguCalistir("SELECT * FROM groups WHERE group_id = ?", [groupId])[0];
        if (!grup) {
            throw new IslemIptalHatasi({ ok: false, error: "GROUP_NOT_FOUND" });
        }

        if (isteyenUsername && !grupSahibiMi(groupId, isteyenUsername)) {
            throw new IslemIptalHatasi({ ok: false, error: "OWNER_ONLY" });
        }

        if (isteyenUsername && engelliMi(yeniUye, isteyenUsername)) {
            throw new IslemIptalHatasi({ ok: false, error: "USER_BLOCKED_YOU" });
        }

        if (kullaniciDavetOnayiGerekliMi(yeniUye)) {
            throw new IslemIptalHatasi({ ok: false, error: "INVITE_APPROVAL_REQUIRED" });
        }

        const mevcutUye = sorguCalistir(
            `SELECT username FROM group_members WHERE group_id = ? AND username = ?`,
            [groupId, yeniUye]
        )[0];
        if (mevcutUye) {
            throw new IslemIptalHatasi({ ok: false, error: "ALREADY_MEMBER" });
        }

        const sira = siradakiJoinOrder(groupId);
        db.run(
            `INSERT INTO group_members (group_id, username, role, join_order, joined_at)
             VALUES (?, ?, 'member', ?, CURRENT_TIMESTAMP)`,
            [groupId, yeniUye, sira]
        );

        return { ok: true, group: grupDurumuGetir(groupId) };
    });
}

function gruptanUyeCikar(groupId, hedefUsername, isteyenUsername) {
    return guvenliIslem(() => {
        if (!grupSahibiMi(groupId, isteyenUsername)) {
            throw new IslemIptalHatasi({ ok: false, error: "OWNER_ONLY" });
        }
        if (hedefUsername === isteyenUsername) {
            throw new IslemIptalHatasi({ ok: false, error: "USE_LEAVE_GROUP" });
        }

        db.run(
            `DELETE FROM group_members WHERE group_id = ? AND username = ?`,
            [groupId, hedefUsername]
        );
        return { ok: true, group: grupDurumuGetir(groupId) };
    });
}

function grupSahibiYap(groupId, hedefUsername, isteyenUsername) {
    return guvenliIslem(() => {
        if (!grupSahibiMi(groupId, isteyenUsername)) {
            throw new IslemIptalHatasi({ ok: false, error: "OWNER_ONLY" });
        }

        const uye = sorguCalistir(
            `SELECT username FROM group_members WHERE group_id = ? AND username = ?`,
            [groupId, hedefUsername]
        )[0];
        if (!uye) {
            throw new IslemIptalHatasi({ ok: false, error: "MEMBER_NOT_FOUND" });
        }

        db.run(
            `UPDATE group_members SET role = 'owner' WHERE group_id = ? AND username = ?`,
            [groupId, hedefUsername]
        );
        return { ok: true, group: grupDurumuGetir(groupId) };
    });
}

function gruptanAyril(groupId, username) {
    return guvenliIslem(() => {
        const mevcut = sorguCalistir(
            `SELECT role FROM group_members WHERE group_id = ? AND username = ?`,
            [groupId, username]
        )[0];
        if (!mevcut) {
            throw new IslemIptalHatasi({ ok: false, error: "NOT_A_MEMBER" });
        }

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

        return {
            ok: true,
            groupDeleted: false,
            newOwner: yeniSahip,
            group: grupDurumuGetir(groupId)
        };
    });
}

function grupSil(groupId, isteyenUsername = null) {
    return guvenliIslem(() => {
        const grup = sorguCalistir("SELECT group_id FROM groups WHERE group_id = ?", [groupId])[0];
        if (!grup) {
            throw new IslemIptalHatasi({ ok: false, error: "GROUP_NOT_FOUND" });
        }
        if (isteyenUsername && !grupSahibiMi(groupId, isteyenUsername)) {
            throw new IslemIptalHatasi({ ok: false, error: "OWNER_ONLY" });
        }

        db.run(`DELETE FROM group_invites WHERE group_id = ?`, [groupId]);
        db.run(`DELETE FROM group_members WHERE group_id = ?`, [groupId]);
        db.run(`DELETE FROM groups WHERE group_id = ?`, [groupId]);
        return { ok: true };
    });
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
    return guvenliIslem(() => {
        suresiDolanDavetleriGuncelle();

        const grup = sorguCalistir("SELECT * FROM groups WHERE group_id = ?", [groupId])[0];
        if (!grup) {
            throw new IslemIptalHatasi({ ok: false, error: "GROUP_NOT_FOUND" });
        }

        if (!grupSahibiMi(groupId, inviter)) {
            throw new IslemIptalHatasi({ ok: false, error: "OWNER_ONLY" });
        }

        if (engelliMi(invitee, inviter)) {
            throw new IslemIptalHatasi({ ok: false, error: "USER_BLOCKED_YOU" });
        }

        const zatenUye = sorguCalistir(
            `SELECT username FROM group_members WHERE group_id = ? AND username = ?`,
            [groupId, invitee]
        )[0];
        if (zatenUye) {
            throw new IslemIptalHatasi({ ok: false, error: "ALREADY_MEMBER" });
        }

        const mevcutDavet = sorguCalistir(
            `SELECT invite_id FROM group_invites
             WHERE group_id = ? AND invitee = ? AND status = 'pending'`,
            [groupId, invitee]
        )[0];
        if (mevcutDavet) {
            throw new IslemIptalHatasi({ ok: false, error: "INVITE_ALREADY_PENDING" });
        }

        const inviteId = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + sureDakika * 60 * 1000).toISOString();

        db.run(
            `INSERT INTO group_invites (invite_id, group_id, inviter, invitee, status, expires_at)
             VALUES (?, ?, ?, ?, 'pending', ?)`,
            [inviteId, groupId, inviter, invitee, expiresAt]
        );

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
    });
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
    
    guvenliIslem(() => {
        suresiDolanDavetleriGuncelle();
        return { ok: true };
    });

    return guvenliIslem(() => {
        const davet = sorguCalistir("SELECT * FROM group_invites WHERE invite_id = ?", [inviteId])[0];
        if (!davet || davet.invitee !== username) {
            throw new IslemIptalHatasi({ ok: false, error: "INVITE_NOT_FOUND" });
        }
        if (davet.status === "expired") {
            throw new IslemIptalHatasi({ ok: false, error: "INVITE_EXPIRED" });
        }
        if (davet.status !== "pending") {
            throw new IslemIptalHatasi({ ok: false, error: "INVITE_ALREADY_HANDLED" });
        }

        const grupVar = sorguCalistir("SELECT group_id FROM groups WHERE group_id = ?", [davet.group_id])[0];
        if (!grupVar) {
            throw new IslemIptalHatasi({ ok: false, error: "GROUP_NOT_FOUND" });
        }

        const yeniDurum = kabulMu ? "accepted" : "rejected";
        db.run(`UPDATE group_invites SET status = ? WHERE invite_id = ?`, [yeniDurum, inviteId]);
        if (db.getRowsModified() !== 1) {
            throw new Error("Davet durumu guncellenemedi");
        }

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
                if (db.getRowsModified() !== 1) {
                    throw new Error("Grup uyeligi eklenemedi");
                }
            }
            grup = grupDurumuGetir(davet.group_id);
        }

        return { ok: true, status: yeniDurum, group: grup };
    });
}


function bekleyenOzelMesajlariIptalEt(kullanici1, kullanici2) {
    return guvenliIslem(() => {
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

        return iptalEdilecekler.map((k) => k.message_id);
    });
}

function kullaniciEngelle(blocker, blocked) {
    if (!blocker || !blocked || blocker === blocked) {
        return { ok: false, error: "INVALID_BLOCK_TARGET" };
    }

    return guvenliIslem(() => {
        db.run(
            `INSERT OR IGNORE INTO blocked_users (blocker, blocked) VALUES (?, ?)`,
            [blocker, blocked]
        );
        const cancelledMessageIds = bekleyenOzelMesajlariIptalEt(blocker, blocked);
        return { ok: true, cancelledMessageIds };
    });
}

function engelKaldir(blocker, blocked) {
    return guvenliIslem(() => {
        db.run(
            `DELETE FROM blocked_users WHERE blocker = ? AND blocked = ?`,
            [blocker, blocked]
        );
        return { ok: true };
    });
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

function mesajTeslimKayitlariniGetir(messageId) {
    return sorguCalistir(
        `SELECT message_id, recipient, is_delivered, status, delivered_at, cancelled_at
         FROM message_deliveries
         WHERE message_id = ?`,
        [messageId]
    );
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
    if (
        !messageId ||
        !sender ||
        !targetType ||
        !ciphertext ||
        !iv ||
        !authTag ||
        !encryptedKeys ||
        !messageHash
    ) {
        return { ok: false, error: "INVALID_MESSAGE_PAYLOAD" };
    }

    if (!Array.isArray(recipients) || recipients.some((r) => !r || typeof r !== "string")) {
        return { ok: false, error: "INVALID_RECIPIENT" };
    }

    const anahtarlarJson =
        typeof encryptedKeys === "string" ? encryptedKeys : JSON.stringify(encryptedKeys);
    const benzersizAlicilar = [...new Set(recipients)];

    return guvenliIslem(() => {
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
                    throw new IslemIptalHatasi({
                        ok: false,
                        error: "MESSAGE_ID_CONFLICT",
                        messageId: mevcut.message_id,
                        clientMessageId
                    });
                }

                return {
                    ok: true,
                    duplicate: true,
                    messageId: mevcut.message_id,
                    clientMessageId
                };
            }
        }

        const mevcutId = sorguCalistir(
            `SELECT message_id FROM messages WHERE message_id = ?`,
            [messageId]
        )[0];
        if (mevcutId) {
            throw new IslemIptalHatasi({
                ok: false,
                error: "MESSAGE_ID_ALREADY_EXISTS",
                messageId
            });
        }

        db.run(
            `INSERT INTO messages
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
        if (db.getRowsModified() !== 1) {
            throw new Error("Mesaj kaydedilemedi");
        }

        for (const alici of benzersizAlicilar) {
            db.run(
                `INSERT INTO message_deliveries (message_id, recipient, is_delivered, status)
                 VALUES (?, ?, 0, 'pending')`,
                [messageId, alici]
            );
            if (db.getRowsModified() !== 1) {
                throw new Error(`Teslimat kaydi olusturulamadi: ${alici}`);
            }
        }

        return { ok: true, duplicate: false, messageId, clientMessageId };
    });
}

function teslimEdildiIsaretle(messageId, recipient) {
    return guvenliIslem(() => {
        const satir = sorguCalistir(
            `SELECT status FROM message_deliveries WHERE message_id = ? AND recipient = ?`,
            [messageId, recipient]
        )[0];

        if (!satir) {
            throw new IslemIptalHatasi({ ok: false, error: "DELIVERY_NOT_FOUND" });
        }
        if (satir.status === "cancelled") {
            throw new IslemIptalHatasi({ ok: false, error: "DELIVERY_CANCELLED" });
        }
        if (satir.status === "delivered") {
            return { ok: true, alreadyDelivered: true };
        }

        db.run(
            `UPDATE message_deliveries
             SET is_delivered = 1, status = 'delivered', delivered_at = CURRENT_TIMESTAMP
             WHERE message_id = ? AND recipient = ? AND status = 'pending'`,
            [messageId, recipient]
        );
        return { ok: true, alreadyDelivered: false };
    });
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
    kapat,
   
    kayitOl,
    girisYap,
    sertifikaChallengeOlustur,
    sertifikaIleGiris,
    oturumDogrula,
    cikisYap,
    publicKeyGuncelle,
    sertifikaIptalEdilmisMi,
    kullaniciDurumGuncelle,
    tumKullanicilariCevrimdisiYap,
    kullaniciDavetTercihiAyarla,
    kullaniciDavetOnayiGerekliMi,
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
    mesajTeslimKayitlariniGetir,
    mesajKaydet,
    teslimEdildiIsaretle,
    cevrimdisiMesajlariGetir,
    butunlukDenetimiYap
};