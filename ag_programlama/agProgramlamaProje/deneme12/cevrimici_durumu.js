"use strict";

// Her hesabin aktif baglantilarini izler. Tek aktif socket kurali
// sunucunun kimlik katmanindadir; bu modulu ona baglamiyoruz.
// Ileride coklu cihaz acilsa da ilk/son baglanti bilgisi dogru kalir.
function cevrimiciDurumuOlustur(db) {
    if (!db || typeof db.kullaniciDurumGuncelle !== "function") {
        throw new TypeError("db.kullaniciDurumGuncelle gerekli");
    }

    const kullaniciBaglantilari = new Map(); // userId -> {username, sockets:Set}
    const socketKimlikleri = new WeakMap();   // socket -> userId

    function bagla(socket, user) {
        if (!socket || typeof socket !== "object" ||
            typeof user?.userId !== "string" || !user.userId ||
            typeof user?.username !== "string" || !user.username) {
            return {ok:false, error:"INVALID_PRESENCE_IDENTITY"};
        }
        if (socketKimlikleri.has(socket)) {
            return {ok:false, error:"SOCKET_ALREADY_TRACKED"};
        }

        const eski = kullaniciBaglantilari.get(user.userId);
        if (eski && eski.username.toLowerCase() !== user.username.toLowerCase()) {
            return {ok:false, error:"PRESENCE_IDENTITY_CONFLICT"};
        }

        // DB'ye yalnizca 0 -> 1 gecisinde yaz.
        if (!eski) {
            try {
                const sonuc = db.kullaniciDurumGuncelle(user.username, true);
                if (sonuc?.ok === false) {
                    return {ok:false, error:"PRESENCE_DB_ERROR"};
                }
            } catch (_) {
                return {ok:false, error:"PRESENCE_DB_ERROR"};
            }
            kullaniciBaglantilari.set(user.userId, {
                username: user.username,
                sockets: new Set([socket])
            });
        } else {
            eski.sockets.add(socket);
        }
        socketKimlikleri.set(socket, user.userId);
        return {ok:true, aktifBaglanti: kullaniciBaglantilari.get(user.userId).sockets.size};
    }

    function ayir(socket) {
        if (!socket || !socketKimlikleri.has(socket)) {
            return {ok:true, degisti:false};
        }
        const userId = socketKimlikleri.get(socket);
        socketKimlikleri.delete(socket);
        const kayit = kullaniciBaglantilari.get(userId);
        if (!kayit) return {ok:true, degisti:false};
        kayit.sockets.delete(socket);
        if (kayit.sockets.size > 0) {
            return {ok:true, degisti:false, aktifBaglanti:kayit.sockets.size};
        }

        kullaniciBaglantilari.delete(userId);
        // Son socket ayrildi. DB cagri hatasinda RAM temizlenmis kalir,
        // DB ile tekrar esitleme gercek entegrasyon asamasinin isidir.
        try {
            const sonuc = db.kullaniciDurumGuncelle(kayit.username, false);
            if (sonuc?.ok === false) return {ok:false, error:"PRESENCE_DB_ERROR", degisti:true};
        } catch (_) {
            return {ok:false, error:"PRESENCE_DB_ERROR", degisti:true};
        }
        return {ok:true, degisti:true, aktifBaglanti:0};
    }

    function aktifBaglantiSayisi(userId) {
        return kullaniciBaglantilari.get(userId)?.sockets.size ?? 0;
    }

    return {bagla, ayir, aktifBaglantiSayisi};
}

module.exports = {cevrimiciDurumuOlustur};
