# SADECE AYNI BILGISAYARDA, ESKI SUNUCU KAPALIYKEN calistirilir.
# deneme15'teki GERCEK test hesaplari, DB ve ayni CA sertifikalari
# deneme16'ya kopyalanir. Kaynak dosyalar ASLA silinmez/degistirilmez.
$ErrorActionPreference = "Stop"
$hedef = $PSScriptRoot
$kaynak = Join-Path (Split-Path $hedef -Parent) "deneme15"
if (-not (Test-Path (Join-Path $kaynak "veritabani\mesajlasma.db"))) {
    throw "deneme15 veritabani bulunamadi."
}
if (-not (Test-Path (Join-Path $kaynak "sertifikalar\ca.crt"))) {
    throw "deneme15 CA sertifikalari bulunamadi."
}
if (Get-NetTCPConnection -LocalPort 8443 -State Listen -ErrorAction SilentlyContinue) {
    throw "8443 portunda WSS sunucusu acik! Once CTRL+C ile kapatin."
}
$hedefDB = Join-Path $hedef "veritabani\mesajlasma.db"
$hedefCert = Join-Path $hedef "sertifikalar"
if ((Test-Path $hedefDB) -or (Test-Path $hedefCert)) {
    throw "deneme16'da DB veya sertifikalar zaten var; uzerine yazma islemi engellendi."
}
# Kopyala, tasima veya silme YOK!
Copy-Item -LiteralPath (Join-Path $kaynak "veritabani\mesajlasma.db") -Destination $hedefDB
Copy-Item -LiteralPath (Join-Path $kaynak "sertifikalar") -Destination $hedefCert -Recurse
Write-Host "[OK] deneme15 veritabani ve sertifikalar deneme16'ya KOPYALANDI."
Write-Host "[OK] deneme15'e dokunulmadi."
Write-Host "[UYARI] ca.key ve server.key paylasilmaz."
