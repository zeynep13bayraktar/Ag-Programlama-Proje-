"use strict";
// 44.7 — gercek SQLite uzerinde WSS / sertifika dogrulama / mesaj testi.
// Test icin gecici CA, sunucu sertifikasi, hesaplar ve DB olusturur;
// gercek mesajlasma.db / sunucu.js / onceki denemelere dokunmaz.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const WebSocket = require("ws");
const { sunucuBaslat } = require("./sunucu_44_7");
const { mesajSifrele, mesajCoz } = require("./guvenlik/sifreleme");

const gecici = fs.mkdtempSync(path.join(__dirname, "__izole_44_7_"));
let sunucu;
const sockets = new Set();
const bekle = ms => new Promise(resolve => setTimeout(resolve, ms));

function inboxKur(ws) {
    ws._inbox = [];
    ws._waiters = [];
    ws.on("message", raw => {
        let pkt;
        try { pkt = JSON.parse(raw.toString()); }
        catch (err) { pkt = {type:"parse_error", message:err.message}; }
        const i = ws._waiters.findIndex(w => w.test(pkt));
        if (i >= 0) {
            const w = ws._waiters.splice(i, 1)[0];
            clearTimeout(w.timer);
            w.resolve(pkt);
        } else ws._inbox.push(pkt);
    });
}
function al(ws, test, sure = 5000) {
    const i = ws._inbox.findIndex(test);
    if (i >= 0) return Promise.resolve(ws._inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
        const w = {test, resolve, reject, timer:null};
        w.timer = setTimeout(() => {
            const index = ws._waiters.indexOf(w);
            if (index >= 0) ws._waiters.splice(index, 1);
            reject(new Error("Beklenen WSS paketi gelmedi: " + JSON.stringify(
                ws._inbox.map(x => ({type:x.type, code:x.code, requestId:x.requestId}))
            )));
        }, sure);
        ws._waiters.push(w);
    });
}
async function baglan(port, ca) {
    // TLS sertifikasini ve sunucu adresini MUTLAKA dogrula.
    const ws = new WebSocket(`wss://127.0.0.1:${port}`, {
        ca, rejectUnauthorized:true, handshakeTimeout:4000
    });
    inboxKur(ws);
    await new Promise((resolve, reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
    });
    sockets.add(ws);
    return ws;
}
async function baglantiReddiBekle(url, options, ad) {
    const sonuc = await new Promise((resolve, reject) => {
        const ws = new WebSocket(url, {handshakeTimeout:2500, ...options});
        const timer = setTimeout(() => {ws.terminate();reject(new Error(ad+": yanit zaman asimi"));}, 4500);
        ws.once("error", e => {clearTimeout(timer);resolve(e);});
        ws.once("open", () => {clearTimeout(timer);ws.terminate();reject(new Error(ad+": baglanti kabul edildi!"));});
    });
    assert.ok(sonuc instanceof Error, `${ad}: hata nesnesi bekleniyordu`);
    return sonuc;
}
async function istek(ws, p) {
    const requestId = crypto.randomUUID();
    const yanit = al(ws, x => x.requestId === requestId);
    ws.send(JSON.stringify({...p, requestId}));
    return yanit;
}
async function kod(ws, paket, beklenen) {
    const cevap = await istek(ws, paket);
    assert.equal(cevap.code, beklenen, JSON.stringify(cevap));
    return cevap;
}
async function kapat(ws) {
    if (ws.readyState === WebSocket.CLOSED) return;
    const kapanis = new Promise(resolve => ws.once("close", resolve));
    if (ws.readyState === WebSocket.OPEN) ws.close(); else ws.terminate();
    await Promise.race([kapanis, bekle(3000).then(()=>{throw new Error("WSS kapanmadi");})]);
}
async function offlineBekle(db, username) {
    for (let i = 0; i < 150; i++) {
        if (db.kullaniciGetir(username)?.is_online === 0) return;
        await bekle(20);
    }
    assert.equal(db.kullaniciGetir(username)?.is_online, 0);
}
function anahtarUret() {
    return crypto.generateKeyPairSync("rsa", {
        modulusLength:2048,
        publicKeyEncoding:{type:"spki",format:"pem"},
        privateKeyEncoding:{type:"pkcs8",format:"pem"}
    });
}
async function hesap(db, port, tls, username) {
    const key=anahtarUret(), ws=await baglan(port, tls.ca);
    const r=await kod(ws,{type:"register",username,
        password:"YalnizYerelTest_"+username,publicKey:key.publicKey},"ACCOUNT_CREATED");
    assert.equal(db.kullaniciGetir(username)?.is_online, 1);
    return {ws,username,userId:r.data.user.userId,token:r.data.token,key};
}
function ozel(gonderen, alici, text) {
    const clientMessageId=crypto.randomUUID();
    return {type:"private_message", recipientId:alici.userId, clientMessageId,
        ...mesajSifrele(text,{[alici.username]:alici.key.publicKey},
            gonderen.key.privateKey,{sender:gonderen.username,
            targetType:"private",targetId:alici.username,clientMessageId})};
}
function ac(file) { delete require.cache[require.resolve(file)]; return require(file); }

async function main() {
    const v=path.join(gecici,"veritabani"),g=path.join(gecici,"guvenlik");
    fs.mkdirSync(v);fs.mkdirSync(g);
    const dbFile=path.join(v,"db.js");
    fs.copyFileSync(path.join(__dirname,"veritabani","db.js"), dbFile);
    fs.copyFileSync(path.join(__dirname,"guvenlik","sifreleme.js"),path.join(g,"sifreleme.js"));
    fs.copyFileSync(path.join(__dirname,"guvenlik","sertifika.js"),path.join(g,"sertifika.js"));
    let db=ac(dbFile);await db.baslat();db.tumKullanicilariCevrimdisiYap();
    const tls=require(path.join(g,"sertifika.js")).sunucuSertifikasiHazirla();
    assert.ok(tls.ca.includes("BEGIN CERTIFICATE"));
    assert.ok(tls.cert.includes("BEGIN CERTIFICATE"));
    assert.ok(tls.key.includes("PRIVATE KEY"));
    await assert.rejects(sunucuBaslat({db,port:0}), /WSS.*TLS/i);
    console.log("[1/10] Fatima'nin CA ve sunucu sertifikasi gecici olustu; TLS'siz sunucu engellendi.");

    sunucu=await sunucuBaslat({db,port:0,tls,heartbeatMs:500,ackMs:5000});
    const anon=await baglan(sunucu.port,tls.ca);
    assert.equal(anon._socket.authorized,true,"TLS zinciri dogrulanmadi");
    console.log("[2/10] WSS CA + SAN 127.0.0.1 sertifikasi dogrulandi.");

    const untrusted=await baglantiReddiBekle(
        `wss://127.0.0.1:${sunucu.port}`,{rejectUnauthorized:true},"Guvenilmeyen CA");
    assert.match(untrusted.message, /self.signed|verify|issuer|unable|certificate/i);
    console.log("[3/10] Guvenilmeyen CA ile WSS baglantisi reddedildi.");

    const wrong=await baglantiReddiBekle(
        `wss://127.0.0.1:${sunucu.port}`,{ca:tls.ca,servername:"yanlis.example.invalid",rejectUnauthorized:true},"Yanlis sunucu adi");
    assert.match(wrong.message,/altname|hostname|ip|cert/i);
    console.log("[4/10] Yanlis sunucu adiyla sertifika dogrulamasi reddedildi.");

    await baglantiReddiBekle(`ws://127.0.0.1:${sunucu.port}`,{},"Duz WS");
    console.log("[5/10] TLS portunda sifresiz ws:// baglantisi kabul edilmedi.");

    anon.send(JSON.stringify({type:"list_groups"}));
    assert.equal((await al(anon,x=>x.code==="NOT_AUTHENTICATED")).code,"NOT_AUTHENTICATED");
    await kapat(anon);
    console.log("[6/10] WSS ile oturumsuz islem reddedildi.");

    const a=await hesap(db,sunucu.port,tls,"wss_a81");
    const b=await hesap(db,sunucu.port,tls,"wss_b81");
    assert.notEqual(a.userId,b.userId);
    console.log("[7/10] WSS uzerinden iki hesap kaydedildi; UUID/online DB'de dogrulandi.");

    const p=ozel(a,b,"WSS uzerinde sifreli merhaba");
    const r=await kod(a.ws,p,"MESSAGE_STORED");
    const ev=await al(b.ws,x=>x.type==="encrypted_message" && x.messageId===r.data.messageId);
    assert.equal(mesajCoz(ev,b.username,b.key.privateKey,a.key.publicKey,ev).duzMetin,"WSS uzerinde sifreli merhaba");
    await kod(b.ws,{type:"message_ack",messageId:r.data.messageId},"ACK_RECORDED");
    await al(a.ws,x=>x.type==="delivery_receipt"&&x.messageId===r.data.messageId&&x.status==="delivered");
    console.log("[8/10] WSS uzerinden imzali ozel mesaj SQLite'a yazildi; alici cozuldu/ACK'ledi.");

    await kapat(b.ws);await offlineBekle(db,b.username);
    const off=ozel(a,b,"WSS offline kalici test");
    const saved=await kod(a.ws,off,"MESSAGE_STORED");
    assert.ok(db.cevrimdisiMesajlariGetir(b.username).some(x=>x.messageId===saved.data.messageId));
    b.ws=await baglan(sunucu.port,tls.ca);
    const resume=await kod(b.ws,{type:"resume",token:b.token},"SESSION_RESUMED");
    assert.equal(resume.data.user.userId,b.userId);
    const waiting=await al(b.ws,x=>x.type==="encrypted_message"&&x.messageId===saved.data.messageId);
    assert.equal(mesajCoz(waiting,b.username,b.key.privateKey,a.key.publicKey,waiting).duzMetin,"WSS offline kalici test");
    await kod(b.ws,{type:"message_ack",messageId:saved.data.messageId},"ACK_RECORDED");
    console.log("[9/10] WSS resume ile ayni UUID; offline mesaj ve ACK basarili.");

    await kapat(a.ws);await kapat(b.ws);await sunucu.kapat();sunucu=null;
    db=ac(dbFile);await db.baslat();db.tumKullanicilariCevrimdisiYap();
    sunucu=await sunucuBaslat({db,port:0,tls,heartbeatMs:500,ackMs:5000});
    a.ws=await baglan(sunucu.port,tls.ca);
    const restarted=await kod(a.ws,{type:"resume",token:a.token},"SESSION_RESUMED");
    assert.equal(restarted.data.user.userId,a.userId);
    assert.equal(db.kullaniciGetir(a.username)?.is_online,1);
    await kapat(a.ws);
    console.log("[10/10] WSS sunucu/SQLite yeniden baslatildi; token ve UUID korundu.");
    console.log("\n44.7 WSS + GERCEK SQLITE TESTI: BASARILI (10/10)");
    console.log("Ana sunucu.js, deneme10 ve asil mesajlasma.db DEGISMEDI.");
}
(async()=>{
    try { await main(); }
    catch(err){console.error("\n44.7 TEST BASARISIZ:",err?.stack||err);process.exitCode=1;}
    finally {
        for(const ws of sockets) if(ws.readyState!==WebSocket.CLOSED) ws.terminate();
        if(sunucu) {try {await sunucu.kapat();} catch(err){console.error("Test sunucusu kapatma uyarisi:",err.message);}}
        fs.rmSync(gecici,{recursive:true,force:true});
    }
})();
