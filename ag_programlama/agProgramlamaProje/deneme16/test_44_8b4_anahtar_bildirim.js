"use strict";
// 44.8A/2 — izole WSS + son Fatima DB. Gercek mesajlasma.db degismez.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const WebSocket = require("ws");
const {sunucuBaslat} = require("./sunucu_44_8b4");

const tmp = fs.mkdtempSync(path.join(__dirname,"__izole_44_8a2_"));
const baglantilar = new Set();
let sunucu;
const uuid = () => crypto.randomUUID();
const keyPair = () => crypto.generateKeyPairSync("rsa",{modulusLength:2048,
  publicKeyEncoding:{type:"spki",format:"pem"},
  privateKeyEncoding:{type:"pkcs8",format:"pem"}});
function kutu(ws) {
  ws._inbox=[]; ws._wait=[];
  ws.on("message",buf=>{
    const p=JSON.parse(buf.toString());
    const i=ws._wait.findIndex(w=>w.match(p));
    if(i<0)ws._inbox.push(p);
    else {const w=ws._wait.splice(i,1)[0];clearTimeout(w.timer);w.resolve(p);}
  });
}
function bekle(ws,match,ms=8000) {
  const index=ws._inbox.findIndex(match);
  if(index>=0)return Promise.resolve(ws._inbox.splice(index,1)[0]);
  return new Promise((resolve,reject)=>{
    const w={match,resolve,timer:null};
    w.timer=setTimeout(()=>{
      const i=ws._wait.indexOf(w);if(i>=0)ws._wait.splice(i,1);
      reject(new Error("Beklenen WSS olayi gelmedi: "+JSON.stringify(ws._inbox.map(p=>({type:p.type,code:p.code,requestId:p.requestId})))));
    },ms);
    ws._wait.push(w);
  });
}
async function baglan(port,ca) {
  const ws=new WebSocket(`wss://127.0.0.1:${port}`,{ca,rejectUnauthorized:true});
  kutu(ws);
  await new Promise((ok,fail)=>{ws.once("open",ok);ws.once("error",fail);});
  baglantilar.add(ws);return ws;
}
async function istek(ws,p) {
  const requestId=uuid();const ready=bekle(ws,x=>x.requestId===requestId);
  ws.send(JSON.stringify({...p,requestId}));return ready;
}
async function kod(ws,p,expected) {
  const r=await istek(ws,p);
  assert.equal(r.code,expected,JSON.stringify(r));return r;
}
async function hesap(port,ca,name) {
  const key=keyPair();const ws=await baglan(port,ca);
  const x=await kod(ws,{type:"register",username:name,password:"LOCAL_TEST_ONLY_9876",publicKey:key.publicKey},"ACCOUNT_CREATED");
  return {name,key,ws,id:x.data.user.userId,token:x.data.token};
}
function sign(proof,priv) {return crypto.sign("sha256",Buffer.from(proof,"utf8"),priv).toString("base64");}
const cek=(ws,type)=>bekle(ws,p=>p.type===type);
function pemSame(a,b){return crypto.createPublicKey(a).export({type:"spki",format:"pem"}).trim()===crypto.createPublicKey(b).export({type:"spki",format:"pem"}).trim();}
async function main() {
  const v=path.join(tmp,"veritabani"),g=path.join(tmp,"guvenlik");
  fs.mkdirSync(v);fs.mkdirSync(g);
  for(const n of ["db.js"])fs.copyFileSync(path.join(__dirname,"veritabani",n),path.join(v,n));
  for(const n of ["sertifika.js","sifreleme.js"])fs.copyFileSync(path.join(__dirname,"guvenlik",n),path.join(g,n));
  const db=require(path.join(v,"db.js"));await db.baslat();db.tumKullanicilariCevrimdisiYap();
  const tls=require(path.join(g,"sertifika.js")).sunucuSertifikasiHazirla();
  sunucu=await sunucuBaslat({db,tls,port:0,ackMs:1000});
  const anonim=await baglan(sunucu.port,tls.ca);
  await kod(anonim,{type:"publish_public_key",publicKey:keyPair().publicKey},"NOT_AUTHENTICATED");
  console.log("[1/10] Anahtar islemi icin dogrulanmis WSS oturumu zorunlu.");

  const a=await hesap(sunucu.port,tls.ca,"anahtara");
  const b=await hesap(sunucu.port,tls.ca,"anahtarb");
  const c=await hesap(sunucu.port,tls.ca,"anahtarc");
  const d=await hesap(sunucu.port,tls.ca,"anahtard");
  const onceki=db.kullaniciGetirById(a.id).public_key_pem;
  assert.ok(pemSame(onceki,a.key.publicKey));
  console.log("[2/10] Dort TEST kullanicisi WSS + kalici RSA public key ile kaydedildi.");

  // Kayit sirasinda public key girildi, sertifika henüz yok: ilk sertifika kaniti.
  const first=await istek(a.ws,{type:"publish_public_key",publicKey:a.key.publicKey});
  assert.equal(first.type,"public_key_challenge");
  assert.equal(first.requiresCurrentSignature,false);
  const initial=await kod(a.ws,{type:"confirm_public_key_update",challengeId:first.challengeId,
    newSignature:sign(first.proof,a.key.privateKey)},"PUBLIC_KEY_UPDATED");
  assert.ok(initial.data.certificatePem.includes("BEGIN CERTIFICATE"));
  const next=keyPair();
  const challenge=await istek(a.ws,{type:"publish_public_key",publicKey:next.publicKey});
  assert.equal(challenge.type,"public_key_challenge",JSON.stringify(challenge));
  assert.equal(challenge.requiresCurrentSignature,true);
  assert.ok(challenge.proof.includes(a.id));
  assert.ok(pemSame(db.kullaniciGetirById(a.id).public_key_pem,a.key.publicKey));
  console.log("[3/10] Public key yayinlama yalnizca imzali challenge baslatti; DB degismedi.");

  await kod(a.ws,{type:"confirm_public_key_update",challengeId:challenge.challengeId,
    newSignature:sign(challenge.proof,next.privateKey)},"CURRENT_KEY_PROOF_FAILED");
  assert.ok(pemSame(db.kullaniciGetirById(a.id).public_key_pem,a.key.publicKey));
  console.log("[4/10] Eski anahtar kaniti olmadan anahtar rotasyonu reddedildi.");

  await kod(a.ws,{type:"confirm_public_key_update",challengeId:challenge.challengeId,
    newSignature:sign(challenge.proof,next.privateKey),currentSignature:sign(challenge.proof,a.key.privateKey)},
    "INVALID_OR_EXPIRED_CHALLENGE");
  console.log("[5/10] Kullanilmis challenge yeniden kabul edilmedi.");

  const second=await istek(a.ws,{type:"publish_public_key",publicKey:next.publicKey});
  assert.equal(second.type,"public_key_challenge");
  const rotated=await kod(a.ws,{type:"confirm_public_key_update",challengeId:second.challengeId,
    newSignature:sign(second.proof,next.privateKey),currentSignature:sign(second.proof,a.key.privateKey)},"PUBLIC_KEY_UPDATED");
  assert.ok(pemSame(db.kullaniciGetirById(a.id).public_key_pem,next.publicKey));
  assert.ok(rotated.data.certificatePem.includes("BEGIN CERTIFICATE"));
  assert.equal(rotated.data.revokedPreviousCert,true); // ilk sertifika iptal edilmeli
  console.log("[6/10] Iki anahtarla kanitli yenileme DB'de basarili; CA sertifikasi verildi.");

  const keys=await istek(b.ws,{type:"get_public_keys",userIds:[a.id]});
  assert.equal(keys.type,"success");
  assert.equal(keys.code,"PUBLIC_KEYS_OK");
  assert.ok(pemSame(keys.data.users.find(u=>u.userId===a.id).publicKey,next.publicKey));
  console.log("[7/10] Baska kullanici guncel public key'i gorebildi; private key paylasilmadi.");

  await kod(d.ws,{type:"invite_settings",action:"set",enabled:true},"INVITE_SETTINGS_UPDATED");
  const made=await kod(a.ws,{type:"group_create",groupName:"BildirimTesti",members:[b.id,c.id,d.id]},"GROUP_CREATED");
  const gid=made.data.group.groupId;
  const addedA=await cek(a.ws,"group_added");const addedB=await cek(b.ws,"group_added");const addedC=await cek(c.ws,"group_added");
  const invitation=await cek(d.ws,"group_invitation");
  for(const e of [addedA,addedB,addedC])assert.equal(e.groupId,gid);
  assert.equal(invitation.groupId,gid);assert.equal(invitation.invitedBy,a.id);
  assert.ok(!made.data.group.memberIds.includes(d.id));
  console.log("[8/10] Yalniz mevcut uyelere group_added, davetliye group_invitation iletildi.");

  await kod(d.ws,{type:"group_invitation_response",action:"accept",invitationId:invitation.invitationId},"INVITATION_HANDLED");
  const joined=await cek(d.ws,"group_added");
  assert.ok(joined.members.includes(d.id));
  for(const u of [a,b,c]){
    const event=await cek(u.ws,"group_updated");
    assert.ok(event.members.includes(d.id));
  }
  console.log("[9/10] Davet kabulunden sonra yeni uye group_added, eskiler group_updated aldi.");

  await kod(a.ws,{type:"group_remove",groupId:gid,userId:d.id},"GROUP_MEMBER_REMOVED");
  const removed=await cek(d.ws,"group_updated");
  assert.equal(removed.members.includes(d.id),false);
  for(const u of [a,b,c])assert.equal((await cek(u.ws,"group_updated")).members.includes(d.id),false);
  console.log("[10/10] Uye cikarilinca ona ve yetkili uyelere group_updated gitti.");
  console.log("\n44.8A/2 CANLI GRUP + KANITLI ANAHTAR: BASARILI (10/10)");
  console.log("Ana sunucu.js ve asil mesajlasma.db DEGISMEDI.");
}
(async()=>{
  try{await main();}
  catch(e){console.error("\n44.8A/2 TEST BASARISIZ:",e?.stack||e);process.exitCode=1;}
  finally{
    for(const ws of baglantilar)if(ws.readyState!==WebSocket.CLOSED)ws.terminate();
    if(sunucu)try{await sunucu.kapat();}catch(e){console.error(e.message)}
    fs.rmSync(tmp,{recursive:true,force:true});
  }
})();
