"use strict";

// 44.6B — Dogrulanmis WebSocket kullanicisindan E2EE genel yayin.
// Alicilar: gonderim aninda kayitli olan, gonderen disindaki ve gonderenle
// karsilikli engellemesi bulunmayan hesaplar (offline hesaplar DAHIL).
// Tek sifreli mesaj + alici basina ayri DB teslim kaydi.
// Sunucu mesaji COZMEZ. Bu modul tek basina WSS saglamaz.
const crypto = require("node:crypto");
const {mesajOzetiHesapla, imzaVerisiOlustur} = require("./guvenlik/sifreleme");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const B64 = /^(?:[a-zA-Z0-9+/]{4})*(?:[a-zA-Z0-9+/]{2}==|[a-zA-Z0-9+/]{3}=)?$/;
const KOMUTLAR = new Set(["broadcast"]);

function genelMesajIslemleriOlustur(db) {
  for (const fn of ["kullaniciGetir", "kullaniciGetirById", "tumKullanicilariGetir",
    "engelliMi", "mesajGetirByClientId", "mesajKaydet", "cevrimdisiMesajlariGetir"]) {
    if (typeof db?.[fn] !== "function") throw new TypeError("Eksik DB fonksiyonu: " + fn);
  }
  function yanit(p, code, data=null, error=false) {
    const result = {type:error?"error":"success", action:p.type, code};
    if (typeof p.requestId === "string" && UUID.test(p.requestId)) result.requestId = p.requestId;
    if (error) result.message = code; else result.data = data ?? {};
    return result;
  }
  const hata = (p, code) => ({response:yanit(p,code,null,true), deliveries:[]});
  function base64(s, bytes=null) {
    if (typeof s !== "string" || !s.length || s.length>40000 || !B64.test(s)) return false;
    const b=Buffer.from(s,"base64");
    return (bytes===null || b.length===bytes) && b.toString("base64")===s;
  }
  function engelliMi(sender, recipient) {
    return db.engelliMi(sender,recipient) || db.engelliMi(recipient,sender);
  }
  function wireMesaj(m, recipientId=null) {
    const sender=db.kullaniciGetir(m.sender);
    const event={type:"encrypted_message",messageId:m.messageId,
      clientMessageId:m.clientMessageId,sender:m.sender,
      senderId:sender?.user_id||null,targetType:"broadcast",targetId:null,
      ciphertext:m.ciphertext,iv:m.iv,authTag:m.authTag,
      encryptedKeys:m.encryptedKeys,messageHash:m.messageHash,
      signature:m.signature,createdAt:m.createdAt};
    if(recipientId) event.recipientId=recipientId;
    return event;
  }
  function bekleyenOlaylari(username) {
    const recipient=db.kullaniciGetir(username);
    if (!recipient) return [];
    return db.cevrimdisiMesajlariGetir(username)
      .filter(m=>m.targetType==="broadcast" && !engelliMi(m.sender,username))
      .map(m=>wireMesaj(m,recipient.user_id));
  }
  function islemYap(p, kimlik) {
    if(p.type!=="broadcast") return hata(p,"UNSUPPORTED_MESSAGE_TYPE");
    if(p.sender!==undefined && p.sender!==kimlik.username) return hata(p,"FORBIDDEN_SENDER");
    if(typeof p.clientMessageId!=="string" || !UUID.test(p.clientMessageId))
      return hata(p,"INVALID_CLIENT_MESSAGE_ID");
    if(p.targetType!==undefined && p.targetType!=="broadcast")
      return hata(p,"INVALID_TARGET_TYPE");
    if(p.targetId!==undefined && p.targetId!==null)
      return hata(p,"INVALID_TARGET_ID");
    if(p.recipientId!==undefined || p.groupId!==undefined)
      return hata(p,"INVALID_TARGET_ID");
    const sender=db.kullaniciGetirById(kimlik.userId);
    if(!sender?.public_key_pem || sender.username.toLowerCase()!==kimlik.username.toLowerCase())
      return hata(p,"PUBLIC_KEY_REQUIRED");
    if(!base64(p.ciphertext) || !base64(p.iv,12) || !base64(p.authTag,16) ||
       !base64(p.signature) || typeof p.messageHash!=="string" ||
       !/^[0-9a-f]{64}$/.test(p.messageHash))
      return hata(p,"INVALID_ENCRYPTED_PACKET");
    const keys=p.encryptedKeys;
    if(!keys || typeof keys!=="object" || Array.isArray(keys))
      return hata(p,"INVALID_ENCRYPTED_KEYS");
    if(Object.keys(keys).some(k=>!base64(keys[k])))
      return hata(p,"INVALID_ENCRYPTED_KEYS");
    if(mesajOzetiHesapla(p.ciphertext,p.iv,p.authTag)!==p.messageHash)
      return hata(p,"INVALID_MESSAGE_HASH");
    let valid=false;
    try {
      const data=imzaVerisiOlustur({messageHash:p.messageHash,
        encryptedKeys:keys,sender:sender.username,targetType:"broadcast",
        targetId:null,clientMessageId:p.clientMessageId});
      valid=crypto.verify("sha256",Buffer.from(data,"utf8"),
        sender.public_key_pem,Buffer.from(p.signature,"base64"));
    } catch (_) {valid=false;}
    if(!valid) return hata(p,"INVALID_SIGNATURE");

    // Onceki kayit mevcutsa alici listesini bugune gore yeniden hesaplama!
    // DB ayni ID/icerik denetimini yapacak; yalniz gercek pending alicilara iletilecek.
    const mevcutMu=Boolean(db.mesajGetirByClientId(sender.username,p.clientMessageId));
    let recipients=[];
    if(!mevcutMu) {
      const registered=db.tumKullanicilariGetir();
      recipients=registered.filter(u=>u.username.toLowerCase()!==sender.username.toLowerCase() &&
        !engelliMi(sender.username,u.username));
      if(!recipients.length) return hata(p,"NO_BROADCAST_RECIPIENTS");
      if(recipients.some(u=>!u.public_key_pem))
        return hata(p,"RECIPIENT_PUBLIC_KEY_REQUIRED");
      const allowed=new Set([sender.username,...recipients.map(u=>u.username)]);
      if(Object.keys(keys).some(k=>!allowed.has(k)) ||
         recipients.some(u=>!Object.hasOwn(keys,u.username)))
        return hata(p,"INVALID_ENCRYPTED_KEYS");
    }
    const stored=db.mesajKaydet({messageId:crypto.randomUUID(),
      clientMessageId:p.clientMessageId,sender:sender.username,
      targetType:"broadcast",targetId:null,
      ciphertext:p.ciphertext,iv:p.iv,authTag:p.authTag,
      encryptedKeys:keys,messageHash:p.messageHash,signature:p.signature,
      recipients:mevcutMu?[]:recipients.map(u=>u.username)});
    if(!stored?.ok) return hata(p,stored?.error||"MESSAGE_DB_ERROR");

    const deliveries=[];
    // Alici kapsaminda mesaj anindaki pending DB kayitlari ESASTIR.
    // Sonradan kaydolan, engellenen veya farkli ID'li kullaniciya iletilmez.
    const possibleNames=mevcutMu?Object.keys(keys).filter(u=>u!==sender.username):recipients.map(u=>u.username);
    for(const name of possibleNames) {
      if(engelliMi(sender.username,name)) continue;
      const user=db.kullaniciGetir(name);
      if(!user) continue;
      const pending=db.cevrimdisiMesajlariGetir(name)
        .find(m=>m.targetType==="broadcast" && m.messageId===stored.messageId);
      if(pending) deliveries.push({recipientId:user.user_id,
        event:wireMesaj(pending,user.user_id)});
    }
    return {response:yanit(p,"BROADCAST_STORED",{
      messageId:stored.messageId,clientMessageId:p.clientMessageId,
      duplicate:Boolean(stored.duplicate),recipientCount:mevcutMu?null:recipients.length}),
      deliveries};
  }
  return {islemYap,bekleyenOlaylari,komutlar:KOMUTLAR};
}
module.exports={genelMesajIslemleriOlustur};
