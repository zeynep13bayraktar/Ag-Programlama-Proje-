"use strict";

// 44.4A: YALNIZCA izole grup olusturma/listeleme/ayrinti testi.
// Davet/uye ekleme/owner degistirme YOK. Nihai 3 secilmis kisi kurali
// 44.4B'deki davet akisi ile uygulanacak.
const crypto = require("node:crypto");

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function grupIslemleriOlustur(db) {
    for (const ad of ["grupOlustur", "grupDurumuGetir", "kullaniciGruplariniGetir", "kullaniciGetir"]) {
        if (typeof db?.[ad] !== "function") {
            throw new TypeError("Gercek db.js fonksiyonu gerekli: " + ad);
        }
    }

    function yanit(paket, code, data, message) {
        const basarili = !message;
        const sonuc = {
            type: basarili ? "success" : "error",
            action: paket.type,
            code
        };
        if (typeof paket.requestId === "string" && UUID_V4.test(paket.requestId)) {
            sonuc.requestId = paket.requestId;
        }
        if (basarili) sonuc.data = data;
        else sonuc.message = message;
        return sonuc;
    }

    function uyeMi(grup, username) {
        return grup.members.some((m) =>
            typeof m.username === "string" &&
            m.username.toLowerCase() === username.toLowerCase()
        );
    }

    // DB: username; istemci protokolu: kalici userId.
    function disariAcikGrup(grup) {
        function userIdBul(username) {
            const kayit = db.kullaniciGetir(username);
            if (!kayit?.user_id) throw new Error("GRUP_UYESI_KIMLIGI_BULUNAMADI");
            return kayit.user_id;
        }
        return {
            groupId: grup.groupId,
            groupName: grup.groupName,
            createdById: userIdBul(grup.createdBy),
            memberIds: grup.members.map((m) => userIdBul(m.username)),
            ownerIds: grup.owners.map(userIdBul)
        };
    }

    function islemYap(paket, kimlik) {
        if (!["group_create", "list_groups", "get_group"].includes(paket.type)) return null;

        if (paket.type === "group_create") {
            // Gonderen, kurucu veya UUID'yi kendi belirleyemez.
            if ("groupId" in paket || "createdBy" in paket || "createdById" in paket) {
                return yanit(paket, "SERVER_ASSIGNS_GROUP_ID", null,
                    "Grup kimligini ve kurucuyu sunucu belirler.");
            }
            if ("members" in paket && (!Array.isArray(paket.members) || paket.members.length > 0)) {
                return yanit(paket, "GROUP_INVITES_NOT_READY", null,
                    "Uye secimi ve davet akisi 44.4B'de eklenecek.");
            }
            if (typeof paket.groupName !== "string") {
                return yanit(paket, "INVALID_GROUP_NAME", null, "Gecerli grup adi gerekli.");
            }
            const groupName = paket.groupName.trim();
            const uzunluk = [...groupName].length;
            if (uzunluk < 2 || uzunluk > 40 || /[\u0000-\u001f\u007f]/.test(groupName)) {
                return yanit(paket, "INVALID_GROUP_NAME", null,
                    "Grup adi 2-40 karakter olmali ve kontrol karakteri icermemeli.");
            }
            const groupId = crypto.randomUUID();
            const kayit = db.grupOlustur({
                groupId, groupName, createdBy: kimlik.username, initialMembers: []
            });
            if (kayit?.ok !== true) {
                return yanit(paket, kayit?.error || "GROUP_CREATE_FAILED", null,
                    "Grup olusturulamadi.");
            }
            const grup = db.grupDurumuGetir(groupId);
            if (!grup || !uyeMi(grup, kimlik.username)) {
                throw new Error("GRUP_KAYDI_TUTARSIZ");
            }
            return yanit(paket, "GROUP_CREATED", {group: disariAcikGrup(grup)});
        }

        if (paket.type === "list_groups") {
            const gruplar = db.kullaniciGruplariniGetir(kimlik.username);
            if (!Array.isArray(gruplar)) throw new Error("GRUP_LISTESI_GECERSIZ");
            const gorunur = gruplar.filter((g) => uyeMi(g, kimlik.username));
            return yanit(paket, "GROUP_LIST_OK", {
                groups: gorunur.map(disariAcikGrup)
            });
        }

        if (typeof paket.groupId !== "string" || !UUID_V4.test(paket.groupId)) {
            return yanit(paket, "INVALID_GROUP_ID", null, "Gecerli grup UUID'si gerekli.");
        }
        const grup = db.grupDurumuGetir(paket.groupId);
        // Yetkisiz kisi grubun varligini bile ogrenemez.
        if (!grup || !uyeMi(grup, kimlik.username)) {
            return yanit(paket, "GROUP_NOT_FOUND", null,
                "Grup bulunamadi veya erisim izni yok.");
        }
        return yanit(paket, "GROUP_INFO_OK", {group: disariAcikGrup(grup)});
    }

    return {islemYap};
}

module.exports = {grupIslemleriOlustur};
