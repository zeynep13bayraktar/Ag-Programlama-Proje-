"use strict";
// 44.6A: Gercek SQLite + WebSocket + sifreli GRUP mesaji.
// Yalnizca SAHTE test hesaplari; asil mesajlasma.db kullanilmaz.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const WebSocket=require("ws");
const {sunucuBaslat}=require("./sunucu_44_8b1");
let tlsMalzeme = null;
const {mesajSifrele,mesajCoz}=require("./guvenlik/sifreleme");
const gecici=fs.mkdtempSync(path.join(__dirname,"__izole_44_6a_"));
const sockets=new Set();
let sunucu=null;
const bekle=ms=>new Promise(r=>setTimeout(r,ms));

function inboxKur(ws){
  ws._inbox=[];ws._waiters=[];
  ws.on("message",raw=>{
    let pkt;try{pkt=JSON.parse(raw.toString());}catch(e){pkt={type:"parse_error",message:e.message};}
    const i=ws._waiters.findIndex(w=>w.test(pkt));
    if(i>=0){const w=ws._waiters.splice(i,1)[0];clearTimeout(w.timer);w.resolve(pkt);}
    else ws._inbox.push(pkt);
  });
}
function al(ws,test,timeout=4500){
  const ix=ws._inbox.findIndex(test);
  if(ix>=0)return Promise.resolve(ws._inbox.splice(ix,1)[0]);
  return new Promise((resolve,reject)=>{
    const w={test,resolve,reject,timer:null};
    w.timer=setTimeout(()=>{const i=ws._waiters.indexOf(w);if(i>=0)ws._waiters.splice(i,1);
      reject(new Error("Beklenen WS paketi gelmedi"));},timeout);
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
  const r=await istek(ws,p);
  assert.equal(r.code,code,JSON.stringify(r));return r;
}
async function kapat(ws){
  if(ws.readyState===WebSocket.CLOSED)return;
  const done=new Promise(r=>ws.once("close",r));
  if(ws.readyState===WebSocket.OPEN)ws.close();else ws.terminate();
  await Promise.race([done,bekle(3000).then(()=>{throw new Error("Socket kapanmadi");})]);
}
async function offlineBekle(db,username){
  for(let n=0;n<150;n++){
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
    password:"IzoleDenemeParolasi_"+username,publicKey:key.publicKey},"ACCOUNT_CREATED");
  return {ws,username,userId:r.data.user.userId,token:r.data.token,key};
}
function grupPaketi(sender,groupId,recipients,text,clientMessageId=crypto.randomUUID()){
  const keys=Object.fromEntries(recipients.map(u=>[u.username,u.key.publicKey]));
  const encrypted=mesajSifrele(text,keys,sender.key.privateKey,
    {sender:sender.username,targetType:"group",targetId:groupId,clientMessageId});
  return {type:"group_message",groupId,clientMessageId,...encrypted};
}
function decrypted(ev,receiver,sender){
  return mesajCoz(ev,receiver.username,receiver.key.privateKey,sender.key.publicKey,ev).duzMetin;
}
function ac(p){delete require.cache[require.resolve(p)];return require(p);}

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
  anon.send(JSON.stringify({type:"group_message",groupId:crypto.randomUUID()}));
  await al(anon,x=>x.code==="NOT_AUTHENTICATED");await kapat(anon);
  console.log("[1/13] Oturumsuz grup mesaji reddedildi.");

  const a=await hesap("grup_a69"),b=await hesap("grup_b69"),
    c=await hesap("grup_c69"),d=await hesap("grup_d69");
  console.log("[2/13] Dort kullanici gercek DB'de RSA test anahtarlariyla olusturuldu.");

  const create=await kod(a.ws,{type:"group_create",groupName:"E2EE grup denemesi",
    members:[b.userId,c.userId]},"GROUP_CREATED");
  const groupId=create.data.group.groupId;
  const stranger=grupPaketi(d,groupId,[a,b,c],"HACKER");
  await kod(d.ws,stranger,"GROUP_NOT_FOUND");
  console.log("[3/13] Gercek UUID'li grup olustu, uye olmayanin gonderimi reddedildi.");

  const invalid=grupPaketi(a,groupId,[b],"Eksik alici anahtari");
  await kod(a.ws,invalid,"INVALID_ENCRYPTED_KEYS");
  const spoof=grupPaketi(a,groupId,[b,c],"Taklit");spoof.sender="baskasi";
  await kod(a.ws,spoof,"FORBIDDEN_SENDER");
  console.log("[4/13] Eksik alici anahtari ve sahte gonderen reddedildi.");

  const p1=grupPaketi(a,groupId,[b,c],"Gruba sifreli merhaba!");
  const r1=await kod(a.ws,p1,"GROUP_MESSAGE_STORED");
  assert.equal(r1.data.recipientCount,2);
  const id1=r1.data.messageId;
  const evB=await al(b.ws,x=>x.type==="encrypted_message"&&x.messageId===id1);
  const evC=await al(c.ws,x=>x.type==="encrypted_message"&&x.messageId===id1);
  assert.equal(decrypted(evB,b,a),"Gruba sifreli merhaba!");
  assert.equal(decrypted(evC,c,a),"Gruba sifreli merhaba!");
  assert.equal(evB.groupId,groupId);assert.equal(evC.targetType,"group");
  console.log("[5/13] Tek imzali grup mesaji SQLite'a yazildi ve iki alici cozdu.");

  await kod(b.ws,{type:"message_ack",messageId:id1},"ACK_RECORDED");
  const receipt=await al(a.ws,x=>x.type==="delivery_receipt"&&x.messageId===id1&&x.status==="delivered");
  assert.equal(receipt.recipientId,b.userId);
  assert.equal(receipt.messageType,"group");
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).some(x=>x.messageId===id1),false);
  assert.equal(db.cevrimdisiMesajlariGetir(c.username).some(x=>x.messageId===id1),true);
  console.log("[6/13] Bir alicinin ACK'si digerinin pending kaydina dokunmadi.");

  await kapat(c.ws);await offlineBekle(db,c.username);
  const p2=grupPaketi(a,groupId,[b,c],"Offline grup mesaji");
  const r2=await kod(a.ws,p2,"GROUP_MESSAGE_STORED");
  const ev2=await al(b.ws,x=>x.type==="encrypted_message"&&x.messageId===r2.data.messageId);
  assert.equal(decrypted(ev2,b,a),"Offline grup mesaji");
  await kod(b.ws,{type:"message_ack",messageId:r2.data.messageId},"ACK_RECORDED");
  await al(a.ws,x=>x.type==="delivery_receipt"&&x.messageId===r2.data.messageId&&x.recipientId===b.userId);
  assert.equal(db.cevrimdisiMesajlariGetir(c.username).filter(x=>x.targetType==="group").length,2);
  console.log("[7/13] Offline uye icin iki grup mesaji SQLite'da pending kaldi.");

  await kapat(a.ws);await kapat(b.ws);await kapat(d.ws);
  await sunucu.kapat();sunucu=null;
  db=ac(dbFile);await db.baslat();db.tumKullanicilariCevrimdisiYap();
  sunucu=await sunucuBaslat({db,tls:tlsMalzeme,port:0,heartbeatMs:500,ackMs:10000});
  a.ws=await baglan(sunucu.port);b.ws=await baglan(sunucu.port);c.ws=await baglan(sunucu.port);d.ws=await baglan(sunucu.port);
  await kod(a.ws,{type:"resume",token:a.token},"SESSION_RESUMED");
  await kod(b.ws,{type:"resume",token:b.token},"SESSION_RESUMED");
  await kod(d.ws,{type:"resume",token:d.token},"SESSION_RESUMED");
  await kod(c.ws,{type:"resume",token:c.token},"SESSION_RESUMED");
  const back1=await al(c.ws,x=>x.type==="encrypted_message"&&x.messageId===id1);
  const back2=await al(c.ws,x=>x.type==="encrypted_message"&&x.messageId===r2.data.messageId);
  assert.equal(decrypted(back1,c,a),"Gruba sifreli merhaba!");
  assert.equal(decrypted(back2,c,a),"Offline grup mesaji");
  await kod(c.ws,{type:"message_ack",messageId:id1},"ACK_RECORDED");
  await kod(c.ws,{type:"message_ack",messageId:r2.data.messageId},"ACK_RECORDED");
  assert.equal(db.cevrimdisiMesajlariGetir(c.username).length,0);
  console.log("[8/13] DB yeniden acildi; iki offline grup mesaji resume + ACK ile teslim edildi.");

  const same=await kod(a.ws,p1,"GROUP_MESSAGE_STORED");
  assert.equal(same.data.duplicate,true);
  assert.equal(same.data.messageId,id1);
  assert.equal(db.cevrimdisiMesajlariGetir(b.username).length,0);
  console.log("[9/13] Ayni clientMessageId + ayni sifreli paket yeni kayit acmadi.");
  const different=grupPaketi(a,groupId,[b,c],"FARKLI",p1.clientMessageId);
  await kod(a.ws,different,"MESSAGE_ID_CONFLICT");
  console.log("[10/13] Ayni clientMessageId ile farkli sifreli icerik reddedildi.");

  await kod(a.ws,{type:"block_user",userId:b.userId},"USER_BLOCKED_OK");
  const p3=grupPaketi(a,groupId,[b,c],"Engel olsa da grup mesaji");
  const r3=await kod(a.ws,p3,"GROUP_MESSAGE_STORED");
  const blockedEvent=await al(b.ws,x=>x.type==="encrypted_message"&&x.messageId===r3.data.messageId);
  assert.equal(decrypted(blockedEvent,b,a),"Engel olsa da grup mesaji");
  await al(c.ws,x=>x.type==="encrypted_message"&&x.messageId===r3.data.messageId);
  await kod(b.ws,{type:"message_ack",messageId:r3.data.messageId},"ACK_RECORDED");
  await kod(c.ws,{type:"message_ack",messageId:r3.data.messageId},"ACK_RECORDED");
  console.log("[11/13] Kisisel engel grup mesajlarini engellemedi.");

  await kod(a.ws,{type:"group_add",groupId,userId:d.userId},"GROUP_MEMBER_ADDED");
  const oldKeys=grupPaketi(a,groupId,[b,c],"Yeni uye anahtari eksik");
  await kod(a.ws,oldKeys,"INVALID_ENCRYPTED_KEYS");
  const p4=grupPaketi(a,groupId,[b,c,d],"Dort kisilik grup");
  const r4=await kod(a.ws,p4,"GROUP_MESSAGE_STORED");
  assert.equal(r4.data.recipientCount,3);
  const fromD=await al(d.ws,x=>x.type==="encrypted_message"&&x.messageId===r4.data.messageId);
  assert.equal(decrypted(fromD,d,a),"Dort kisilik grup");
  await al(b.ws,x=>x.type==="encrypted_message"&&x.messageId===r4.data.messageId);
  await al(c.ws,x=>x.type==="encrypted_message"&&x.messageId===r4.data.messageId);
  for(const u of [b,c,d])await kod(u.ws,{type:"message_ack",messageId:r4.data.messageId},"ACK_RECORDED");
  console.log("[12/13] Yeni uyenin anahtari olmadan kayit reddedildi, eklenince teslim edildi.");

  await kod(a.ws,{type:"group_remove",groupId,userId:c.userId},"GROUP_MEMBER_REMOVED");
  const p5=grupPaketi(a,groupId,[b,d],"C gruptan cikti");
  const r5=await kod(a.ws,p5,"GROUP_MESSAGE_STORED");
  assert.equal(r5.data.recipientCount,2);
  await al(b.ws,x=>x.type==="encrypted_message"&&x.messageId===r5.data.messageId);
  await al(d.ws,x=>x.type==="encrypted_message"&&x.messageId===r5.data.messageId);
  assert.equal(db.cevrimdisiMesajlariGetir(c.username).some(m=>m.messageId===r5.data.messageId),false);
  for(const u of [b,d])await kod(u.ws,{type:"message_ack",messageId:r5.data.messageId},"ACK_RECORDED");
  console.log("[13/13] Uyelikten cikarilana yeni grup mesajinin anahtari/teslimi verilmedi.");

  console.log("\n44.6A GERCEK SQLITE + SIFRELI GRUP MESAJI: BASARILI (13/13)");
  console.log("Ana sunucu.js, deneme08 ve asil mesajlasma.db DEGISMEDI.");
}
(async()=>{
  try{await main();}
  catch(err){console.error("\n44.6A TEST BASARISIZ:",err.stack||err.message);process.exitCode=1;}
  finally{
    for(const ws of sockets)if(ws.readyState!==WebSocket.CLOSED)ws.terminate();
    if(sunucu)await sunucu.kapat();
    fs.rmSync(gecici,{recursive:true,force:true});
  }
})();
