"use strict";
// 44.6B - Gercek SQLite ve WebSocket uzerinde sifreli GENEL YAYIN.
// SADECE sahte test kullanicilari. DB __dirname altinda izole olusur.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const WebSocket=require("ws");
const {sunucuBaslat}=require("./sunucu_44_8a2");
let tlsMalzeme = null;
const {mesajSifrele,mesajCoz}=require("./guvenlik/sifreleme");
const gecici=fs.mkdtempSync(path.join(__dirname,"__izole_44_6b_"));
const sockets=new Set();
let sunucu=null;
const bekle=ms=>new Promise(r=>setTimeout(r,ms));

function inboxKur(ws){
  ws._inbox=[];ws._waiters=[];
  ws.on("message",raw=>{
    let pkt;try{pkt=JSON.parse(raw.toString());}catch(e){pkt={type:"parse_error",message:e.message};}
    const ix=ws._waiters.findIndex(w=>w.test(pkt));
    if(ix>=0){const w=ws._waiters.splice(ix,1)[0];clearTimeout(w.timer);w.resolve(pkt);}
    else ws._inbox.push(pkt);
  });
}
function al(ws,test,timeout=5000){
  const ix=ws._inbox.findIndex(test);
  if(ix>=0)return Promise.resolve(ws._inbox.splice(ix,1)[0]);
  return new Promise((resolve,reject)=>{
    const w={test,resolve,reject,timer:null};
    w.timer=setTimeout(()=>{
      const i=ws._waiters.indexOf(w);if(i>=0)ws._waiters.splice(i,1);
      const seen=ws._inbox.map(p=>({type:p.type,code:p.code,requestId:p.requestId}));
      reject(new Error("Beklenen WS paketi gelmedi. Gelen: "+JSON.stringify(seen)));
    },timeout);
    ws._waiters.push(w);
  });
}
async function baglan(port){
  const ws=new WebSocket(`wss://127.0.0.1:${port}`, {ca:tlsMalzeme.ca, rejectUnauthorized:true});inboxKur(ws);
  await new Promise((resolve,reject)=>{ws.once("open",resolve);ws.once("error",reject);});
  sockets.add(ws);return ws;
}
async function istek(ws,p){
  const requestId=crypto.randomUUID();
  const promise=al(ws,x=>x.requestId===requestId);
  ws.send(JSON.stringify({...p,requestId}));
  return promise;
}
async function kod(ws,p,code){
  const res=await istek(ws,p);
  assert.equal(res.code,code,JSON.stringify(res));return res;
}
async function kapat(ws){
  if(ws.readyState===WebSocket.CLOSED)return;
  const done=new Promise(r=>ws.once("close",r));
  if(ws.readyState===WebSocket.OPEN)ws.close();else ws.terminate();
  await Promise.race([done,bekle(3000).then(()=>{throw new Error("Socket kapanmadi");})]);
}
async function offlineBekle(db,username){
  for(let i=0;i<150;i++){
    if(db.kullaniciGetir(username)?.is_online===0)return;
    await bekle(20);
  }
  assert.equal(db.kullaniciGetir(username)?.is_online,0);
}
function anahtarUret(){return crypto.generateKeyPairSync("rsa",{
  modulusLength:2048,publicKeyEncoding:{type:"spki",format:"pem"},
  privateKeyEncoding:{type:"pkcs8",format:"pem"}});}
async function hesap(username){
  const key=anahtarUret(),ws=await baglan(sunucu.port);
  const r=await kod(ws,{type:"register",username,
    password:"IzoleBroadcastParolasi_"+username,publicKey:key.publicKey},"ACCOUNT_CREATED");
  return {ws,username,userId:r.data.user.userId,token:r.data.token,key};
}
function yayinPaketi(sender,recipients,text,clientMessageId=crypto.randomUUID()){
  const keys=Object.fromEntries(recipients.map(u=>[u.username,u.key.publicKey]));
  const encrypted=mesajSifrele(text,keys,sender.key.privateKey,
    {sender:sender.username,targetType:"broadcast",targetId:null,clientMessageId});
  return {type:"broadcast",clientMessageId,...encrypted};
}
function cozum(ev,recipient,sender){
  return mesajCoz(ev,recipient.username,recipient.key.privateKey,sender.key.publicKey,ev).duzMetin;
}
function ac(p){delete require.cache[require.resolve(p)];return require(p);}
function pending(db,username,type="broadcast"){
  return db.cevrimdisiMesajlariGetir(username).filter(m=>m.targetType===type);
}

async function main(){
  const v=path.join(gecici,"veritabani"),g=path.join(gecici,"guvenlik");
  fs.mkdirSync(v);fs.mkdirSync(g);
  const dbFile=path.join(v,"db.js");
  fs.copyFileSync(path.join(__dirname,"veritabani","db.js"),dbFile);
  fs.copyFileSync(path.join(__dirname,"guvenlik","sifreleme.js"),path.join(g,"sifreleme.js"));
  fs.copyFileSync(path.join(__dirname,"guvenlik","sertifika.js"),path.join(g,"sertifika.js"));
  tlsMalzeme=require(path.join(g,"sertifika.js")).sunucuSertifikasiHazirla();
  let db=ac(dbFile);await db.baslat();db.tumKullanicilariCevrimdisiYap();
  sunucu=await sunucuBaslat({db,tls:tlsMalzeme,port:0,heartbeatMs:500,ackMs:10000});

  const anon=await baglan(sunucu.port);
  anon.send(JSON.stringify({type:"broadcast",clientMessageId:crypto.randomUUID()}));
  await al(anon,x=>x.code==="NOT_AUTHENTICATED");await kapat(anon);
  console.log("[1/14] Oturumsuz genel yayin reddedildi.");

  const a=await hesap("yayin_a70"),b=await hesap("yayin_b70"),
    c=await hesap("yayin_c70"),d=await hesap("yayin_d70");
  console.log("[2/14] Dort gercek SQLite hesabi ve RSA test anahtari olusturuldu.");

  const spoof=yayinPaketi(a,[b,c,d],"sahte gonderici");spoof.sender="baska_kisi";
  await kod(a.ws,spoof,"FORBIDDEN_SENDER");
  const hedef=yayinPaketi(a,[b,c,d],"yasak hedef");hedef.targetId="baska_hedef";
  await kod(a.ws,hedef,"INVALID_TARGET_ID");
  console.log("[3/14] Gonderen taklidi ve hedef dayatma reddedildi.");

  const invalid=yayinPaketi(a,[b,c],"eksik anahtar");
  await kod(a.ws,invalid,"INVALID_ENCRYPTED_KEYS");
  const badSig=yayinPaketi(a,[b,c,d],"yanlis imza");badSig.signature=Buffer.from("BOZUK").toString("base64");
  await kod(a.ws,badSig,"INVALID_SIGNATURE");
  const badHash=yayinPaketi(a,[b,c,d],"yanlis hash");badHash.messageHash="0".repeat(64);
  await kod(a.ws,badHash,"INVALID_MESSAGE_HASH");
  console.log("[4/14] Eksik anahtar, bozuk imza ve hatali hash reddedildi.");

  await kod(a.ws,{type:"block_user",userId:d.userId},"USER_BLOCKED_OK");
  const p1=yayinPaketi(a,[b,c],"Sifreli genel merhaba!");
  const r1=await kod(a.ws,p1,"BROADCAST_STORED");
  const id1=r1.data.messageId;
  assert.equal(r1.data.recipientCount,2);
  assert.equal(pending(db,d.username).length,0);
  const evB=await al(b.ws,x=>x.type==="encrypted_message"&&x.messageId===id1);
  const evC=await al(c.ws,x=>x.type==="encrypted_message"&&x.messageId===id1);
  assert.equal(cozum(evB,b,a),"Sifreli genel merhaba!");
  assert.equal(cozum(evC,c,a),"Sifreli genel merhaba!");
  assert.equal(evB.targetType,"broadcast");assert.equal(evB.targetId,null);
  console.log("[5/14] Genel yayin iki aliciya sifreli iletildi; engellenen haric tutuldu.");

  await kod(b.ws,{type:"message_ack",messageId:id1},"ACK_RECORDED");
  const receipt=await al(a.ws,x=>x.type==="delivery_receipt"&&x.messageId===id1&&x.recipientId===b.userId&&x.status==="delivered");
  assert.equal(receipt.messageType,"broadcast");
  assert.equal(pending(db,b.username).some(m=>m.messageId===id1),false);
  assert.equal(pending(db,c.username).some(m=>m.messageId===id1),true);
  console.log("[6/14] Bir alicinin ACK'si diger alicinin bekleyen kaydini etkilemedi.");

  await kapat(c.ws);await offlineBekle(db,c.username);
  const p2=yayinPaketi(a,[b,c],"C offline iken genel yayin");
  const r2=await kod(a.ws,p2,"BROADCAST_STORED");
  const evB2=await al(b.ws,x=>x.type==="encrypted_message"&&x.messageId===r2.data.messageId);
  assert.equal(cozum(evB2,b,a),"C offline iken genel yayin");
  await kod(b.ws,{type:"message_ack",messageId:r2.data.messageId},"ACK_RECORDED");
  await al(a.ws,x=>x.type==="delivery_receipt"&&x.messageId===r2.data.messageId&&x.recipientId===b.userId);
  assert.equal(pending(db,c.username).length,2);
  console.log("[7/14] Offline kullanicinin iki genel yayini SQLite'da bekledi.");

  await kapat(a.ws);await kapat(b.ws);await kapat(d.ws);
  await sunucu.kapat();sunucu=null;
  db=ac(dbFile);await db.baslat();db.tumKullanicilariCevrimdisiYap();
  sunucu=await sunucuBaslat({db,tls:tlsMalzeme,port:0,heartbeatMs:500,ackMs:10000});
  a.ws=await baglan(sunucu.port);b.ws=await baglan(sunucu.port);
  c.ws=await baglan(sunucu.port);d.ws=await baglan(sunucu.port);
  await kod(a.ws,{type:"resume",token:a.token},"SESSION_RESUMED");
  await kod(b.ws,{type:"resume",token:b.token},"SESSION_RESUMED");
  await kod(d.ws,{type:"resume",token:d.token},"SESSION_RESUMED");
  await kod(c.ws,{type:"resume",token:c.token},"SESSION_RESUMED");
  const back1=await al(c.ws,x=>x.type==="encrypted_message"&&x.messageId===id1);
  const back2=await al(c.ws,x=>x.type==="encrypted_message"&&x.messageId===r2.data.messageId);
  assert.equal(cozum(back1,c,a),"Sifreli genel merhaba!");
  assert.equal(cozum(back2,c,a),"C offline iken genel yayin");
  await kod(c.ws,{type:"message_ack",messageId:id1},"ACK_RECORDED");
  await kod(c.ws,{type:"message_ack",messageId:r2.data.messageId},"ACK_RECORDED");
  assert.equal(pending(db,c.username).length,0);
  console.log("[8/14] DB yeniden acildi; iki offline yayin resume ve ACK ile teslim edildi.");

  const same=await kod(a.ws,p1,"BROADCAST_STORED");
  assert.equal(same.data.duplicate,true);assert.equal(same.data.messageId,id1);
  assert.equal(pending(db,b.username).length,0);
  console.log("[9/14] Ayni clientMessageId ve ayni sifreli paket yeni kayit acmadi.");
  const diff=yayinPaketi(a,[b,c],"FARKLI",p1.clientMessageId);
  await kod(a.ws,diff,"MESSAGE_ID_CONFLICT");
  console.log("[10/14] Ayni clientMessageId ile farkli icerik reddedildi.");

  const e=await hesap("yayin_e70");
  assert.equal(pending(db,e.username).length,0);
  const sameAfter=await kod(a.ws,p1,"BROADCAST_STORED");
  assert.equal(sameAfter.data.duplicate,true);
  assert.equal(pending(db,e.username).length,0);
  console.log("[11/14] Sonradan kaydolan kullanici eski genel yayinin alicisi olmadi.");

  const missing=yayinPaketi(a,[b,c],"Yeni kullanici eksik");
  await kod(a.ws,missing,"INVALID_ENCRYPTED_KEYS");
  const p3=yayinPaketi(a,[b,c,e],"Yeni kullanici da aliyor");
  const r3=await kod(a.ws,p3,"BROADCAST_STORED");
  assert.equal(r3.data.recipientCount,3);
  const evE=await al(e.ws,x=>x.type==="encrypted_message"&&x.messageId===r3.data.messageId);
  assert.equal(cozum(evE,e,a),"Yeni kullanici da aliyor");
  assert.equal(pending(db,d.username).length,0);
  for(const recipient of [b,c]) await al(recipient.ws,x=>x.type==="encrypted_message"&&x.messageId===r3.data.messageId);
  for(const recipient of [b,c,e]) await kod(recipient.ws,{type:"message_ack",messageId:r3.data.messageId},"ACK_RECORDED");
  console.log("[12/14] Yeni uye icin anahtar zorunlu; anahtar gelince yayin teslim edildi.");

  await kod(a.ws,{type:"unblock_user",userId:d.userId},"USER_UNBLOCKED_OK");
  const oldKeys=yayinPaketi(a,[b,c,e],"Engel kalkinca D anahtari eksik");
  await kod(a.ws,oldKeys,"INVALID_ENCRYPTED_KEYS");
  const p4=yayinPaketi(a,[b,c,d,e],"Engel kalkti, D de aliyor");
  const r4=await kod(a.ws,p4,"BROADCAST_STORED");
  assert.equal(r4.data.recipientCount,4);
  const evD=await al(d.ws,x=>x.type==="encrypted_message"&&x.messageId===r4.data.messageId);
  assert.equal(cozum(evD,d,a),"Engel kalkti, D de aliyor");
  for(const recipient of [b,c,e]) await al(recipient.ws,x=>x.type==="encrypted_message"&&x.messageId===r4.data.messageId);
  for(const recipient of [b,c,d,e]) await kod(recipient.ws,{type:"message_ack",messageId:r4.data.messageId},"ACK_RECORDED");
  console.log("[13/14] Engel kalkinca alici kapsami guncellendi ve D mesaji cozdu.");

  assert.equal(pending(db,b.username).length,0);
  assert.equal(pending(db,c.username).length,0);
  assert.equal(pending(db,d.username).length,0);
  assert.equal(pending(db,e.username).length,0);
  assert.equal(db.butunlukDenetimiYap().every(x=>x.butunlukGecerli),true);
  console.log("[14/14] Tum ACK kayitlari kapandi; mesaj butunlugu denetimi basarili.");

  console.log("\n44.6B GERCEK SQLITE + SIFRELI GENEL YAYIN: BASARILI (14/14)");
  console.log("Ana sunucu.js, deneme09 ve asil mesajlasma.db DEGISMEDI.");
}
(async()=>{
  try{await main();}
  catch(err){console.error("\n44.6B TEST BASARISIZ:",err.stack||err.message);process.exitCode=1;}
  finally{
    for(const ws of sockets) if(ws.readyState!==WebSocket.CLOSED)ws.terminate();
    if(sunucu) await sunucu.kapat();
    fs.rmSync(gecici,{recursive:true,force:true});
  }
})();
