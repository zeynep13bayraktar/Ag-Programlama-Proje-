"use strict";

// 44.4B - Gercek SQLite ile grup, davet, uyelik ve owner islemleri.
// Yalnizca izole testte kullanilir. Ana sunucu.js degistirilmez.
const crypto = require("node:crypto");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KOMUTLAR = new Set([
  "group_create", "list_groups", "get_group", "group_add", "group_remove",
  "group_promote", "group_leave", "group_delete", "invite_settings",
  "list_invitations", "group_invitation_response"
]);

function grupIslemleriOlustur(db) {
  const gerekli = [
    "kullaniciGetir", "kullaniciGetirById", "grupOlustur", "grupDurumuGetir",
    "kullaniciGruplariniGetir", "grubaUyeEkle", "gruptanUyeCikar",
    "grupSahibiYap", "gruptanAyril", "grupSil", "davetOlustur",
    "bekleyenDavetleriGetir", "davetYanitla", "kullaniciDavetOnayiGerekliMi",
    "kullaniciDavetTercihiAyarla", "engelliMi"
  ];
  for (const ad of gerekli) {
    if (typeof db?.[ad] !== "function") throw new TypeError("Eksik DB fonksiyonu: " + ad);
  }

  function yanit(paket, code, data, mesaj) {
    const sonuc = {type: mesaj ? "error" : "success", action: paket.type, code};
    if (typeof paket.requestId === "string" && UUID.test(paket.requestId)) {
      sonuc.requestId = paket.requestId;
    }
    if (mesaj) sonuc.message = mesaj;
    else sonuc.data = data || {};
    return sonuc;
  }
  const hata = (p, code) => yanit(p, code, null, code);
  function idBul(username) {
    const u = db.kullaniciGetir(username);
    if (!u?.user_id) throw new Error("USER_ID_NOT_FOUND");
    return u.user_id;
  }
  function grupAc(grup) {
    return {
      groupId: grup.groupId,
      groupName: grup.groupName,
      createdById: idBul(grup.createdBy),
      memberIds: grup.members.map(m => idBul(m.username)),
      ownerIds: grup.owners.map(idBul)
    };
  }
  function davetAc(davet) {
    return {
      invitationId: davet.inviteId,
      groupId: davet.groupId,
      groupName: davet.groupName,
      invitedById: idBul(davet.inviter),
      inviteeId: idBul(davet.invitee),
      expiresAt: davet.expiresAt
    };
  }
  function uye(grup, username) {
    return grup.members.some(m => m.username.toLowerCase() === username.toLowerCase());
  }
  function owner(grup, username) {
    return grup.owners.some(u => u.toLowerCase() === username.toLowerCase());
  }
  function grupDogrula(paket, username) {
    if (typeof paket.groupId !== "string" || !UUID.test(paket.groupId)) return {error:"INVALID_GROUP_ID"};
    const grup = db.grupDurumuGetir(paket.groupId);
    if (!grup || !uye(grup, username)) return {error:"GROUP_NOT_FOUND"};
    return {grup};
  }
  function hedefBul(paket, id) {
    if (typeof id !== "string" || !UUID.test(id)) return {error:"INVALID_USER_ID"};
    const u = db.kullaniciGetirById(id);
    return u?.username ? {username:u.username} : {error:"USER_NOT_FOUND"};
  }
  function engelVar(a, b) {
    return db.engelliMi(a,b) || db.engelliMi(b,a);
  }
  function sonucDb(p, sonuc, successCode, data) {
    if (!sonuc?.ok) return hata(p, sonuc?.error || "DB_OPERATION_FAILED");
    return yanit(p, successCode, data || {});
  }

  function islemYap(paket, kimlik) {
    if (!KOMUTLAR.has(paket.type)) return null;
    const username = kimlik.username;

    if (paket.type === "invite_settings") {
      if (paket.action === "get") {
        return yanit(paket, "INVITE_SETTINGS_OK", {
          enabled:db.kullaniciDavetOnayiGerekliMi(username)
        });
      }
      if (paket.action !== "set" || typeof paket.enabled !== "boolean") {
        return hata(paket,"INVALID_INVITE_SETTINGS");
      }
      const r = db.kullaniciDavetTercihiAyarla(username,paket.enabled);
      return sonucDb(paket,r,"INVITE_SETTINGS_UPDATED",{enabled:paket.enabled});
    }

    if (paket.type === "list_invitations") {
      const invites = db.bekleyenDavetleriGetir(username).map(davetAc);
      return yanit(paket,"INVITATIONS_OK",{invitations:invites});
    }

    if (paket.type === "group_create") {
      if ("groupId" in paket || "createdBy" in paket || "createdById" in paket) {
        return hata(paket,"SERVER_ASSIGNS_GROUP_ID");
      }
      if (typeof paket.groupName !== "string") return hata(paket,"INVALID_GROUP_NAME");
      const groupName = paket.groupName.trim();
      if ([...groupName].length < 2 || [...groupName].length > 40 || /[\u0000-\u001f\u007f]/.test(groupName)) {
        return hata(paket,"INVALID_GROUP_NAME");
      }
      if (!Array.isArray(paket.members)) return hata(paket,"GROUP_MIN_3_SELECTED");
      // Kurucu + en az iki farkli secilen kullanici. Eger kurucu listede ise sayilmaz.
      const secilen = [];
      const gorulen = new Set([username.toLowerCase()]);
      for (const id of paket.members) {
        const hedef = hedefBul(paket,id);
        if (hedef.error) return hata(paket,hedef.error);
        const key = hedef.username.toLowerCase();
        if (gorulen.has(key)) return hata(paket,"DUPLICATE_GROUP_MEMBER");
        gorulen.add(key);
        if (engelVar(username,hedef.username)) return hata(paket,"USER_BLOCKED");
        secilen.push(hedef.username);
      }
      if (secilen.length < 2) return hata(paket,"GROUP_MIN_3_SELECTED");
      if (secilen.length + 1 > 21) return hata(paket,"GROUP_FULL");
      const dogrudan = secilen.filter(u=>!db.kullaniciDavetOnayiGerekliMi(u));
      const davetliler = secilen.filter(u=>db.kullaniciDavetOnayiGerekliMi(u));
      const groupId = crypto.randomUUID();
      const kayit = db.grupOlustur({groupId,groupName,createdBy:username,initialMembers:dogrudan});
      if (!kayit?.ok) return hata(paket,kayit?.error || "GROUP_CREATE_FAILED");
      const davetler = [];
      try {
        for (const invitee of davetliler) {
          const r = db.davetOlustur({groupId,inviter:username,invitee,sureDakika:10});
          if (!r?.ok) throw new Error(r?.error || "INVITE_FAILED");
          davetler.push(davetAc(r.invite));
        }
      } catch (err) {
        // Mevcut db.js transaction API sunmuyor. Best-effort telafi.
        db.grupSil(groupId,username);
        return hata(paket,"GROUP_CREATE_INCOMPLETE");
      }
      return yanit(paket,"GROUP_CREATED",{
        group:grupAc(db.grupDurumuGetir(groupId)), invitations:davetler
      });
    }

    if (paket.type === "list_groups") {
      const groups = db.kullaniciGruplariniGetir(username)
        .filter(g=>uye(g,username)).map(grupAc);
      return yanit(paket,"GROUP_LIST_OK",{groups});
    }

    if (paket.type === "group_invitation_response") {
      if (typeof paket.invitationId !== "string" || !UUID.test(paket.invitationId) ||
          !["accept","reject"].includes(paket.action)) {
        return hata(paket,"INVALID_INVITATION_RESPONSE");
      }
      // Sadece davetli, kendisine ait BEKLEYEN daveti gorebilir.
      const davet = db.bekleyenDavetleriGetir(username)
        .find(d=>d.inviteId===paket.invitationId);
      if (!davet) return hata(paket,"INVITE_NOT_FOUND");
      const grup = db.grupDurumuGetir(davet.groupId);
      if (!grup || !owner(grup,davet.inviter)) return hata(paket,"INVITER_NOT_OWNER");
      if (paket.action === "accept") {
        if (uye(grup,username)) return hata(paket,"ALREADY_MEMBER");
        if (grup.members.length >= 21) return hata(paket,"GROUP_FULL");
        if (engelVar(davet.inviter,username)) return hata(paket,"USER_BLOCKED");
      }
      const r = db.davetYanitla(paket.invitationId,username,paket.action==="accept");
      return sonucDb(paket,r,"INVITATION_HANDLED",{
        invitationId:paket.invitationId,status:r?.status,
        group:r?.group ? grupAc(r.group) : null
      });
    }

    const kontrol = grupDogrula(paket,username);
    if (kontrol.error) return hata(paket,kontrol.error);
    const grup = kontrol.grup;

    if (paket.type === "get_group") {
      return yanit(paket,"GROUP_INFO_OK",{group:grupAc(grup)});
    }
    if (paket.type === "group_leave") {
      if (grup.members.length <= 1) return hata(paket,"LAST_MEMBER_CANNOT_LEAVE");
      const r = db.gruptanAyril(grup.groupId,username);
      if (!r?.ok) return hata(paket,r?.error || "GROUP_LEAVE_FAILED");
      return yanit(paket,"GROUP_LEFT",{
        groupId:grup.groupId,newOwnerId:r.newOwner ? idBul(r.newOwner) : null,
        group:r.group ? grupAc(r.group) : null
      });
    }
    if (!owner(grup,username)) return hata(paket,"OWNER_ONLY");

    if (paket.type === "group_delete") {
      const r = db.grupSil(grup.groupId,username);
      return sonucDb(paket,r,"GROUP_DELETED",{groupId:grup.groupId});
    }

    const hedef = hedefBul(paket,paket.userId);
    if (hedef.error) return hata(paket,hedef.error);
    const hedefAd = hedef.username;

    if (paket.type === "group_add") {
      if (uye(grup,hedefAd)) return hata(paket,"ALREADY_MEMBER");
      if (grup.members.length >= 21) return hata(paket,"GROUP_FULL");
      if (engelVar(username,hedefAd)) return hata(paket,"USER_BLOCKED");
      if (db.kullaniciDavetOnayiGerekliMi(hedefAd)) {
        const r = db.davetOlustur({groupId:grup.groupId,inviter:username,invitee:hedefAd,sureDakika:10});
        if (!r?.ok) return hata(paket,r?.error || "INVITE_FAILED");
        return yanit(paket,"GROUP_INVITED",{invitation:davetAc(r.invite)});
      }
      const r = db.grubaUyeEkle(grup.groupId,hedefAd,username);
      return sonucDb(paket,r,"GROUP_MEMBER_ADDED",{group: r?.group ? grupAc(r.group):null});
    }
    if (paket.type === "group_promote") {
      if (!uye(grup,hedefAd)) return hata(paket,"MEMBER_NOT_FOUND");
      const r = db.grupSahibiYap(grup.groupId,hedefAd,username);
      return sonucDb(paket,r,"GROUP_OWNER_ADDED",{group: r?.group ? grupAc(r.group):null});
    }
    if (paket.type === "group_remove") {
      if (!uye(grup,hedefAd)) return hata(paket,"MEMBER_NOT_FOUND");
      if (owner(grup,hedefAd)) return hata(paket,"OWNER_CANNOT_REMOVE_OWNER");
      const r = db.gruptanUyeCikar(grup.groupId,hedefAd,username);
      return sonucDb(paket,r,"GROUP_MEMBER_REMOVED",{group: r?.group ? grupAc(r.group):null});
    }
    return hata(paket,"UNKNOWN_GROUP_COMMAND");
  }
  return {islemYap, komutlar:KOMUTLAR};
}

module.exports = {grupIslemleriOlustur};
