"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const path = require("node:path");
const WebSocket = require("ws");

const URL = "ws://127.0.0.1:18080";
const soketler = [];

function zamanSiniri(promise, ms, aciklama) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(aciklama)), ms))
    ]);
}

async function baglan() {
    const ws = new WebSocket(URL);
    ws.cevaplar = [];
    ws.bekleyenler = [];
    ws.on("message", veri => {
        const paket = JSON.parse(veri.toString("utf8"));
        const i = ws.bekleyenler.findIndex(item => item.filtre(paket));
        if (i >= 0) ws.bekleyenler.splice(i, 1)[0].resolve(paket);
        else ws.cevaplar.push(paket);
    });
    await zamanSiniri(once(ws, "open"), 3000, "WebSocket acilmadi");
    soketler.push(ws);
    return ws;
}

function cevapBekle(ws, filtre, aciklama) {
    const i = ws.cevaplar.findIndex(filtre);
    if (i >= 0) return Promise.resolve(ws.cevaplar.splice(i, 1)[0]);
    return zamanSiniri(new Promise(resolve => ws.bekleyenler.push({filtre,resolve})),
        4000, "Cevap gelmedi: " + aciklama);
}

async function gonder(ws, paket, filtre, ad) {
    const yanit = cevapBekle(ws, filtre, ad);
    ws.send(JSON.stringify(paket));
    return yanit;
}

async function main() {
    let cp;
    let cikti = "";
    try {
        cp = spawn(process.execPath, [path.join(__dirname, "sunucu_deneme.js")], {
            cwd: __dirname,
            env: {...process.env, MOCK_TOKEN_TTL_MS:"850", MOCK_HEARTBEAT_MS:"100"},
            stdio:["ignore","pipe","pipe"]
        });
        cp.stdout.on("data", d => cikti += d.toString());
        cp.stderr.on("data", d => cikti += d.toString());
        await zamanSiniri((async () => {
            while (!cikti.includes("43.10 DENEME sunucusu")) {
                if (cp.exitCode !== null) throw new Error("Sunucu kapandi: " + cikti);
                await new Promise(resolve => setTimeout(resolve, 20));
            }
        })(), 4000, "Test sunucusu baslamadi: " + cikti);

        const z = await baglan();
        const kayit = await gonder(z,
            {type:"register",username:"zeynep",password:"yalnizca-test-parolasi"},
            p => p.code === "ACCOUNT_CREATED", "kayit");
        assert.ok(kayit.data.token);
        const token = kayit.data.token;

        // 1) Oturum sure asimi icin server heartbeat yeniden kontrol eder.
        const sureHatasi = cevapBekle(z, p => p.code === "SESSION_INVALID", "oturum sonu");
        const kapandi = zamanSiniri(once(z,"close"), 3500, "Suresi dolmus soket kapanmadi");
        assert.equal((await sureHatasi).type, "error");
        // 2) Sunucu soketi kapatir; artik varmis gibi online kalamaz.
        await kapandi;

        const yeni = await baglan();
        // 3) Eski tokenla resume reddedilir.
        assert.equal((await gonder(yeni,
            {type:"resume",token},
            p=> p.code === "SESSION_EXPIRED", "eski token")).type,"error");
        // 4) Yeni kullanici kaydi, eski kullanicinin stale state'ini gormez.
        const anna = await gonder(yeni,
            {type:"register",username:"anna",password:"yalnizca-test-parolasi"},
            p=>p.code==="ACCOUNT_CREATED","anna kayit");
        assert.equal(anna.data.user.username,"anna");
        const liste = await gonder(yeni,{type:"list_users"},p=>p.type==="user_list","aktif kullanicilar");
        assert.ok(liste.users.includes("anna"));
        assert.ok(!liste.users.includes("zeynep"));
        // 5) Ayni suresi dolmus token daha sonra da reddedilir.
        const u = await baglan();
        assert.equal((await gonder(u,{type:"resume",token},
            p=>p.code==="SESSION_EXPIRED","eski token tekrar")).type,"error");

        console.log("43.10: Oturum suresi + aktif baglanti WebSocket testleri BASARILI (5 kontrol).");
    } finally {
        for (const ws of soketler) if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
        if (cp) cp.kill();
    }
}
main().catch(e=>{console.error("43.10 SURE TESTI BASARISIZ:",e.message);process.exitCode=1;});
