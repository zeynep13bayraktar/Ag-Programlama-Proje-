const WebSocket = require ("ws"); 

const sunucu = new WebSocket.Server ({host: "127.0.0.1", port: 18080, maxPayload: 64 * 1024});

const { randomUUID } = require("node:crypto");

// 43.7: Yalnizca yerel TEST icin; gercek db / WSS baglantisi degil.
const { kimlikAkisiOlustur } = require("./kimlik_akisi");
const { kimlikKapisiOlustur } = require("./kimlik_kapisi");
const sahteDb = require("./sahte_db");
const kimlikAkisi = kimlikAkisiOlustur(sahteDb);
const kimlikKapisi = kimlikKapisiOlustur(kimlikAkisi);
const { cevrimiciDurumuOlustur } = require("./cevrimici_durumu");
const cevrimiciDurumu = cevrimiciDurumuOlustur(sahteDb);


   

sunucu.on("listening", (socket) => {
    console.log("43.10 DENEME sunucusu 127.0.0.1:18080 portunda");
});

const kullanicilar = new Map();

const gruplar = new Map();

const bekleyenOnaylar = new Map();

const islenenMesajlar = new Map();

const cevrimdisiMesajlar = new Map();

const engellenenler = new Map();

const bekleyenDavetler = new Map();

const davetOnayiZorunlu = new Set();

const bilinenKullanicilar = new Set();


function hataGonder(socket, kod, mesaj) 
{
    socket.send(JSON.stringify({
        type: "error",
        code: kod,
        message: mesaj
    }));
}

function basariGonder(socket, kod, mesaj) 
{
    socket.send(JSON.stringify({
        type: "success",
        code: kod,
        message: mesaj
    }));
}



function grupBildirimiHazirla(
    grupAdi,
    grup,
    type,
    detay = {}
) 
{

    return {
        type: type,

        // Eski istemci komutlari icin gecici alan
        groupId: grupAdi,

        // Grubun benzersiz kimligi
        groupUuid: grup.kimlik,

        // Kullanicinin gordugu grup adi
        groupName: grupAdi,

        members: [...grup.uyeler],
        owners: [...grup.sahipler],
        createdBy: grup.kurucu,

        ...detay
    };
}



function teslimTakibiBaslat(gonderenSocket, aliciSocket, messageId, messageType, mesajJson) 
{

    const aliciAdi = aliciSocket.kullaniciAdi;
    const anahtar = messageId + ":" + aliciAdi;

    const kayit = {
        messageId: messageId,
        recipient: aliciAdi,
        gonderenSocket: gonderenSocket,
        aliciSocket: aliciSocket,
        messageType: messageType,
        mesajJson: mesajJson,
        denemeSayisi: 1,
        zamanlayici: null
    };

    function zamanAsimi() 
    {

        if (bekleyenOnaylar.get(anahtar) !== kayit) 
        {
            return;
        }

        if (kayit.denemeSayisi === 1 &&
            aliciSocket.readyState === WebSocket.OPEN) 
        {

            kayit.denemeSayisi = 2;

            console.log(
                "ACK gelmedi, mesaj yeniden gonderiliyor: " +
                messageId + " -> " + aliciAdi
            );

            aliciSocket.send(kayit.mesajJson);

            kayit.zamanlayici = setTimeout(zamanAsimi, 30000);

            return;
        }

        bekleyenOnaylar.delete(anahtar);

        if (kayit.gonderenSocket &&
            kayit.gonderenSocket.readyState === WebSocket.OPEN) 
        {

            kayit.gonderenSocket.send(JSON.stringify({
                type: "delivery_status",
                messageId: messageId,
                recipient: aliciAdi,
                messageType: messageType,
                status: "unconfirmed"
            }));
        }
    }

    kayit.zamanlayici = setTimeout(zamanAsimi, 30000);

    bekleyenOnaylar.set(anahtar, kayit);
}



function aralarindaEngelVarMi(kullanici1, kullanici2) 
{

    return (
        engellenenler.get(kullanici1)?.has(kullanici2) ||
        engellenenler.get(kullanici2)?.has(kullanici1) ||
        false
    );
}




function grupDavetiGonder(grupAdi, grup, davetEden, hedefAdi) 
{

    const hedefSocket = kullanicilar.get(hedefAdi);

    if (!hedefSocket ||
        hedefSocket.readyState !== WebSocket.OPEN) 
    {
        return false;
    }

    // Ayni gruba ayni kisi icin ikinci daveti olusturma.
    for (const davet of bekleyenDavetler.values()) 
    {
        if (davet.grupKimligi === grup.kimlik &&
            davet.hedef === hedefAdi) 
        {
            return false;
        }
    }

    const davetId = randomUUID();

    const davet = {
        davetId: davetId,
        grupAdi: grupAdi,
        grupKimligi: grup.kimlik,
        davetEden: davetEden,
        hedef: hedefAdi
    };

    bekleyenDavetler.set(davetId, davet);

    const zamanlayici = setTimeout(() => {
        if (bekleyenDavetler.get(davetId) === davet) {
            bekleyenDavetler.delete(davetId);
        }
    }, 10 * 60 * 1000);

    zamanlayici.unref();


    hedefSocket.send(JSON.stringify({
        type: "group_invitation",
        invitationId: davetId,

        groupId: grupAdi,
        groupUuid: grup.kimlik,
        groupName: grupAdi,

        invitedBy: davetEden
    }));

    return true;
}




function grupDavetleriniIptalEt(grup, ayrilanOwner = null) 
{

    let iptalSayisi = 0;

    for (const [davetId, davet] of bekleyenDavetler) 
    {

        if (davet.grupKimligi !== grup.kimlik) 
        {
            continue;
        }

        // Belirli bir owner verildiyse sadece onun
        // gonderdigi davetleri iptal et.
        if (ayrilanOwner !== null &&
            davet.davetEden !== ayrilanOwner) 
        {
            continue;
        }

        bekleyenDavetler.delete(davetId);
        iptalSayisi++;

        // Davet edilen kisiyi bilgilendir.
        const hedefSocket = kullanicilar.get(davet.hedef);

        if (hedefSocket &&
            hedefSocket.readyState === WebSocket.OPEN) 
        {

            hedefSocket.send(JSON.stringify({
                type: "group_invitation_cancelled",
                invitationId: davetId,
                groupId: davet.grupAdi,
                reason: ayrilanOwner === null
                    ? "group_deleted"
                    : "owner_left"
            }));
        }
    }

    return iptalSayisi;
}






sunucu.on("connection", (socket) => {
    console.log("Bir Kullanici Baglandi :p");

    socket.hayattaMi = true;

    socket.on("close", () => {
        kimlikAkisi.baglantiTemizle(socket);
        const sonuc = cevrimiciDurumu.ayir(socket);
        if (!sonuc.ok) console.error("Cevrimici durum DB guncelleme hatasi");
    });

    socket.on("pong", () => {
        socket.hayattaMi = true;
        console.log(socket.kullaniciAdi + " pong gonderdi!");
    });

    socket.on("message", (veri) => {
       
        let paket;

        try 
        {
            paket = JSON.parse(veri.toString());
        } 
        catch(hata) 
        {
            hataGonder(
                socket,
                "INVALID_JSON",
                "Gecersiz JSON verisi!"
            );
            return;
        }

        if (!paket || typeof paket !== "object" || Array.isArray(paket)) 
        {
            hataGonder(socket, "INVALID_PACKET", "Gecersiz paket!");
            return;
        }

        // 43.7 YEREL DENEME: eski, parolasiz kayit yolu KAPALIDIR.
        // Bu bolum gercek DB olmadan sinanir; asla uretimde kullanmayin.
        if (paket.type === "login" || paket.type === "register") {
            // Mevcut Map tek aktif baglanti tutuyor. Ayni kullanicinin
            // farkli bir soketle ayni anda girmesini bu denemede reddet.
            const aday = typeof paket.username === "string"
                ? paket.username.trim().toLowerCase() : null;
            if (aday) {
                for (const [aktifAd, aktifSocket] of kullanicilar) {
                    if (aktifSocket !== socket &&
                        aktifSocket.readyState === WebSocket.OPEN &&
                        aktifAd.toLowerCase() === aday) {
                        hataGonder(socket, "ALREADY_LOGGED_IN",
                            "Bu kullanici su anda bagli.");
                        return;
                    }
                }
            }
        }

        const karar = kimlikKapisi.paketiKontrolEt(socket, paket);
        if (!karar.islemeDevam) {
            if (karar.yanit?.type === "success" &&
                (paket.type === "register" || paket.type === "login" ||
                 paket.type === "resume")) {
                const { userId, username } = karar.yanit.data.user;

                // Tek aktif baglanti politikasi (SADECE bu deneme icin).
                // Resume yapan ikinci cihaz, ilk cihazin socket'ini ASLA ezmez.
                for (const [aktifAd, aktifSocket] of kullanicilar) {
                    if (aktifSocket !== socket &&
                        aktifSocket.readyState === WebSocket.OPEN &&
                        aktifAd.toLowerCase() === username.toLowerCase()) {
                        kimlikAkisi.baglantiTemizle(socket);
                        hataGonder(socket, "ALREADY_LOGGED_IN",
                            "Bu kullanici zaten bagli.");
                        socket.close(1008, "Zaten bagli");
                        return;
                    }
                }
                const durumSonucu = cevrimiciDurumu.bagla(socket, {userId, username});
                if (!durumSonucu.ok) {
                    kimlikAkisi.baglantiTemizle(socket);
                    hataGonder(socket, "PRESENCE_DB_ERROR", "Cevrimici durum kaydedilemedi.");
                    socket.close(1011, "Cevrimici durum hatasi");
                    return;
                }
                socket.userId = userId;
                socket.kullaniciAdi = username;
                kullanicilar.set(username, socket);
                bilinenKullanicilar.add(username);
                socket.send(JSON.stringify(karar.yanit));

                // Eski kayit yolundaki cevrimdisi mesaj teslimini koru.
                const kuyruk = cevrimdisiMesajlar.get(username) || [];
                for (const kayit of kuyruk) {
                    const gonderen = kullanicilar.get(kayit.gonderenAdi) || null;
                    const mesajJson = JSON.stringify(kayit.mesajPaketi);
                    teslimTakibiBaslat(
                        gonderen, socket, kayit.mesajPaketi.messageId,
                        "private", mesajJson
                    );
                    socket.send(mesajJson);
                }
                return;
            }

            socket.send(JSON.stringify(karar.yanit));
            if (karar.yanit?.code === "SESSION_INVALID") {
                socket.close(1008, "Oturum gecersiz");
            }
            return;
        }

        // Eski mesaj/grup komutlari yalnizca kimligi dogrulanmis
        // ve aktif Map'te yer alan socket'e ulasabilir.
        if (kullanicilar.get(karar.kimlik.username) !== socket) {
            hataGonder(socket, "SESSION_INVALID", "Baglanti oturumu eslesmedi.");
            socket.close(1008, "Oturum eslesmedi");
            return;
        }
        socket.userId = karar.kimlik.userId;
        socket.kullaniciAdi = karar.kimlik.username;

        // 43.8/43.9 TEST: cikis yapilirsa yalnizca bu socketin
        // tokeni DB uzerinden iptal edilir. 43.7'nin MOCK DB'si.
        if (paket.type === "logout") {
            const cikis = kimlikAkisi.oturumuKapat(socket);
            if (!cikis.ok) {
                hataGonder(socket, cikis.error,
                    "Oturum kapatilamadi.");
                return;
            }

            // Yalnizca bu soketi cikar; son soket ayrildiysa is_online=0 olur.
            const durumSonucu = cevrimiciDurumu.ayir(socket);
            if (!durumSonucu.ok) console.error("Logout cevrimici durum guncelleme hatasi");

            if (kullanicilar.get(cikis.username) === socket) {
                kullanicilar.delete(cikis.username);
            }

            socket.userId = null;
            socket.kullaniciAdi = null;

            socket.send(JSON.stringify({
                type: "success",
                action: "logout",
                code: "LOGOUT_OK",
                message: "Oturum kapatildi."
            }));
            socket.close(1000, "Cikis yapildi");
            return;
        }

        if (paket.type === "invite_settings") 
        {

            const kullaniciAdi = socket.kullaniciAdi;

            if (paket.action === "set" &&
                typeof paket.enabled === "boolean") 
            {

                if (paket.enabled) 
                {
                    davetOnayiZorunlu.add(kullaniciAdi);
                } 
                else 
                {
                    davetOnayiZorunlu.delete(kullaniciAdi);
                }

            } 
            else if (paket.action !== "get") 
            {

                hataGonder(socket, "INVALID_SETTINGS",
                    "Gecersiz davet ayari!");
                return;
            }

            socket.send(JSON.stringify({
                type: "invite_settings",
                enabled: davetOnayiZorunlu.has(kullaniciAdi)
            }));

            return;
        }

         
        if (paket.type === "group_invitation_response") 
        {

            const davetId = paket.invitationId;
            const karar = paket.action;

            if (typeof davetId !== "string" ||
                !["accept", "reject"].includes(karar)) 
            {

                hataGonder(socket, "INVALID_INVITATION",
                    "Gecersiz davet cevabi!");
                return;
            }

            const davet = bekleyenDavetler.get(davetId);

            if (!davet || davet.hedef !== socket.kullaniciAdi) 
            {

                hataGonder(socket, "INVITATION_NOT_FOUND",
                    "Sana ait bekleyen bir davet bulunamadi!");
                return;
            }

            const grup = gruplar.get(davet.grupAdi);

            // Grup silinmis veya ayni isimle yeniden olusturulmus olabilir.
            if (!grup || grup.kimlik !== davet.grupKimligi) 
            {

                bekleyenDavetler.delete(davetId);

                hataGonder(socket, "INVITATION_EXPIRED",
                    "Bu davet artik gecerli degil!");
                return;
            }

            // DAVETI REDDETME
            if (karar === "reject") 
            {

                bekleyenDavetler.delete(davetId);

                basariGonder(socket, "INVITATION_REJECTED",
                    davet.grupAdi + " grup davetini reddettin!");

                const davetEden = kullanicilar.get(davet.davetEden);

                if (davetEden &&
                    davetEden.readyState === WebSocket.OPEN) 
                {

                    davetEden.send(JSON.stringify({
                        type: "group_invitation_result",
                        groupId: davet.grupAdi,
                        username: socket.kullaniciAdi,
                        status: "rejected"
                    }));
                }

                return;
            }

            // DAVETI KABUL ETME
            if (!grup.sahipler.has(davet.davetEden)) 
            {

                bekleyenDavetler.delete(davetId);

                hataGonder(socket, "INVITER_NOT_OWNER",
                    "Daveti gonderen artik grup owner'i degil!");
                return;
            }

            if (grup.uyeler.has(socket.kullaniciAdi)) 
            {

                bekleyenDavetler.delete(davetId);

                hataGonder(socket, "ALREADY_MEMBER",
                    "Zaten bu grubun uyesisin!");
                return;
            }

            if (grup.uyeler.size >= 21) 
            {

                hataGonder(socket, "GROUP_FULL",
                    "Grup uye sinirina ulasildi!");
                return;
            }


            grup.uyeler.add(socket.kullaniciAdi);
            bekleyenDavetler.delete(davetId);

            basariGonder(socket, "INVITATION_ACCEPTED",
                davet.grupAdi + " davetini kabul ettin!");

            // Yeni katilan kullaniciya grup bilgilerini gonder.
            socket.send(JSON.stringify(
                grupBildirimiHazirla(
                    davet.grupAdi,
                    grup,
                    "group_added"
                )
            ));
            // Diger grup uyelerini bilgilendir.
            for (const uye of grup.uyeler) 
            {

                if (uye === socket.kullaniciAdi) 
                {
                    continue;
                }

                const baglanti = kullanicilar.get(uye);

                if (baglanti &&
                    baglanti.readyState === WebSocket.OPEN) 
                {

                    baglanti.send(JSON.stringify(
                        grupBildirimiHazirla(
                            davet.grupAdi,
                            grup,
                            "group_updated",
                            {
                                action: "member_added",
                                username: socket.kullaniciAdi
                            }
                        )
                    ));
                }
            }

            console.log(
                socket.kullaniciAdi +
                " grup davetini kabul etti: " + davet.grupAdi
            );

            return;
        }


        if (paket.type === "block_user" ||
            paket.type === "unblock_user") 
        {

            const hedef = paket.username;

            if (typeof hedef !== "string" ||
                !/^[a-zA-Z0-9_]{2,20}$/.test(hedef) ||
                hedef === socket.kullaniciAdi) 
            {

                hataGonder(socket, "INVALID_USER",
                    "Gecersiz kullanici adi!");
                return;
            }

            if (paket.type === "block_user") 
            {

                if (!engellenenler.has(socket.kullaniciAdi)) 
                {
                    engellenenler.set(socket.kullaniciAdi, new Set());
                }

                engellenenler.get(socket.kullaniciAdi).add(hedef);


                const engelleyen = socket.kullaniciAdi;

                // Iki kullanicinin cevrimdisi kuyruklarini temizle.
                const eslesmeler = [
                    { alici: engelleyen, gonderen: hedef },
                    { alici: hedef, gonderen: engelleyen }
                ];

                let silinenSayisi = 0;

                for (const eslesme of eslesmeler) 
                {

                    const kuyruk =
                        cevrimdisiMesajlar.get(eslesme.alici) || [];

                    const kalanlar = kuyruk.filter(kayit =>
                        kayit.gonderenAdi !== eslesme.gonderen
                    );

                    silinenSayisi += kuyruk.length - kalanlar.length;

                    if (kalanlar.length === 0) 
                    {
                        cevrimdisiMesajlar.delete(eslesme.alici);
                    } 
                    else 
                    {
                        cevrimdisiMesajlar.set(eslesme.alici, kalanlar);
                    }
                }

                let iptalEdilenTakip = 0;

                for (const [anahtar, kayit] of bekleyenOnaylar) 
                {

                    if (kayit.messageType !== "private") 
                    {
                        continue;
                    }

                    const mesajPaketi = JSON.parse(kayit.mesajJson);

                    const ikiKullaniciArasinda =
                        (mesajPaketi.sender === engelleyen &&
                        kayit.recipient === hedef) ||
                        (mesajPaketi.sender === hedef &&
                        kayit.recipient === engelleyen);

                    if (!ikiKullaniciArasinda) 
                    {
                        continue;
                    }

                    clearTimeout(kayit.zamanlayici);
                    bekleyenOnaylar.delete(anahtar);

                    iptalEdilenTakip++;
                }

                console.log(
                    "Engelleme tamamlandi.\n" +
                    "Kuyruktan silinen mesaj: " + silinenSayisi + "\n" +
                    "Iptal edilen ACK takibi: " + iptalEdilenTakip
                );



                basariGonder(socket, "USER_BLOCKED",
                    hedef + " engellendi!");
                return;
            }

            const engeller = engellenenler.get(socket.kullaniciAdi);

            if (!engeller || !engeller.has(hedef)) 
            {
                hataGonder(socket, "NOT_BLOCKED",
                    "Bu kullanici engellenmemis!");
                return;
            }

            engeller.delete(hedef);

            if (engeller.size === 0) 
            {
                engellenenler.delete(socket.kullaniciAdi);
            }

            basariGonder(socket, "USER_UNBLOCKED",
                hedef + " engeli kaldirildi!");
            return;
        }



        // MESAJ TESLIM ONAYI
       
        if (paket.type === "message_ack") 
        {

            if (typeof paket.messageId !== "string") 
            {
                hataGonder(socket, "INVALID_ACK", "Gecersiz mesaj kimligi!");
                return;
            }

            const anahtar = paket.messageId + ":" + socket.kullaniciAdi;

            const bekleyen = bekleyenOnaylar.get(anahtar);

            if (!bekleyen || bekleyen.aliciSocket !== socket) 
            {
                hataGonder(socket, "ACK_NOT_ALLOWED", "Bu mesaji onaylayamazsin!");
                return;
            }

            clearTimeout(bekleyen.zamanlayici);
            bekleyenOnaylar.delete(anahtar);



            const kuyruk = cevrimdisiMesajlar.get(socket.kullaniciAdi) || [];

            const kalanMesajlar = kuyruk.filter((kayit) => {
                return kayit.mesajPaketi.messageId !== paket.messageId;
            });

            if (kalanMesajlar.length < kuyruk.length) 
            {

                if (kalanMesajlar.length === 0) 
                {
                    cevrimdisiMesajlar.delete(socket.kullaniciAdi);
                } 
                else 
                {
                    cevrimdisiMesajlar.set(
                        socket.kullaniciAdi,
                        kalanMesajlar
                    );
                }

                console.log(
                    "Cevrimdisi mesaj ACK ile kuyruktan silindi: " +
                    paket.messageId
                );
            }




            console.log(
                "ACK alindi! Mesaj ID: " + paket.messageId +
                " | Alici: " + socket.kullaniciAdi
            );

            if (bekleyen.gonderenSocket &&
                bekleyen.gonderenSocket.readyState === WebSocket.OPEN) 
            {

                bekleyen.gonderenSocket.send(JSON.stringify({
                    type: "delivery_receipt",
                    messageId: paket.messageId,
                    recipient: socket.kullaniciAdi,
                    messageType: bekleyen.messageType,
                    status: "delivered"
                }));
            }

            return;
        }




        if (paket.type === "list_users") 
        {

            const cevrimiciKullanicilar = [];

            for (const [ad, baglanti] of kullanicilar) 
            {

                if (baglanti.readyState === WebSocket.OPEN) 
                {
                    cevrimiciKullanicilar.push(ad);
                }
            }

            cevrimiciKullanicilar.sort();

            socket.send(JSON.stringify({
                type: "user_list",
                users: cevrimiciKullanicilar
            }));

            return;
        }

        //GRUP OLUŞTURMA
        if (paket.type === "group_create") 
        {

            const grupAdi = paket.groupId;
            const uyeListesi = paket.members;

            if (typeof grupAdi !== "string" ||
                !/^[a-zA-Z0-9_]{2,20}$/.test(grupAdi) ||
                !Array.isArray(uyeListesi) ||
                uyeListesi.length < 2 ||
                uyeListesi.length > 20 ||
                !uyeListesi.every(ad =>
                typeof ad === "string" &&
                /^[a-zA-Z0-9_]{2,20}$/.test(ad))) 
                {
                    hataGonder(socket, "INVALID_GROUP", "Grup adi veya uye listesi gecersiz!");
                    return;
                }

                if (gruplar.has(grupAdi)) 
                {
                    hataGonder(socket, "GROUP_EXISTS", "Bu isimde bir grup zaten var!");
                    return;
                }

                const uyeler = new Set([
                    socket.kullaniciAdi,
                    ...uyeListesi
                ]);

                if (uyeler.size < 3) 
                {
                    hataGonder(socket, "INSUFFICIENT_MEMBERS", "Grup icin en az 3 farkli kullanici gerekli!");
                    return;
                }

             



                const uyeDizisi = [...uyeler];

              
                
                const engellediklerim =
                    engellenenler.get(socket.kullaniciAdi) || new Set();

                const eklenebilirUyeler = uyeDizisi.filter(
                    uye => !engellediklerim.has(uye)
                );

                const engelNedeniyleAtlananlar = uyeDizisi.filter(
                    uye => engellediklerim.has(uye)
                );


                
                const dogrudanEklenecekler = eklenebilirUyeler.filter(
                    uye =>
                        uye === socket.kullaniciAdi ||
                        !davetOnayiZorunlu.has(uye)
                );

                const davetGonderilecekler = eklenebilirUyeler.filter(
                    uye =>
                        uye !== socket.kullaniciAdi &&
                        davetOnayiZorunlu.has(uye)
                );



                for (const uye of eklenebilirUyeler) {

                    const baglanti = kullanicilar.get(uye);

                    if (!baglanti ||
                        baglanti.readyState !== WebSocket.OPEN) {

                        hataGonder(
                            socket,
                            "MEMBER_OFFLINE",
                            uye + " su anda cevrimici degil!"
                        );

                        return;
                    }
                }




                const yeniGrup = {
                    kimlik: randomUUID(),
                    kurucu: socket.kullaniciAdi,
                    uyeler: new Set(dogrudanEklenecekler),
                    sahipler: new Set([socket.kullaniciAdi])
                };

                gruplar.set(grupAdi, yeniGrup);

                console.log(grupAdi + " grubu olusturuldu.");

                            
                for (const uye of yeniGrup.uyeler) 
                {

                    const baglanti = kullanicilar.get(uye);

                    if (baglanti && baglanti.readyState === WebSocket.OPEN) 
                    {

                        baglanti.send(JSON.stringify(
                            grupBildirimiHazirla(
                                grupAdi,
                                yeniGrup,
                                "group_added"
                            )
                        ));
                    }
                }



                let davetSayisi = 0;

                for (const uye of davetGonderilecekler) 
                {

                    const gonderildi = grupDavetiGonder(
                        grupAdi,
                        yeniGrup,
                        socket.kullaniciAdi,
                        uye
                    );

                    if (gonderildi) 
                    {
                        davetSayisi++;
                    }
                }


                
                basariGonder(
                    socket,
                    "GROUP_CREATED",
                    grupAdi + " grubu olusturuldu!\n" +
                    "Aktif uye sayisi: " + yeniGrup.uyeler.size + "\n" +
                    "Gonderilen davet sayisi: " + davetSayisi + "\n" +
                    "Engel nedeniyle eklenmeyenler: " +
                    (engelNedeniyleAtlananlar.join(", ") || "Yok")
                );


                return;

        }



        //GRUPTAN AYRILMA
        if (paket.type === "group_leave") 
        {

            const grupAdi = paket.groupId;

            if (typeof grupAdi !== "string" ||
                !/^[a-zA-Z0-9_]{2,20}$/.test(grupAdi)) 
            {

                hataGonder(socket, "INVALID_GROUP", "Gecersiz grup adi!");
                return;
            }

            const grup = gruplar.get(grupAdi);

            if (!grup) 
            {
                hataGonder(socket, "GROUP_NOT_FOUND", "Grup bulunamadi!");
                return;
            }

            const ayrilanUye = socket.kullaniciAdi;

            if (!grup.uyeler.has(ayrilanUye)) 
            {
                hataGonder(socket, "NOT_GROUP_MEMBER", "Bu grupta degilsin!");
                return;
            }

            if (grup.uyeler.size === 1) 
            {
                hataGonder(socket, "LAST_MEMBER",
                    "Son uye gruptan ayrilamaz. Grubu silebilirsin!");
                return;
            }


            if (grup.sahipler.has(ayrilanUye)) 
            {

                const iptalSayisi =
                    grupDavetleriniIptalEt(grup, ayrilanUye);

                console.log(
                    ayrilanUye +
                    " owner olarak ayriliyor. Iptal edilen davet: " +
                    iptalSayisi
                );
            }


            // Kullanici hem uye hem owner listesinden cikarilir.
            grup.uyeler.delete(ayrilanUye);
            grup.sahipler.delete(ayrilanUye);

            let yeniSahip = null;

            // Hic owner kalmadiysa sahipligi devret.
            if (grup.sahipler.size === 0) 
            {

                yeniSahip = grup.uyeler.values().next().value;

                grup.sahipler.add(yeniSahip);

                console.log(
                    "Yeni grup owner'i: " + yeniSahip +
                    " | Grup: " + grupAdi
                );
            }

            basariGonder(socket, "GROUP_LEFT",
                grupAdi + " grubundan ayrildin!");

            // Kalan uyelere guncellemeyi gonder.
            for (const uye of grup.uyeler) 
            {

                const baglanti = kullanicilar.get(uye);

                if (baglanti &&
                    baglanti.readyState === WebSocket.OPEN) 
                {
        
                    baglanti.send(JSON.stringify(
                        grupBildirimiHazirla(
                            grupAdi,
                            grup,
                            "group_updated",
                            {
                                action: "member_left",
                                username: ayrilanUye,
                                newOwner: yeniSahip
                            }
                        )
                    ));

                }
            }

            console.log(ayrilanUye + " gruptan ayrildi: " + grupAdi);

            return;


        }


        if (paket.type === "group_add") 
        {

            const grupAdi = paket.groupId;
            const yeniUye = paket.username;

            if (typeof grupAdi !== "string" ||
                typeof yeniUye !== "string" ||
                !/^[a-zA-Z0-9_]{2,20}$/.test(yeniUye)) 
            {

                hataGonder(socket, "INVALID_MEMBER",
                    "Gecersiz grup veya kullanici adi!");
                return;
            }

            const grup = gruplar.get(grupAdi);

            if (!grup) 
            {
                hataGonder(socket, "GROUP_NOT_FOUND",
                    "Grup bulunamadi!");
                return;
            }

            if (!grup.sahipler.has(socket.kullaniciAdi))
            {
                hataGonder(socket, "GROUP_NOT_OWNER",
                    "Yalnizca grup kurucusu uye ekleyebilir!");
                return;
            }

            if (grup.uyeler.has(yeniUye)) 
            {
                hataGonder(socket, "ALREADY_MEMBER",
                    "Bu kullanici zaten grupta!");
                return;
            }

            if (grup.uyeler.size >= 21) 
            {
                hataGonder(socket, "GROUP_FULL",
                    "Grup uye sinirina ulasildi!");
                return;
            }

            const yeniBaglanti = kullanicilar.get(yeniUye);

            if (!yeniBaglanti ||
                yeniBaglanti.readyState !== WebSocket.OPEN) 
            {

                hataGonder(socket, "MEMBER_OFFLINE",
                    "Eklenecek kullanici cevrimici degil!");
                return;
            }


            if (engellenenler.get(socket.kullaniciAdi)?.has(yeniUye)) 
            {

                hataGonder(socket, "USER_BLOCKED",
                    "Bu kullaniciyi engelledigin icin gruba ekleyemezsin. " +
                    "Once engeli kaldirmalisin!");

                return;
            }
    
            
            // Kullanici davet zorunlulugunu actiysa:
            if (davetOnayiZorunlu.has(yeniUye)) 
            {

                const oncekiDavet = [...bekleyenDavetler.values()].find(
                    davet =>
                        davet.grupKimligi === grup.kimlik &&
                        davet.hedef === yeniUye
                );

                if (oncekiDavet) 
                {

                    hataGonder(socket, "ALREADY_INVITED",
                        "Bu kullanicinin zaten bekleyen bir daveti var!");

                    return;
                }

                const gonderildi = grupDavetiGonder(
                    grupAdi,
                    grup,
                    socket.kullaniciAdi,
                    yeniUye
                );

                if (!gonderildi) 
                {

                    hataGonder(socket, "INVITATION_FAILED",
                        "Grup daveti gonderilemedi!");

                    return;
                }

                basariGonder(socket, "INVITATION_SENT",
                    yeniUye + " kullanicisina grup daveti gonderildi!");

                return;
            }




            grup.uyeler.add(yeniUye);

            for (const uye of grup.uyeler) 
            {

                const baglanti = kullanicilar.get(uye);

                if (baglanti &&
                    baglanti.readyState === WebSocket.OPEN) 
                {
                    
                    baglanti.send(JSON.stringify(
                        grupBildirimiHazirla(
                            grupAdi,
                            grup,
                            "group_updated",
                            {
                                action: "member_added",
                                username: yeniUye
                            }
                        )
                    ));

                }
            }

            basariGonder(socket, "MEMBER_ADDED",
                yeniUye + " gruba eklendi!");

            console.log(yeniUye + " gruba eklendi: " + grupAdi);

            return;
        }



        if (paket.type === "group_remove") 
        {

            const grupAdi = paket.groupId;
            const cikarilacakUye = paket.username;

            if (typeof grupAdi !== "string" ||
                typeof cikarilacakUye !== "string" ||
                !/^[a-zA-Z0-9_]{2,20}$/.test(grupAdi) ||
                !/^[a-zA-Z0-9_]{2,20}$/.test(cikarilacakUye)) 
            {

                hataGonder(socket, "INVALID_MEMBER",
                    "Gecersiz grup veya kullanici adi!");
                return;
            }

            const grup = gruplar.get(grupAdi);

            if (!grup) 
            {
                hataGonder(socket, "GROUP_NOT_FOUND",
                    "Grup bulunamadi!");
                return;
            }

            if (!grup.sahipler.has(socket.kullaniciAdi))
            {
                hataGonder(socket, "GROUP_NOT_OWNER",
                    "Yalnizca grup kurucusu uye cikarabilir!");
                return;
            }

            if (grup.sahipler.has(cikarilacakUye))
            {
                hataGonder(socket, "CANNOT_REMOVE_OWNER",
                    "Grup kurucusu gruptan cikarilamaz!");
                return;
            }

            if (!grup.uyeler.has(cikarilacakUye)) 
            {
                hataGonder(socket, "NOT_GROUP_MEMBER",
                    "Bu kullanici zaten grubun uyesi degil!");
                return;
            }

            grup.uyeler.delete(cikarilacakUye);

            const bilgilendirilecekler = new Set([
                ...grup.uyeler,
                cikarilacakUye
            ]);

            for (const uye of bilgilendirilecekler) 
            {

                const baglanti = kullanicilar.get(uye);

                if (baglanti &&
                    baglanti.readyState === WebSocket.OPEN) 
                {
                                 
                    baglanti.send(JSON.stringify(
                        grupBildirimiHazirla(
                            grupAdi,
                            grup,
                            "group_updated",
                            {
                                action: "member_removed",
                                username: cikarilacakUye
                            }
                        )
                    ));

                }
            }

            basariGonder(socket, "MEMBER_REMOVED",
                cikarilacakUye + " gruptan cikarildi!");

            console.log(
                cikarilacakUye + " gruptan cikarildi: " + grupAdi
            );

            return;
        }



        if (paket.type === "group_delete") 
        {

            const grupAdi = paket.groupId;

            if (typeof grupAdi !== "string" ||
                !/^[a-zA-Z0-9_]{2,20}$/.test(grupAdi)) 
            {

                hataGonder(socket, "INVALID_GROUP",
                    "Gecersiz grup adi!");
                return;
            }

            const grup = gruplar.get(grupAdi);

            if (!grup) 
            {
                hataGonder(socket, "GROUP_NOT_FOUND",
                    "Grup bulunamadi!");
                return;
            }

            if (!grup.sahipler.has(socket.kullaniciAdi)) 
            {
                hataGonder(socket, "GROUP_NOT_OWNER",
                    "Yalnizca grup kurucusu grubu silebilir!");
                return;
            }

            // Silmeden once uye listesini sakliyoruz.
            const uyeler = [...grup.uyeler];


            const iptalEdilenDavetler =
                grupDavetleriniIptalEt(grup);

            console.log(
                grupAdi + " siliniyor. Iptal edilen davet: " +
                iptalEdilenDavetler
            );

            // Grubu sistemden siliyoruz.
            gruplar.delete(grupAdi);

            // Uyelere gruplarinin silindigini bildiriyoruz.
            for (const uye of uyeler) 
            {

                const baglanti = kullanicilar.get(uye);

                if (baglanti &&
                    baglanti.readyState === WebSocket.OPEN) 
                {

                    baglanti.send(JSON.stringify({
                        type: "group_deleted",
                        groupId: grupAdi,
                        deletedBy: socket.kullaniciAdi
                    }));
                }
            }

            basariGonder(socket, "GROUP_DELETED",
                grupAdi + " grubu basariyla silindi!");

            console.log(
                grupAdi + " grubu silindi. Kuran: " +
                socket.kullaniciAdi
            );

            return;
        }


        //GROUP YÖNETİCİSİ YAPMA
        if (paket.type === "group_promote") 
        {

            const grupAdi = paket.groupId;
            const yeniSahip = paket.username;

            if (typeof grupAdi !== "string" ||
                typeof yeniSahip !== "string") 
            {
                hataGonder(socket, "INVALID_REQUEST",
                    "Gecersiz grup veya kullanici!");
                return;
            }

            const grup = gruplar.get(grupAdi);

            if (!grup) 
            {
                hataGonder(socket, "GROUP_NOT_FOUND",
                    "Grup bulunamadi!");
                return;
            }

            if (!grup.sahipler.has(socket.kullaniciAdi)) 
            {
                hataGonder(socket, "GROUP_NOT_OWNER",
                    "Yalnizca owner yeni owner atayabilir!");
                return;
            }

            if (!grup.uyeler.has(yeniSahip)) 
            {
                hataGonder(socket, "NOT_GROUP_MEMBER",
                    "Kullanici grubun uyesi degil!");
                return;
            }

            if (grup.sahipler.has(yeniSahip)) 
            {
                hataGonder(socket, "ALREADY_OWNER",
                    "Bu kullanici zaten owner!");
                return;
            }

            grup.sahipler.add(yeniSahip);

            for (const uye of grup.uyeler) 
            {
                const baglanti = kullanicilar.get(uye);

                if (baglanti &&
                    baglanti.readyState === WebSocket.OPEN) 
                {
      
                    baglanti.send(JSON.stringify(
                        grupBildirimiHazirla(
                            grupAdi,
                            grup,
                            "group_updated",
                            {
                                action: "owner_added",
                                username: yeniSahip
                            }
                        )
                    ));
                }
            }

            basariGonder(socket, "OWNER_ADDED",
                yeniSahip + " yeni grup owner'i oldu!");

            return;
        }


        // GRUP MESAJI GONDERME
        if (paket.type === "group_message") 
        {

            const grupAdi = paket.groupId;
            const icerik = paket.content;

            if (typeof grupAdi !== "string" ||
                typeof icerik !== "string" ||
                !icerik.trim() ||
                icerik.length > 4096) 
            {

                hataGonder(socket, "INVALID_GROUP_MESSAGE", "Gecersiz grup mesaji!");
                return;
            }

            const grup = gruplar.get(grupAdi);

            if (!grup) 
            {
                hataGonder(socket, "GROUP_NOT_FOUND", "Boyle bir grup bulunamadi!");
                return;
            }

            if (!grup.uyeler.has(socket.kullaniciAdi)) 
            {
                hataGonder(socket, "NOT_GROUP_MEMBER", "Bu grubun uyesi degilsin!");
                return;
            }

            const mesajKimligi = randomUUID();
            let gonderilenSayi = 0;


            const mesajJson = JSON.stringify({
                type: "group_message",
                messageId: mesajKimligi,
                groupId: grupAdi,
                sender: socket.kullaniciAdi,
                content: icerik
            });


            for (const uye of grup.uyeler) 
            {

                if (uye === socket.kullaniciAdi) 
                {
                    continue;
                }

                const alici = kullanicilar.get(uye);

                if (alici && alici.readyState === WebSocket.OPEN)
                {

                teslimTakibiBaslat(
                    socket,
                    alici,
                    mesajKimligi,
                    "group",
                    mesajJson
                );

                alici.send(mesajJson);

                    gonderilenSayi++;
                }
            }

            basariGonder(
                socket,
                "GROUP_MESSAGE_SENT",
                "Grup mesaji yonlendirildi. Cevrimici alici sayisi: " + gonderilenSayi
            );

            console.log("Grup mesaji yonlendirildi: " + grupAdi);

            return;
        }



        // 2. OZEL MESAJ
        if (paket.type === "private_message") 
        {

            if (typeof paket.recipient !== "string" || typeof paket.content !== "string" ||
                !paket.recipient.trim() || !paket.content.trim() || paket.content.length > 4096) 
            {

                hataGonder(socket, "INVALID_PRIVATE_MESSAGE", "Gecersiz ozel mesaj!");
                return;
            }

            
            const aliciAdi = paket.recipient.trim();
            const alici = kullanicilar.get(aliciAdi);

            if (aralarindaEngelVarMi(socket.kullaniciAdi, aliciAdi)) 
            {
                hataGonder(socket, "RECIPIENT_UNAVAILABLE",
                    "Bu kullaniciya mesaj gonderilemiyor!");
                return;
            }

            const aliciCevrimici =
                alici && alici.readyState === WebSocket.OPEN;

            if (!aliciCevrimici && !bilinenKullanicilar.has(aliciAdi)) 
            {
                hataGonder(
                    socket,
                    "RECIPIENT_UNKNOWN",
                    "Bu kullanici sunucu tarafindan henuz taninmiyor!"
                );
                return;
            }




            const istemciMesajId = paket.clientMessageId;

            if (typeof istemciMesajId !== "string" ||
                !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(istemciMesajId)) 
            {

                hataGonder(socket, "INVALID_MESSAGE_ID", "Gecersiz mesaj kimligi!");
                return;
            }

            const anahtar = socket.kullaniciAdi + ":" + istemciMesajId;

            const oncekiMesaj = islenenMesajlar.get(anahtar);

            if (oncekiMesaj) 
            {

                if (oncekiMesaj.recipient !== aliciAdi ||
                    oncekiMesaj.content !== paket.content) 
                {

                    hataGonder(socket, "MESSAGE_ID_CONFLICT",
                        "Ayni kimlikle farkli mesaj gonderilemez!");
                    return;
                }

                basariGonder(socket, "DUPLICATE_IGNORED",
                    "Mesaj zaten islenmis. Mesaj ID: " + oncekiMesaj.messageId);

                return;
            }

            

            if (!aliciCevrimici) 
            {

                const kuyruktakiSayi =
                    (cevrimdisiMesajlar.get(aliciAdi) || []).length;

                if (kuyruktakiSayi >= 100) 
                {
                    hataGonder(
                        socket,
                        "OFFLINE_QUEUE_FULL",
                        "Alicinin bekleyen mesaj kuyrugu dolu!"
                    );
                    return;
                }
            }



            const mesajKimligi = randomUUID();


            islenenMesajlar.set(anahtar, {
                messageId: mesajKimligi,
                recipient: aliciAdi,
                content: paket.content
            });

            const temizleme = setTimeout(() => {
                islenenMesajlar.delete(anahtar);
            }, 5 * 60 * 1000);

            temizleme.unref();


            const mesajPaketi = {
                type: "private_message",
                messageId: mesajKimligi,
                sender: socket.kullaniciAdi,
                content: paket.content
            };



            if (!aliciCevrimici) 
            {

                const kuyruk = cevrimdisiMesajlar.get(aliciAdi) || [];

                kuyruk.push({
                    mesajPaketi: mesajPaketi,
                    gonderenAdi: socket.kullaniciAdi
                });

                cevrimdisiMesajlar.set(aliciAdi, kuyruk);

                basariGonder(
                    socket,
                    "MESSAGE_QUEUED",
                    "Mesaj beklemeye alindi, henuz teslim edilmedi.\n" +
                    "Alici: " + aliciAdi + "\n" +
                    "Mesaj ID: " + mesajKimligi
                );

                console.log(
                    "Cevrimdisi mesaj kuyruga eklendi: " +
                    socket.kullaniciAdi + " -> " + aliciAdi +
                    " | Bekleyen: " + kuyruk.length
                );

                return;
            }



            teslimTakibiBaslat(
                socket,
                alici,
                mesajKimligi,
                "private",
                JSON.stringify(mesajPaketi)
            );


            alici.send(JSON.stringify(mesajPaketi));

            basariGonder(
                socket,
                "MESSAGE_SENT",
                "Mesaj yonlendirildi. Mesaj ID: " + mesajKimligi
            );


            console.log("Ozel mesaj yonlendirildi: " + socket.kullaniciAdi + " -> " + aliciAdi);

            return;
        }

        // 3. GENEL MESAJ
        if (paket.type === "broadcast") 
        {

            if (typeof paket.content !== "string" || !paket.content.trim() ||
                paket.content.length > 4096) 
            {

                hataGonder(socket, "INVALID_BROADCAST", "Gecersiz genel mesaj!");
                return;
            }

          
            const mesajKimligi = randomUUID();
            let aliciSayisi = 0; 


            const mesajJson = JSON.stringify({
                type: "broadcast_message",
                messageId: mesajKimligi,
                sender: socket.kullaniciAdi,
                content: paket.content
            });


            
            sunucu.clients.forEach((istemci) => {

                if (istemci !== socket &&
                    istemci.readyState === WebSocket.OPEN &&
                    istemci.kullaniciAdi &&
                    !aralarindaEngelVarMi(
                        socket.kullaniciAdi,
                        istemci.kullaniciAdi
                    )) 
                {

                    teslimTakibiBaslat(
                        socket,
                        istemci,
                        mesajKimligi,
                        "broadcast",
                        mesajJson
                    );

                    istemci.send(mesajJson);

                    aliciSayisi++;
                }
            });


            basariGonder(
                socket,
                "BROADCAST_SENT",
                "Genel mesaj yonlendirildi.\n" + 
                "Cevrimici alici sayisi: " + aliciSayisi + "\n" + 
                "Mesaj ID: " + mesajKimligi
            );


            console.log(socket.kullaniciAdi + " genel mesaj gonderdi.");

            return;
        }

    hataGonder(socket, "UNKNOWN_TYPE", "Bilinmeyen mesaj turu!");

    });


    socket.on("close", () => {

        if (socket.kullaniciAdi) 
        {

            if (kullanicilar.get(socket.kullaniciAdi) === socket)
            {
                kullanicilar.delete(socket.kullaniciAdi);
            }

            console.log(socket.kullaniciAdi + " ayrildi.");
        }

        for (const [anahtar, kayit] of bekleyenOnaylar) 
        {

            if (kayit.aliciSocket !== socket) 
            {
                continue;
            }

            clearTimeout(kayit.zamanlayici);
            bekleyenOnaylar.delete(anahtar);


            if (kayit.messageType === "private") 
            {

                const kuyruk = cevrimdisiMesajlar.get(kayit.recipient) || [];

                const zatenKuyrukta = kuyruk.some((mesaj) => {
                    return mesaj.mesajPaketi.messageId === kayit.messageId;
                });

                if (!zatenKuyrukta) 
                {

                    if (kuyruk.length >= 100) 
                    {
                        console.error(
                            "Kuyruk dolu! Mesaj saklanamadi: " + kayit.messageId
                        );
                    } 
                    else 
                    {

                        const mesajPaketi = JSON.parse(kayit.mesajJson);

                        kuyruk.push({
                            mesajPaketi: mesajPaketi,
                            gonderenAdi: mesajPaketi.sender
                        });

                        cevrimdisiMesajlar.set(kayit.recipient, kuyruk);

                        console.log(
                            "Baglanti koptu, mesaj kuyruga alindi: " +
                            kayit.messageId + " -> " + kayit.recipient
                        );
                    }
                }
            }


            console.log(
                "Alici baglantisi kesildi. Mesaj: " +
                kayit.messageId + " -> " + kayit.recipient
            );

            if (kayit.gonderenSocket &&
                kayit.gonderenSocket.readyState === WebSocket.OPEN) 
            {

                kayit.gonderenSocket.send(JSON.stringify({
                    type: "delivery_status",
                    messageId: kayit.messageId,
                    recipient: kayit.recipient,
                    messageType: kayit.messageType,
                    status: "unconfirmed",
                    reason: "recipient_disconnected"
                }));
            }
        }


        for (const kayit of bekleyenOnaylar.values()) 
        {

            if (kayit.gonderenSocket === socket) 
            {

                console.log(
                    "Gonderici ayrildi. ACK takibi devam ediyor: " +
                    kayit.messageId
                );

                kayit.gonderenSocket = null;
            }
        }

    });

});



const kontrolAraligi = setInterval(() => {

    sunucu.clients.forEach((socket) => {


        if (socket.readyState !== WebSocket.OPEN)
        {
            return;
        }

        // 43.10: Gelen paket olmasa bile suresi dolmus veya iptal edilmis
        // tokena bagli socket, bir sonraki kontrol dongusunde kapatilir.
        if (socket.kullaniciAdi && !kimlikAkisi.oturumuDogrula(socket).ok) {
            hataGonder(socket, "SESSION_INVALID", "Oturum gecersiz veya suresi dolmus.");
            socket.close(1008, "Oturum gecersiz");
            return;
        }

        if (socket.hayattaMi === false) 
        {
            console.log("Yanitsiz istemci kapatiliyor:", socket.kullaniciAdi);
            socket.terminate();
            return;
        }

       
        socket.hayattaMi = false;

        console.log("Ping gonderiliyor:", socket.kullaniciAdi);
        socket.ping();
    });

}, Number(process.env.MOCK_HEARTBEAT_MS || 30000));


sunucu.on("close", () => {
    clearInterval(kontrolAraligi);
    console.log("Sunucu kapandi, heartbeat durduruldu.");
});


sunucu.on("error", (hata) => {
    console.error("Sunucu hatasi: ", hata.message);
})