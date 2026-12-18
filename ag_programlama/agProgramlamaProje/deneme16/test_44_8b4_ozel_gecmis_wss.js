"use strict";
// 44.8B/4 - Gercek sql.js + WSS ile YALNIZCA ozel mesaj gecmisi.
// Test verileri deneme16 altinda gecici klasore yazilir, asil DB'ye dokunulmaz.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const WebSocket = require("ws");
const {sunucuBaslat} = require("./sunucu_44_8b4");
const {mesajSifrele, mesajCoz} = require("./guvenlik/sifreleme");
const gecici = fs.mkdtempSync(path.join(__dirname,"__izole_history_"));
let server=null, db=null, tls=null, dbDosyasi=null;
const sockets=new Set();
const bekle=ms=>new Promise(r=>setTimeout(r,ms));

function inboxKur(ws){
    ws._inbox=[];ws._waiters=[];
    ws.on("message",d=>{
        let m;try{m=JSON.parse(d.toString());}catch(e){m={type:"parse_error",error:e.message};}
        const i=ws._waiters.findIndex(x=>x.test(m));
        if(i>=0){const w=ws._waiters.splice(i,1)[0];clearTimeout(w.timer);w.resolve(m);}
        else ws._inbox.push(m);
    });
}
function alinacak(ws,test,ms=4500){
    const i=ws._inbox.findIndex(test);
    if(i>=0)return Promise.resolve(ws._inbox.splice(i,1)[0]);
    return new Promise((resolve,reject)=>{
        const w={test,resolve,reject,timer:null};
        w.timer=setTimeout(()=>{
            const i=ws._waiters.indexOf(w);if(i>=0)ws._waiters.splice(i,1);
            reject(new Error("WS yaniti beklenirken sure doldu"));
        },ms);
        ws._waiters.push(w);
    });
}
async function baglan(port){
    const ws=new WebSocket("wss://127.0.0.1:"+port,{ca:tls.ca,rejectUnauthorized:true});
    inboxKur(ws);
    await new Promise((resolve,reject)=>{ws.once("open",resolve);ws.once("error",reject);});
    sockets.add(ws);
    return ws;
}
async function istek(ws,p){
    const requestId=crypto.randomUUID();
    const cevap=alinacak(ws,m=>m.requestId===requestId);
    ws.send(JSON.stringify({...p,requestId}));
    return cevap;
}
async function kod(ws,p,k){
    const r=await istek(ws,p);
    assert.equal(r.code,k,JSON.stringify(r));
    return r;
}
function keyUret(){
    return crypto.generateKeyPairSync("rsa",{modulusLength:2048,
        publicKeyEncoding:{type:"spki",format:"pem"},privateKeyEncoding:{type:"pkcs8",format:"pem"}});
}
async function hesap(ws,username){
    const key=keyUret();
    const res=await kod(ws,{type:"register",username,password:"Gecici_Gecmis_Test_"+username,
        publicKey:key.publicKey},"ACCOUNT_CREATED");
    return {ws,username,userId:res.data.user.userId,token:res.data.token,key};
}
function paketYap(a,b,text){
    const clientMessageId=crypto.randomUUID();
    const encrypted=mesajSifrele(text,{
        [a.username]:a.key.publicKey,[b.username]:b.key.publicKey
    },a.key.privateKey,{
        sender:a.username,targetType:"private",targetId:b.username,clientMessageId
    });
    return {type:"private_message",recipientId:b.userId,clientMessageId,...encrypted};
}
function gecmisPaket(peer,options={}){
    return {type:"get_conversation_history",targetType:"private",
        targetId:peer.userId,...options};
}
function dbAc(){
    delete require.cache[require.resolve(dbDosyasi)];
    return require(dbDosyasi);
}
async function closeSocket(ws){
    if(ws.readyState===WebSocket.CLOSED)return;
    const p=new Promise(resolve=>ws.once("close",resolve));
    if(ws.readyState===WebSocket.OPEN)ws.close();else ws.terminate();
    await Promise.race([p,bekle(1500)]);
}
async function main(){
    const v=path.join(gecici,"veritabani"),g=path.join(gecici,"guvenlik");
    fs.mkdirSync(v);fs.mkdirSync(g);
    dbDosyasi=path.join(v,"db.js");
    fs.copyFileSync(path.join(__dirname,"veritabani","db.js"),dbDosyasi);
    for(const f of ["sifreleme.js","sertifika.js"])
        fs.copyFileSync(path.join(__dirname,"guvenlik",f),path.join(g,f));
    tls=require(path.join(g,"sertifika.js")).sunucuSertifikasiHazirla();
    db=dbAc();await db.baslat();
    const dbPath=path.join(v,"mesajlasma.db");
    server=await sunucuBaslat({db,port:0,tls,heartbeatMs:1000,historyDbPath:dbPath,ackMs:10000});

    const unauth=await baglan(server.port);
    await kod(unauth,gecmisPaket({userId:crypto.randomUUID()}),"NOT_AUTHENTICATED");
    console.log("[1/13] Girissiz gecmis sorgusu reddedildi.");
    const a=await hesap(await baglan(server.port),"hist_a66");
    const b=await hesap(await baglan(server.port),"hist_b66");
    const c=await hesap(await baglan(server.port),"hist_c66");
    console.log("[2/13] Uc izole test hesabi / RSA key / WSS oturumu kuruldu.");

    const ab=paketYap(a,b,"A B'ye eski mesaj");
    const sab=await kod(a.ws,ab,"MESSAGE_STORED");
    const evAB=await alinacak(b.ws,m=>m.type==="encrypted_message" && m.messageId===sab.data.messageId);
    assert.equal(mesajCoz(evAB,b.username,b.key.privateKey,a.key.publicKey,evAB).duzMetin,
        "A B'ye eski mesaj");
    await kod(b.ws,{type:"message_ack",messageId:sab.data.messageId},"ACK_RECORDED");
    console.log("[3/13] A->B imzali sifreli mesaj gitti, cozuldu ve ACK edildi.");

    const ba=paketYap(b,a,"B A'ya cevap");
    const sba=await kod(b.ws,ba,"MESSAGE_STORED");
    const evBA=await alinacak(a.ws,m=>m.type==="encrypted_message" && m.messageId===sba.data.messageId);
    assert.equal(mesajCoz(evBA,a.username,a.key.privateKey,b.key.publicKey,evBA).duzMetin,"B A'ya cevap");
    await kod(a.ws,{type:"message_ack",messageId:sba.data.messageId},"ACK_RECORDED");
    console.log("[4/13] B->A cevap gitti, cozuldu ve ACK edildi.");

    const hA=await kod(a.ws,gecmisPaket(b),"HISTORY_OK");
    assert.equal(hA.data.messages.length,2);
    assert.deepEqual(new Set(hA.data.messages.map(m=>m.messageId)),
        new Set([sab.data.messageId,sba.data.messageId]));
    assert(hA.data.messages.some(m=>m.isOutgoing));
    assert(hA.data.messages.some(m=>!m.isOutgoing));
    assert.equal(hA.data.hasMore,false);
    console.log("[5/13] A: iki yonde ACK'lenmis ozel mesaj gecmisi alindi.");

    const hB=await kod(b.ws,gecmisPaket(a),"HISTORY_OK");
    assert.equal(hB.data.messages.length,2);
    for(const m of hB.data.messages){
        const from=m.sender===a.username?a:b;
        assert.equal(mesajCoz(m,b.username,b.key.privateKey,from.key.publicKey,m).duzMetin,
            m.sender===a.username?"A B'ye eski mesaj":"B A'ya cevap");
        assert.equal(m.historical,true);
    }
    console.log("[6/13] B: hem gelen hem gonderilen eski sifreli mesaj cozuldu.");

    for(const m of hA.data.messages){
        const from=m.sender===a.username?a:b;
        const expected=m.sender===a.username?"A B'ye eski mesaj":"B A'ya cevap";
        assert.equal(mesajCoz(m,a.username,a.key.privateKey,from.key.publicKey,m).duzMetin,expected);
    }
    console.log("[7/13] A: eski gonderilen mesaj dahil kendi RSA anahtariyla cozuldu.");

    const hC=await kod(c.ws,{...gecmisPaket(b),sender:a.username},"HISTORY_OK");
    assert.equal(hC.data.messages.length,0);
    assert.equal(hC.data.targetId,b.userId);
    console.log("[8/13] C kullanicisi A-B konusmasini taklit ederek okuyamadi.");

    const p1=await kod(a.ws,gecmisPaket(b,{limit:1}),"HISTORY_OK");
    assert.equal(p1.data.messages.length,1);assert.equal(p1.data.hasMore,true);
    assert.equal(typeof p1.data.nextCursor,"string");
    const p2=await kod(a.ws,gecmisPaket(b,{limit:1,cursor:p1.data.nextCursor}),"HISTORY_OK");
    assert.equal(p2.data.messages.length,1);
    assert.notEqual(p1.data.messages[0].messageId,p2.data.messages[0].messageId);
    assert.equal(p2.data.hasMore,false);
    console.log("[9/13] Tarih+ID cursor'iyla sayfalama, tekrar yok.");

    await kod(a.ws,gecmisPaket(b,{limit:51}),"INVALID_HISTORY_LIMIT");
    await kod(a.ws,gecmisPaket(b,{cursor:"sahte"}),"INVALID_HISTORY_CURSOR");
    await kod(a.ws,gecmisPaket(b,{targetType:"group"}),"HISTORY_TARGET_NOT_SUPPORTED");
    await kod(a.ws,gecmisPaket({userId:"kotu"}),"INVALID_HISTORY_TARGET");
    console.log("[10/13] Limit, cursor, desteklenmeyen tur ve UUID dogrulandi.");

    const before=db.mesajTeslimKayitlariniGetir(sab.data.messageId);
    const hAgain=await kod(a.ws,gecmisPaket(b),"HISTORY_OK");
    assert.equal(hAgain.data.messages.length,2);
    const after=db.mesajTeslimKayitlariniGetir(sab.data.messageId);
    assert.deepEqual(after,before);
    console.log("[11/13] Gecmis okumasi DB teslim durumunu/ACK'leri DEGISTIRMEDI.");

    const abPending=paketYap(a,b,"iptal edilecek mesaj");
    const pendingResponse=await kod(a.ws,abPending,"MESSAGE_STORED");
    const hPending=await kod(a.ws,gecmisPaket(b),"HISTORY_OK");
    assert(hPending.data.messages.some(x=>x.messageId===pendingResponse.data.messageId));
    await kod(b.ws,{type:"block_user",userId:a.userId},"USER_BLOCKED_OK");
    const afterBlock=await kod(a.ws,gecmisPaket(b),"HISTORY_OK");
    assert(!afterBlock.data.messages.some(x=>x.messageId===pendingResponse.data.messageId));
    assert.equal(afterBlock.data.messages.length,2); // eski teslim edilenler geri alinmaz
    console.log("[12/13] Engellemede pending iptal olunca gecmisten cikar; teslim edilmisler kalir.");

    await closeSocket(a.ws); await closeSocket(b.ws); await closeSocket(c.ws);
    await server.kapat();server=null;db.kapat();db=null;
    db=dbAc();await db.baslat();
    server=await sunucuBaslat({db,port:0,tls,heartbeatMs:1000,historyDbPath:dbPath});
    const resumed=await baglan(server.port);
    await kod(resumed,{type:"resume",token:a.token},"SESSION_RESUMED");
    const afterRestart=await kod(resumed,gecmisPaket(b),"HISTORY_OK");
    assert.equal(afterRestart.data.messages.length,2);
    console.log("[13/13] Sunucu/SQLite yeniden acildi; ACK'li gecmis ve token korundu.");

    console.log("\n44.8B/4 GERCEK WSS + OZEL GECMIS: BASARILI (13/13)");
    console.log("Ana sunucu.js, deneme15 ve gercek DB DEGISTIRILMEDI.");
}
(async()=>{
    try {await main();}
    catch(err){console.error("\n44.8B/4 TEST BASARISIZ:",err.stack||err);process.exitCode=1;}
    finally{
        for(const ws of sockets)try{ws.terminate();}catch(_){}
        if(server)try{await server.kapat();}catch(_){}
        if(db)try{db.kapat();}catch(_){}
        try{fs.rmSync(gecici,{recursive:true,force:true});}catch(_){}
    }
})();
