"use strict";
// 44.5B - Gercek SQLite + WebSocket + RSA imzali AES-GCM sifreli ozel mesaj
// Bu test SADECE yeni, gecici bir SQLite veritabani ve TEST RSA anahtarlari kullanir.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const WebSocket = require("ws");
const {sunucuBaslat} = require("./sunucu_44_8b4");
let tlsMalzeme = null;
const {mesajSifrele,mesajCoz} = require("./guvenlik/sifreleme");

const gecici=fs.mkdtempSync(path.join(__dirname,"__izole_44_5b_"));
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
  const db=ac(dbDosyasi);
  await db.baslat();db.tumKullanicilariCevrimdisiYap();
  const ackMs=180; // Sadece TEST icin kisa, gercek sunucunun varsayilani 30000 ms.
  sunucu=await sunucuBaslat({db,tls:tlsMalzeme,port:0,heartbeatMs:400,ackMs});
  const anon=await baglan(sunucu.port);
  anon.send(JSON.stringify({type:"block_user",userId:crypto.randomUUID()}));
  assert.equal((await alinacak(anon,x=>x.code==="NOT_AUTHENTICATED")).code,"NOT_AUTHENTICATED");
  await kapat(anon);
  console.log("[1/13] Oturumsuz engelleme reddedildi.");

  const a=await hesap(await baglan(sunucu.port),"teslim_a58",anahtarUret());
  const b=await hesap(await baglan(sunucu.port),"teslim_b58",anahtarUret());
  const c=await hesap(await baglan(sunucu.port),"teslim_c58",anahtarUret());
  console.log("[2/13] Uc test hesabi gercek SQLite ve RSA anahtarlariyla hazir.");

  const m1=sifreliOzelPaket(a,b,"Tekrar bekleyen 44.5B");
  const r1=await kod(a.ws,m1,"MESSAGE_STORED");
  const id1=r1.data.messageId;
  const ilk=await alinacak(b.ws,x=>x.type==="encrypted_message" && x.messageId===id1);
  assert.equal(mesajCoz(ilk,b.username,b.key.privateKey,a.key.publicKey,ilk).duzMetin,"Tekrar bekleyen 44.5B");
  console.log("[3/13] Gecerli imzali ve sifreli mesaj ilk kez iletildi.");

  const ikinci=await alinacak(b.ws,x=>x.type==="encrypted_message" && x.messageId===id1,ackMs*6);
  assert.deepEqual(ikinci,ilk,"Tekrar gonderimde sifreli paket/ID degismemeli");
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).filter(m=>m.messageId===id1).length,1);
  console.log("[4/13] ACK gelmeyince tek tekrar yapildi; mesaj/IV/imza ayni kaldi.");

  const u=await alinacak(a.ws,x=>x.type==="delivery_receipt" && x.messageId===id1 && x.status==="unconfirmed",ackMs*6);
  assert.equal(u.recipientId,b.userId);
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).some(m=>m.messageId===id1),true);
  await bekle(ackMs*2);
  assert.equal(b.ws._inbox.filter(x=>x.type==="encrypted_message" && x.messageId===id1).length,0);
  console.log("[5/13] Iki denemeden sonra unconfirmed; ucuncu deneme yok; DB pending korundu.");

  await kod(b.ws,{type:"message_ack",messageId:id1},"ACK_RECORDED");
  await alinacak(a.ws,x=>x.type==="delivery_receipt" && x.messageId===id1 && x.status==="delivered");
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).some(m=>m.messageId===id1),false);
  console.log("[6/13] Gec gelen ACK teslimi kesinlestirdi ve pending temizlendi.");

  const m2=sifreliOzelPaket(a,b,"Hemen ACK");
  const r2=await kod(a.ws,m2,"MESSAGE_STORED");
  await alinacak(b.ws,x=>x.type==="encrypted_message" && x.messageId===r2.data.messageId);
  await kod(b.ws,{type:"message_ack",messageId:r2.data.messageId},"ACK_RECORDED");
  await alinacak(a.ws,x=>x.type==="delivery_receipt" && x.messageId===r2.data.messageId && x.status==="delivered");
  await bekle(ackMs*2.5);
  assert.equal(b.ws._inbox.filter(x=>x.type==="encrypted_message" && x.messageId===r2.data.messageId).length,0);
  console.log("[7/13] ACK zamaninda gelince tekrar olmadi; delivered bildirildi.");

  const m3=sifreliOzelPaket(a,b,"Sahte ACK reddi");
  const r3=await kod(a.ws,m3,"MESSAGE_STORED");
  await alinacak(b.ws,x=>x.type==="encrypted_message" && x.messageId===r3.data.messageId);
  await kod(c.ws,{type:"message_ack",messageId:r3.data.messageId},"DELIVERY_NOT_FOUND");
  await alinacak(b.ws,x=>x.type==="encrypted_message" && x.messageId===r3.data.messageId,ackMs*6);
  await kod(b.ws,{type:"message_ack",messageId:r3.data.messageId},"ACK_RECORDED");
  await alinacak(a.ws,x=>x.type==="delivery_receipt" && x.messageId===r3.data.messageId && x.status==="delivered");
  console.log("[8/13] Ucuncu kisinin ACK'i reddedildi; asil alicinin ACK'i kabul edildi.");

  const m4=sifreliOzelPaket(a,b,"Yinelenen gonderim tek timer");
  const r4=await kod(a.ws,m4,"MESSAGE_STORED");
  await alinacak(b.ws,x=>x.type==="encrypted_message" && x.messageId===r4.data.messageId);
  const duplicate=await kod(a.ws,m4,"MESSAGE_STORED");
  assert.equal(duplicate.data.duplicate,true);
  assert.equal(duplicate.data.messageId,r4.data.messageId);
  await alinacak(b.ws,x=>x.type==="encrypted_message" && x.messageId===r4.data.messageId,ackMs*6);
  await kod(b.ws,{type:"message_ack",messageId:r4.data.messageId},"ACK_RECORDED");
  await alinacak(a.ws,x=>x.type==="delivery_receipt" && x.messageId===r4.data.messageId && x.status==="delivered");
  assert.equal(b.ws._inbox.filter(x=>x.type==="encrypted_message" && x.messageId===r4.data.messageId).length,0);
  console.log("[9/13] Ayni clientMessageId yeni timer veya fazla iletim acmadi.");

  await kapat(b.ws);await offlineBekle(db,b.username);
  const m5=sifreliOzelPaket(a,b,"Offline ACK testi");
  const r5=await kod(a.ws,m5,"MESSAGE_STORED");
  await bekle(ackMs*2.5);
  assert.equal(a.ws._inbox.filter(x=>x.type==="delivery_receipt" && x.messageId===r5.data.messageId && x.status==="unconfirmed").length,0);
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).some(m=>m.messageId===r5.data.messageId),true);
  console.log("[10/13] Offline mesaj DB'de bekledi; alici offline iken bos yere timeout bildirilmedi.");

  b.ws=await baglan(sunucu.port);
  await kod(b.ws,{type:"resume",token:b.token},"SESSION_RESUMED");
  const fromQueue=await alinacak(b.ws,x=>x.type==="encrypted_message" && x.messageId===r5.data.messageId);
  assert.equal(mesajCoz(fromQueue,b.username,b.key.privateKey,a.key.publicKey,fromQueue).duzMetin,"Offline ACK testi");
  await kod(b.ws,{type:"message_ack",messageId:r5.data.messageId},"ACK_RECORDED");
  await alinacak(a.ws,x=>x.type==="delivery_receipt" && x.messageId===r5.data.messageId && x.status==="delivered");
  console.log("[11/13] Resume ile bekleyen sifreli mesaj geldi; ACK ile teslim kaydi kapandi.");

  const mAB=sifreliOzelPaket(a,b,"A-B bekleyen iptal");
  const mBA=sifreliOzelPaket(b,a,"B-A bekleyen iptal");
  const ab=await kod(a.ws,mAB,"MESSAGE_STORED");
  await alinacak(b.ws,x=>x.type==="encrypted_message" && x.messageId===ab.data.messageId);
  const ba=await kod(b.ws,mBA,"MESSAGE_STORED");
  await alinacak(a.ws,x=>x.type==="encrypted_message" && x.messageId===ba.data.messageId);
  const block=await kod(b.ws,{type:"block_user",userId:a.userId},"USER_BLOCKED_OK");
  assert.deepEqual(new Set(block.data.cancelledMessageIds),new Set([ab.data.messageId,ba.data.messageId]));
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).some(m=>m.messageId===ab.data.messageId),false);
  assert.equal(db.cevrimdisiMesajlariGetir(a.username).some(m=>m.messageId===ba.data.messageId),false);
  await alinacak(a.ws,x=>x.type==="delivery_receipt" && x.messageId===ab.data.messageId && x.status==="cancelled");
  await alinacak(b.ws,x=>x.type==="delivery_receipt" && x.messageId===ba.data.messageId && x.status==="cancelled");
  await bekle(ackMs*2.5);
  assert.equal(b.ws._inbox.filter(x=>x.type==="encrypted_message" && x.messageId===ab.data.messageId).length,0);
  assert.equal(a.ws._inbox.filter(x=>x.type==="encrypted_message" && x.messageId===ba.data.messageId).length,0);
  console.log("[12/13] Engel, iki yonlu pending kayitlari ve aktif ACK timer'larini iptal etti.");

  await kod(b.ws,{type:"message_ack",messageId:ab.data.messageId},"DELIVERY_CANCELLED");
  await kod(a.ws,{type:"message_ack",messageId:ba.data.messageId},"DELIVERY_CANCELLED");
  await kod(b.ws,{type:"unblock_user",userId:a.userId},"USER_UNBLOCKED_OK");
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).some(m=>m.messageId===ab.data.messageId),false);
  const m6=sifreliOzelPaket(a,b,"Engel kalkti yeni mesaj");
  const r6=await kod(a.ws,m6,"MESSAGE_STORED");
  await alinacak(b.ws,x=>x.type==="encrypted_message" && x.messageId===r6.data.messageId);
  await kod(b.ws,{type:"message_ack",messageId:r6.data.messageId},"ACK_RECORDED");
  await alinacak(a.ws,x=>x.type==="delivery_receipt" && x.messageId===r6.data.messageId && x.status==="delivered");
  console.log("[13/13] Iptal ACK reddedildi; engel kaldirilinca yeni mesaj gitti, eski iptal dirilmedi.");
  console.log("\n44.5B ACK TEKRAR / ENGEL IPTALI: BASARILI (13/13)");
  console.log("Eski sunucu.js, deneme07 ve orijinal mesajlasma.db DEGISMEDI.");
}
(async()=>{
  try {await main();}
  catch(err){console.error("\n44.5B TEST BASARISIZ:",err.stack||err.message);process.exitCode=1;}
  finally{
    if(sunucu) await sunucu.kapat().catch(()=>{});
    for(const ws of sockets) if(ws.readyState!==WebSocket.CLOSED)ws.terminate();
    fs.rmSync(gecici,{recursive:true,force:true});
  }
})();
