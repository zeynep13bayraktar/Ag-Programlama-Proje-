"use strict";
// Izole deneme16: Kalici test CA + 127.0.0.1:8443 WSS. Ana proje DB'sine dokunmaz.
const path = require("node:path");
const db = require("./veritabani/db");
const {sunucuBaslat} = require("./sunucu_44_8b4");
const {sertifikalariHazirlaVeDogrula} = require("./wss_test_ortami_44_8b2");

async function main() {
    const info = sertifikalariHazirlaVeDogrula();
    await db.baslat();
    const server = await sunucuBaslat({db,tls:info.tls,port:8443,heartbeatMs:10000,ackMs:30000});
    console.log("[OK] Kalici WSS test sunucusu: wss://127.0.0.1:" + server.port);
    console.log("[OK] Sertifika SAN:IP 127.0.0.1 / server key / CA imzasi dogrulandi.");
    console.log("[OK] Paylasilacak TEK dosya: " + info.sharePath);
    console.log("[OK] CA SHA-256 parmak izi: " + info.caFingerprint);
    console.log("[UYARI] deneme15/sertifikalar/ca.key ve server.key ASLA paylasilmaz.");
    console.log("[UYARI] Flutter emulator icin: adb reverse tcp:8443 tcp:8443");
    console.log("[OK] Gecmis API: get_conversation_history (private)");
  console.log("Sunucuyu kapatmak icin CTRL+C.");
    let closing=false;
    async function stop() {
        if(closing) return;
        closing=true;
        try { await server.kapat(); db.kapat(); console.log("[OK] Sunucu kapandi."); }
        catch (e) { console.error("Kapatma hatasi:",e.message); process.exitCode=1; }
    }
    process.once("SIGINT",()=>{stop().catch(e=>console.error(e));});
    process.once("SIGTERM",()=>{stop().catch(e=>console.error(e));});
}
main().catch(e=>{console.error("[HATA] WSS test sunucusu baslatilamadi:",e.message); process.exitCode=1;});
