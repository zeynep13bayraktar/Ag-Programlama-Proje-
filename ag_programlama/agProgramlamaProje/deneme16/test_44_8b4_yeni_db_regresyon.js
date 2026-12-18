"use strict";
// 44.8A/1 -- Fatima SON db.js + WSS: kullanici dizini, acik anahtar ve atomik grup/davet.
// Gercek mesajlasma.db ve eski deneme klasorlerine dokunmaz.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const WebSocket = require("ws");
const { sunucuBaslat } = require("./sunucu_44_8b4");

const temp = fs.mkdtempSync(path.join(__dirname, "__izole_44_8a_"));
const sockets = new Set();
let sunucu = null;
const bekle = ms => new Promise(resolve => setTimeout(resolve, ms));
const idUret = () => crypto.randomUUID();

function mesajKutusu(ws) {
  ws._kutusu = []; ws._bekleyenler = [];
  ws.on("message", ham => {
    const p = JSON.parse(ham.toString());
    const i = ws._bekleyenler.findIndex(x => x.f(p));
    if (i === -1) ws._kutusu.push(p);
    else {
      const w = ws._bekleyenler.splice(i, 1)[0];
      clearTimeout(w.t); w.resolve(p);
    }
  });
}
function al(ws, f, timeout = 7000) {
  const i = ws._kutusu.findIndex(f);
  if (i !== -1) return Promise.resolve(ws._kutusu.splice(i, 1)[0]);
  return new Promise((resolve,reject) => {
    const w = {f,resolve,t:null};
    w.t = setTimeout(() => {
      const i = ws._bekleyenler.indexOf(w);
      if (i !== -1) ws._bekleyenler.splice(i,1);
      reject(new Error("Beklenen WSS cevabi yok. Gelen: " + JSON.stringify(
        ws._kutusu.map(p => ({type:p.type,code:p.code,requestId:p.requestId}))
      )));
    },timeout);
    ws._bekleyenler.push(w);
  });
}
async function baglan(port,ca) {
  const ws = new WebSocket(`wss://127.0.0.1:${port}`,{ca,rejectUnauthorized:true});
  mesajKutusu(ws);
  await new Promise((resolve,reject) => {
    ws.once("open",resolve); ws.once("error",reject);
  });
  sockets.add(ws);
  return ws;
}
async function istek(ws, paket) {
  const requestId = idUret();
  const yanit = al(ws, p => p.requestId === requestId);
  ws.send(JSON.stringify({...paket,requestId}));
  return yanit;
}
async function kod(ws,paket,expected) {
  const r=await istek(ws,paket);
  assert.equal(r.code,expected,JSON.stringify(r));
  return r;
}
function anahtar() {
  return crypto.generateKeyPairSync("rsa",{
    modulusLength:2048,
    publicKeyEncoding:{type:"spki",format:"pem"},
    privateKeyEncoding:{type:"pkcs8",format:"pem"}
  });
}
async function hesap(port,ca,name) {
  const key=anahtar();
  const ws=await baglan(port,ca);
  const response=await kod(ws,{type:"register",username:name,
    password:"YalnizLokal_Test!123_"+name,publicKey:key.publicKey},"ACCOUNT_CREATED");
  return {ws,key,name,userId:response.data.user.userId,token:response.data.token};
}
async function wsKapat(ws) {
  if (ws.readyState === WebSocket.CLOSED) return;
  await new Promise(resolve => {
    ws.once("close",resolve);
    if (ws.readyState === WebSocket.OPEN) ws.close(); else ws.terminate();
  });
}
function yenidenYukle(fp) {delete require.cache[require.resolve(fp)];return require(fp);}
async function main() {
  const v=path.join(temp,"veritabani"),g=path.join(temp,"guvenlik");
  fs.mkdirSync(v);fs.mkdirSync(g);
  const dbFile=path.join(v,"db.js");
  fs.copyFileSync(path.join(__dirname,"veritabani","db.js"),dbFile);
  fs.copyFileSync(path.join(__dirname,"guvenlik","sifreleme.js"),path.join(g,"sifreleme.js"));
  fs.copyFileSync(path.join(__dirname,"guvenlik","sertifika.js"),path.join(g,"sertifika.js"));
  let db=yenidenYukle(dbFile);
  await db.baslat();db.tumKullanicilariCevrimdisiYap();
  const tls=require(path.join(g,"sertifika.js")).sunucuSertifikasiHazirla();
  sunucu=await sunucuBaslat({db,port:0,tls,ackMs:2000});
  const anonsuz=await baglan(sunucu.port,tls.ca);
  assert.equal((await kod(anonsuz,{type:"list_users"},"NOT_AUTHENTICATED")).type,"error");
  await wsKapat(anonsuz);
  console.log("[1/10] Kullanici dizinine girissiz erisim reddedildi.");

  const a=await hesap(sunucu.port,tls.ca,"test448_a");
  const b=await hesap(sunucu.port,tls.ca,"test448_b");
  const c=await hesap(sunucu.port,tls.ca,"test448_c");
  const d=await hesap(sunucu.port,tls.ca,"test448_d");
  assert.equal(new Set([a,b,c,d].map(u=>u.userId)).size,4);
  for (const u of [a,b,c,d]) assert.ok(db.kullaniciGetir(u.name).public_key_pem);
  console.log("[2/10] Fatima'nin son DB'sinde WSS kayit/UUID ve 4 RSA acik anahtari basarili.");

  const liste=await istek(a.ws,{type:"list_users"});
  assert.equal(liste.type,"success",JSON.stringify(liste));
  assert.equal(liste.code,"USER_LIST_OK");
  assert.deepEqual(new Set(liste.data.users.map(u=>u.userId)),new Set([b,c,d].map(u=>u.userId)));
  assert.ok(liste.data.users.every(u=>u.isOnline===true && typeof u.username==="string" && u.publicKey));
  console.log("[3/10] Flutter USER_LIST_OK: kayitli diger kullanicilar + UUID + PEM.");

  const keys=await istek(a.ws,{type:"get_public_keys",userIds:[b.userId,c.userId,d.userId]});
  assert.equal(keys.type,"success",JSON.stringify(keys));
  assert.equal(keys.code,"PUBLIC_KEYS_OK");
  assert.deepEqual(new Set(keys.data.users.map(u=>u.userId)),new Set([b,c,d].map(u=>u.userId)));
  assert.ok(keys.data.users.find(u=>u.userId===b.userId).publicKey.includes("BEGIN PUBLIC KEY"));
  console.log("[4/10] get_public_keys: UUID -> PUBLIC_KEYS_OK data.users PEM listesi.");

  const invalid=await kod(a.ws,{type:"get_public_keys",userIds:["baska_user"]},"INVALID_USER_IDS");
  assert.equal(invalid.type,"error");
  const unknown=idUret();
  const missing=await istek(a.ws,{type:"get_public_keys",userIds:[unknown]});
  assert.equal(missing.type,"success");
  assert.equal(missing.code,"PUBLIC_KEYS_OK");
  assert.deepEqual(missing.data.missingUserIds,[unknown]);
  console.log("[5/10] Gecersiz UUID reddedildi; olmayan anahtar missingUserIds ile bildirildi.");

  await kod(d.ws,{type:"invite_settings",action:"set",enabled:true},"INVITE_SETTINGS_UPDATED");
  assert.equal(db.kullaniciDavetOnayiGerekliMi(d.name),true);
  console.log("[6/10] Davet tercihi son DB'ye kalici kaydedildi.");

  const made=await kod(a.ws,{type:"group_create",groupName:"44_8A_Guvenli",
    members:[b.userId,c.userId,d.userId]},"GROUP_CREATED");
  const groupId=made.data.group.groupId;
  const current=db.grupDurumuGetir(groupId);
  assert.ok(current && current.members.length===3,JSON.stringify(current));
  assert.deepEqual(new Set(current.members.map(x=>x.username)),new Set([a.name,b.name,c.name]));
  assert.equal(made.data.invitations.length,1);
  assert.equal(made.data.invitations[0].inviteeId,d.userId);
  console.log("[7/10] Yeni grupOlustur: directMembers + pendingInvitees atomik olusturuldu.");

  const inv=await kod(d.ws,{type:"list_invitations"},"INVITATIONS_OK");
  assert.equal(inv.data.invitations.length,1);
  assert.equal(inv.data.invitations[0].invitationId,made.data.invitations[0].invitationId);
  assert.equal((await kod(d.ws,{type:"get_group",groupId},"GROUP_NOT_FOUND")).type,"error");
  console.log("[8/10] Davet gorundu; onaylanmadan grup detayina erisilemedi.");

  await kod(d.ws,{type:"group_invitation_response",action:"accept",
    invitationId:inv.data.invitations[0].invitationId},"INVITATION_HANDLED");
  assert.equal(db.grupDurumuGetir(groupId).members.length,4);
  assert.equal((await kod(d.ws,{type:"get_group",groupId},"GROUP_INFO_OK")).data.group.memberIds.length,4);
  console.log("[9/10] Davet kabul edilince kullanici kalici uye oldu.");

  for (const u of [a,b,c,d]) await wsKapat(u.ws);
  await sunucu.kapat();sunucu=null;
  db=yenidenYukle(dbFile);await db.baslat();db.tumKullanicilariCevrimdisiYap();
  assert.equal(db.grupDurumuGetir(groupId).members.length,4);
  sunucu=await sunucuBaslat({db,port:0,tls,ackMs:2000});
  a.ws=await baglan(sunucu.port,tls.ca);
  const r=await kod(a.ws,{type:"resume",token:a.token},"SESSION_RESUMED");
  assert.equal(r.data.user.userId,a.userId);
  assert.equal((await kod(a.ws,{type:"get_group",groupId},"GROUP_INFO_OK")).data.group.memberIds.length,4);
  console.log("[10/10] DB/WSS yeniden baslatildi: grup, uye ve token korundu.");
  console.log("\n44.8A/1 YENI FATIMA DB + FLUTTER READ-ONLY API: BASARILI (10/10)");
  console.log("Ana sunucu.js, deneme11 ve orijinal mesajlasma.db DEGISMEDI.");
}
(async()=>{
  try {await main();}
  catch(err) {console.error("\n44.8A/1 TEST BASARISIZ:",err?.stack||err);process.exitCode=1;}
  finally {
    for(const ws of sockets) if(ws.readyState!==WebSocket.CLOSED) ws.terminate();
    if(sunucu) try {await sunucu.kapat();}catch(e){console.error(e.message)}
    fs.rmSync(temp,{recursive:true,force:true});
  }
})();
