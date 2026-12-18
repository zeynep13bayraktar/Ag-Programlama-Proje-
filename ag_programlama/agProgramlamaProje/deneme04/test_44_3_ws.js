"use strict";

// Otomatik test: Gercek Fatima DB + gercek ws paketleri, gecici SQLite.
// Ana veritabani ve eski deneme03 DEGISMEZ.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const WebSocket = require("ws");
const { sunucuBaslat } = require("./sunucu_44_3");

const tmp = fs.mkdtempSync(path.join(__dirname, "__44_3_gecici_"));
const sockets = new Set();
let server;

async function baglan(port) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise((resolve,reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
    });
    sockets.add(ws);
    return ws;
}

function istek(ws, paket) {
    return new Promise((resolve,reject) => {
        const timer = setTimeout(() => {
            ws.off("message", mesaj);
            reject(new Error("Sunucudan 3 saniyede cevap gelmedi"));
        }, 3000);
        function mesaj(ham) {
            clearTimeout(timer);
            resolve(JSON.parse(ham.toString()));
        }
        ws.once("message", mesaj);
        ws.send(JSON.stringify(paket), (err) => {
            if (err) {
                clearTimeout(timer);
                ws.off("message", mesaj);
                reject(err);
            }
        });
    });
}


async function cevrimdisiOlmasiniBekle(db, username) {
    const sonSure = Date.now() + 2000;

    while (Date.now() < sonSure) {
        const kullanici = db.kullaniciGetir(username);

        if (kullanici?.is_online === 0) {
            return;
        }

        await new Promise(resolve => setTimeout(resolve, 20));
    }

    assert.equal(
        db.kullaniciGetir(username)?.is_online,
        0,
        "Baglanti kapandi ama kullanici 2 saniye icinde offline olmadi."
    );
}


async function kapat(ws) {
    if (ws.readyState === WebSocket.CLOSED) return;
    if (ws.readyState === WebSocket.OPEN) ws.close();
    await Promise.race([
        new Promise((resolve) => ws.once("close", resolve)),
        new Promise((_,reject) => setTimeout(() => reject(new Error("Kapanma gecikti")), 3000))
    ]);
}

async function main() {
    const kaynakDb = path.join(__dirname, "veritabani", "db.js");
    const kaynakSifreleme = path.join(__dirname, "guvenlik", "sifreleme.js");
    const dbKlasor = path.join(tmp, "veritabani");
    const guvKlasor = path.join(tmp, "guvenlik");
    fs.mkdirSync(dbKlasor);
    fs.mkdirSync(guvKlasor);
    fs.copyFileSync(kaynakDb, path.join(dbKlasor, "db.js"));
    fs.copyFileSync(kaynakSifreleme, path.join(guvKlasor, "sifreleme.js"));
    const db = require(path.join(dbKlasor, "db.js"));
    await db.baslat();
    server = await sunucuBaslat({db, port:0, heartbeatMs:300});
    const port = server.port;

    const a = await baglan(port);
    const yetkisiz = await istek(a, {type:"private_message", content:"asla"});
    assert.equal(yetkisiz.code, "NOT_AUTHENTICATED");
    console.log("[1/10] Oturumsuz mesaj reddedildi.");

    const kayit = await istek(a, {type:"register", username:"deneme44", password:"SAHTE_Test_123"});
    assert.equal(kayit.code, "ACCOUNT_CREATED");
    const {userId,username} = kayit.data.user;
    const token = kayit.data.token;
    assert.match(userId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    assert.equal(db.kullaniciGetirById(userId).username, username);
    assert.equal(db.kullaniciGetir(username).is_online, 1);
    console.log("[2/10] Gercek SQLite kayit + UUID + online basarili.");

    const b = await baglan(port);
    const cift = await istek(b, {type:"login",username:"DENEME44",password:"SAHTE_Test_123"});
    assert.equal(cift.code, "ALREADY_LOGGED_IN");
    console.log("[3/10] Ikinci aktif baglanti engellendi.");

    const ben = await istek(a,{type:"my_status"});
    assert.equal(ben.code,"MY_STATUS_OK");
    assert.equal(ben.data.userId,userId);
    assert.equal(ben.data.isOnline,true);
    console.log("[4/10] Dogrulanmis socket DB durumunu okudu.");

    const kapaliKomut = await istek(a,{type:"private_message",content:"duz metin"});
    assert.equal(kapaliKomut.code,"NOT_IMPLEMENTED_44_3");
    console.log("[5/10] DB'ye baglanmamis mesaj komutu kasitli kapali.");

    await kapat(a);
    await cevrimdisiOlmasiniBekle(db, username);
    assert.equal(db.oturumDogrula(token).ok, true);
    console.log("[6/10] Kopus: offline; token iptal edilmedi.");

    const devam = await istek(b,{type:"resume",token});
    assert.equal(devam.code,"SESSION_RESUMED");
    assert.equal(devam.data.user.userId,userId);
    assert.equal(db.kullaniciGetir(username).is_online,1);
    console.log("[7/10] Gercek WebSocket resume + ayni UUID basarili.");

    const c = await baglan(port);
    const yanlis = await istek(c,{type:"login",username:"deneme44",password:"Yanlis"});
    assert.equal(yanlis.code,"AUTH_FAILED");
    console.log("[8/10] Yanlis parola reddedildi; online durumu ifsa edilmedi.");

    const logout = await istek(b,{type:"logout"});
    assert.equal(logout.code,"LOGOUT_OK");
    assert.equal(db.oturumDogrula(token).ok,false);
    assert.equal(db.kullaniciGetir(username).is_online,0);
    console.log("[9/10] Logout: token iptal + offline.");

    const gecersiz = await istek(c,{type:"resume",token});
    assert.equal(gecersiz.code,"INVALID_TOKEN");
    const giris = await istek(c,{type:"login",username:"deneme44",password:"SAHTE_Test_123"});
    assert.equal(giris.code,"LOGIN_OK");
    assert.equal(giris.data.user.userId,userId);
    assert.equal(db.kullaniciGetir(username).is_online,1);
    await kapat(c);
    await cevrimdisiOlmasiniBekle(db, username);
    console.log("[10/10] Iptal token reddedildi; gercek login kalici UUID ile basarili.");

    console.log("\n44.3 GERCEK SQLITE + WEBSOCKET TESTI: BASARILI (10/10)");
    console.log("Eski mesajlasma.db, sunucu.js ve deneme03 DEGISMEDI.");
}

(async () => {
    try { await main(); }
    catch (err) { console.error("\n44.3 TEST BASARISIZ:",err.stack || err.message); process.exitCode = 1; }
    finally {
        for (const ws of sockets) {
            if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
        }
        if (server) await server.kapat();
        fs.rmSync(tmp,{recursive:true,force:true});
    }
})();
