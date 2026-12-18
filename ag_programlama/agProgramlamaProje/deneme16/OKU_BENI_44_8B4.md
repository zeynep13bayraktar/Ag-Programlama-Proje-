# 44.8B/4 — SADECE ZEYNEP'IN BACKEND KISMI (deneme16)
Bu paket, dogrulanmis WSS oturumunda **sifreli OZEL sohbet gecmisini** geri getiren API'yi ekler.
**Fatima'nin `veritabani/db.js` kodu, Merve'nin Flutter kodu ve eski `deneme15` degistirilmedi.**

## Biten teknik is
- Yeni dosya `gecmis_44_8b4.js`: SQLite dosyasinin **salt-okunur anlik kopyasini** `sql.js` ile okur.
- Yeni sunucu `sunucu_44_8b4.js`: `get_conversation_history` komutunu mevcut WSS kimlik kontrolunden sonra calistirir.
- Yeni baslatma dosyasi `baslat_44_8b4.js`: localhost 8443, onceki TLS kurallari korunur.
- Mesajlari sadece o anda kimligi dogrulanmis kullanicinin secilen tek kisi ile yaptigi **private** sohbetten secer.
- `pending` ve `delivered` gecmise dahildir; **`cancelled` harictir**.
- Karsi taraf UUID'si server tarafinda DB'den cozulur; client'in gonderdigi `sender` alanina guvenilmez.
- Mesaj hash'i okumada tekrar kontrol edilir; sifre sunucu tarafinda cozulmez.
- Limit varsayilan 20, en fazla 50; cursor ile sonraki eski sayfalar. `requestId` geri gonderilir.
- Okuma yeni mesaj uretmez; `message_deliveries` ve ACK'leri degistirmez.
- Grup/genel yayin gecmisi BU PAKETTE YOK: ayri erisim/uyelik karari gerektirir.
- Gecmiste gonderenin kendisi icin `encryptedKeys` yoksa o eski mesaji gonderen cozemez (E2EE siniri).
- Anahtar rotasyonu sonrasi eski mesajlari cozumleme Merve'nin guvenli anahtar arsivi gerektirir.

## 1 — ZIP'i cikar
`deneme16` klasorunu `agProgramlamaProje` icine koy. `deneme15`i SILME / DEGISTIRME.

```
agProgramlamaProje/
  deneme15/     <- calisan onceki surum
  deneme16/     <- bu yeni surum
```

## 2 — Gercek WSS + gecmis entegrasyon testini calistir
Eski 8443 WSS sunucusu aciksa CTRL+C ile kapat; test once test serverini acip kapatir.

PowerShell (deneme16 klasoru):
```
node .\test_44_8b4_ozel_gecmis_wss.js
```
Beklenen **13/13**. Test 3 yapay RSA hesabi ve gecici SQLite olusturur;
asil `mesajlasma.db` dosyasina dokunmaz.

Daha sonra tum eski kontrolleri deneme16'nin YENI sunucu kodu ile calistirmak icin:
```
node .\tum_testler_44_8b4.js
```
Bu 11 scripti peş peşe calistirir; herhangi biri hata verirse durur.
**Sonucu gormeden "gecti" saymayin.** Bu ortamda node modulleri olmadigi icin
gercek WSS+SQLite testini burada calistiramadim.

## 3 — Daha once kaydedilmis mesajlari deneme16'da korumak
*Istege bagli*, ama onceki A/B mesajlarini arayuzde ileride tekrar gormek istiyorsan GEREKLI.

**Once deneme15 sunucusunu tamamen durdur (CTRL+C).**
Ardindan `deneme16` PowerShell'inde:
```
powershell -ExecutionPolicy Bypass -File .\onceki_test_verisini_kopyala_44_8b4.ps1
```
Bu script `deneme15/veritabani/mesajlasma.db` ve `deneme15/sertifikalar/`
klasorunu `deneme16/` altina **kopyalar**. Kaynaga dokunmaz.
Hedefte veri varsa ustune yazmak yerine hata verir.
Sertifikalarin *ozel anahtarlari sadece ayni guvenilen yerel bilgisayarda kalir*.
`ca.key` / `server.key` dosyalarini Merve'ye veya GitHub'a gonderme.

**Onceki hesabinin son kullanici ozel RSA anahtarlari Flutter cihazinda bulunmalidir**;
DB ve CA kopyalamak onlari kurtarmaz.

## 4 — Yeni backend'i baslat
`deneme15` sunucusu kapali olacak (8443 port cakismasi olmasin).
```
node .\baslat_44_8b4.js
```
Merve farkli bilgisayardaysa, onceki Tailscale Serve + Merve TCP koprusu
ayni sekilde yeniden kurulur. Flutter adresi yine `wss://127.0.0.1:8443`.
Yeni CA olusturulduysa Merve'ye YENI *acik* `test_ca.pem` gonder;
eskisini kopyaladiysan parmak izi ayni kalir.

## 5 — Flutter icin yeni protokol (Merve'ye ilet)
Istekte oncelikle login/register/resume basarili olmalidir:
```json
{
  "type": "get_conversation_history",
  "targetType": "private",
  "targetId": "B_KULLANICI_UUID",
  "limit": 20,
  "requestId": "ISTEK_UUID"
}
```
Daha eski sayfalar icin `cursor: oncekiYanit.data.nextCursor`.
Baska kullanicinin sohbetini sadece `sender` alanini degistirerek soramaz.

Cevap:
```json
{
  "type": "success",
  "action": "get_conversation_history",
  "code": "HISTORY_OK",
  "requestId": "ISTEK_UUID",
  "data": {
    "targetType": "private",
    "targetId": "B_KULLANICI_UUID",
    "messages": [
      {
        "messageId": "MESAJ_UUID",
        "clientMessageId": "ISTEMCI_MESAJ_UUID",
        "sender": "a",
        "senderId": "A_KULLANICI_UUID",
        "recipientId": "B_KULLANICI_UUID",
        "targetType": "private",
        "targetId": "b",
        "ciphertext": "...",
        "iv": "...",
        "authTag": "...",
        "encryptedKeys": {"a":"...","b":"..."},
        "messageHash": "...",
        "signature": "...",
        "createdAt": "2026-12-16 12:00:00",
        "deliveryStatus": "delivered",
        "isOutgoing": true,
        "historical": true
      }
    ],
    "hasMore": false,
    "nextCursor": null
  }
}
```
Not: alanlardaki UUID/kriptografi bilgileri **ornek**. `messages` dizisi eski->yeni
siradadir (her sayfa icinde kronolojik). `nextCursor` secilen sohbetin daha eski
sayfasini getirir. Cursor opaktir, Flutter kendisi uretmez.

Hata kodlari: `NOT_AUTHENTICATED`, `INVALID_REQUEST_ID`,
`INVALID_HISTORY_TARGET`, `USER_NOT_FOUND`, `HISTORY_TARGET_NOT_SUPPORTED`,
`INVALID_HISTORY_LIMIT`, `INVALID_HISTORY_CURSOR`, `HISTORY_DB_ERROR`,
`HISTORY_INTEGRITY_ERROR`.

MERVE'NIN YAPMASI GEREKEN (bu paket yapmaz):
- Sohbet acilinca `get_conversation_history` yollamak.
- Gelen `data.messages` dizisini ayni mevcut E2EE cozumleme fonksiyonunda,
  saklanmis ozel anahtarla dogrulayip cozmek.
- **Gecmise ACK yollamamak**; gelen `encrypted_message` canli olayiyla karistirmamak.
- `messageId` ile birlestirip tekrarli gosterimi engellemek, mesajlari tarihe gore siralamak.
- Cikis/giris arasinda diger hesabin gorusmelerini gostermemek.
- Anahtar yenileme halinde onceki private key'leri guvenle korumak; eski imzayi
  dogrulamak icin eski sertifika/public-key surumu gerekir.

FATIMA'DAN SONRA ISTENEBILECEK (SU AN GEREKMIYOR):
- Performans icin `db.js` icine salt-okunur, sayfali yetki-kontrollu
  bir `sohbetGecmisiGetir` metodu eklemek. Mevcut read-only backend adaptoru
  gecici/yerel proje icin calisir, fakat dosyayi her sorguda bastan okur.
- Anahtar versiyonu/sertifika arsivi ve grup/broadcast gecmis erisim kurallari.

## Guvenlik
- `deneme16/sertifikalar`, `deneme16/veritabani/mesajlasma.db`
  ve test ozel anahtarlarini public GitHub'a YUKLEME.
- Kod `db.js` tablolari uzerinde UPDATE / DELETE / INSERT yapmaz.
- `cancelled` mesajlar gecmiste tekrar goruntulenmez.
- Mesaj hash'i okuma sirasinda kontrol edilir; imza/gonderen kimligi istemcide
  eski sertifika/anahtar versiyonu kullanilarak dogrulanmalidir.
