"use strict";

// 44.6A: E2EE sifreli GRUP mesajini dogrula, kalici kaydet, alici bazinda ilet.
// Grup mesajlari, o andaki grupta bulunan alicilar icin ayri RSA-sarilmis
// AES anahtarlarini tasir. Sunucu duz metni ASLA cozmez.
const crypto = require("node:crypto");
const {mesajOzetiHesapla, imzaVerisiOlustur} = require("./guvenlik/sifreleme");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const B64 = /^(?:[a-zA-Z0-9+/]{4})*(?:[a-zA-Z0-9+/]{2}==|[a-zA-Z0-9+/]{3}=)?$/;
const KOMUTLAR = new Set(["group_message"]);

function grupMesajIslemleriOlustur(db) {
  for (const fn of ["kullaniciGetir", "kullaniciGetirById", "grupDurumuGetir",
    "mesajKaydet", "mesajGetirByClientId", "cevrimdisiMesajlariGetir"]) {
    if (typeof db?.[fn] !== "function") throw new TypeError("Eksik DB fonksiyonu: " + fn);
  }
  const yanit=(p,code,data,error=false)=>{
    const r={type:error?"error":"success",action:p.type,code};
    if(typeof p.requestId==="string" && UUID.test(p.requestId)) r.requestId=p.requestId;
    if(error) r.message=code; else r.data=data||{};
    return r;
  };
  const hata=(p,code)=>({response:yanit(p,code,null,true),deliveries:[]});
  function base64(s,bytes=null){
    if(typeof s!=="string" || !s.length || s.length>40000 || !B64.test(s))return false;
    const buf=Buffer.from(s,"base64");
    return (bytes===null || buf.length===bytes) && buf.toString("base64")===s;
  }
  function wireMesaj(m, recipientId=null) {
    const sender=db.kullaniciGetir(m.sender);
    const grup=db.grupDurumuGetir(m.targetId);
    const ev={type:"encrypted_message",messageId:m.messageId,
      clientMessageId:m.clientMessageId,sender:m.sender,
      senderId:sender?.user_id||null,targetType:"group",targetId:m.targetId,
      groupId:m.targetId,groupName:grup?.groupName||null,
      ciphertext:m.ciphertext,iv:m.iv,authTag:m.authTag,
      encryptedKeys:m.encryptedKeys,messageHash:m.messageHash,
      signature:m.signature,createdAt:m.createdAt};
    if(recipientId) ev.recipientId=recipientId;
    return ev;
  }
  function bekleyenOlaylari(username){
    const alici=db.kullaniciGetir(username);
    if(!alici) return [];
    return db.cevrimdisiMesajlariGetir(username)
      .filter(m=>m.targetType==="group")
      .map(m=>wireMesaj(m,alici.user_id));
  }
  function islemYap(paket,kimlik){
    if(paket.type!=="group_message")return hata(paket,"UNSUPPORTED_MESSAGE_TYPE");
    if(paket.sender!==undefined && paket.sender!==kimlik.username)
      return hata(paket,"FORBIDDEN_SENDER");
    if(typeof paket.groupId!=="string" || !UUID.test(paket.groupId))
      return hata(paket,"INVALID_GROUP_ID");
    if(typeof paket.clientMessageId!=="string" || !UUID.test(paket.clientMessageId))
      return hata(paket,"INVALID_CLIENT_MESSAGE_ID");
    if(paket.targetType!==undefined && paket.targetType!=="group")
      return hata(paket,"INVALID_TARGET_TYPE");
    if(paket.targetId!==undefined && paket.targetId!==paket.groupId)
      return hata(paket,"TARGET_ID_MISMATCH");
    const grup=db.grupDurumuGetir(paket.groupId);
    if(!grup || !grup.members.some(m=>m.username.toLowerCase()===kimlik.username.toLowerCase()))
      return hata(paket,"GROUP_NOT_FOUND");
    const sender=db.kullaniciGetirById(kimlik.userId);
    if(!sender?.public_key_pem || sender.username.toLowerCase()!==kimlik.username.toLowerCase())
      return hata(paket,"PUBLIC_KEY_REQUIRED");
    if(!base64(paket.ciphertext) || !base64(paket.iv,12) ||
       !base64(paket.authTag,16) || !base64(paket.signature) ||
       typeof paket.messageHash!=="string" || !/^[0-9a-f]{64}$/i.test(paket.messageHash))
      return hata(paket,"INVALID_ENCRYPTED_PACKET");
    const keys=paket.encryptedKeys;
    if(!keys || typeof keys!=="object" || Array.isArray(keys))
      return hata(paket,"INVALID_ENCRYPTED_KEYS");
    if(mesajOzetiHesapla(paket.ciphertext,paket.iv,paket.authTag)!==paket.messageHash)
      return hata(paket,"INVALID_MESSAGE_HASH");
    // Imzali paket, grup/mesaj ID'si ve alici-anahtar haritasiyla baglidir.
    let imzaGecerli=false;
    try {
      const data=imzaVerisiOlustur({messageHash:paket.messageHash,
        encryptedKeys:keys,sender:sender.username,targetType:"group",
        targetId:paket.groupId,clientMessageId:paket.clientMessageId});
      imzaGecerli=crypto.verify("sha256",Buffer.from(data,"utf8"),
        sender.public_key_pem,Buffer.from(paket.signature,"base64"));
    }catch(_){ imzaGecerli=false; }
    if(!imzaGecerli)return hata(paket,"INVALID_SIGNATURE");

    // Daha once ayni ID ile kaydedilmis paket: grup uyeligi degismis
    // olabilir. Mevcut kaydin bicimini DB karsilastirsin; YENI alici ekleme.
    const mevcut=db.mesajGetirByClientId(sender.username,paket.clientMessageId);
    const mevcutMu=Boolean(mevcut);
    const aktifUyeler=grup.members.map(m=>m.username);
    const alicilar=aktifUyeler.filter(u=>u.toLowerCase()!==sender.username.toLowerCase());
    if(!mevcutMu) {
      if(alicilar.length===0)return hata(paket,"NO_GROUP_RECIPIENTS");
      const izinli=new Set(aktifUyeler);
      if(Object.keys(keys).some(k=>!izinli.has(k) || !base64(keys[k])) ||
         alicilar.some(u=>!Object.hasOwn(keys,u)))
        return hata(paket,"INVALID_ENCRYPTED_KEYS");
      if(alicilar.some(u=>!db.kullaniciGetir(u)?.public_key_pem))
        return hata(paket,"RECIPIENT_PUBLIC_KEY_REQUIRED");
    }

    const r=db.mesajKaydet({messageId:crypto.randomUUID(),
      clientMessageId:paket.clientMessageId,sender:sender.username,
      targetType:"group",targetId:paket.groupId,
      ciphertext:paket.ciphertext,iv:paket.iv,authTag:paket.authTag,
      encryptedKeys:keys,messageHash:paket.messageHash,signature:paket.signature,
      recipients:mevcutMu?[]:alicilar});
    if(!r?.ok)return hata(paket,r?.error||"MESSAGE_DB_ERROR");
    const deliveries=[];
    // Sadece bu mesaj icin DB'de gercekten pending olan alicilar.
    // Boylece eski mesaj tekrariyla yeni grup uyesine paket verilmez.
    const aliciAdlari=mevcutMu ? Object.keys(keys).filter(u=>u!==sender.username) : alicilar;
    for(const username of aliciAdlari) {
      const user=db.kullaniciGetir(username);
      if(!user)continue;
      const pending=db.cevrimdisiMesajlariGetir(username)
        .find(m=>m.targetType==="group" && m.messageId===r.messageId);
      if(pending)deliveries.push({recipientId:user.user_id,
        event:wireMesaj(pending,user.user_id)});
    }
    return {response:yanit(paket,"GROUP_MESSAGE_STORED",{
      messageId:r.messageId,clientMessageId:paket.clientMessageId,
      groupId:paket.groupId,duplicate:Boolean(r.duplicate),
      recipientCount:mevcutMu?null:alicilar.length}),deliveries};
  }
  return {islemYap,bekleyenOlaylari,komutlar:KOMUTLAR};
}
module.exports={grupMesajIslemleriOlustur};
