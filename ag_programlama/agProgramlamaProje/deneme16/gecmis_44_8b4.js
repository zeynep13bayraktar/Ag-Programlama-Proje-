"use strict";

/*
 * 44.8B/4 - YALNIZCA OZEL MESAJ GECMISI (Node.js/backend katmani).
 *
 * Fatima'nin db.js dosyasini DEGISTIRMEZ.
 * sql.js ile SQLite'in diske yazilmis anlik kopyasini salt-okunur acip kapatir.
 * Mesaj sifresi ASLA sunucu tarafinda cozulmez.
 *
 * Canli sunucuda db.js diskeKaydet() islemden sonra atomik rename kullanir.
 * Gecmis sorgulari WSS oturumundaki kimlikle sinirlanir.
 */
const fs = require("node:fs");
const path = require("node:path");
const initSqlJs = require("sql.js");
const {mesajOzetiHesapla} = require("./guvenlik/sifreleme");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TAR_ZAMAN = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z?$/;
const KOMUTLAR = new Set(["get_conversation_history"]);
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function cursorYap(satir) {
    return Buffer.from(JSON.stringify({
        v: 1, t: satir.created_at, i: satir.message_id
    }), "utf8").toString("base64url");
}
function cursorOku(deger) {
    if (deger === undefined || deger === null) return null;
    if (typeof deger !== "string" || !deger || deger.length > 220 ||
        !/^[A-Za-z0-9_-]+$/.test(deger)) return false;
    try {
        const json = Buffer.from(deger, "base64url").toString("utf8");
        if (Buffer.from(json, "utf8").toString("base64url") !== deger) return false;
        const c = JSON.parse(json);
        if (!c || c.v !== 1 || typeof c.t !== "string" ||
            !TAR_ZAMAN.test(c.t) || typeof c.i !== "string" || !UUID.test(c.i)) return false;
        return {t: c.t, i: c.i};
    } catch (_) { return false; }
}

function yanit(paket, code, data, hataMi = false) {
    const r = {
        type: hataMi ? "error" : "success",
        action: "get_conversation_history",
        code
    };
    if (typeof paket?.requestId === "string" && UUID.test(paket.requestId)) {
        r.requestId = paket.requestId;
    }
    if (hataMi) r.message = code;
    else r.data = data;
    return r;
}

async function gecmisIslemleriOlustur({
    db,
    dbPath = path.join(__dirname, "veritabani", "mesajlasma.db")
} = {}) {
    if (!db || typeof db.kullaniciGetirById !== "function") {
        throw new TypeError("Gecmis icin db.kullaniciGetirById gerekli.");
    }
    const SQL = await initSqlJs();

    function islemYap(paket, kimlik) {
        if (!kimlik || typeof kimlik.userId !== "string" ||
            typeof kimlik.username !== "string") {
            return yanit(paket, "NOT_AUTHENTICATED", null, true);
        }
        if (paket.requestId !== undefined &&
            (typeof paket.requestId !== "string" || !UUID.test(paket.requestId))) {
            return yanit(paket, "INVALID_REQUEST_ID", null, true);
        }
        if (paket.targetType !== "private") {
            return yanit(paket, "HISTORY_TARGET_NOT_SUPPORTED", null, true);
        }
        if (typeof paket.targetId !== "string" || !UUID.test(paket.targetId) ||
            paket.targetId === kimlik.userId) {
            return yanit(paket, "INVALID_HISTORY_TARGET", null, true);
        }
        const limit = paket.limit === undefined ? DEFAULT_LIMIT : paket.limit;
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
            return yanit(paket, "INVALID_HISTORY_LIMIT", null, true);
        }
        const cursor = cursorOku(paket.cursor);
        if (cursor === false) {
            return yanit(paket, "INVALID_HISTORY_CURSOR", null, true);
        }
        const peer = db.kullaniciGetirById(paket.targetId);
        if (!peer) return yanit(paket, "USER_NOT_FOUND", null, true);

        // UYARI: sifreli mesajlar Fatima'nin db.js dosyasinda siniflandirilmis;
        // bu SELECT yalnizca oturum sahibi ile secilen kisi arasindaki OZEL
        // mesajlari ve IPTAL EDILMEMIS teslim kayitlarini dondurur.
        const sql = `
            SELECT
              m.message_id, m.client_message_id, m.sender, m.target_id,
              m.target_type, m.ciphertext, m.iv, m.auth_tag, m.encrypted_keys,
              m.message_hash, m.signature, m.created_at,
              d.status AS delivery_status, d.is_delivered,
              us.user_id AS sender_id, ur.user_id AS recipient_id
            FROM messages AS m
            INNER JOIN message_deliveries AS d
              ON d.message_id = m.message_id AND d.recipient = m.target_id
            INNER JOIN users AS us ON us.username = m.sender
            INNER JOIN users AS ur ON ur.username = m.target_id
            WHERE m.target_type = 'private'
              AND d.status IN ('pending','delivered')
              AND ((m.sender = ? AND m.target_id = ?)
                OR (m.sender = ? AND m.target_id = ?))
              ${cursor ? "AND (m.created_at < ? OR (m.created_at = ? AND m.message_id < ?))" : ""}
            ORDER BY m.created_at DESC, m.message_id DESC
            LIMIT ?`;

        const parametreler = [
            kimlik.username, peer.username, peer.username, kimlik.username,
            ...(cursor ? [cursor.t, cursor.t, cursor.i] : []),
            limit + 1
        ];

        let snapshot;
        let stmt;
        let kayitlar = [];
        try {
            // Her sorgu yalnizca o an diskte bulunan atomik SQLite goruntusunu okur.
            // Fatima'nin canli sql.js baglantisini veya DB dosyasini degistirmez.
            const buf = fs.readFileSync(dbPath);
            snapshot = new SQL.Database(new Uint8Array(buf));
            stmt = snapshot.prepare(sql);
            stmt.bind(parametreler);
            while (stmt.step()) kayitlar.push(stmt.getAsObject());
        } catch (err) {
            // Dosya yollari / SQL ayrintilari istemciye sizdirilmaz.
            console.error("[OZEL GECMIS DB]", err.message);
            return yanit(paket, "HISTORY_DB_ERROR", null, true);
        } finally {
            if (stmt) stmt.free();
            if (snapshot) snapshot.close();
        }

        const hasMore = kayitlar.length > limit;
        if (hasMore) kayitlar = kayitlar.slice(0, limit);
        const nextCursor = hasMore && kayitlar.length
            ? cursorYap(kayitlar[kayitlar.length - 1])
            : null;

        try {
            // Imzasiz veya bozulmus hash'li kaydi sessizce kabul etme.
            // Imzanin eski acik anahtarla dogrulanmasi Flutter gorevidir.
            const mesajlar = kayitlar.map(m => {
                if (mesajOzetiHesapla(m.ciphertext, m.iv, m.auth_tag) !== m.message_hash)
                    throw new Error("HISTORY_HASH_MISMATCH");
                const keys = JSON.parse(m.encrypted_keys);
                if (!keys || typeof keys !== "object" || Array.isArray(keys))
                    throw new Error("INVALID_ENCRYPTED_KEYS");
                return {
                    messageId: m.message_id,
                    clientMessageId: m.client_message_id ?? null,
                    sender: m.sender,
                    senderId: m.sender_id,
                    recipientId: m.recipient_id,
                    targetType: "private",
                    targetId: m.target_id,
                    ciphertext: m.ciphertext,
                    iv: m.iv,
                    authTag: m.auth_tag,
                    encryptedKeys: keys,
                    messageHash: m.message_hash,
                    signature: m.signature,
                    createdAt: m.created_at,
                    deliveryStatus: m.delivery_status,
                    isOutgoing: m.sender === kimlik.username,
                    historical: true
                };
            }).reverse(); // İstemciye kronolojik sıra; cursor eski sayfaya gider.
            return yanit(paket, "HISTORY_OK", {
                targetType: "private", targetId: peer.user_id,
                messages: mesajlar, hasMore, nextCursor
            });
        } catch (err) {
            console.error("[OZEL GECMIS BUTUNLUK]", err.message);
            return yanit(paket, "HISTORY_INTEGRITY_ERROR", null, true);
        }
    }

    return {komutlar: KOMUTLAR, islemYap};
}

module.exports = {
    gecmisIslemleriOlustur, cursorYap, cursorOku
};
