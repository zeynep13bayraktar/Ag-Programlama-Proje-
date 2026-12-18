enum MessageType { broadcast, group, private }

/// Giden mesajın durumu:
///  sending     = saat (henüz sunucuya ulaşmadı / yeniden denenecek)
///  sent        = gri tek tik (sunucu aldı)
///  delivered   = gri çift tik (alıcı onayladı)
///  read        = mavi çift tik (YALNIZCA sunucuda okundu mekanizması olursa;
///                gerçek modda şu an hiç oluşmaz)
///  unconfirmed = sunucu "teslim doğrulanamadı" dedi (mesaj kaybolmuş olmak
///                zorunda DEĞİL, sadece teslim onayı alınamadı)
///  failed      = sunucu mesajı reddetti / gönderilemedi
enum DeliveryStatus { sending, sent, delivered, read, unconfirmed, failed }

class Message {
  /// Giden mesajlarda clientMessageId, gelenlerde sunucunun messageId'si.
  final String id;

  /// Gönderenin userId'si (UUID). Görünen ad için MockService.nameOf kullanılır.
  final String senderId;

  /// broadcast: 'all', group: groupId (UUID), private: karşı tarafın userId'si
  final String targetId;
  final MessageType type;
  final String content;
  final DateTime timestamp;
  final DeliveryStatus status;

  /// true ise mesaj çözülemedi / doğrulanamadı. İçerik normal metin gibi
  /// gösterilmemeli, ekranda uyarı olarak gösterilir.
  final bool decryptFailed;

  /// true ise imza yalnızca sunucunun verdiği ESKİ gönderen anahtarıyla
  /// doğrulandı (geçmiş mesaj, gönderen anahtarını yenilemiş). Sertifika
  /// zinciri olmadan zayıf bir güvencedir; ekranda belirtilir.
  final bool oldKeyVerified;

  const Message({
    required this.id,
    required this.senderId,
    required this.targetId,
    required this.type,
    required this.content,
    required this.timestamp,
    this.status = DeliveryStatus.sent,
    this.decryptFailed = false,
    this.oldKeyVerified = false,
  });

  Message copyWith({DeliveryStatus? status}) => Message(
        id: id,
        senderId: senderId,
        targetId: targetId,
        type: type,
        content: content,
        timestamp: timestamp,
        status: status ?? this.status,
        decryptFailed: decryptFailed,
        oldKeyVerified: oldKeyVerified,
      );
}