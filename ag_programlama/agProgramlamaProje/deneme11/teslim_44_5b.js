"use strict";

// 44.5B: HER ALICI icin bir ACK/yeniden gonderme takipcisi.
// Varsayilan: ilk ACK icin 30 saniye, bir kez tekrar,
// bir 30 saniye daha ACK yoksa 'unconfirmed' bildirimi.
// 'unconfirmed' DB'deki pending kaydini SILMEZ.
function teslimTakibiOlustur({db, aktifler, gonder, WebSocket, ackMs = 30000}) {
  if (!Number.isInteger(ackMs) || ackMs < 20) throw new RangeError("ackMs en az 20 olmalı");
  const izlenen = new Map(); // messageId:recipientUsername -> {timer, recipientId, ...}
  const anahtar = (messageId, recipientUsername) => `${messageId}:${recipientUsername}`;

  function halenBekliyor(k) {
    return db.cevrimdisiMesajlariGetir(k.recipientUsername)
      .some(m => m.messageId === k.messageId &&
        (m.targetType !== "broadcast" ||
         !(db.engelliMi(m.sender,k.recipientUsername) ||
           db.engelliMi(k.recipientUsername,m.sender))));
  }

  function bildirim(olay, recipientId, status) {
    const sender = db.kullaniciGetir(olay.sender);
    const socket = sender?.user_id && aktifler.get(sender.user_id);
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    gonder(socket, {
      type: "delivery_receipt",
      messageId: olay.messageId,
      clientMessageId: olay.clientMessageId,
      recipientId,
      messageType: olay.targetType,
      groupId: olay.targetType === "group" ? olay.groupId : undefined,
      status // delivered / unconfirmed / cancelled
    });
  }

  function durdur(messageId, recipientUsername) {
    const key = anahtar(messageId, recipientUsername);
    const eski = izlenen.get(key);
    if (eski?.timer) clearTimeout(eski.timer);
    izlenen.delete(key);
  }

  function zamanlayiciKur(k) {
    k.timer = setTimeout(() => {
      k.timer = null;
      if (izlenen.get(k.key) !== k) return;
      if (!halenBekliyor(k)) return durdur(k.messageId, k.recipientUsername);
      if (k.event.targetType === "private" &&
          (db.engelliMi(k.event.sender, k.recipientUsername) ||
           db.engelliMi(k.recipientUsername, k.event.sender))) {
        return durdur(k.messageId, k.recipientUsername);
      }
      const socket = aktifler.get(k.recipientId);
      if (!socket || socket !== k.socket || socket.readyState !== WebSocket.OPEN) {
        return durdur(k.messageId, k.recipientUsername);
      }
      if (k.deneme === 1) {
        k.deneme = 2;
        gonder(socket, k.event); // AYNİ ID + AYNİ SİFRELİ PAKET
        zamanlayiciKur(k);
      } else {
        k.durum = "unconfirmed";
        // Ayni sokete ikinci bir tekrar / zamanlayici baslatma.
        // DB kaydi hala pending; yeni baglantida tekrar gorunebilir.
        bildirim(k.event, k.recipientId, "unconfirmed");
      }
    }, ackMs);
    k.timer.unref?.();
  }

  function ilet(event, recipientId) {
    if (!event || event.type !== "encrypted_message") return false;
    const recipient = db.kullaniciGetirById(recipientId);
    if (!recipient || !halenBekliyor({messageId:event.messageId, recipientUsername:recipient.username})) return false;
    if ((event.targetType === "private" || event.targetType === "broadcast") &&
        (db.engelliMi(event.sender, recipient.username) ||
         db.engelliMi(recipient.username, event.sender))) return false;
    const socket = aktifler.get(recipientId);
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    const key = anahtar(event.messageId, recipient.username);
    const mevcut = izlenen.get(key);
    // Bir tekrar / ayni clientMessageId yeni bir takip zamani acmasin.
    if (mevcut && mevcut.socket === socket) return false;
    if (mevcut) durdur(event.messageId, recipient.username);
    const kayit = {key, messageId:event.messageId, recipientUsername:recipient.username,
      recipientId, socket, event, deneme:1, timer:null, durum:"waiting"};
    izlenen.set(key, kayit);
    gonder(socket, event);
    zamanlayiciKur(kayit);
    return true;
  }

  function ayrildi(recipientId) {
    for (const k of [...izlenen.values()]) {
      if (k.recipientId === recipientId) durdur(k.messageId, k.recipientUsername);
    }
  }

  function kapat() {
    for (const k of izlenen.values()) if (k.timer) clearTimeout(k.timer);
    izlenen.clear();
  }

  return {ilet, durdur, ayrildi, bildirim, kapat, aktifTakipSayisi:()=>izlenen.size};
}
module.exports = {teslimTakibiOlustur};
