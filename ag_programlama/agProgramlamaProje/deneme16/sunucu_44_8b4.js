"use strict";

// 44.7: WSS/TLS tasimasi uzerinden gercek SQLite + E2EE mesaj fonksiyonlari.
// SADECE yerel izole test; CA guvenini istemci acikca kurmalidir.
 // Sertifika/ozel anahtar bu dosyada uretilmez veya tutulmaz.
const WebSocket = require("ws");
const https = require("node:https");
const { kimlikAkisiOlustur } = require("./kimlik_akisi");
const { kimlikKapisiOlustur } = require("./kimlik_kapisi");
const { cevrimiciDurumuOlustur } = require("./cevrimici_durumu");
const { grupIslemleriOlustur } = require("./grup_44_4b");
const { mesajIslemleriOlustur } = require("./mesaj_44_5a");
const { gecmisIslemleriOlustur } = require("./gecmis_44_8b4");
const path = require("node:path");
const { teslimTakibiOlustur } = require("./teslim_44_5b");
const { grupMesajIslemleriOlustur } = require("./grup_mesaj_44_6a");
const { genelMesajIslemleriOlustur } = require("./genel_mesaj_44_6b");
const { kullaniciDiziniOlustur } = require("./kullanici_dizini_44_8b1");
const { anahtarYayinOlustur } = require("./anahtar_yayin_44_8a2");
const { grupBildirimleriOlustur } = require("./grup_bildirimleri_44_8a2");

async function sunucuBaslat({ db, port = 0, heartbeatMs = 1000, ackMs = 30000, tls,
    historyDbPath = path.join(__dirname, "veritabani", "mesajlasma.db") } = {}) {
    // WSS disinda baglanti acilamaz. Test de dahil tum parola/tokenlar TLS'den gecer.
    if (!tls || typeof tls.cert !== "string" || typeof tls.key !== "string" ||
        !tls.cert.includes("BEGIN CERTIFICATE") || !tls.key.includes("PRIVATE KEY")) {
        throw new TypeError("WSS icin TLS sertifikasi ve ozel anahtar zorunlu.");
    }
    if (!db || typeof db.oturumDogrula !== "function" ||
        typeof db.kullaniciGetir !== "function") {
        throw new TypeError("Onceden baslatilmis gercek db.js gerekli.");
    }

    const akis = kimlikAkisiOlustur(db);
    const kapi = kimlikKapisiOlustur(akis);
    const presence = cevrimiciDurumuOlustur(db);
    const grupIslemleri = grupIslemleriOlustur(db);
    const mesajIslemleri = mesajIslemleriOlustur(db);
    const grupMesaj = grupMesajIslemleriOlustur(db);
    const genelMesaj = genelMesajIslemleriOlustur(db);
    const dizin = kullaniciDiziniOlustur(db);
    const gecmis = await gecmisIslemleriOlustur({db, dbPath: historyDbPath});
    const aktifler = new Map(); // userId -> WebSocket (tek aktif baglanti)
    const socketTokenlari = new WeakMap(); // token sadece sunucuda, yetkili socket icin
    const anahtarYayin = anahtarYayinOlustur({db});
    // Yalnizca loopback: Flutter/emulator ag testine kadar disa acmayin.
    const httpsServer = https.createServer({
        cert: tls.cert, key: tls.key, minVersion: "TLSv1.2"
    }, (_req, res) => {
        res.writeHead(404, {"Content-Type":"text/plain; charset=utf-8"});
        res.end("Not found");
    });
    const wss = new WebSocket.Server({
        server: httpsServer, maxPayload: 64 * 1024
    });

    function gonder(socket, yanit) {
        if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(yanit));
        }
    }
    function hata(socket, code, message, paket = null) {
        const yanit = {type:"error", code, message};
        if (typeof paket?.requestId === "string" &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(paket.requestId)) {
            yanit.requestId = paket.requestId;
        }
        gonder(socket, yanit);
    }
    const teslim = teslimTakibiOlustur({db, aktifler, gonder, WebSocket, ackMs});
    const grupBildirimleri = grupBildirimleriOlustur({db, aktifler, gonder});

    function temizle(socket) {
        anahtarYayin.temizle(socket);
        socketTokenlari.delete(socket);
        if (socket.kimlik) teslim.ayrildi(socket.kimlik.userId);
        const kimlik = socket.kimlik;
        if (kimlik && aktifler.get(kimlik.userId) === socket) {
            aktifler.delete(kimlik.userId);
        }
        presence.ayir(socket);
        akis.baglantiTemizle(socket);
        socket.kimlik = null;
    }

    wss.on("connection", (socket) => {
        socket.kimlik = null;
        socket.on("close", () => temizle(socket));
        socket.on("error", () => {}); // Soket hatasi ana sunucuyu dusurmesin.

        socket.on("message", (ham) => {
            let paket;
            try { paket = JSON.parse(ham.toString()); }
            catch (_) { return hata(socket, "INVALID_JSON", "Gecersiz JSON."); }
            if (!paket || Array.isArray(paket) ||
                typeof paket !== "object") {
                return hata(socket, "INVALID_PACKET", "Gecersiz paket.");
            }

            // Resume tokeni gercekten gecerliyse aktif baglanti kontrolu.
            // login/register icin ONCE parola ve hesap kontrolu yapilir;
            // aksi halde yetkisiz kisi kimin online oldugunu ogrenebilir.
            if (paket.type === "resume" && typeof paket.token === "string") {
                const sonuc = db.oturumDogrula(paket.token);
                const aday = sonuc?.ok ? sonuc.user.userId : null;
                const bagli = aday && aktifler.get(aday);
                if (bagli && bagli !== socket &&
                    bagli.readyState === WebSocket.OPEN) {
                    return hata(socket, "ALREADY_LOGGED_IN", "Hesap zaten bagli.");
                }
            }

            const karar = kapi.paketiKontrolEt(socket, paket);
            if (!karar.islemeDevam) {
                const basariliKimlik = karar.yanit?.type === "success" &&
                    ["login", "register", "resume"].includes(paket.type);
                if (!basariliKimlik) {
                    if (typeof paket.requestId === "string" &&
                        /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(paket.requestId) &&
                        karar.yanit && !karar.yanit.requestId) {
                        karar.yanit.requestId = paket.requestId;
                    }
                    gonder(socket, karar.yanit);
                    if (karar.yanit?.code === "SESSION_INVALID") {
                        socket.close(1008, "Oturum gecersiz");
                    }
                    return;
                }

                const user = karar.yanit.data.user;
                const eski = aktifler.get(user.userId);
                if (eski && eski !== socket &&
                    eski.readyState === WebSocket.OPEN) {
                    // Koruma: normal akista ustteki kontrol yakalar.
                    if (paket.type !== "resume") {
                        db.cikisYap(karar.yanit.data.token);
                    }
                    akis.baglantiTemizle(socket);
                    return hata(socket, "ALREADY_LOGGED_IN", "Hesap zaten bagli.");
                }

                const durum = presence.bagla(socket, user);
                if (!durum.ok) {
                    if (paket.type !== "resume") {
                        db.cikisYap(karar.yanit.data.token);
                    }
                    akis.baglantiTemizle(socket);
                    return hata(socket, "PRESENCE_DB_ERROR", "Cevrimici durum yazilamadi.");
                }
                socket.kimlik = {userId:user.userId, username:user.username};
                socketTokenlari.set(socket, paket.type === "resume" ? paket.token : karar.yanit.data.token);
                aktifler.set(user.userId, socket);
                gonder(socket, karar.yanit);
                // Oturum cevabindan SONRA bekleyen ozel mesajlar sunulur.
                // Mesaj ancak istemci ACK gonderirse teslim edilmis sayilir.
                setImmediate(() => {
                    if (socket.readyState !== WebSocket.OPEN ||
                        aktifler.get(user.userId) !== socket) return;
                    try {
                        grupBildirimleri.bekleyenDavetleriIlet(user.username);
                        const bekleyen = [...mesajIslemleri.bekleyenOlaylari(user.username),
                            ...grupMesaj.bekleyenOlaylari(user.username),
                            ...genelMesaj.bekleyenOlaylari(user.username)]
                            .sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
                        for (const ev of bekleyen) {
                            teslim.ilet(ev, user.userId);
                        }
                    } catch (_) {
                        hata(socket,"PENDING_DELIVERY_ERROR","Bekleyen mesaj okunamadi.");
                    }
                });
                return;
            }

            if (aktifler.get(karar.kimlik.userId) !== socket) {
                hata(socket, "SESSION_INVALID", "Baglanti oturumu eslesmedi.");
                return socket.close(1008, "Oturum eslesmedi");
            }

            if (paket.type === "logout") {
                const sonuc = akis.oturumuKapat(socket);
                if (!sonuc.ok) return hata(socket, "LOGOUT_FAILED", "Cikis basarisiz.");
                temizle(socket); // DB is_online=0 (son aktif socket)
                gonder(socket, {type:"success", action:"logout", code:"LOGOUT_OK"});
                return socket.close(1000, "Cikis yapildi");
            }
            if (paket.type === "my_status") {
                const kayit = db.kullaniciGetirById(karar.kimlik.userId);
                return gonder(socket, {
                    type: "success", code: "MY_STATUS_OK",
                    data: {userId: karar.kimlik.userId,
                           username: karar.kimlik.username,
                           isOnline: Boolean(kayit?.is_online)}
                });
            }
            // 44.8B/1: Flutter lib2 icin filtreli, kimlikli ve salt-okunur dizin API'leri.
            if (dizin.komutlar.has(paket.type)) {
                try { return gonder(socket, dizin.islemYap(paket, karar.kimlik)); }
                catch (err) {
                    console.error("[KULLANICI DIZINI]", err.message);
                    return hata(socket,"USER_DIRECTORY_ERROR","Kullanici sorgusu tamamlanamadi.",paket);
                }
            }
            // Kimligi dogrulanmis istemciye grup/davet erisimi.
            // 44.8A/2: yeni anahtar sahipligini kriptografik olarak kanitlayarak yayinla.
            if (anahtarYayin.komutlar.has(paket.type)) {
                try {
                    const yanit = anahtarYayin.islemYap(paket, karar.kimlik, socket,
                        socketTokenlari.get(socket));
                    return gonder(socket, yanit);
                } catch (err) {
                    console.error("[ANAHTAR YAYIN]", err.message);
                    return hata(socket, "KEY_UPDATE_ERROR", "Anahtar islemi tamamlanamadi.", paket);
                }
            }
            if (grupIslemleri.komutlar.has(paket.type)) {
                try {
                    const onceki = grupBildirimleri.oncekiDurumu(paket, karar.kimlik);
                    const yanit = grupIslemleri.islemYap(paket, karar.kimlik);
                    gonder(socket, yanit);
                    if (yanit?.type === "success") {
                        try { grupBildirimleri.degisikligiIlet(paket, karar.kimlik, yanit, onceki); }
                        catch (e) { console.error("[GRUP BILDIRIM]", e.message); }
                    }
                    return;
                } catch (err) {
                    console.error("[GRUP DB]", err.message);
                    return hata(socket, "GROUP_DB_ERROR", "Grup islemi tamamlanamadi.", paket);
                }
            }
            if (paket.type === "block_user" || paket.type === "unblock_user") {
                try {
                    const kim = karar.kimlik;
                    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
                    if (typeof paket.userId !== "string" || !UUID.test(paket.userId))
                        return hata(socket,"INVALID_USER_ID","Gecersiz UUID.",paket);
                    if (paket.userId === kim.userId) return hata(socket,"INVALID_BLOCK_TARGET","Kendin engellenemezsin.",paket);
                    const hedef = db.kullaniciGetirById(paket.userId);
                    if (!hedef) return hata(socket,"USER_NOT_FOUND","Kullanici yok.",paket);
                    if (paket.type === "block_user") {
                        // DB guncellenmeden ONCE iki yondeli pending mesajlari yakala.
                        const gelenler = [
                            ...db.cevrimdisiMesajlariGetir(kim.username)
                                .filter(m=>m.targetType === "private" && m.sender === hedef.username)
                                .map(m=>({m,recipient:kim.username,recipientId:kim.userId})),
                            ...db.cevrimdisiMesajlariGetir(hedef.username)
                                .filter(m=>m.targetType === "private" && m.sender === kim.username)
                                .map(m=>({m,recipient:hedef.username,recipientId:hedef.user_id}))
                        ];
                        // Genel yayin: engelleme varken iki yonlu aktif ACK tekrarlarini
                        // durdur. DB'deki eski broadcast kaydi burada SILINMEZ;
                        // bekleyenOlaylari/ilet engel boyunca teslimi engeller.
                        const yayinBekleyen = [
                            ...db.cevrimdisiMesajlariGetir(kim.username)
                                .filter(m=>m.targetType === "broadcast" && m.sender === hedef.username)
                                .map(m=>({messageId:m.messageId,recipient:kim.username})),
                            ...db.cevrimdisiMesajlariGetir(hedef.username)
                                .filter(m=>m.targetType === "broadcast" && m.sender === kim.username)
                                .map(m=>({messageId:m.messageId,recipient:hedef.username}))
                        ];
                        const r=db.kullaniciEngelle(kim.username,hedef.username);
                        if (!r?.ok) return hata(socket,r?.error||"BLOCK_FAILED","Engelleme basarisiz.",paket);
                        for (const p of yayinBekleyen) teslim.durdur(p.messageId,p.recipient);
                        for (const {m,recipient,recipientId} of gelenler) {
                            teslim.durdur(m.messageId,recipient);
                            // Alıcıya iptal edilen mesaji bir daha iletme.
                            teslim.bildirim(m,recipientId,"cancelled");
                        }
                        return gonder(socket,{type:"success",action:"block_user",code:"USER_BLOCKED_OK",
                            requestId:paket.requestId,data:{userId:hedef.user_id,
                            cancelledMessageIds:[...new Set(gelenler.map(x=>x.m.messageId))]}});
                    }
                    const r=db.engelKaldir(kim.username,hedef.username);
                    if (!r?.ok) return hata(socket,r?.error||"UNBLOCK_FAILED","Engel kaldirilamadi.",paket);
                    return gonder(socket,{type:"success",action:"unblock_user",code:"USER_UNBLOCKED_OK",
                        requestId:paket.requestId,data:{userId:hedef.user_id}});
                } catch (_) { return hata(socket,"BLOCK_DB_ERROR","Engelleme islemi tamamlanamadi.",paket); }
            }
            // 44.8B/4: Kimligi dogrulanmis kullaniciya salt-okunur
            // ve sifreli OZEL mesaj gecmisi. Mesaj ACK'lenmez.
            if (gecmis.komutlar.has(paket.type)) {
                try {
                    return gonder(socket, gecmis.islemYap(paket, karar.kimlik));
                } catch (err) {
                    console.error("[GECMIS HATASI]", err.message);
                    return hata(socket, "HISTORY_ERROR", "Gecmis okunamadi.", paket);
                }
            }
            if (paket.type === "list_pending_messages") {
                try {
                    const messages = [...mesajIslemleri.bekleyenOlaylari(karar.kimlik.username),
                        ...grupMesaj.bekleyenOlaylari(karar.kimlik.username),
                        ...genelMesaj.bekleyenOlaylari(karar.kimlik.username)]
                        .sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
                    return gonder(socket,{type:"success",action:paket.type,code:"PENDING_MESSAGES_OK",
                        requestId:paket.requestId,data:{messages}});
                } catch (_) { return hata(socket,"PENDING_DELIVERY_ERROR","Bekleyen mesaj okunamadi.",paket); }
            }
            if (grupMesaj.komutlar.has(paket.type)) {
                try {
                    const sonuc=grupMesaj.islemYap(paket,karar.kimlik);
                    gonder(socket,sonuc.response);
                    for (const d of sonuc.deliveries||[]) teslim.ilet(d.event,d.recipientId);
                } catch (err) { console.error("[GRUP MESAJ HATASI]",err.stack || err.message);
                    hata(socket,"GROUP_MESSAGE_DB_ERROR","Grup mesaji tamamlanamadi.",paket); }
                return;
            }
            if (genelMesaj.komutlar.has(paket.type)) {
                try {
                    const sonuc = genelMesaj.islemYap(paket, karar.kimlik);
                    gonder(socket, sonuc.response);
                    for (const d of sonuc.deliveries || []) {
                        teslim.ilet(d.event, d.recipientId);
                    }
                } catch (err) {
                    console.error("[GENEL MESAJ HATASI]", err.stack || err.message);
                    hata(socket, "BROADCAST_DB_ERROR", "Genel yayin tamamlanamadi.", paket);
                }
                return;
            }
            if (mesajIslemleri.komutlar.has(paket.type)) {
                try {
                    // ACK'den ONCE bekleyen kaydi oku; sonradan DB'den kaybolacak.
                    const ackOnce = paket.type === "message_ack" && typeof paket.messageId === "string"
                        ? db.cevrimdisiMesajlariGetir(karar.kimlik.username)
                            .find(m=>m.messageId === paket.messageId)
                        : null;
                    const sonuc=mesajIslemleri.islemYap(paket,karar.kimlik);
                    gonder(socket,sonuc.response);
                    if (paket.type === "message_ack" && sonuc.response?.code === "ACK_RECORDED") {
                        teslim.durdur(paket.messageId,karar.kimlik.username);
                        if (ackOnce) teslim.bildirim(ackOnce,karar.kimlik.userId,"delivered");
                    }
                    if (sonuc.event && sonuc.aliciId) teslim.ilet(sonuc.event,sonuc.aliciId);
                } catch (err) {
                    console.error("[MESAJ HATASI]",err.stack || err.message);
                    hata(socket,"MESSAGE_DB_ERROR","Mesaj islemi tamamlanamadi.",paket);
                }
                return;
            }
            return hata(socket,"NOT_IMPLEMENTED_44_8B1",
                "Bu komut henuz desteklenmiyor.", paket);
        });
    });

    const heartbeat = setInterval(() => {
        for (const socket of wss.clients) {
            if (socket.kimlik && !akis.oturumuDogrula(socket).ok) {
                hata(socket, "SESSION_INVALID", "Oturum gecersiz.");
                socket.close(1008, "Oturum gecersiz");
            }
        }
    }, heartbeatMs);
    heartbeat.unref();

    try {
        await new Promise((resolve, reject) => {
            const onError = (err) => {
                httpsServer.off("listening", onListening);
                reject(err);
            };
            const onListening = () => {
                httpsServer.off("error", onError);
                resolve();
            };
            httpsServer.once("error", onError);
            httpsServer.once("listening", onListening);
            httpsServer.listen(port, "127.0.0.1");
        });
    } catch (err) {
        clearInterval(heartbeat);
        wss.close();
        try { httpsServer.close(); } catch (_) {}
        throw err;
    }
    return {
        port: httpsServer.address().port,
        async kapat() {
            clearInterval(heartbeat);
            teslim.kapat();
            for (const socket of wss.clients) socket.terminate();
            await new Promise(resolve => wss.close(resolve));
            await new Promise((resolve, reject) => {
                httpsServer.close(err => {
                    if (err && err.code !== "ERR_SERVER_NOT_RUNNING") reject(err);
                    else resolve();
                });
            });
        }
    };
}

module.exports = {sunucuBaslat};
