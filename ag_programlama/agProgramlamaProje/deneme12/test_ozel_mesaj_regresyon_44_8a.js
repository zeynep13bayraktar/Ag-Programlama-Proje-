"use strict";
// 44.5A - Gercek SQLite + WebSocket + RSA imzali AES-GCM sifreli ozel mesaj
// Bu test SADECE yeni, gecici bir SQLite veritabani ve TEST RSA anahtarlari kullanir.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const WebSocket = require("ws");
const {sunucuBaslat} = require("./sunucu_44_8a");
let tlsMalzeme = null;
const {mesajSifrele,mesajCoz} = require("./guvenlik/sifreleme");

const gecici=fs.mkdtempSync(path.join(__dirname,"__izole_reg_mesaj_"));
const sockets=new Set();
let sunucu=null;
const bekle = ms => new Promise(r=>setTimeout(r,ms));

function inboxKur(ws) {
  ws._inbox=[];
  ws._waiters=[];
  ws.on("message",data=>{
    let paket;
    try {paket=JSON.parse(data.toString());}
    catch(e){paket={type:"parse_error",message:e.message};}
    const index=ws._waiters.findIndex(w=>w.test(paket));
    if(index>=0){const w=ws._waiters.splice(index,1)[0];clearTimeout(w.timer);w.resolve(paket);}
    else ws._inbox.push(paket);
  });
}
function alinacak(ws,test,sure=4500) {
  const index=ws._inbox.findIndex(test);
  if(index>=0) return Promise.resolve(ws._inbox.splice(index,1)[0]);
  return new Promise((resolve,reject)=>{
    const w={test,resolve,reject,timer:null};
    w.timer=setTimeout(()=>{
      const ix=ws._waiters.indexOf(w);
      if(ix>=0)ws._waiters.splice(ix,1);
      reject(new Error("Beklenen WebSocket cevabi gelmedi"));
    },sure);
    ws._waiters.push(w);
  });
}
async function baglan(port) {
  const ws=new WebSocket(`wss://127.0.0.1:${port}`, {ca:tlsMalzeme.ca, rejectUnauthorized:true});
  inboxKur(ws);
  await new Promise((resolve,reject)=>{
    ws.once("open",resolve);ws.once("error",reject);
  });
  sockets.add(ws);
  return ws;
}
async function istek(ws,paket) {
  const requestId=crypto.randomUUID();
  const gelen=alinacak(ws,x=>x.requestId===requestId);
  ws.send(JSON.stringify({...paket,requestId}));
  return gelen;
}
async function kod(ws,paket,code){
  const r=await istek(ws,paket);
  assert.equal(r.code,code,JSON.stringify(r));
  return r;
}
async function kapat(ws) {
  if(ws.readyState===WebSocket.CLOSED) return;
  const p=new Promise(resolve=>ws.once("close",resolve));
  if(ws.readyState===WebSocket.OPEN) ws.close(); else ws.terminate();
  await Promise.race([p, bekle(3000).then(()=>{throw new Error("WebSocket kapanmadi")})]);
}
async function offlineBekle(db,username){
  const bitis=Date.now()+2000;
  while(Date.now()<bitis){
    if(db.kullaniciGetir(username)?.is_online===0) return;
    await bekle(20);
  }
  assert.equal(db.kullaniciGetir(username)?.is_online,0,"Offline DB durumu guncellenmedi");
}
function anahtarUret(){
  const k=crypto.generateKeyPairSync("rsa",{modulusLength:2048,
    publicKeyEncoding:{type:"spki",format:"pem"},
    privateKeyEncoding:{type:"pkcs8",format:"pem"}});
  return k;
}
function sifreliOzelPaket(gonderen,alici,duzMetin,clientMessageId=crypto.randomUUID()) {
  const data=mesajSifrele(duzMetin,{[alici.username]:alici.key.publicKey},
    gonderen.key.privateKey,{
      sender:gonderen.username,targetType:"private",
      targetId:alici.username,clientMessageId
    });
  return {
    type:"private_message",recipientId:alici.userId,clientMessageId,...data
  };
}
async function hesap(ws,username,key){
  const r=await kod(ws,{type:"register",username,password:"Izole_TestParolasi_"+username,
    publicKey:key.publicKey},"ACCOUNT_CREATED");
  return {ws,username,userId:r.data.user.userId,token:r.data.token,key};
}
function ac(dbDosyasi) {
  delete require.cache[require.resolve(dbDosyasi)];
  return require(dbDosyasi);
}
async function main(){
  const v=path.join(gecici,"veritabani"),g=path.join(gecici,"guvenlik");
  fs.mkdirSync(v);fs.mkdirSync(g);
  const dbDosyasi=path.join(v,"db.js");
  fs.copyFileSync(path.join(__dirname,"veritabani","db.js"),dbDosyasi);
  fs.copyFileSync(path.join(__dirname,"guvenlik","sifreleme.js"),path.join(g,"sifreleme.js"));
  fs.copyFileSync(path.join(__dirname,"guvenlik","sertifika.js"),path.join(g,"sertifika.js"));
  tlsMalzeme=require(path.join(g,"sertifika.js")).sunucuSertifikasiHazirla();
  let db=ac(dbDosyasi);
  await db.baslat();db.tumKullanicilariCevrimdisiYap();
  sunucu=await sunucuBaslat({db,tls:tlsMalzeme,port:0,heartbeatMs:300});

  const wsA=await baglan(sunucu.port);
  await kod(wsA,{type:"private_message"},"NOT_AUTHENTICATED");
  console.log("[1/12] Girissiz sifreli mesaj reddedildi.");

  const a=await hesap(wsA,"ozel_a55",anahtarUret());
  const b=await hesap(await baglan(sunucu.port),"ozel_b55",anahtarUret());
  const c=await hesap(await baglan(sunucu.port),"ozel_c55",anahtarUret());
  assert.equal(
    db.kullaniciGetir(a.username).public_key_pem.trimEnd(),
    a.key.publicKey.trimEnd()
  );
  console.log("[2/12] Uc TEST hesabi ve kullanici acik anahtarlari gercek DB'de.");

  await kod(a.ws,{type:"private_message",recipientId:"uydurma",clientMessageId:crypto.randomUUID()},"INVALID_RECIPIENT_ID");
  await kod(a.ws,{type:"private_message",sender:b.username,recipientId:b.userId},"FORBIDDEN_SENDER");
  console.log("[3/12] Hedef UUID dogrulamasi ve gonderen taklidi engellendi.");

  const ilk=sifreliOzelPaket(a,b,"44.5A sifreli test mesaji");
  const kayit=await kod(a.ws,ilk,"MESSAGE_STORED");
  assert.equal(kayit.data.duplicate,false);
  assert.equal(kayit.data.deliveryStatus,"pending");
  const alinan=await alinacak(b.ws,x=>x.type==="encrypted_message" &&
    x.clientMessageId===ilk.clientMessageId);
  assert.equal(alinan.senderId,a.userId);
  assert.equal(alinan.recipientId,b.userId);
  assert.equal(alinan.messageId,kayit.data.messageId);
  const coz=mesajCoz(alinan,b.username,b.key.privateKey,a.key.publicKey,alinan);
  assert.equal(coz.duzMetin,"44.5A sifreli test mesaji");
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).length,1);
  console.log("[4/12] Imzali AES-GCM ozel mesaj DB'ye kaydedildi ve canli iletildi.");

  const bozukHash={...sifreliOzelPaket(a,b,"baska mesaj"),messageHash:"0".repeat(64)};
  await kod(a.ws,bozukHash,"INVALID_MESSAGE_HASH");
  const kotu=sifreliOzelPaket(a,b,"imza degistirildi");
  kotu.signature=Buffer.alloc(256).toString("base64");
  await kod(a.ws,kotu,"INVALID_SIGNATURE");
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).length,1);
  console.log("[5/12] Hash ve imza bozuksa mesaja DB kaydi acilmadi.");

  await kod(c.ws,{type:"message_ack",messageId:kayit.data.messageId},"DELIVERY_NOT_FOUND");
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).length,1);
  console.log("[6/12] Ucuncu kisi baskasinin mesajini ACK'leyemedi.");

  await kod(b.ws,{type:"message_ack",messageId:kayit.data.messageId},"ACK_RECORDED");
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).length,0);
  console.log("[7/12] Gercek alici ACK'ledi; pending teslim kaydi temizlendi.");

  const tekrar=await kod(a.ws,ilk,"MESSAGE_STORED");
  assert.equal(tekrar.data.duplicate,true);
  assert.equal(tekrar.data.messageId,kayit.data.messageId);
  assert.equal(tekrar.data.deliveryStatus,"not_pending");
  const cakis=sifreliOzelPaket(a,b,"FARKLI sifreli veri",ilk.clientMessageId);
  await kod(a.ws,cakis,"MESSAGE_ID_CONFLICT");
  console.log("[8/12] Tekrarda ayni ID korundu, farkli icerik catisma verdi.");

  await kapat(b.ws);
  await offlineBekle(db,b.username);
  const ikinci=sifreliOzelPaket(a,b,"offline sifreli mesaj");
  const offline=await kod(a.ws,ikinci,"MESSAGE_STORED");
  assert.equal(offline.data.deliveryStatus,"pending");
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).length,1);
  assert.ok(fs.statSync(path.join(v,"mesajlasma.db")).size>0);
  console.log("[9/12] Alici offline iken sifreli mesaj kalici DB'ye yazildi.");

  await kapat(a.ws);await kapat(c.ws);
  await sunucu.kapat();sunucu=null;
  db=ac(dbDosyasi);await db.baslat();db.tumKullanicilariCevrimdisiYap();
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).length,1);
  sunucu=await sunucuBaslat({db,tls:tlsMalzeme,port:0,heartbeatMs:300});
  const yeniden=await baglan(sunucu.port);
  await kod(yeniden,{type:"resume",token:b.token},"SESSION_RESUMED");
  const teslim=await alinacak(yeniden,x=>x.type==="encrypted_message" &&
    x.clientMessageId===ikinci.clientMessageId);
  assert.equal(teslim.messageId,offline.data.messageId);
  assert.equal(mesajCoz(teslim,b.username,b.key.privateKey,a.key.publicKey,teslim).duzMetin,
    "offline sifreli mesaj");
  console.log("[10/12] SQLite yeniden acilinca offline paket resume ile aynen geldi.");

  await kod(yeniden,{type:"message_ack",messageId:teslim.messageId},"ACK_RECORDED");
  assert.equal((await kod(yeniden,{type:"list_pending_messages"},"PENDING_MESSAGES_OK")).data.messages.length,0);
  console.log("[11/12] Yeniden baglanma sonrasi ACK DB'ye islendi; kuyruk bos.");

  // Blok kurali hem gonderim aninda denetlenir, hem bekleyen iki tarafli
  // teslim kayıtlarini DB tarafinda iptal eder.
  db.kullaniciEngelle(b.username,a.username);
  const tekrarBagli=await baglan(sunucu.port);
  await kod(tekrarBagli,{type:"resume",token:a.token},"SESSION_RESUMED");
  await kod(tekrarBagli,sifreliOzelPaket(a,b,"bloklu deneme"),"USER_BLOCKED");
  await kod(yeniden,sifreliOzelPaket(b,a,"ters bloklu deneme"),"USER_BLOCKED");
  console.log("[12/12] Engelleme iki yonde de yeni ozel mesajlari reddetti.");
  console.log("\n44.5A GERCEK SQLITE + SIFRELI OZEL MESAJ/ACK: BASARILI (12/12)");
  console.log("Eski sunucu.js, deneme06 ve gercek mesajlasma.db DEGISMEDI.");
}
(async()=>{
  try {await main();}
  catch(err){console.error("\n44.5A TEST BASARISIZ:",err.stack||err.message);process.exitCode=1;}
  finally{
    if(sunucu) await sunucu.kapat().catch(()=>{});
    for(const ws of sockets) if(ws.readyState!==WebSocket.CLOSED)ws.terminate();
    fs.rmSync(gecici,{recursive:true,force:true});
  }
})();
