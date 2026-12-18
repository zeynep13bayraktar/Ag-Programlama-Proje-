"use strict";

// 44.5A: Gercek SQLite + gruplar + sifreli ozel mesaj kaliciligi ve ACK.
// ws:// SADECE 127.0.0.1'de, SAHTE test hesaplariyla kullanilir.
// Grup/genel mesaj ve ACK zamanlayicisi kapali; WSS henuz yok.
const WebSocket = require("ws");
const { kimlikAkisiOlustur } = require("./kimlik_akisi");
const { kimlikKapisiOlustur } = require("./kimlik_kapisi");
const { cevrimiciDurumuOlustur } = require("./cevrimici_durumu");
const { grupIslemleriOlustur } = require("./grup_44_4b");
const { mesajIslemleriOlustur } = require("./mesaj_44_5a");

async function sunucuBaslat({ db, port = 0, heartbeatMs = 1000 } = {}) {
    if (!db || typeof db.oturumDogrula !== "function" ||
        typeof db.kullaniciGetir !== "function") {
        throw new TypeError("Onceden baslatilmis gercek db.js gerekli.");
    }

    const akis = kimlikAkisiOlustur(db);
    const kapi = kimlikKapisiOlustur(akis);
    const presence = cevrimiciDurumuOlustur(db);
    const grupIslemleri = grupIslemleriOlustur(db);
    const mesajIslemleri = mesajIslemleriOlustur(db);
    const aktifler = new Map(); // userId -> WebSocket (tek aktif baglanti)
    const wss = new WebSocket.Server({
        host: "127.0.0.1", port, maxPayload: 64 * 1024
    });

    function gonder(socket, yanit) {
        if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(yanit));
        }
    }
    function hata(socket, code, message) {
        gonder(socket, { type: "error", code, message });
    }
    function temizle(socket) {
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
                aktifler.set(user.userId, socket);
                gonder(socket, karar.yanit);
                // Oturum cevabindan SONRA bekleyen ozel mesajlar sunulur.
                // Mesaj ancak istemci ACK gonderirse teslim edilmis sayilir.
                setImmediate(() => {
                    if (socket.readyState !== WebSocket.OPEN ||
                        aktifler.get(user.userId) !== socket) return;
                    try {
                        for (const ev of mesajIslemleri.bekleyenOlaylari(user.username)) {
                            gonder(socket, ev);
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
            // Kimligi dogrulanmis istemciye grup/davet erisimi.
            if (grupIslemleri.komutlar.has(paket.type)) {
                try {
                    return gonder(socket, grupIslemleri.islemYap(paket, karar.kimlik));
                } catch (_) {
                    return hata(socket, "GROUP_DB_ERROR", "Grup islemi tamamlanamadi.");
                }
            }
            if (mesajIslemleri.komutlar.has(paket.type)) {
                try {
                    const sonuc=mesajIslemleri.islemYap(paket,karar.kimlik);
                    gonder(socket,sonuc.response);
                    if (sonuc.event && sonuc.aliciId) {
                        const aliciSocket=aktifler.get(sonuc.aliciId);
                        if (aliciSocket?.readyState === WebSocket.OPEN) {
                            gonder(aliciSocket,sonuc.event);
                        }
                    }
                } catch (_) {
                    hata(socket,"MESSAGE_DB_ERROR","Mesaj islemi tamamlanamadi.");
                }
                return;
            }
            return hata(socket,"NOT_IMPLEMENTED_44_5A",
                "Grup/genel mesaj ve 30 saniyelik ACK tekrari henuz acik degil.");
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
            wss.once("listening", resolve);
            wss.once("error", reject);
        });
    } catch (err) {
        clearInterval(heartbeat);
        throw err;
    }
    return {
        port: wss.address().port,
        async kapat() {
            clearInterval(heartbeat);
            for (const socket of wss.clients) socket.terminate();
            await new Promise((resolve) => wss.close(resolve));
        }
    };
}

// Tek basina calistirilirsa yalnizca deneme07/veritabani'da yerel DB olusur.
if (require.main === module) {
    (async () => {
        const db = require("./veritabani/db");
        await db.baslat();
        db.tumKullanicilariCevrimdisiYap();
        const sunucu = await sunucuBaslat({db, port:18081});
        console.log(`44.5A YEREL TEST: ws://127.0.0.1:${sunucu.port}`);
        console.log("Yalnizca SAHTE test hesaplari. WSS degil!");
    })().catch((err) => {
        console.error("Baslatma basarisiz:", err.message);
        process.exitCode = 1;
    });
}

module.exports = {sunucuBaslat};
