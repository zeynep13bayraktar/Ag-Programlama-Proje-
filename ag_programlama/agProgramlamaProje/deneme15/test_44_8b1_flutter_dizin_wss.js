"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const WebSocket=require("ws");
const {sunucuBaslat}=require("./sunucu_44_8b1");
const tmp=fs.mkdtempSync(path.join(__dirname,"__izole_44_8b1_"));
let server=null,db=null;const sockets=new Set();
const uid=()=>crypto.randomUUID();
function kutu(ws){ws._q=[];ws._pending=[];ws.on("message",raw=>{
    const p=JSON.parse(raw.toString());const i=ws._pending.findIndex(w=>w.f(p));
    if(i===-1)ws._q.push(p);else {const w=ws._pending.splice(i,1)[0];clearTimeout(w.t);w.resolve(p);}
});}
function al(ws,f){const i=ws._q.findIndex(f);if(i>=0)return Promise.resolve(ws._q.splice(i,1)[0]);
    return new Promise((resolve,reject)=>{const w={f,resolve,t:null};w.t=setTimeout(()=>{
        const i=ws._pending.indexOf(w);if(i>=0)ws._pending.splice(i,1);
        reject(new Error("WSS yaniti yok: "+JSON.stringify(ws._q.map(p=>({type:p.type,code:p.code})))));
    },7000);ws._pending.push(w);});}
async function baglan(port,ca){const ws=new WebSocket(`wss://127.0.0.1:${port}`,{ca,rejectUnauthorized:true});
    kutu(ws);await new Promise((resolve,reject)=>{ws.once("open",resolve);ws.once("error",reject)});
    sockets.add(ws);return ws;}
async function istek(ws,p){const requestId=uid();const cevap=al(ws,x=>x.requestId===requestId);
    ws.send(JSON.stringify({...p,requestId}));return cevap;}
async function kod(ws,p,code){const r=await istek(ws,p);assert.equal(r.code,code,JSON.stringify(r));return r;}
async function kapat(ws){if(ws.readyState===WebSocket.CLOSED)return;await new Promise(resolve=>{
    ws.once("close",resolve);if(ws.readyState===WebSocket.OPEN)ws.close();else ws.terminate();});}
async function hesap(port,ca,name,hasKey=true){const key=crypto.generateKeyPairSync("rsa",{modulusLength:2048,
    publicKeyEncoding:{type:"spki",format:"pem"},privateKeyEncoding:{type:"pkcs8",format:"pem"}});
    const ws=await baglan(port,ca);
    const r=await kod(ws,{type:"register",username:name,password:"SadeceIzoleTest!123_"+name,
        ...(hasKey?{publicKey:key.publicKey}:{})},"ACCOUNT_CREATED");
    return {ws,name,key,id:r.data.user.userId,token:r.data.token};}
(async()=>{try{
    const v=path.join(tmp,"veritabani"),g=path.join(tmp,"guvenlik");fs.mkdirSync(v);fs.mkdirSync(g);
    fs.copyFileSync(path.join(__dirname,"veritabani/db.js"),path.join(v,"db.js"));
    for(const n of ["sifreleme.js","sertifika.js"])fs.copyFileSync(path.join(__dirname,"guvenlik",n),path.join(g,n));
    db=require(path.join(v,"db.js"));await db.baslat();db.tumKullanicilariCevrimdisiYap();
    const tls=require(path.join(g,"sertifika.js")).sunucuSertifikasiHazirla();
    server=await sunucuBaslat({db,port:0,tls,heartbeatMs:1000});
    const anonim=await baglan(server.port,tls.ca);
    assert.equal((await kod(anonim,{type:"list_users"},"NOT_AUTHENTICATED")).type,"error");
    assert.equal((await kod(anonim,{type:"get_public_keys",userIds:[]},"NOT_AUTHENTICATED")).type,"error");
    await kapat(anonim);console.log("[1/11] Oturumsuz dizin ve anahtar sorgusu reddedildi.");
    const a=await hesap(server.port,tls.ca,"zeynep14");
    const b=await hesap(server.port,tls.ca,"merve14");
    const c=await hesap(server.port,tls.ca,"fatima14");
    const d=await hesap(server.port,tls.ca,"anahtarsiz14",false);
    assert.equal(new Set([a,b,c,d].map(x=>x.id)).size,4);
    console.log("[2/11] Dort gercek SQLite hesabi WSS ile kaydedildi.");
    const l=await istek(a.ws,{type:"list_users"});
    assert.equal(l.type,"success");assert.equal(l.action,"list_users");assert.equal(l.code,"USER_LIST_OK");
    assert.deepEqual(new Set(l.data.users.map(x=>x.userId)),new Set([b,c,d].map(x=>x.id)));
    assert.ok(l.data.users.every(x=>"publicKey" in x && typeof x.isOnline==="boolean"));
    assert.ok(!JSON.stringify(l).includes("password")&&!JSON.stringify(l).includes("privateKey"));
    console.log("[3/11] Flutter USER_LIST_OK: data.users UUID, ad, PEM ve online durumu.");
    const k=await istek(a.ws,{type:"get_public_keys",userIds:[b.id,c.id,b.id]});
    assert.equal(k.type,"success");assert.equal(k.code,"PUBLIC_KEYS_OK");assert.equal(k.action,"get_public_keys");
    assert.deepEqual(new Set(k.data.users.map(x=>x.userId)),new Set([b.id,c.id]));
    assert.ok(k.data.users.every(x=>x.publicKey.includes("BEGIN PUBLIC KEY")));
    console.log("[4/11] Flutter PUBLIC_KEYS_OK: sadece public PEM, tekrar eden UUID tek kayit.");
    const invalid=await istek(a.ws,{type:"get_public_keys",userIds:["ad"]});
    assert.equal(invalid.code,"INVALID_USER_IDS");assert.equal(invalid.type,"error");
    const many=await istek(a.ws,{type:"get_public_keys",userIds:Array.from({length:51},uid)});
    assert.equal(many.code,"INVALID_USER_IDS");
    console.log("[5/11] Gecersiz UUID ve 50'den fazla istek reddedildi.");
    const unknown=uid();const missing=await istek(a.ws,{type:"get_public_keys",userIds:[d.id,unknown]});
    assert.equal(missing.code,"PUBLIC_KEYS_OK");assert.deepEqual(new Set(missing.data.missingUserIds),new Set([d.id,unknown]));
    assert.equal(missing.data.users.length,0);
    console.log("[6/11] Anahtari olmayan/bilinmeyen UUID eksik listesinde, gizli alan yok.");
    await kapat(b.ws);
    // Cevrimdisilik DB'ye kaydedilene dek kisa poll.
    for(let i=0;i<50&&db.kullaniciGetir(b.name).is_online;i++)await new Promise(r=>setTimeout(r,20));
    const offline=await istek(a.ws,{type:"list_users"});
    assert.equal(offline.data.users.find(x=>x.userId===b.id).isOnline,false);
    assert.ok(offline.data.users.find(x=>x.userId===b.id).publicKey);
    console.log("[7/11] Cevrimdisi kayitli kullanici kesfedilebilir ve PEM'i mevcut.");
    assert.equal(db.kullaniciEngelle(a.name,c.name).ok,true);
    const blockedList=await istek(a.ws,{type:"list_users"});
    assert.ok(!blockedList.data.users.some(x=>x.userId===c.id));
    const blockedKey=await istek(a.ws,{type:"get_public_keys",userIds:[c.id]});
    assert.equal(blockedKey.data.users.length,0);assert.deepEqual(blockedKey.data.missingUserIds,[c.id]);
    console.log("[8/11] Engellenen kisi liste ve anahtar sorgusunda gizli.");
    assert.equal(db.engelKaldir(a.name,c.name).ok,true);
    assert.equal(db.kullaniciEngelle(c.name,a.name).ok,true);
    const reciprocal=await istek(a.ws,{type:"list_users"});
    assert.ok(!reciprocal.data.users.some(x=>x.userId===c.id));
    const reverse=await istek(a.ws,{type:"get_public_keys",userIds:[c.id]});
    assert.equal(reverse.data.users.length,0);
    console.log("[9/11] Iki yonlu engelleme kurali korunuyor.");
    assert.equal(db.engelKaldir(c.name,a.name).ok,true);
    const restored=await istek(a.ws,{type:"list_users"});
    assert.ok(restored.data.users.some(x=>x.userId===c.id));
    assert.equal((await istek(a.ws,{type:"get_public_keys",userIds:[c.id]})).data.users[0].username,c.name);
    console.log("[10/11] Engel kalkinca kullanici ve anahtari tekrar sorgulanabiliyor.");
    const group=await kod(a.ws,{type:"group_create",groupName:"takim14",members:[b.id,c.id]},"GROUP_CREATED");
    assert.ok(group.data.group.memberIds.includes(a.id));
    assert.ok(group.data.group.memberIds.includes(b.id));
    console.log("[11/11] Yeni dizin cevaplari grup olusturmayi bozmadı.");
    console.log("\n44.8B/1 FLUTTER DIZIN SOZLESMESI + GERCEK WSS: BASARILI (11/11)");
    console.log("Ana sunucu.js, deneme13 ve asil mesajlasma.db DEGISMEDI.");
}catch(e){console.error("\n44.8B/1 TEST BASARISIZ:",e.stack||e);process.exitCode=1;}
finally{for(const ws of sockets)if(ws.readyState!==WebSocket.CLOSED)ws.terminate();
    if(server)try{await server.kapat()}catch(e){console.error("Kapatma:",e.message)}
    fs.rmSync(tmp,{recursive:true,force:true});}
})();
