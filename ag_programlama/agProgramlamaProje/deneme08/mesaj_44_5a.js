"use strict";

// 44.5A: Yalnizca E2EE SIFRELI OZEL MESAJ kaliciligi ve ACK.
// Istemcinin urettigi imza/dogrulama verisini sunucu dogrular, duz metni COZMEZ.
// Bu modül kendi basina WSS / sertifika guvenligi saglamaz.
const crypto = require("node:crypto");
const {mesajOzetiHesapla, imzaVerisiOlustur} = require("./guvenlik/sifreleme");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const B64 = /^(?:[a-zA-Z0-9+/]{4})*(?:[a-zA-Z0-9+/]{2}==|[a-zA-Z0-9+/]{3}=)?$/;
const KOMUTLAR = new Set(["private_message", "message_ack", "list_pending_messages"]);

function mesajIslemleriOlustur(db) {
  for (const fn of ["kullaniciGetir", "kullaniciGetirById", "mesajKaydet",
    "teslimEdildiIsaretle", "cevrimdisiMesajlariGetir", "engelliMi"]) {
    if (typeof db?.[fn] !== "function") throw new TypeError("DB fonksiyonu eksik: " + fn);
  }

  function yanit(paket, code, data = null, isError = false) {
    const r = {type:isError ? "error":"success", action:paket.type, code};
    if (typeof paket.requestId === "string" && UUID.test(paket.requestId)) r.requestId = paket.requestId;
    if (isError) r.message = code;
    else r.data = data || {};
    return r;
  }
  const hata = (p, code) => yanit(p,code,null,true);
  function pending(username) {
    return db.cevrimdisiMesajlariGetir(username).filter(m=>m.targetType === "private");
  }
  function wireMesaj(m) {
    const sender = db.kullaniciGetir(m.sender);
    const rec = db.kullaniciGetir(m.targetId);
    return {
      type:"encrypted_message", messageId:m.messageId, clientMessageId:m.clientMessageId,
      sender:m.sender, senderId:sender?.user_id || null,
      recipientId:rec?.user_id || null, targetType:"private", targetId:m.targetId,
      ciphertext:m.ciphertext, iv:m.iv, authTag:m.authTag,
      encryptedKeys:m.encryptedKeys, messageHash:m.messageHash,
      signature:m.signature, createdAt:m.createdAt
    };
  }
  function isBase64(text, size = null) {
    if (typeof text !== "string" || !text.length || text.length > 40000 || !B64.test(text)) return false;
    const b=Buffer.from(text,"base64");
    return (size===null || b.length===size) && b.toString("base64")===text;
  }
  function islemYap(paket, kimlik) {
    if (paket.type === "list_pending_messages") {
      return {response:yanit(paket,"PENDING_MESSAGES_OK",{
        messages:pending(kimlik.username).map(wireMesaj)
      })};
    }
    if (paket.type === "message_ack") {
      if (typeof paket.messageId !== "string" || !UUID.test(paket.messageId))
        return {response:hata(paket,"INVALID_MESSAGE_ID")};
      const sonuc=db.teslimEdildiIsaretle(paket.messageId,kimlik.username);
      if (!sonuc?.ok) return {response:hata(paket,sonuc?.error || "ACK_FAILED")};
      return {response:yanit(paket,"ACK_RECORDED",{messageId:paket.messageId})};
    }
    if (paket.type !== "private_message") return {response:hata(paket,"UNSUPPORTED_MESSAGE_TYPE")};

    if (paket.sender !== undefined && paket.sender !== kimlik.username)
      return {response:hata(paket,"FORBIDDEN_SENDER")};
    if (typeof paket.recipientId !== "string" || !UUID.test(paket.recipientId))
      return {response:hata(paket,"INVALID_RECIPIENT_ID")};
    if (typeof paket.clientMessageId !== "string" || !UUID.test(paket.clientMessageId))
      return {response:hata(paket,"INVALID_CLIENT_MESSAGE_ID")};
    if (paket.targetType !== undefined && paket.targetType !== "private")
      return {response:hata(paket,"INVALID_TARGET_TYPE")};

    const alici = db.kullaniciGetirById(paket.recipientId);
    const gonderen = db.kullaniciGetirById(kimlik.userId);
    if (!alici || !gonderen) return {response:hata(paket,"USER_NOT_FOUND")};
    if (alici.user_id === gonderen.user_id) return {response:hata(paket,"INVALID_RECIPIENT")};
    if (paket.targetId !== undefined && paket.targetId !== alici.username)
      return {response:hata(paket,"TARGET_ID_MISMATCH")};
    if (db.engelliMi(gonderen.username,alici.username) || db.engelliMi(alici.username,gonderen.username))
      return {response:hata(paket,"USER_BLOCKED")};
    if (!gonderen.public_key_pem || !alici.public_key_pem)
      return {response:hata(paket,"PUBLIC_KEY_REQUIRED")};

    if (!isBase64(paket.ciphertext) || !isBase64(paket.iv,12) || !isBase64(paket.authTag,16)
      || !isBase64(paket.signature) || typeof paket.messageHash !== "string"
      || !/^[a-f0-9]{64}$/i.test(paket.messageHash)) {
      return {response:hata(paket,"INVALID_ENCRYPTED_PACKET")};
    }
    const keys=paket.encryptedKeys;
    if (!keys || typeof keys !== "object" || Array.isArray(keys))
      return {response:hata(paket,"INVALID_ENCRYPTED_KEYS")};
    const izinli=new Set([gonderen.username,alici.username]);
    if (!Object.hasOwn(keys,alici.username) ||
      Object.keys(keys).some(k=>!izinli.has(k) || !isBase64(keys[k]))) {
      return {response:hata(paket,"INVALID_ENCRYPTED_KEYS")};
    }
    if (mesajOzetiHesapla(paket.ciphertext,paket.iv,paket.authTag) !== paket.messageHash)
      return {response:hata(paket,"INVALID_MESSAGE_HASH")};

    let imzaGecerli=false;
    try {
      const imzaVerisi=imzaVerisiOlustur({
        messageHash:paket.messageHash, encryptedKeys:keys,
        sender:gonderen.username, targetType:"private", targetId:alici.username,
        clientMessageId:paket.clientMessageId
      });
      imzaGecerli=crypto.verify("sha256",Buffer.from(imzaVerisi,"utf8"),
        gonderen.public_key_pem,Buffer.from(paket.signature,"base64"));
    } catch (_) { imzaGecerli=false; }
    if (!imzaGecerli) return {response:hata(paket,"INVALID_SIGNATURE")};

    const r=db.mesajKaydet({
      messageId:crypto.randomUUID(), clientMessageId:paket.clientMessageId,
      sender:gonderen.username, targetType:"private", targetId:alici.username,
      ciphertext:paket.ciphertext, iv:paket.iv, authTag:paket.authTag,
      encryptedKeys:keys, messageHash:paket.messageHash,
      signature:paket.signature, recipients:[alici.username]
    });
    if (!r?.ok) return {response:hata(paket,r?.error || "MESSAGE_DB_ERROR")};

    // Daha once teslim edilmis veya engellemeyle iptal edilmis mesaji
    // tekrar gonderme. Bekleyen ayni mesaj ise yeniden iletilebilir.
    const bekleyen=pending(alici.username).find(x=>x.messageId===r.messageId);
    return {
      response:yanit(paket,"MESSAGE_STORED",{
        messageId:r.messageId, clientMessageId:paket.clientMessageId,
        duplicate:Boolean(r.duplicate), deliveryStatus:bekleyen ? "pending":"not_pending"
      }),
      aliciId:bekleyen ? alici.user_id : null,
      event:bekleyen ? wireMesaj(bekleyen) : null
    };
  }
  function bekleyenOlaylari(username) {return pending(username).map(wireMesaj);}
  return {islemYap,bekleyenOlaylari,komutlar:KOMUTLAR};
}
module.exports={mesajIslemleriOlustur};
