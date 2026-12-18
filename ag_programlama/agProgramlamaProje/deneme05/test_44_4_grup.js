"use strict";

// 44.4A: Gercek Fatima db.js + WebSocket + grup UUID/erisim/kalicilik.
// Tamamen izole test: Ana proje DB'si kullanilmaz, gecici DB silinir.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const WebSocket = require("ws");
const { sunucuBaslat } = require("./sunucu_44_4");

const tmp = fs.mkdtempSync(path.join(__dirname, "__44_4_gecici_"));
const sockets = new Set();
let server = null;
const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function baglan(port) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise((resolve, reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
    });
    sockets.add(ws);
    return ws;
}

function istek(ws, paket) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            ws.off("message", dinleyici);
            reject(new Error("3 saniyede WebSocket cevabi gelmedi: " + paket.type));
        }, 3000);
        function dinleyici(ham) {
            clearTimeout(timer);
            try { resolve(JSON.parse(ham.toString())); }
            catch (err) { reject(err); }
        }
        ws.once("message", dinleyici);
        ws.send(JSON.stringify(paket), (err) => {
            if (err) {
                clearTimeout(timer);
                ws.off("message", dinleyici);
                reject(err);
            }
        });
    });
}

async function kapat(ws) {
    if (ws.readyState === WebSocket.CLOSED) return;
    if (ws.readyState === WebSocket.OPEN) ws.close();
    await Promise.race([
        new Promise((resolve) => ws.once("close", resolve)),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Soket kapanmadi")), 3000))
    ]);
}

async function main() {
    const dbDir = path.join(tmp, "veritabani");
    const guvenlikDir = path.join(tmp, "guvenlik");
    fs.mkdirSync(dbDir);
    fs.mkdirSync(guvenlikDir);
    const dbFile = path.join(dbDir, "db.js");
    fs.copyFileSync(path.join(__dirname,"veritabani","db.js"), dbFile);
    fs.copyFileSync(path.join(__dirname,"guvenlik","sifreleme.js"),
        path.join(guvenlikDir, "sifreleme.js"));

    let db = require(dbFile);
    await db.baslat();
    db.tumKullanicilariCevrimdisiYap();
    server = await sunucuBaslat({db, port: 0, heartbeatMs: 300});

    const a = await baglan(server.port);
    const yetkisiz = await istek(a, {type: "group_create", groupName: "ekipp"});
    assert.equal(yetkisiz.code, "NOT_AUTHENTICATED");
    console.log("[1/10] Oturum acmadan grup olusturma engellendi.");

    const ilk = await istek(a, {type:"register",username:"test_owner44",password:"Ornek_12345"});
    assert.equal(ilk.code, "ACCOUNT_CREATED");
    const owner = ilk.data.user;
    assert.match(owner.userId, uuid4);
    const token = ilk.data.token;
    const b = await baglan(server.port);
    const ikinci = await istek(b, {type:"register",username:"test_diger44",password:"Ornek_23456"});
    assert.equal(ikinci.code, "ACCOUNT_CREATED");
    assert.match(ikinci.data.user.userId, uuid4);
    console.log("[2/10] Iki ayri hesaba gercek DB UUID'si verildi.");

    assert.equal((await istek(a,{type:"group_create",groupName:"x"})).code,"INVALID_GROUP_NAME");
    assert.equal((await istek(a,{type:"group_create",groupName:"ekipp",groupId:crypto.randomUUID()})).code,"SERVER_ASSIGNS_GROUP_ID");
    assert.equal((await istek(a,{type:"group_create",groupName:"ekipp",createdBy:"test_diger44"})).code,"SERVER_ASSIGNS_GROUP_ID");
    assert.equal((await istek(a,{type:"group_create",groupName:"ekipp",members:[ikinci.data.user.userId]})).code,"GROUP_INVITES_NOT_READY");
    console.log("[3/10] Gecersiz ad, kurucu taklidi, ID dayatma ve erken davet engellendi.");

    const requestId = crypto.randomUUID();
    const olustur = await istek(a,{type:"group_create",groupName:"ekipp",requestId});
    assert.equal(olustur.code,"GROUP_CREATED");
    assert.equal(olustur.requestId, requestId);
    const grup = olustur.data.group;
    assert.match(grup.groupId, uuid4);
    assert.equal(grup.groupName,"ekipp");
    assert.equal(grup.createdById,owner.userId);
    assert.deepEqual(grup.memberIds,[owner.userId]);
    assert.deepEqual(grup.ownerIds,[owner.userId]);
    const dbGrup = db.grupDurumuGetir(grup.groupId);
    assert.deepEqual(dbGrup.owners,[owner.username]);
    console.log("[4/10] Grup gercek SQLite'a UUID/isim/kurucu-owner ile yazildi.");

    const listeA = await istek(a,{type:"list_groups"});
    assert.equal(listeA.code,"GROUP_LIST_OK");
    assert.equal(listeA.data.groups.length,1);
    assert.equal(listeA.data.groups[0].groupId,grup.groupId);
    console.log("[5/10] Kurucu kendi kalici grubunu listeledi.");

    const listeB = await istek(b,{type:"list_groups"});
    assert.equal(listeB.code,"GROUP_LIST_OK");
    assert.deepEqual(listeB.data.groups,[]);
    console.log("[6/10] Uye olmayan kullanicinin listesinde grup gorunmedi.");

    const gizli = await istek(b,{type:"get_group",groupId:grup.groupId});
    assert.equal(gizli.code,"GROUP_NOT_FOUND");
    assert.equal((await istek(b,{type:"get_group",groupId:"ekipp"})).code,"INVALID_GROUP_ID");
    console.log("[7/10] Uye olmayan kisi grup detayini okuyamadi.");

    const detay = await istek(a,{type:"get_group",groupId:grup.groupId});
    assert.equal(detay.code,"GROUP_INFO_OK");
    assert.deepEqual(detay.data.group,grup);
    console.log("[8/10] Kurucu grup detayini UUID ile okuyabildi.");

    // Ad degisse de / ayni ad baska grupta olsa da UUID ayridir.
    const tekrar = await istek(a,{type:"group_create",groupName:"ekipp"});
    assert.equal(tekrar.code,"GROUP_CREATED");
    assert.notEqual(tekrar.data.group.groupId,grup.groupId);
    console.log("[9/10] Ayni gorunen isim farkli kalici grup UUID'leri olusturdu.");

    await kapat(a);
    await kapat(b);
    await server.kapat();
    server = null;
    const sqlite = path.join(dbDir,"mesajlasma.db");
    assert.ok(fs.statSync(sqlite).size > 0);

    // Gercek DISK YENIDEN ACILISI: db.js modulunun bellek onbellegini temizle.
    delete require.cache[require.resolve(dbFile)];
    db = require(dbFile);
    await db.baslat();
    db.tumKullanicilariCevrimdisiYap();
    assert.equal(db.grupDurumuGetir(grup.groupId).groupName,"ekipp");
    server = await sunucuBaslat({db,port:0,heartbeatMs:300});
    const yenisi = await baglan(server.port);
    const devam = await istek(yenisi,{type:"resume",token});
    assert.equal(devam.code,"SESSION_RESUMED");
    assert.equal(devam.data.user.userId,owner.userId);
    const listeYeniden = await istek(yenisi,{type:"list_groups"});
    assert.equal(listeYeniden.data.groups.length,2);
    assert.ok(listeYeniden.data.groups.some((g)=>g.groupId===grup.groupId));
    assert.equal((await istek(yenisi,{type:"get_group",groupId:grup.groupId})).code,"GROUP_INFO_OK");
    assert.equal((await istek(yenisi,{type:"group_add",groupId:grup.groupId,userId:ikinci.data.user.userId})).code,"NOT_IMPLEMENTED_44_4");
    console.log("[10/10] SQLite diskten tekrar acildi; gruplar ve token korundu; davet kapali.");

    console.log("\n44.4A GERCEK SQLITE + GRUP KALICILIGI: BASARILI (10/10)");
    console.log("Ana sunucu.js, deneme03, deneme04 ve gercek mesajlasma.db DEGISMEDI.");
}

(async () => {
    try { await main(); }
    catch (err) { console.error("\n44.4A TEST BASARISIZ:",err.stack || err.message); process.exitCode = 1; }
    finally {
        for (const ws of sockets) if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
        if (server) await server.kapat();
        fs.rmSync(tmp,{recursive:true,force:true});
    }
})();
