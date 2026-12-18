"use strict";
// deneme16 uzerinden 44.8B/4 + eski regresyonlari toplu calistirir.
// TESTLER kendi gecici DB klasorlerini olusturur; gercek DB'ye dokunmaz.
const {spawnSync}=require("node:child_process");
const path=require("node:path");
const tests=[
  ["Ozel mesaj gecmisi (yeni)", "test_44_8b4_ozel_gecmis_wss.js"],
  ["Flutter dizin birim", "test_44_8b4_dizin_birim.js"],
  ["Flutter WSS dizin", "test_44_8b4_flutter_dizin_wss.js"],
  ["44.8A1 yeni DB", "test_44_8b4_yeni_db_regresyon.js"],
  ["44.8A2 anahtar + bildirim", "test_44_8b4_anahtar_bildirim.js"],
  ["Grup + davet", "test_grup_regresyon_44_8b4.js"],
  ["Ozel mesaj", "test_ozel_mesaj_regresyon_44_8b4.js"],
  ["Grup mesaji", "test_grup_mesaj_regresyon_44_8b4.js"],
  ["Genel yayin", "test_genel_yayin_regresyon_44_8b4.js"],
  ["ACK", "test_ack_regresyon_44_8b4.js"],
  ["WSS 8443 CA", "test_44_8b4_WSS_8443.js"]
];
let basarili=0;
for(const [ad,dosya] of tests) {
 console.log("\n================================================");
 console.log("TEST: "+ad+" ("+dosya+")");
 console.log("================================================");
 const r=spawnSync(process.execPath,[path.join(__dirname,dosya)],{
   cwd:__dirname,stdio:"inherit",env:process.env,timeout:180000
 });
 if(r.error || r.status!==0) {
   console.error("\n[DURDU] Test basarisiz:",dosya,r.error?.message||("exit "+r.status));
   process.exitCode=1;break;
 }
 basarili++;
}
console.log("\nBASARILI TEST DOSYASI: "+basarili+"/"+tests.length);
if(basarili===tests.length){
  console.log("Tum regresyon surecleri basarili. KONTROL SAYISI: 13 yeni + 111 eski + 5 WSS = 129 (bagimsiz senaryolar).");
}
