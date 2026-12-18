"use strict";

// 44.4B: Yalnizca gecici SQLite kopyasi ile gercek WebSocket grup testi.
// Fatima'nin asil mesajlasma.db dosyasina ve deneme05'e dokunmaz.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const WebSocket = require("ws");
const {sunucuBaslat} = require("./sunucu_44_8a2");
let tlsMalzeme = null;

const gecici = fs.mkdtempSync(path.join(__dirname,"__44_4b_gecici_"));
const sockets = new Set();
let server = null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function baglan(port) {
  const ws = new WebSocket(`wss://127.0.0.1:${port}`, {ca:tlsMalzeme.ca, rejectUnauthorized:true});
  await new Promise((resolve,reject)=>{ws.once("open",resolve);ws.once("error",reject);});
  sockets.add(ws); return ws;
}

function istek(ws, paket) {
    return new Promise((resolve, reject) => {
        const t = setTimeout(() => {
            ws.off("message", dinle);
            reject(new Error(
                "WS yaniti yok: " + paket.type
            ));
        }, 3500);

        function dinle(ham) {
            let yanit;

            try {
                yanit = JSON.parse(ham.toString());
            } catch (err) {
                clearTimeout(t);
                ws.off("message", dinle);
                reject(err);
                return;
            }

            // Anlik bildirimler istek cevabi degildir.
            // Bunlari atlayip asil cevabi bekliyoruz.
            if (
                yanit.type !== "success" &&
                yanit.type !== "error"
            ) {
                return;
            }

            clearTimeout(t);
            ws.off("message", dinle);
            resolve(yanit);
        }

        ws.on("message", dinle);

        ws.send(JSON.stringify(paket), err => {
            if (err) {
                clearTimeout(t);
                ws.off("message", dinle);
                reject(err);
            }
        });
    });
}

async function kapat(ws) {
  if(ws.readyState === WebSocket.CLOSED) return;
  const p = new Promise(resolve=>ws.once("close",resolve));
  if(ws.readyState === WebSocket.OPEN) ws.close(); else ws.terminate();
  await Promise.race([p,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Kapanmadi")),3000))]);
}
const kod = async (ws,paket,code) => {
  const r=await istek(ws,paket);
  assert.equal(r.code,code,JSON.stringify(r));
  return r;
};

async function main() {
  const v=path.join(gecici,"veritabani"), g=path.join(gecici,"guvenlik");
  fs.mkdirSync(v); fs.mkdirSync(g);
  const dbFile=path.join(v,"db.js");
  fs.copyFileSync(path.join(__dirname,"veritabani","db.js"),dbFile);
  fs.copyFileSync(path.join(__dirname,"guvenlik","sifreleme.js"),path.join(g,"sifreleme.js"));
  fs.copyFileSync(path.join(__dirname,"guvenlik","sertifika.js"),path.join(g,"sertifika.js"));
  tlsMalzeme=require(path.join(g,"sertifika.js")).sunucuSertifikasiHazirla();
  let db=require(dbFile);
  await db.baslat(); db.tumKullanicilariCevrimdisiYap();
  server=await sunucuBaslat({db,tls:tlsMalzeme,port:0,heartbeatMs:300});

  const a=await baglan(server.port);
  await kod(a,{type:"group_add",groupId:crypto.randomUUID(),userId:crypto.randomUUID()},"NOT_AUTHENTICATED");
  console.log("[1/14] Girissiz grup/davet komutu reddedildi.");

  const hesaplar=[];
  const adlar=["test_owner46","test_davet46","test_dogr46","test_diger46","test_son46"];
  const baglantilar=[a];
  for(let i=0;i<adlar.length;i++) {
    const ws=i===0?a:await baglan(server.port);
    if(i) baglantilar.push(ws);
    const r=await kod(ws,{type:"register",username:adlar[i],password:"YalnizcaTest_"+i+"12345"},"ACCOUNT_CREATED");
    assert.match(r.data.user.userId,UUID);
    hesaplar.push({ws,uid:r.data.user.userId,token:r.data.token,username:adlar[i]});
  }
  const [owner, davetli, dogrudan, diger, son]=hesaplar;
  console.log("[2/14] Bes farkli kullanici gercek SQLite'da olusturuldu.");

  await kod(davetli.ws,{type:"invite_settings",action:"set",enabled:true},"INVITE_SETTINGS_UPDATED");
  assert.equal((await kod(davetli.ws,{type:"invite_settings",action:"get"},"INVITE_SETTINGS_OK")).data.enabled,true);
  assert.equal((await kod(dogrudan.ws,{type:"invite_settings",action:"get"},"INVITE_SETTINGS_OK")).data.enabled,false);
  await kod(owner.ws,{type:"group_create",groupName:"takim"},"GROUP_MIN_3_SELECTED");
  await kod(owner.ws,{type:"group_create",groupName:"takim",members:[davetli.uid]},"GROUP_MIN_3_SELECTED");
  await kod(owner.ws,{type:"group_create",groupName:"takim",members:[davetli.uid,davetli.uid]},"DUPLICATE_GROUP_MEMBER");
  console.log("[3/14] Davet tercihi kalici; 3 farkli secilmis kisi zorunlu.");

  const rid=crypto.randomUUID();
  const created=await kod(owner.ws,{
    type:"group_create",groupName:"takim",members:[davetli.uid,dogrudan.uid],requestId:rid
  },"GROUP_CREATED");
  assert.equal(created.requestId,rid);
  const {group,invitations}=created.data;
  assert.match(group.groupId,UUID);
  assert.deepEqual(new Set(group.memberIds),new Set([owner.uid,dogrudan.uid]));
  assert.deepEqual(group.ownerIds,[owner.uid]);
  assert.equal(invitations.length,1);
  assert.equal(invitations[0].inviteeId,davetli.uid);
  const dakika=Date.parse(invitations[0].expiresAt)-Date.now();
  assert.ok(dakika > 9*60*1000 && dakika <= 10*60*1000+1000);
  console.log("[4/14] Grup UUID, dogrudan uye, 10 dk davet ayarli uye olusturuldu.");

  await kod(davetli.ws,{type:"get_group",groupId:group.groupId},"GROUP_NOT_FOUND");
  await kod(diger.ws,{type:"get_group",groupId:group.groupId},"GROUP_NOT_FOUND");
  const pending=(await kod(davetli.ws,{type:"list_invitations"},"INVITATIONS_OK")).data.invitations;
  assert.equal(pending.length,1);
  assert.equal(pending[0].invitationId,invitations[0].invitationId);
  assert.equal((await kod(diger.ws,{type:"list_invitations"},"INVITATIONS_OK")).data.invitations.length,0);
  console.log("[5/14] Davet yalniz ilgili kisiye gorundu; uyelik olmadan grup gizli.");

  await kod(diger.ws,{type:"group_invitation_response",invitationId:invitations[0].invitationId,action:"accept"},"INVITE_NOT_FOUND");
  await kod(dogrudan.ws,{type:"group_add",groupId:group.groupId,userId:diger.uid},"OWNER_ONLY");
  console.log("[6/14] Baskasinin daveti ve owner yetkisi taklit edilemedi.");

  const kabul=await kod(davetli.ws,{type:"group_invitation_response",invitationId:invitations[0].invitationId,action:"accept"},"INVITATION_HANDLED");
  assert.equal(kabul.data.status,"accepted");
  assert.ok(kabul.data.group.memberIds.includes(davetli.uid));
  await kod(davetli.ws,{type:"group_invitation_response",invitationId:invitations[0].invitationId,action:"accept"},"INVITE_NOT_FOUND");
  console.log("[7/14] Davet sadece bir kez kabul edildi; uye kalici eklendi.");

  const ekle=await kod(owner.ws,{type:"group_add",groupId:group.groupId,userId:diger.uid},"GROUP_MEMBER_ADDED");
  assert.equal(ekle.data.group.memberIds.length,4);
  await kod(owner.ws,{type:"group_add",groupId:group.groupId,userId:diger.uid},"ALREADY_MEMBER");
  console.log("[8/14] Onay istemeyen kisi dogrudan eklendi; cift uyelik yok.");

  // Reddetme de kalici. Davetli ayarini degistirip tekrar davet istiyoruz.
  await kod(son.ws,{type:"invite_settings",action:"set",enabled:true},"INVITE_SETTINGS_UPDATED");
  const invitation2=await kod(owner.ws,{type:"group_add",groupId:group.groupId,userId:son.uid},"GROUP_INVITED");
  assert.match(invitation2.data.invitation.invitationId,UUID);
  const reject=await kod(son.ws,{type:"group_invitation_response",invitationId:invitation2.data.invitation.invitationId,action:"reject"},"INVITATION_HANDLED");
  assert.equal(reject.data.status,"rejected");
  assert.ok(!db.grupDurumuGetir(group.groupId).members.some(m=>m.username===son.username));
  console.log("[9/14] Onay tercihli kullaniciya davet gitti; red uyelik olusturmadi.");

  const promote=await kod(owner.ws,{type:"group_promote",groupId:group.groupId,userId:dogrudan.uid},"GROUP_OWNER_ADDED");
  assert.deepEqual(new Set(promote.data.group.ownerIds),new Set([owner.uid,dogrudan.uid]));
  await kod(owner.ws,{type:"group_remove",groupId:group.groupId,userId:dogrudan.uid},"OWNER_CANNOT_REMOVE_OWNER");
  console.log("[10/14] Owner terfisi; baska owner zorla cikarilamadi.");

  const removed=await kod(dogrudan.ws,{type:"group_remove",groupId:group.groupId,userId:diger.uid},"GROUP_MEMBER_REMOVED");
  assert.ok(!removed.data.group.memberIds.includes(diger.uid));
  await kod(diger.ws,{type:"get_group",groupId:group.groupId},"GROUP_NOT_FOUND");
  const left=await kod(owner.ws,{type:"group_leave",groupId:group.groupId},"GROUP_LEFT");
  assert.equal(left.data.newOwnerId,null); // diger owner zaten var
  assert.deepEqual(left.data.group.ownerIds,[dogrudan.uid]);
  console.log("[11/14] Owner yetkisiyle cikarildi; diger owner varken ayrilma dogru.");

  // Sahiplik devri: tek owner kalan gruptan ayrilinca en eski kalan uye owner olur.
  const ikinci=await kod(dogrudan.ws,{type:"group_create",groupName:"devir",members:[davetli.uid,son.uid]},"GROUP_CREATED");
  assert.equal(ikinci.data.group.memberIds.length,1); // ikisi de davet onayi istiyor
  // Davetli tek basina owner'ken ayrilamaz.
  await kod(dogrudan.ws,{type:"group_leave",groupId:ikinci.data.group.groupId},"LAST_MEMBER_CANNOT_LEAVE");
  const davetUid=ikinci.data.invitations.find(i=>i.inviteeId===davetli.uid);
  await kod(davetli.ws,{type:"group_invitation_response",invitationId:davetUid.invitationId,action:"accept"},"INVITATION_HANDLED");
  const devir=await kod(dogrudan.ws,{type:"group_leave",groupId:ikinci.data.group.groupId},"GROUP_LEFT");
  assert.equal(devir.data.newOwnerId,davetli.uid);
  assert.deepEqual(devir.data.group.ownerIds,[davetli.uid]);
  console.log("[12/14] Son uye ayrilamadi; tek owner ayrilinca sahiplik devredildi.");

  // Kabul edilmemis davet ve grup durumu diskten geri yuklensin.
  const sirada=ikinci.data.invitations.find(i=>i.inviteeId===son.uid);
  assert.ok(sirada);
  for(const ws of baglantilar) await kapat(ws);
  await server.kapat(); server=null;
  delete require.cache[require.resolve(dbFile)];
  db=require(dbFile); await db.baslat();db.tumKullanicilariCevrimdisiYap();
  assert.ok(fs.statSync(path.join(v,"mesajlasma.db")).size>0);
  assert.equal(db.kullaniciDavetOnayiGerekliMi(son.username),true);
  server=await sunucuBaslat({db,tls:tlsMalzeme,port:0,heartbeatMs:300});
  const sonYeni=await baglan(server.port);
  await kod(sonYeni,{type:"resume",token:son.token},"SESSION_RESUMED");
  const pendingRestart=(await kod(sonYeni,{type:"list_invitations"},"INVITATIONS_OK")).data.invitations;
  assert.ok(pendingRestart.some(i=>i.invitationId===sirada.invitationId));
  console.log("[13/14] SQLite yeniden acildi; davet/ayar ve token korundu.");

  const davetliYeni=await baglan(server.port);
  await kod(davetliYeni,{type:"resume",token:davetli.token},"SESSION_RESUMED");
  const detay=await kod(davetliYeni,{type:"get_group",groupId:ikinci.data.group.groupId},"GROUP_INFO_OK");
  assert.deepEqual(detay.data.group.ownerIds,[davetli.uid]);
  await kod(sonYeni,{type:"private_message",recipient:"test_owner46",content:"deneme"},"INVALID_RECIPIENT_ID");
  await kod(davetliYeni,{type:"group_delete",groupId:ikinci.data.group.groupId},"GROUP_DELETED");
  assert.equal(db.grupDurumuGetir(ikinci.data.group.groupId),null);
  assert.equal((await kod(sonYeni,{type:"list_invitations"},"INVITATIONS_OK")).data.invitations.length,0);
  console.log("[14/14] Owner UUID kalici; grup silinince davet silindi; eski duz metinli mesaj reddedildi.");

  console.log("\n44.4B GERCEK SQLITE + GRUP/DAVET/OWNER: BASARILI (14/14)");
  console.log("Ana sunucu.js, eski denemeler ve gercek mesajlasma.db DEGISMEDI.");
}

(async()=>{
  try {await main();}
  catch(err){console.error("\n44.4B TEST BASARISIZ:",err.stack||err.message);process.exitCode=1;}
  finally {
    for(const ws of sockets) if(ws.readyState!==WebSocket.CLOSED) ws.terminate();
    if(server) await server.kapat();
    fs.rmSync(gecici,{recursive:true,force:true});
  }
})();
