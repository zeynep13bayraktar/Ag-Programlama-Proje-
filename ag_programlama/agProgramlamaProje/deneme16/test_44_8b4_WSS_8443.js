"use strict";
const assert = require("node:assert/strict");
const WebSocket = require("ws");
const db = require("./veritabani/db");
const {sunucuBaslat} = require("./sunucu_44_8b4");
const {sertifikalariHazirlaVeDogrula} = require("./wss_test_ortami_44_8b2");

async function connect(options) {
    return new Promise((resolve,reject)=>{
        const ws=new WebSocket("wss://127.0.0.1:8443", options);
        const timer=setTimeout(()=>{ws.terminate();reject(new Error("WSS baglanti zaman asimi"));},5000);
        ws.once("open",()=>{clearTimeout(timer);ws.terminate();resolve();});
        ws.once("error",e=>{clearTimeout(timer);reject(e);});
    });
}
async function main() {
    const info=sertifikalariHazirlaVeDogrula();
    console.log("[1/5] Kalici test CA/sunucu sertifikasi dogrulandi.");
    await db.baslat();
    let srv;
    try {
        srv=await sunucuBaslat({db,tls:info.tls,port:8443,heartbeatMs:10000});
        console.log("[2/5] WSS 127.0.0.1:8443 portunda baslatildi.");
        await connect({ca:info.tls.ca,rejectUnauthorized:true});
        console.log("[3/5] Dogru CA ile WSS TLS handshake basarili.");
        let refused=false;
        try { await connect({ca:"",rejectUnauthorized:true}); }
        catch (_){refused=true;}
        assert(refused,"CA dogrulamasi kapatilmis veya guvensiz CA kabul edildi!");
        console.log("[4/5] Guvenilmeyen CA reddedildi.");
        assert.equal(require('node:fs').readFileSync(info.sharePath,'utf8'),info.tls.ca);
        console.log("[5/5] Paylasim CA yalnizca PUBLIC PEM ve sunucunun kullandigiyla ayni.");
        console.log("44.8B/2 KALICI WSS + CA: BASARILI (5/5)");
        console.log("CA SHA-256: " + info.caFingerprint);
    } finally {
        if(srv) await srv.kapat();
        db.kapat();
    }
}
main().catch(e=>{console.error("44.8B/2 TEST BASARISIZ:",e.stack||e);process.exitCode=1;});
