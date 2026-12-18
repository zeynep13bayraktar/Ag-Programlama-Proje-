import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';
import '../core/constants.dart';
import '../core/notify.dart';
import '../models/group.dart';
import '../models/invite.dart';
import '../models/message.dart';
import '../models/user.dart';
import '../services/crypto_service.dart';
import '../services/mock_service.dart';
import '../services/session_storage.dart';
import '../services/socket_service.dart';

class _Scripted {
  final String sender;
  final MessageType type;
  final String target;
  final String text;
  const _Scripted(this.sender, this.type, this.target, this.text);
}

/// Açılışta kayıtlı token ile oturumu sürdürme denemesinin sonucu.
enum ResumeResult {
  resumed, // oturum sürdürüldü, doğrudan ana ekrana geçilir
  none, // kayıtlı oturum yok, giriş ekranı
  expired, // token süresi dolmuş/reddedilmiş, giriş ekranı
  offline, // sunucuya ulaşılamadı; token korunur, giriş ekranı
}

/// Sunucuya tek istek/cevap adımının (login, register, resume) sonucu.
class _Handshake {
  final String? error; // null ise başarılı
  final String? code; // sunucunun hata kodu (varsa)
  final bool network; // true: sunucu reddetmedi, bağlantı sorunu
  final Map<String, dynamic>? data; // success cevabındaki "data"
  final List<Map<String, dynamic>> buffered; // cevaptan önce/sonra gelenler
  /// Devralınana kadar gelen paketleri [buffered] içine yazmaya devam eder.
  StreamSubscription<Map<String, dynamic>>? sub;
  _Handshake({
    this.error,
    this.code,
    this.network = false,
    this.data,
    List<Map<String, dynamic>>? buffered,
  }) : buffered = buffered ?? <Map<String, dynamic>>[];
}

/// Sunucu onayı bekleyen engelleme işlemi (reddedilirse geri alınır).
class _BlockOp {
  final String userId;
  final bool blocked; // yapılmak istenen durum
  const _BlockOp(this.userId, this.blocked);
}

/// Mesajları, okunmamış sayılarını, grup yönetimini, davetleri,
/// engellemeyi ve arşivi yönetir. Ekranlar bu sınıfı dinler.
///
/// AppConfig.useMock == true  -> sahte veri ve sahte akış
/// AppConfig.useMock == false -> gerçek sunucu (SocketService)
///
/// Gerçek modda mesajlar crypto_service ile uçtan uca şifrelenir.
class ChatProvider extends ChangeNotifier {
  final Map<String, int> _unread = {};
  final Set<String> _blocked = {}; // engellenen kullanıcı id'leri
  final Set<String> _archived = {}; // arşivlenen sohbet anahtarları
  final List<Invite> _invites = []; // sana gelen grup davetleri
  String? _openKey; // şu an ekranda açık olan sohbet
  Timer? _feed;
  int _feedIndex = 0;
  int _replyIndex = 0;
  bool _mockInviteSent = false;
  bool _disposed = false;

  /// Giriş yapan kullanıcının kimliği (gerçek modda sunucunun verdiği userId)
  String get _myId => MockService.myId;
  String get myId => MockService.myId;

  /// Giriş yapan kullanıcının görünen adı
  String get myUsername => MockService.myUsername;

  /// Sahte akışta "bana gelen" mesajların hedefi (gerçek adla değiştirilir)
  static const _meMarker = '@me';

  static const _script = [
    _Scripted('Ayse', MessageType.private, _meMarker, 'Dosyayı gönderdin mi?'),
    _Scripted('Mehmet', MessageType.group, 'g1', 'Sunum için hazır mıyız?'),
    _Scripted('Mehmet', MessageType.broadcast, 'all', 'Sunucu yeniden başlatıldı'),
    _Scripted('Ayse', MessageType.private, _meMarker, 'Rapor için yardım lazım mı?'),
    _Scripted('Ayse', MessageType.group, 'g1', 'Diyagramı akşama bitiriyorum'),
  ];

  static const _replies = [
    'Tamam, anladım',
    'Şimdi bakıyorum',
    'Süper, teşekkürler',
    'Biraz sonra yazarım',
  ];

  // ---------- Okuma ----------

  /// Arşivlenmemiş kullanıcılar
  List<User> get users => MockService.users
      .where((u) => !isArchived(MessageType.private, u.id))
      .toList();

  List<User> get archivedUsers => MockService.users
      .where((u) => isArchived(MessageType.private, u.id))
      .toList();

  /// Üyesi olduğun ve arşivlenmemiş gruplar
  List<Group> get groups => MockService.groups
      .where((g) =>
          g.memberIds.contains(_myId) &&
          !isArchived(MessageType.group, g.id))
      .toList();

  List<Group> get archivedGroups => MockService.groups
      .where((g) =>
          g.memberIds.contains(_myId) && isArchived(MessageType.group, g.id))
      .toList();

  bool get hasOffline => MockService.hasOffline;

  static String keyOf(MessageType type, String targetId) =>
      '${type.name}:$targetId';

  String _keyOfMessage(Message m) {
    if (m.type == MessageType.private) {
      final other = m.senderId == _myId ? m.targetId : m.senderId;
      return keyOf(m.type, other);
    }
    return keyOf(m.type, m.targetId);
  }

  List<Message> messagesFor(MessageType type, String targetId) =>
      MockService.messagesFor(type, targetId);

  int unreadFor(MessageType type, String targetId) =>
      _unread[keyOf(type, targetId)] ?? 0;

  /// Arşivdeki sohbetlerin toplam okunmamış sayısı
  int get archivedUnread {
    var n = 0;
    for (final u in archivedUsers) {
      n += unreadFor(MessageType.private, u.id);
    }
    for (final g in archivedGroups) {
      n += unreadFor(MessageType.group, g.id);
    }
    return n;
  }

  /// Sohbet listesinde gösterilecek son mesaj önizlemesi.
  String lastMessageFor(MessageType type, String targetId) {
    final list = MockService.messagesFor(type, targetId);
    if (list.isEmpty) return '';
    final m = list.last;
    if (m.senderId == _myId) return 'Sen: ${m.content}';
    if (type == MessageType.private) return m.content;
    return '${MockService.nameOf(m.senderId)}: ${m.content}';
  }

  // ---------- Sohbet açma / kapama ----------

  /// Sohbet açılınca okunmamışlar sıfırlanır.
  void openChat(MessageType type, String targetId) {
    final key = keyOf(type, targetId);
    _openKey = key;
    _unread[key] = 0;
    _notify();
  }

  /// Bilerek bildirim göndermez, çünkü ekran kapanırken çağrılır.
  void closeChat() {
    _openKey = null;
  }

  // ---------- Engelleme ----------

  bool isBlocked(String userId) => _blocked.contains(userId);

  void toggleBlock(String userId) {
    final nowBlocked = !_blocked.contains(userId);
    if (nowBlocked) {
      _blocked.add(userId);
    } else {
      _blocked.remove(userId);
    }
    if (!AppConfig.useMock) {
      // Sunucu reddederse _onError bu işlemi geri alır.
      final requestId = const Uuid().v4();
      final sent = _sendPacket({
        'type': nowBlocked ? 'block_user' : 'unblock_user',
        'userId': userId,
        'requestId': requestId,
      });
      if (sent) {
        _pendingBlocks[requestId] = _BlockOp(userId, nowBlocked);
      } else {
        // Sunucuya ulaşamadık: arayüzü eski hâline döndür.
        if (nowBlocked) {
          _blocked.remove(userId);
        } else {
          _blocked.add(userId);
        }
      }
    }
    _notify();
  }

  // ---------- Davet ayarı ----------
  // true: gruba eklenmeden önce senin onayın istenir.

  bool _inviteApproval = false;
  bool get inviteApprovalRequired => _inviteApproval;

  void setInviteApproval(bool value) {
    _inviteApproval = value;
    if (!AppConfig.useMock) {
      _sendPacket(_request(
          {'type': 'invite_settings', 'action': 'set', 'enabled': value}));
    }
    _notify();
  }

  // ---------- Arşiv ----------

  bool isArchived(MessageType type, String targetId) =>
      _archived.contains(keyOf(type, targetId));

  void setArchived(MessageType type, String targetId, bool value) {
    final key = keyOf(type, targetId);
    if (value) {
      _archived.add(key);
    } else {
      _archived.remove(key);
    }
    _notify();
  }

  // ---------- Grup yönetimi ----------
  // Hata varsa hata metnini, başarılıysa null döndürür.

  Group? groupById(String id) {
    for (final g in MockService.groups) {
      if (g.id == id) return g;
    }
    return null;
  }

  bool isGroupAdmin(String groupId, String userId) =>
      groupById(groupId)?.isAdmin(userId) ?? false;

  void _replaceGroup(Group g) {
    final i = MockService.groups.indexWhere((x) => x.id == g.id);
    if (i >= 0) MockService.groups[i] = g;
    _notify();
  }

  String? _requireAdmin(Group? g) {
    if (g == null) return 'Grup bulunamadı';
    if (!g.isAdmin(_myId)) return 'Bu işlem için yönetici olmalısın';
    return null;
  }

  String? makeAdmin(String groupId, String userId) {
    final g = groupById(groupId);
    final err = _requireAdmin(g);
    if (err != null) return err;
    if (!g!.memberIds.contains(userId)) return 'Kullanıcı grupta değil';
    if (g.isAdmin(userId)) return null;
    if (!AppConfig.useMock) {
      // Liste, GROUP_OWNER_ADDED cevabıyla güncellenir.
      return _sendPacket(_request(
              {'type': 'group_promote', 'groupId': groupId, 'userId': userId}))
          ? null
          : 'Sunucuya bağlı değilsin';
    }
    _replaceGroup(g.copyWith(adminIds: [...g.adminIds, userId]));
    return null;
  }

  String? removeAdmin(String groupId, String userId) {
    if (!AppConfig.useMock) {
      return 'Sunucu yönetici yetkisini geri almayı desteklemiyor';
    }
    final g = groupById(groupId);
    final err = _requireAdmin(g);
    if (err != null) return err;
    if (!g!.isAdmin(userId)) return null;
    if (g.adminIds.length <= 1) return 'Grupta en az bir yönetici olmalı';
    _replaceGroup(
      g.copyWith(adminIds: g.adminIds.where((id) => id != userId).toList()),
    );
    return null;
  }

  /// Gruba davet gönderir. Kişi daveti kabul edince üye olur.
  String? inviteMember(String groupId, String userId) {
    final g = groupById(groupId);
    final err = _requireAdmin(g);
    if (err != null) return err;
    if (g!.memberIds.contains(userId)) return 'Kişi zaten grupta';
    if (g.isPending(userId)) return 'Davet zaten gönderildi';
    if (g.memberIds.length + g.pendingIds.length >= AppConfig.maxGroupMembers) {
      return 'Bir grupta en fazla ${AppConfig.maxGroupMembers} kişi olabilir';
    }
    if (!AppConfig.useMock) {
      return _sendPacket(_request(
              {'type': 'group_add', 'groupId': groupId, 'userId': userId}))
          ? null
          : 'Sunucuya bağlı değilsin';
    }
    _replaceGroup(g.copyWith(pendingIds: [...g.pendingIds, userId]));
    _mockInviteResponse(groupId, userId);
    return null;
  }

  /// Üyeyi gruptan çıkarır. Kişi henüz üye değilse daveti iptal eder.
  String? removeMember(String groupId, String userId) {
    final g = groupById(groupId);
    final err = _requireAdmin(g);
    if (err != null) return err;
    if (userId == _myId) return 'Kendini çıkarmak için gruptan ayrıl';
    if (!AppConfig.useMock) {
      if (g!.isPending(userId)) return 'Sunucu davet iptalini desteklemiyor';
      return _sendPacket(_request(
              {'type': 'group_remove', 'groupId': groupId, 'userId': userId}))
          ? null
          : 'Sunucuya bağlı değilsin';
    }
    _replaceGroup(
      g!.copyWith(
        memberIds: g.memberIds.where((id) => id != userId).toList(),
        adminIds: g.adminIds.where((id) => id != userId).toList(),
        pendingIds: g.pendingIds.where((id) => id != userId).toList(),
      ),
    );
    return null;
  }

  /// Gruptan ayrılır. Kural: owner ayrılınca sahiplik başka üyeye OTOMATİK
  /// devredilir, bu yüzden tek owner da ayrılabilir. Yeni owner'ı sunucu
  /// belirler.
  String? leaveGroup(String groupId) {
    final g = groupById(groupId);
    if (g == null) return 'Grup bulunamadı';

    if (!AppConfig.useMock) {
      final packet = _request({'type': 'group_leave', 'groupId': groupId});
      if (!_sendPacket(packet)) return 'Sunucuya bağlı değilsin';
      // Sunucu reddederse geri yüklenir.
      _pendingLeaves[packet['requestId'] as String] = g;
      setArchived(MessageType.group, groupId, false);
      MockService.groups.removeWhere((x) => x.id == groupId);
      _notify();
      return null;
    }

    // Sahte mod: sunucunun yaptığı devri taklit et.
    var admins = g.adminIds.where((id) => id != _myId).toList();
    final others = g.memberIds.where((id) => id != _myId).toList();
    if (g.isAdmin(_myId) && admins.isEmpty && others.isNotEmpty) {
      admins = [others.first];
    }
    setArchived(MessageType.group, groupId, false);
    _replaceGroup(g.copyWith(memberIds: others, adminIds: admins));
    return null;
  }

  /// Grubu kuran kişi ilk liderdir. [leaderIds] ile başka liderler de
  /// belirleyebilir. Seçilen herkes önce davet alır.
  void createGroup(
    String name,
    List<String> memberIds, {
    List<String> leaderIds = const [],
  }) {
    if (!AppConfig.useMock) {
      // groupName yalnızca görünen addır; groupId'yi sunucu/DB üretir (UUID).
      final trimmed = name.trim();
      if (trimmed.length < 2 || trimmed.length > 40) {
        showNotice('Grup adı 2-40 karakter olmalı');
        return;
      }
      if (memberIds.length < 2) {
        showNotice('En az iki kişi seç');
        return;
      }
      // Grup, GROUP_CREATED cevabıyla listeye eklenir.
      _sendPacket(_request({
        'type': 'group_create',
        'groupName': trimmed,
        'members': memberIds, // userId listesi
      }));
      return;
    }

    final id = 'g${DateTime.now().millisecondsSinceEpoch}';
    MockService.addGroup(
      Group(
        id: id,
        name: name,
        memberIds: [_myId],
        pendingIds: List<String>.of(memberIds),
        adminIds: [
          _myId,
          ...leaderIds.where((l) => memberIds.contains(l)),
        ],
      ),
    );
    _notify();
    for (final uid in memberIds) {
      _mockInviteResponse(id, uid);
    }
  }

  // ---------- Davetler (sana gelenler) ----------

  List<Invite> get invites => List.unmodifiable(_invites);

  String? _inviteIdOf(String groupId) {
    for (final i in _invites) {
      if (i.groupId == groupId) return i.invitationId;
    }
    return null;
  }

  void _respondInvite(String? invitationId, String action) {
    if (invitationId == null) return;
    _sendPacket(_request({
      'type': 'group_invitation_response',
      'invitationId': invitationId,
      'action': action,
    }));
  }

  void acceptInvite(String groupId) {
    final g = groupById(groupId);
    final inviteId = _inviteIdOf(groupId);
    _invites.removeWhere((x) => x.groupId == groupId);
    if (!AppConfig.useMock) {
      // Grup, INVITATION_HANDLED cevabıyla güncellenir.
      _respondInvite(inviteId, 'accept');
      _notify();
      return;
    }
    if (g == null) {
      _notify();
      return;
    }
    _replaceGroup(
      g.copyWith(
        pendingIds: g.pendingIds.where((id) => id != _myId).toList(),
        memberIds: [...g.memberIds, _myId],
      ),
    );
  }

  void rejectInvite(String groupId) {
    final g = groupById(groupId);
    final inviteId = _inviteIdOf(groupId);
    _invites.removeWhere((x) => x.groupId == groupId);
    if (!AppConfig.useMock) {
      _respondInvite(inviteId, 'reject');
      MockService.groups.removeWhere((x) => x.id == groupId);
      _notify();
      return;
    }
    if (g == null) {
      _notify();
      return;
    }
    _replaceGroup(
      g.copyWith(
        pendingIds: g.pendingIds.where((id) => id != _myId).toList(),
        adminIds: g.adminIds.where((id) => id != _myId).toList(),
      ),
    );
  }

  // ---------- Mesaj alma / gönderme ----------

  /// Sunucudan (veya sahte akıştan) gelen her mesaj buradan geçer.
  void receive(Message m) {
    debugPrint(
        'Mesaj geldi: ${m.senderId} -> ${m.targetId} (${m.type.name}), açık sohbet: $_openKey');

    // Engellenen kişiden özel mesaj kabul edilmez.
    if (m.type == MessageType.private &&
        m.senderId != _myId &&
        _blocked.contains(m.senderId)) {
      debugPrint('Engelli kullanıcıdan mesaj düşürüldü: ${m.senderId}');
      return;
    }

    // Aynı mesaj geçmişten de gelmiş olabilir: tek mesaj kalır.
    if (MockService.hasMessage(m.id)) {
      MockService.addHistory(m);
      _notify();
      return;
    }
    MockService.add(m);
    final key = _keyOfMessage(m);
    if (m.senderId != _myId && key != _openKey) {
      _unread[key] = (_unread[key] ?? 0) + 1;
    }
    _notify();
  }

  Future<void> send(MessageType type, String targetId, String text) async {
    // Engellediğin kişiye mesaj gönderilmez.
    if (type == MessageType.private && _blocked.contains(targetId)) return;

    _unread[keyOf(type, targetId)] = 0; // cevap yazmak = okumak

    final real = !AppConfig.useMock;
    // Gerçek modda tüm mesaj türleri clientMessageId (UUID v4) taşır.
    final id = real
        ? const Uuid().v4()
        : DateTime.now().microsecondsSinceEpoch.toString();

    // Sunucu mesajı göndericiye geri yollamaz, bu yüzden yerelde de ekleriz.
    // Sunucu "success" diyene kadar saat ikonu görünür.
    receive(
      Message(
        id: id,
        senderId: _myId,
        targetId: targetId,
        type: type,
        content: text,
        timestamp: DateTime.now(),
        status: real ? DeliveryStatus.sending : DeliveryStatus.sent,
      ),
    );

    if (real) {
      await _sendEncrypted(type, targetId, text, id);
      return;
    }

    if (type == MessageType.private) {
      // Alıcı çevrimiçiyse kısa süre sonra çift tik olur, değilse tek tik kalır.
      if (MockService.userById(targetId)?.isOnline ?? false) {
        Future.delayed(AppConfig.mockDeliveryDelay, () {
          markDelivered(id);
          // Alıcı bir süre sonra mesaja bakar: çift tik maviye döner.
          Future.delayed(AppConfig.mockReadDelay, () => markRead(id));
        });
      }
      _mockReply(targetId);
    }
  }

  /// Gerçek mod: mesajı şifreler, outbox'a koyar, bağlıysa gönderir.
  /// Düz metin ASLA sunucuya gitmez; şifreleme başarısızsa mesaj "failed" olur.
  Future<void> _sendEncrypted(
      MessageType type, String targetId, String text, String id) async {
    void fail(String notice) {
      markFailed(id);
      showNotice(notice);
    }

    try {
      if (!CryptoService.instance.hasKeys) {
        return fail('Bu cihazda hesabının özel anahtarı yok, mesaj gönderilemez');
      }
      final recipients = <String>{};
      switch (type) {
        case MessageType.private:
          recipients.add(targetId);
          break;
        case MessageType.group:
          recipients.addAll(groupById(targetId)?.memberIds ?? const []);
          break;
        case MessageType.broadcast:
          // Sunucu, kayıtlı TÜM kullanıcılar için anahtar bekliyor.
          if (!await _refreshUsers()) {
            return fail('Kullanıcı listesi alınamadı, genel mesaj gönderilmedi');
          }
          recipients.addAll(MockService.users
              .map((u) => u.id)
              .where((u) => !_blocked.contains(u)));
          break;
      }
      recipients.remove(_myId);
      if (recipients.isEmpty) return fail('Mesajın alıcısı yok');

      if (!await _ensureKeys(recipients, refresh: true)) {
        return fail('Alıcıların açık anahtarları alınamadı, mesaj gönderilmedi');
      }

      final targetType = type.name; // private | group | broadcast
      final payload = CryptoService.instance.encrypt(
        plaintext: text,
        sender: myUsername,
        targetType: targetType,
        targetId: switch (type) {
          MessageType.private => MockService.usernameOf(targetId),
          MessageType.group => targetId,
          MessageType.broadcast => null,
        },
        clientMessageId: id,
        recipientPems: {
          myUsername: CryptoService.instance.myPublicKeyPem!,
          for (final r in recipients) MockService.usernameOf(r): _pubKeys[r]!,
        },
      );
      final packet = <String, dynamic>{
        'type': switch (type) {
          MessageType.private => 'private_message',
          MessageType.group => 'group_message',
          MessageType.broadcast => 'broadcast',
        },
        if (type == MessageType.private) 'recipientId': targetId,
        if (type == MessageType.group) 'groupId': targetId,
        'clientMessageId': id,
        // Sunucu hata cevabında yalnızca requestId'yi geri veriyor.
        'requestId': id,
        ...payload,
      };

      // Sunucu cevabı gelene kadar saklanır; bağlantı koparsa AYNI şifreli
      // paket aynı clientMessageId ile yeniden gönderilir.
      _outbox[id] = packet;
      if (!SocketService.instance.send(packet)) {
        showNotice('Bağlantı yok, mesaj bağlanınca gönderilecek');
      }
    } on CryptoException catch (e) {
      debugPrint('Şifreleme hatası: ${e.reason}');
      fail('Mesaj şifrelenemedi, gönderilmedi');
    } catch (_) {
      fail('Mesaj gönderilemedi');
    }
  }

  /// Giden mesajın durumunu günceller.
  void markDelivered(String messageId) =>
      _setStatus(messageId, DeliveryStatus.delivered);

  /// Alıcı mesaja baktı (mavi çift tik). Sunucuda okundu mekanizması olmadığı
  /// için gerçek modda bu fonksiyon HİÇ çağrılmaz; yalnızca sahte modda var.
  void markRead(String messageId) => _setStatus(messageId, DeliveryStatus.read);

  void markFailed(String messageId) =>
      _setStatus(messageId, DeliveryStatus.failed);

  void _setStatus(String messageId, DeliveryStatus status) {
    if (_disposed) return;
    MockService.setStatus(messageId, status);
    _notify();
  }

  /// SAHTE modda giriş yapılınca çağrılır. Gerçek modda authenticate kullanılır.
  void startSession(String username) {
    stopMockFeed();
    MockService.reset(username);
    _unread.clear();
    _blocked.clear();
    _archived.clear();
    _invites.clear();
    _openKey = null;
    _feedIndex = 0;
    _replyIndex = 0;
    _mockInviteSent = false;
    _notify();
  }

  /// Çevrimdışıyken biriken mesajları teslim eder.
  /// Gerçek modda bunlar girişten hemen sonra sunucunun yolladığı bekleyen mesajlardır.
  List<Message> deliverOffline() {
    final msgs = MockService.takeOffline();
    for (final m in msgs) {
      final key = _keyOfMessage(m);
      if (key != _openKey) _unread[key] = (_unread[key] ?? 0) + 1;
    }
    _notify();
    return msgs;
  }

  // ====================================================================
  //  GERÇEK SUNUCU  (deneme11 / 44.7 sözleşmesi)
  // ====================================================================
  //
  //  Sunucuda HENÜZ OLMAYAN, istemcinin beklediği iki komut (Zeynep ile
  //  netleştirilecek):
  //   - {type: list_users, requestId}
  //       -> success USER_LIST_OK,  data{users:[{userId,username,publicKey,isOnline}]}
  //          (kayıtlı herkes; iki yönlü engellenenler hariç)
  //   - {type: get_public_keys, userIds:[...], requestId}
  //       -> success PUBLIC_KEYS_OK, data{users:[{userId,username,publicKey}]}
  //  Sunucu anlık grup/davet bildirimi yollamadığı için listeler yoklanır.

  StreamSubscription<Map<String, dynamic>>? _sub;
  Timer? _pollTimer;
  bool _sessionActive = false;
  bool _reconnecting = false;
  bool _directoryMissing = false; // sunucu anahtar/kullanıcı komutunu tanımıyor
  SessionData? _session;

  /// Her oturum başlangıcında/bitişinde artar. Arka planda süren geçmiş
  /// yüklemesi, hesap değişmişse (A çıktı, B girdi) kendini durdurur.
  int _sessionGen = 0;
  bool _historyLoading = false;

  /// Geçmiş mesajlar sunucudan yükleniyor mu?
  bool get historyLoading => _historyLoading;

  /// Oturum sunucu tarafında bittiğinde (süre doldu / token reddedildi) artırılır.
  /// main.dart bunu dinleyip giriş ekranına döner.
  final ValueNotifier<int> sessionEndedTick = ValueNotifier(0);

  final Set<String> _seen = {}; // başarıyla işlenip ACK'lenmiş mesajlar
  final Set<String> _seenClientIds = {}; // tekrar oynatmaya karşı
  final Set<String> _failedSeen = {}; // çözülemeyip uyarı olarak gösterilenler
  final Set<String> _inFlight = {}; // şu an çözülmekte olanlar

  final Map<String, String> _pubKeys = {}; // userId -> açık anahtar PEM
  /// requestId -> cevabı beklenen istek (null: cevap alınamadı)
  final Map<String, Completer<Map<String, dynamic>?>> _waits = {};

  /// Sunucudan "success" almamış giden paketler (şifreli hâlleriyle). Bağlantı
  /// koparsa aynı clientMessageId ve aynı şifreli paketle yeniden gönderilir.
  final Map<String, Map<String, dynamic>> _outbox = {};
  final Map<String, String> _serverToClient = {}; // sunucu id -> clientMessageId

  final Map<String, _BlockOp> _pendingBlocks = {}; // requestId -> işlem
  final Map<String, Group> _pendingLeaves = {}; // requestId -> ayrılınan grup

  /// Yalnızca bu kodlarda saklı token silinir.
  static const _authLostCodes = {
    'INVALID_TOKEN',
    'INVALID_TOKEN_FORMAT',
    'TOKEN_EXPIRED',
    'SESSION_EXPIRED',
    'SESSION_INVALID',
    'NOT_AUTHENTICATED',
  };

  /// Arka planda yoklanan komutlar: hataları ekrana basılmaz.
  static const _quietActions = {
    'message_ack',
    'list_groups',
    'list_invitations',
  };

  static const _errors = {
    // Hesap
    'INVALID_CREDENTIALS': 'Kullanıcı adı veya parola hatalı',
    'USERNAME_TAKEN': 'Bu kullanıcı adı zaten alınmış',
    'INVALID_USERNAME': 'Geçersiz kullanıcı adı',
    'INVALID_PASSWORD': 'Geçersiz parola',
    'WEAK_PASSWORD': 'Parola çok zayıf',
    'RATE_LIMITED': 'Çok fazla deneme yaptın, biraz bekleyip tekrar dene',
    'ALREADY_LOGGED_IN': 'Bu hesap zaten başka yerde açık',
    'INVALID_TOKEN': 'Oturum geçersiz, tekrar giriş yap',
    'TOKEN_EXPIRED': 'Oturum süresi doldu, tekrar giriş yap',
    'SESSION_EXPIRED': 'Oturum süresi doldu, tekrar giriş yap',
    // Mesaj
    'RECIPIENT_UNKNOWN': 'Bu kullanıcı sunucu tarafından tanınmıyor',
    'RECIPIENT_UNAVAILABLE': 'Bu kullanıcıya şu an mesaj gönderilemiyor',
    'OFFLINE_QUEUE_FULL': 'Alıcının bekleyen mesaj kuyruğu dolu',
    'USER_BLOCKED': 'Bu kullanıcıyla mesajlaşma engelli',
    'INVALID_PRIVATE_MESSAGE': 'Geçersiz mesaj',
    'INVALID_GROUP_MESSAGE': 'Geçersiz grup mesajı',
    'INVALID_BROADCAST': 'Geçersiz genel mesaj',
    'INVALID_MESSAGE_ID': 'Geçersiz mesaj kimliği',
    'MESSAGE_ID_CONFLICT': 'Aynı kimlikle farklı mesaj gönderilemez',
    // Grup
    'INVALID_GROUP':
        'Grup adı veya üye listesi geçersiz (ad 2-40 karakter olmalı)',
    'GROUP_EXISTS': 'Bu isimde bir grup zaten var',
    'GROUP_NOT_FOUND': 'Grup bulunamadı',
    'GROUP_NOT_OWNER': 'Bu işlem için grup sahibi olmalısın',
    'GROUP_FULL': 'Grup dolu',
    'NOT_GROUP_MEMBER': 'Bu grubun üyesi değilsin',
    'ALREADY_MEMBER': 'Kişi zaten grupta',
    'ALREADY_INVITED': 'Davet zaten gönderildi',
    'ALREADY_OWNER': 'Kişi zaten yönetici',
    'CANNOT_REMOVE_OWNER': 'Grup kurucusu gruptan çıkarılamaz',
    'INSUFFICIENT_MEMBERS': 'Grup için yeterli üye seçilmedi',
    'INVALID_USER': 'Geçersiz kullanıcı',
    'OWNER_ONLY': 'Bu işlem için grup sahibi olmalısın',
    'GROUP_MIN_3_SELECTED': 'En az iki kişi seç',
    'OWNER_CANNOT_REMOVE_OWNER': 'Yönetici gruptan çıkarılamaz',
    'LAST_MEMBER_CANNOT_LEAVE': 'Son üye gruptan ayrılamaz',
    'MEMBER_NOT_FOUND': 'Kişi grupta değil',
    'INVITE_ALREADY_PENDING': 'Davet zaten gönderildi',
    'INVITE_NOT_FOUND': 'Davet bulunamadı',
    'PUBLIC_KEY_REQUIRED': 'Sunucuda açık anahtarın kayıtlı değil',
    'RECIPIENT_PUBLIC_KEY_REQUIRED': 'Bir alıcının açık anahtarı kayıtlı değil',
    'INVALID_SIGNATURE':
        'İmza reddedildi (bu cihazdaki anahtar hesabınla eşleşmiyor olabilir)',
    'INVALID_ENCRYPTED_KEYS': 'Alıcı listesi sunucuyla uyuşmuyor',
    'NO_BROADCAST_RECIPIENTS': 'Genel mesajın alıcısı yok',
    'NO_GROUP_RECIPIENTS': 'Grupta başka üye yok',
    'AUTH_FAILED': 'İşlem başarısız',
    'NOT_BLOCKED': 'Bu kullanıcı engelli değil',
    'INVITATION_EXPIRED': 'Davetin süresi dolmuş',
    'INVITATION_NOT_FOUND': 'Davet bulunamadı',
  };

  String _errorText(Map<String, dynamic> p) =>
      _errors[p['code']] ?? (p['message']?.toString() ?? 'Bilinmeyen hata');

  bool _sendPacket(Map<String, dynamic> p) {
    final ok = SocketService.instance.send(p);
    if (!ok) showNotice('Sunucuya bağlı değilsin');
    return ok;
  }

  Map<String, dynamic> _request(Map<String, dynamic> base) =>
      {...base, 'requestId': const Uuid().v4()};

  void _poll() {
    final socket = SocketService.instance;
    if (!_directoryMissing) _refreshUsers();
    socket.send(_request({'type': 'list_groups'}));
    socket.send(_request({'type': 'list_invitations'}));
  }

  // ---------- Kayıt / giriş / devam ----------

  /// Kayıt ol veya giriş yap. Başarılıysa null, değilse kullanıcıya
  /// gösterilecek hata metnini döndürür. Sunucu ACCOUNT_CREATED / LOGIN_OK
  /// demeden oturum AÇILMAZ.
  Future<String?> authenticate({
    required String username,
    required String password,
    required bool register,
  }) async {
    final crypto = CryptoService.instance;
    var createdKeys = false;
    final request = <String, dynamic>{
      'type': register ? 'register' : 'login',
      'username': username,
      'password': password,
    };
    if (register) {
      try {
        createdKeys = await crypto.createKeysIfMissing(username);
      } catch (e) {
        debugPrint('Anahtar üretilemedi: $e');
        return 'Şifreleme anahtarları hazırlanamadı';
      }
      // Açık anahtar yalnızca kayıtta gönderilebiliyor.
      request['publicKey'] = crypto.myPublicKeyPem;
    }

    final hs = await _connectAndSend(
        request, {register ? 'ACCOUNT_CREATED' : 'LOGIN_OK'});
    final session = hs.error == null ? _parseSession(hs.data) : null;
    if (session == null) {
      await hs.sub?.cancel();
      await SocketService.instance.disconnect();
      // Sunucu kaydı REDDETTİYSE az önce üretilen anahtar gereksizdir.
      if (createdKeys && !hs.network && hs.error != null) {
        await crypto.deleteKeys(username);
      }
      return hs.error ??
          'Sunucu cevabı geçersiz (kullanıcı/token bilgisi eksik)';
    }
    return _startAuthenticated(session, hs);
  }

  /// Uygulama açılışında kayıtlı token ile oturumu sürdürmeyi dener.
  Future<ResumeResult> tryResume() async {
    if (AppConfig.useMock) return ResumeResult.none;
    final stored = await SessionStorage.instance.load();
    if (stored == null) return ResumeResult.none;
    if (stored.isExpiredLocally) {
      await SessionStorage.instance.clear();
      return ResumeResult.expired;
    }

    final hs = await _connectAndSend(
        {'type': 'resume', 'token': stored.token}, {'SESSION_RESUMED'});
    if (hs.error != null) {
      await hs.sub?.cancel();
      await SocketService.instance.disconnect();
      // ALREADY_LOGGED_IN gibi geçici hatalarda token korunur.
      if (hs.network || !_authLostCodes.contains(hs.code)) {
        return ResumeResult.offline;
      }
      await SessionStorage.instance.clear();
      return ResumeResult.expired;
    }
    final fresh = _parseSession(hs.data, fallback: stored);
    if (fresh == null || fresh.userId != stored.userId) {
      await hs.sub?.cancel();
      await SocketService.instance.disconnect();
      await SessionStorage.instance.clear();
      return ResumeResult.expired;
    }
    final err = await _startAuthenticated(fresh, hs);
    return err == null ? ResumeResult.resumed : ResumeResult.offline;
  }

  SessionData? _parseSession(Map<String, dynamic>? data,
      {SessionData? fallback}) {
    String? userId = fallback?.userId;
    String? username = fallback?.username;
    final user = data?['user'];
    if (user is Map) {
      if (user['userId'] is String) userId = user['userId'] as String;
      if (user['username'] is String) username = user['username'] as String;
    }
    final token = data?['token'] is String
        ? data!['token'] as String
        : fallback?.token;
    final exp = data?['expiresAt'];
    if (userId == null || username == null || token == null) return null;
    return SessionData(
      userId: userId,
      username: username,
      token: token,
      expiresAt: exp is String ? exp : fallback?.expiresAt,
    );
  }

  /// Sunucu doğruladıktan sonra: anahtarı yükle, token'ı sakla, oturumu başlat.
  Future<String?> _startAuthenticated(SessionData s, _Handshake hs) async {
    try {
      final hasKeys = await CryptoService.instance.loadKeys(s.username);
      _session = s;
      await SessionStorage.instance.save(s);
      // Sunucu bekleyen mesajları giriş cevabının hemen ardından yollar.
      await Future.delayed(const Duration(milliseconds: 500));
      _beginRealSession(s);
      await hs.sub?.cancel();
      if (!hasKeys) {
        showNotice('Bu cihazda hesabının özel anahtarı yok: '
            'mesaj gönderemez ve okuyamazsın');
      }
      // Hepsi çözülmeden ekran açılmasın diye beklenir.
      await Future.wait(
          List.of(hs.buffered).map((p) => _onPacket(p, offline: true)));
      // Konuşma geçmişi arka planda yüklenir; ekran beklemez.
      unawaited(_loadHistory());
    } catch (e) {
      debugPrint('Oturum başlatılamadı: $e');
      await hs.sub?.cancel();
      await _teardown(clearSession: false);
      return 'Oturum başlatılamadı';
    }
    return null;
  }

  void _beginRealSession(SessionData s) {
    stopMockFeed();
    MockService.resetForReal(s.userId, s.username);
    _unread.clear();
    _blocked.clear();
    _archived.clear();
    _invites.clear();
    _seen.clear();
    _seenClientIds.clear();
    _failedSeen.clear();
    _inFlight.clear();
    _pubKeys.clear();
    _outbox.clear();
    _serverToClient.clear();
    _pendingBlocks.clear();
    _pendingLeaves.clear();
    _openKey = null;
    _inviteApproval = false;
    _directoryMissing = false;
    _sessionGen++;
    _historyLoading = false;
    _sessionActive = true;
    _reconnecting = false;

    _sub?.cancel();
    _sub = SocketService.instance.messages.listen(_onPacket);
    SocketService.instance.status.removeListener(_onStatus);
    SocketService.instance.status.addListener(_onStatus);
    SocketService.instance
        .send(_request({'type': 'invite_settings', 'action': 'get'}));
    _poll();
    _syncPublicKey();
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 15), (_) => _poll());
    _notify();
  }

  // ---------- Bağlantı + tek istek/cevap ----------

  Future<_Handshake> _connectAndSend(
      Map<String, dynamic> request, Set<String> okCodes) async {
    if (!await SocketService.instance.connect(AppConfig.serverUrl)) {
      return _Handshake(
        error: 'Sunucuya bağlanılamadı: ${AppConfig.serverUrl}',
        network: true,
      );
    }
    return _sendAndWait(request, okCodes);
  }

  /// Mevcut bağlantıdan isteği yollar, [okCodes]'tan biri veya bir hata gelene
  /// kadar bekler. Cevap dışındaki paketler (bekleyen mesajlar) saklanır.
  Future<_Handshake> _sendAndWait(
      Map<String, dynamic> request, Set<String> okCodes) async {
    final socket = SocketService.instance;
    final done = Completer<_Handshake>();
    final buffered = <Map<String, dynamic>>[];
    void finish(_Handshake h) {
      if (!done.isCompleted) done.complete(h);
    }

    final sub = socket.messages.listen((p) {
      if (p['type'] == 'success' && okCodes.contains(p['code'])) {
        final d = p['data'];
        finish(_Handshake(
          data: d is Map ? Map<String, dynamic>.from(d) : null,
          buffered: buffered,
        ));
      } else if (p['type'] == 'error') {
        finish(_Handshake(
          error: _errorText(p),
          code: p['code']?.toString(),
          buffered: buffered,
        ));
      } else {
        buffered.add(p);
      }
    });

    void onStatus() {
      final s = socket.status.value;
      if (s == SocketStatus.disconnected || s == SocketStatus.error) {
        finish(_Handshake(
            error: 'Bağlantı kesildi', network: true, buffered: buffered));
      }
    }

    socket.status.addListener(onStatus);
    // İstek paketinde parola/token olabilir: asla loglanmaz.
    if (!socket.send(request)) {
      finish(_Handshake(
          error: 'Sunucuya bağlı değilsin', network: true, buffered: buffered));
    }

    final result = await done.future.timeout(
      const Duration(seconds: 8),
      onTimeout: () => _Handshake(
          error: 'Sunucudan cevap gelmedi', network: true, buffered: buffered),
    );
    socket.status.removeListener(onStatus);
    // Abonelik kapatılmaz: çağıran devralana kadar gelen paket kaybolmasın.
    result.sub = sub;
    return result;
  }

  // ---------- Yeniden bağlanma ----------

  void _onStatus() {
    if (!_sessionActive || _reconnecting) return;
    final s = SocketService.instance.status.value;
    if (s == SocketStatus.disconnected || s == SocketStatus.error) {
      _reconnect();
    }
  }

  /// İnternet koparsa SAKLI TOKEN ile oturumu sürdürür (yeniden kayıt YOK).
  /// Kullanıcı bilerek çıkış yaptıysa [_sessionActive] false olur ve buraya
  /// hiç girilmez. Sunucu token'ı reddederse oturum biter.
  Future<void> _reconnect() async {
    if (_reconnecting || !_sessionActive) return;
    _reconnecting = true;
    showNotice('Bağlantı koptu, yeniden bağlanılıyor...');
    await _sub?.cancel();
    _sub = null;

    var delay = 2;
    while (_sessionActive) {
      await Future.delayed(Duration(seconds: delay));
      if (!_sessionActive) break;

      final s = _session;
      if (s == null || s.isExpiredLocally) {
        await _expireSession();
        return;
      }

      final hs = await _connectAndSend(
          {'type': 'resume', 'token': s.token}, {'SESSION_RESUMED'});
      if (hs.error == null) {
        if (!_sessionActive) {
          await hs.sub?.cancel();
          break;
        }
        final fresh = _parseSession(hs.data, fallback: s);
        if (fresh == null || fresh.userId != _myId) {
          await hs.sub?.cancel();
          await _expireSession(); // başka bir kullanıcının oturumu dönmüş
          return;
        }
        _session = fresh;
        await SessionStorage.instance.save(fresh);
        _sub = SocketService.instance.messages.listen(_onPacket);
        await hs.sub?.cancel();
        _reconnecting = false;
        _failedSeen.clear();
        // Bağlantısız kaldığın sürede biriken mesajlar normal akışla işlenir.
        for (final p in List.of(hs.buffered)) {
          _onPacket(p);
        }
        _poll();
        _syncPublicKey();
        _flushOutbox();
        showNotice('Yeniden bağlandı');
        return;
      }

      await hs.sub?.cancel();
      await SocketService.instance.disconnect();
      if (!hs.network && _authLostCodes.contains(hs.code)) {
        // Sunucu token'ı kabul etmedi: süresi dolmuş veya iptal edilmiş.
        await _expireSession();
        return;
      }
      delay = delay * 2 > 30 ? 30 : delay * 2;
    }
    _reconnecting = false;
  }

  /// Aynı clientMessageId ve AYNI şifreli paketle yeniden gönderir.
  /// Sunucu aynı kimlik ve aynı içeriği tekrar kaydetmez.
  void _flushOutbox() {
    for (final packet in _outbox.values.toList()) {
      SocketService.instance.send(packet);
    }
  }

  // ---------- Oturum sonu ----------

  Future<void> _expireSession() async {
    _reconnecting = false;
    await _teardown(clearSession: true);
    showNotice('Oturum süresi doldu, tekrar giriş yap');
    sessionEndedTick.value++;
  }

  Future<void> _teardown({required bool clearSession}) async {
    _sessionActive = false;
    _sessionGen++;
    _historyLoading = false;
    SocketService.instance.status.removeListener(_onStatus);
    await _sub?.cancel();
    _sub = null;
    _pollTimer?.cancel();
    _pollTimer = null;
    _cancelWaits();
    _outbox.clear();
    _pubKeys.clear();
    _pendingBlocks.clear();
    _pendingLeaves.clear();
    _session = null;
    CryptoService.instance.forgetInMemory();
    await SocketService.instance.disconnect();
    if (clearSession) await SessionStorage.instance.clear();
  }

  /// Çıkış (kullanıcı bilerek): sunucuya logout gönderir, sonra yerel token'ı
  /// siler. İnternet kopması bundan farklıdır ve token'a dokunmaz.
  Future<void> logout() async {
    stopMockFeed();
    if (!AppConfig.useMock && _sessionActive) {
      // Bilinçli çıkış: yeniden bağlanma devreye girmesin.
      _sessionActive = false;
      SocketService.instance.status.removeListener(_onStatus);
      if (SocketService.instance.isConnected) await _sendLogout();
    }
    await _teardown(clearSession: true);
    _notify();
  }

  Future<void> _sendLogout() async {
    final socket = SocketService.instance;
    final done = Completer<void>();
    final sub = socket.messages.listen((p) {
      final t = p['type'];
      if ((t == 'success' && p['code'] == 'LOGOUT_OK') || t == 'error') {
        if (!done.isCompleted) done.complete();
      }
    });
    socket.send({'type': 'logout'});
    await done.future
        .timeout(const Duration(seconds: 3), onTimeout: () {});
    await sub.cancel();
  }

  // ---------- Gelen paketler ----------

  /// Sunucudan gelen her paket buradan geçer.
  /// [offline] true ise mesajlar "çevrimdışı mesajlar" ekranına düşer.
  Future<void> _onPacket(Map<String, dynamic> p, {bool offline = false}) async {
    switch (p['type']) {
      case 'encrypted_message':
        await _onChat(p, offline);
        break;
      case 'success':
        _onSuccess(p);
        break;
      case 'delivery_receipt':
        _onDeliveryReceipt(p);
        break;
      case 'public_key_challenge':
        _completeWait(p);
        break;
      case 'group_added':
      case 'group_updated':
        _onGroupEvent(p);
        break;
      case 'group_deleted':
        _removeGroup(p['groupId']);
        break;
      case 'group_invitation':
        _addInvitation(p);
        _notify();
        break;
      case 'group_invitation_cancelled':
        _onInvitationCancelled(p['groupId']);
        break;
      case 'error':
        _onError(p);
        break;
      default:
        break;
    }
  }

  // ---------- Kullanıcılar ve açık anahtarlar ----------

  bool _knowsName(String id) => MockService.usernameOf(id) != id;

  // ---------- İstek / cevap eşleştirme ----------

  /// İsteği requestId ile yollar ve o kimliğe gelen cevabı bekler.
  Future<Map<String, dynamic>?> _ask(Map<String, dynamic> base) async {
    final packet = _request(base);
    final requestId = packet['requestId'] as String;
    final wait = Completer<Map<String, dynamic>?>();
    _waits[requestId] = wait;
    if (!SocketService.instance.send(packet)) {
      _waits.remove(requestId);
      return null;
    }
    final reply = await wait.future
        .timeout(const Duration(seconds: 6), onTimeout: () => null);
    _waits.remove(requestId);
    return reply;
  }

  bool _completeWait(Map<String, dynamic> p) {
    final wait = _waits[p['requestId']];
    if (wait == null) return false;
    if (!wait.isCompleted) wait.complete(p);
    return true;
  }

  void _cancelWaits() {
    for (final w in _waits.values.toList()) {
      if (!w.isCompleted) w.complete(null);
    }
  }

  Future<bool> _directoryRequest(Map<String, dynamic> base) async {
    if (_directoryMissing) return false;
    final reply = await _ask(base);
    return reply != null && reply['type'] == 'success';
  }

  Future<bool> _refreshUsers() => _directoryRequest({'type': 'list_users'});

  /// [ids] için hem kullanıcı adı hem açık anahtar bilinir hâle gelir.
  /// [refresh]: anahtar yenilenmiş olabilir, sunucudan yeniden istenir.
  Future<bool> _ensureKeys(Iterable<String> ids, {bool refresh = false}) async {
    bool ready(String i) => _pubKeys.containsKey(i) && _knowsName(i);
    final wanted = ids.toSet();
    final missing = wanted.where((i) => refresh || !ready(i)).toList();
    // Sunucu tek istekte en fazla 50 kimlik kabul ediyor.
    for (var i = 0; i < missing.length; i += 50) {
      await _directoryRequest({
        'type': 'get_public_keys',
        'userIds': missing.skip(i).take(50).toList(),
      });
    }
    return wanted.every(ready);
  }

  // ---------- Açık anahtar yayını ve yenileme ----------

  /// publish_public_key -> public_key_challenge -> confirm_public_key_update.
  /// Sunucunun sonuç kodunu döndürür (cevap yoksa null).
  Future<String?> _publishKey(
    String pem,
    String Function(String) signNew, {
    String Function(String)? signCurrent,
  }) async {
    final first =
        await _ask({'type': 'publish_public_key', 'publicKey': pem});
    if (first == null) return null;
    if (first['type'] == 'error') return first['code']?.toString();
    final challengeId = first['challengeId'], proof = first['proof'];
    if (challengeId is! String ||
        proof is! String ||
        !CryptoService.isKeyProof(proof,
            challengeId: challengeId, userId: _myId, publicKeyPem: pem)) {
      return 'INVALID_KEY_PROOF';
    }
    final needsCurrent = first['requiresCurrentSignature'] == true;
    if (needsCurrent && signCurrent == null) return 'CURRENT_KEY_UNAVAILABLE';
    final reply = await _ask({
      'type': 'confirm_public_key_update',
      'challengeId': challengeId,
      'newSignature': signNew(proof),
      if (needsCurrent) 'currentSignature': signCurrent!(proof),
    });
    return reply?['code']?.toString();
  }

  /// Girişte: ilk sertifikayı alır; yarım kalmış yenilemeyi tamamlar.
  Future<void> _syncPublicKey() async {
    final crypto = CryptoService.instance;
    try {
      final pending = await crypto.pendingKeys(myUsername);
      if (pending != null) {
        final first = await _ask(
            {'type': 'publish_public_key', 'publicKey': pending.pem});
        if (first == null) return; // sonra yeniden denenir
        if (first['code'] == 'KEY_ALREADY_PUBLISHED') {
          // Sunucu onaylamış ama cevap bize ulaşmamıştı.
          await crypto.commitPendingKeys(myUsername);
          return;
        }
        await crypto.discardPendingKeys(myUsername);
      }
      final pem = crypto.myPublicKeyPem;
      if (pem == null) return;
      final code = await _publishKey(pem, crypto.signText);
      if (code != null &&
          code != 'PUBLIC_KEY_UPDATED' &&
          code != 'KEY_ALREADY_PUBLISHED') {
        debugPrint('Açık anahtar yayınlanamadı: $code');
        showNotice(code == 'CURRENT_KEY_UNAVAILABLE'
            ? 'Bu cihazdaki anahtar hesabının anahtarı değil'
            : 'Açık anahtar doğrulanamadı');
      }
    } catch (e) {
      debugPrint('Açık anahtar eşitlenemedi: $e');
    }
  }

  /// Anahtar yeniler (eski ve yeni anahtarla imza). Başarılıysa null.
  /// Eski özel anahtar arşive taşınır (commitPendingKeys), bu yüzden eski
  /// anahtara şifrelenmiş geçmiş ve bekleyen mesajlar yine çözülebilir.
  Future<String?> rotateKeys() async {
    final crypto = CryptoService.instance;
    if (!_sessionActive || !crypto.hasKeys) return 'Anahtar yenilenemez';
    await crypto.createPendingKeys(myUsername);
    final pending = (await crypto.pendingKeys(myUsername))!;
    final code = await _publishKey(pending.pem, pending.sign,
        signCurrent: crypto.signText);
    if (code == 'PUBLIC_KEY_UPDATED') {
      await crypto.commitPendingKeys(myUsername);
      return null;
    }
    // Cevap yoksa bekleyen anahtar korunur; sonraki girişte netleşir.
    if (code != null) await crypto.discardPendingKeys(myUsername);
    return 'Anahtar yenilenemedi';
  }

  void _onDirectory(Map data) {
    final users = data['users'];
    if (users is! List) return;
    for (final e in users) {
      if (e is! Map) continue;
      final id = e['userId'], name = e['username'], key = e['publicKey'];
      if (id is! String || name is! String) continue;
      MockService.rememberName(id, name);
      if (key is String && key.isNotEmpty) _pubKeys[id] = key;
      if (id == _myId) {
        _checkOwnKey(key);
        continue;
      }
      final user = User(
        id: id,
        username: name,
        isOnline: e['isOnline'] is bool
            ? e['isOnline'] as bool
            : MockService.userById(id)?.isOnline ?? false,
      );
      MockService.users = [
        for (final u in MockService.users)
          if (u.id != id) u,
        user,
      ];
    }
    _notify();
  }

  void _checkOwnKey(dynamic serverKey) {
    final mine = CryptoService.instance.myPublicKeyPem;
    if (mine == null || serverKey is! String) return;
    String strip(String s) => s.replaceAll(RegExp(r'\s'), '');
    if (strip(mine) != strip(serverKey)) {
      showNotice('Bu cihazdaki anahtar sunucudaki anahtarınla eşleşmiyor');
    }
  }

  // ---------- Mesaj alma ----------

  void _ack(String messageId) => SocketService.instance
      .send({'type': 'message_ack', 'messageId': messageId});

  Future<void> _onChat(Map<String, dynamic> p, bool offline) async {
    final id = p['messageId'];
    final clientId = p['clientMessageId'];
    final senderId = p['senderId'];
    final sender = p['sender'];
    final type = switch (p['targetType']) {
      'private' => MessageType.private,
      'group' => MessageType.group,
      'broadcast' => MessageType.broadcast,
      _ => null,
    };
    if (id is! String ||
        clientId is! String ||
        senderId is! String ||
        sender is! String ||
        type == null) {
      return;
    }

    // Daha önce işlenip onaylanmış: ACK kaybolmuş olabilir, tekrar onayla.
    if (_seen.contains(id)) {
      _ack(id);
      return;
    }
    // Çözülemediği için zaten uyarı olarak gösterilmiş ya da şu an çözülüyor.
    if (_failedSeen.contains(id) || !_inFlight.add(id)) return;

    try {
      final text = await _tryDecrypt(p, type, senderId, sender, clientId);
      if (!_sessionActive) return;
      // Aynı imzalı mesaj yeni bir messageId ile ikinci kez gösterilmez.
      final replayKey = '$senderId|$clientId';
      if (text != null && !_seenClientIds.add(replayKey)) {
        _seen.add(id);
        _ack(id);
        return;
      }
      _ensureUser(senderId, sender);

      final String target;
      if (type == MessageType.private) {
        target = _myId;
      } else if (type == MessageType.group) {
        final gid = p['groupId'];
        if (gid is! String || gid.isEmpty) return;
        if (groupById(gid) == null) {
          // Grup bilgisi henüz gelmediyse geçici kayıt açılır.
          final gname = p['groupName'];
          MockService.addGroup(Group(
            id: gid,
            name: gname is String && gname.isNotEmpty ? gname : 'Grup',
            memberIds: [_myId, senderId],
          ));
        }
        target = gid;
      } else {
        target = 'all';
      }

      final failed = text == null;
      final m = Message(
        id: id,
        senderId: senderId,
        targetId: target,
        type: type,
        content: failed ? 'Bu mesaj doğrulanamadı veya çözülemedi' : text,
        // Sunucu zamanı saniyeye yuvarlı: canlı mesajda kullanılırsa cevap,
        // sorunun üstünde görünebiliyor.
        timestamp: offline ? _timeOf(p['createdAt']) : DateTime.now(),
        decryptFailed: failed,
      );

      if (failed) {
        // Normal mesaj gibi davranılmaz ve ACK GÖNDERİLMEZ.
        _failedSeen.add(id);
      } else {
        _seen.add(id);
      }

      if (offline) {
        MockService.addOffline(m);
        _notify();
      } else {
        receive(m);
      }

      // ACK yalnızca mesaj başarıyla çözülüp işlendikten sonra.
      if (!failed) _ack(id);
    } finally {
      _inFlight.remove(id);
    }
  }

  /// Önce imza/hash/bütünlük doğrulanır, sonra çözülür. Başarısızsa null.
  Future<String?> _tryDecrypt(Map<String, dynamic> p, MessageType type,
      String senderId, String sender, String clientId) async {
    try {
      if (!await _ensureKeys({senderId})) {
        throw CryptoException('Gönderenin açık anahtarı alınamadı');
      }
      if (MockService.usernameOf(senderId) != sender) {
        throw CryptoException('Gönderen adı ile kimliği uyuşmuyor');
      }
      // İmzadaki hedef: özelde benim adım, grupta groupId, yayında null.
      final targetId = switch (type) {
        MessageType.private => myUsername,
        MessageType.group => p['groupId'] as String?,
        MessageType.broadcast => null,
      };
      if (p['targetId'] != targetId) {
        throw CryptoException('Mesajın hedefi uyuşmuyor');
      }
      String open() => CryptoService.instance.decrypt(
            packet: p,
            sender: sender,
            targetType: type.name,
            targetId: targetId,
            clientMessageId: clientId,
            myUsername: myUsername,
            senderPublicPem: _pubKeys[senderId]!,
          );
      try {
        return open();
      } on CryptoException {
        // Gönderen anahtarını yenilemiş olabilir: bir kez tazeleyip dene.
        await _ensureKeys({senderId}, refresh: true);
        return open();
      }
    } on CryptoException catch (e) {
      debugPrint('Mesaj çözülemedi: ${e.reason}');
      return null;
    } catch (_) {
      debugPrint('Mesaj çözülemedi: beklenmeyen hata');
      return null;
    }
  }

  /// Sunucu (SQLite) zamanı "YYYY-MM-DD HH:MM:SS" ve UTC, ama saat dilimsiz.
  DateTime _timeOf(dynamic v) {
    if (v is! String) return DateTime.now();
    final zoned = RegExp(r'(Z|[+-]\d\d:?\d\d)$').hasMatch(v) ? v : '${v}Z';
    return DateTime.tryParse(zoned)?.toLocal() ?? DateTime.now();
  }

  // ---------- Konuşma geçmişi ----------
  //
  // deneme16 sözleşmesi: her özel konuşma ayrı sorgulanır.
  //   {type: get_conversation_history, targetType: private,
  //    targetId: karşı kullanıcının UUID'si, limit: 1..50, cursor?}
  //     -> success HISTORY_OK, data{messages, hasMore, nextCursor}
  // Mesajlar şifreli gelir; çözme işlemi cihazda yapılır.
  // Geçmişe ACK GÖNDERİLMEZ; messageId / clientMessageId ile tekilleştirilir.
  // Grup / genel yayın geçmişi bu backend sürümünde desteklenmiyor.

  static const _historyPageSize = 50;
  static const _historyMaxPages = 50; // konuşma başına en fazla 2500 mesaj

  /// Oturum açıldığında (ve anahtar yedeği içe aktarılınca) çağrılır.
  Future<void> _loadHistory() async {
    if (_historyLoading || !_sessionActive || AppConfig.useMock) return;
    if (!CryptoService.instance.hasKeys) return; // zaten uyarı gösterildi
    final gen = _sessionGen;
    bool alive() => _sessionActive && gen == _sessionGen && !_disposed;

    _historyLoading = true;
    _notify();
    try {
      // Önce kullanıcı dizinini al; her özel konuşma ayrı sorgulanır.
      // Grup sorgusu bu aşamada gerekli değil.
      if (!await _refreshUsers()) {
        debugPrint('Özel mesaj geçmişi: kullanıcı dizini alınamadı.');
        return;
      }
      if (!alive()) return;

      // Kullanıcı listesi _refreshUsers() ile güncellendi.
      final peerIds = MockService.users
          .where((u) => u.id != _myId && u.id.isNotEmpty)
          .map((u) => u.id)
          .toSet();

      for (final peerId in peerIds) {
        if (!alive()) break;

        String? cursor;

        for (var page = 0; page < _historyMaxPages && alive(); page++) {
          final reply = await _ask({
            'type': 'get_conversation_history',
            'targetType': 'private',
            'targetId': peerId,
            'limit': _historyPageSize,
            if (cursor != null) 'cursor': cursor,
          });

          if (!alive()) return;

          if (reply == null ||
              reply['type'] != 'success' ||
              reply['code'] != 'HISTORY_OK') {
            debugPrint(
              'Geçmiş sorgusu başarısız: '
              'peer=$peerId code=${reply?['code']}',
            );
            break;
          }

          final data =
              reply['data'] is Map ? reply['data'] as Map : const {};

          final raw = data['messages'];
          if (raw is! List || raw.isEmpty) break;

          final items = [
            for (final e in raw)
              if (e is Map) Map<String, dynamic>.from(e)
          ];

          // Gönderenlerin açık anahtarlarını temin et.
          await _ensureKeys({
            for (final e in items)
              if (e['senderId'] is String &&
                  e['senderId'] != _myId)
                e['senderId'] as String
          });

          for (final item in items) {
            if (!alive()) return;
            await _addHistoryMessage(item, alive);
          }

          _notify();

          // Sonraki sayfa varsa aynı konuşmadan devam et.
          if (data['hasMore'] != true) break;

          final next = data['nextCursor'];
          if (next is! String || next.isEmpty) break;

          cursor = next;
        }
      }
    } catch (e) {
      debugPrint('Geçmiş yüklenemedi: $e');
    } finally {
      if (gen == _sessionGen) {
        _historyLoading = false;
        _notify();
      }
    }
  }

  /// Geçmişi (örn. anahtar yedeği içe aktarıldıktan sonra) yeniden dener.
  /// Daha önce çözülemeyen mesajlar çözülebiliyorsa yerlerine geçer.
  Future<void> reloadHistory() {
    _failedSeen.clear();
    return _loadHistory();
  }

  String? _idOfUsername(String name) {
    for (final u in MockService.users) {
      if (u.username == name) return u.id;
    }
    return null;
  }

  Future<void> _addHistoryMessage(
      Map<String, dynamic> p, bool Function() alive) async {
    final id = p['messageId'];
    final clientId = p['clientMessageId'];
    final senderId = p['senderId'];
    final sender = p['sender'];
    final type = switch (p['targetType']) {
      'private' => MessageType.private,
      'group' => MessageType.group,
      'broadcast' => MessageType.broadcast,
      _ => null,
    };
    if (id is! String ||
        clientId is! String ||
        senderId is! String ||
        sender is! String ||
        type == null) {
      return;
    }
    final mine = senderId == _myId;

    // ---- Tekrarlar: aynı mesaj ikinci kez gösterilmez ----
    if (_seen.contains(id)) return; // canlı gelmiş / çevrimdışı teslim edilmiş
    if (mine) {
      // Yerelde gönderdiğim mesajın id'si clientMessageId'dir.
      final local = MockService.messageById(clientId);
      if (local != null && !local.decryptFailed) {
        _serverToClient[id] = clientId;
        if (local.status == DeliveryStatus.sending) {
          _setStatus(clientId, DeliveryStatus.sent); // sunucuda kayıtlı
        }
        return;
      }
    } else {
      final existing = MockService.messageById(id);
      if (existing != null && !existing.decryptFailed) return;
      if (existing == null && _seenClientIds.contains('$senderId|$clientId')) {
        return; // aynı imzalı mesaj başka messageId ile tekrar gelmiş
      }
    }

    // ---- Doğru sohbeti ve imzalı hedefi belirle ----
    final String target;
    final String? signedTarget;
    switch (type) {
      case MessageType.private:
        if (mine) {
          final name = p['targetId'];
          final rid = p['recipientId'] is String
              ? p['recipientId'] as String
              : (name is String ? _idOfUsername(name) : null);
          if (name is! String || rid == null) {
            debugPrint('Geçmiş: özel mesajın alıcısı bulunamadı');
            return;
          }
          target = rid;
          signedTarget = name;
        } else {
          target = _myId;
          signedTarget = myUsername;
        }
      case MessageType.group:
        final gid = p['groupId'];
        // Üyesi olmadığın (ayrıldığın) grubun sohbeti gösterilmez.
        if (gid is! String || groupById(gid) == null) return;
        target = gid;
        signedTarget = gid;
      case MessageType.broadcast:
        target = 'all';
        signedTarget = null;
    }

    final res = await _decryptHistory(p, type, senderId, sender, clientId,
        signedTarget, mine);
    if (!alive()) return;
    final failed = res.text == null;
    if (!mine) _ensureUser(senderId, sender);

    final delivered =
        p['deliveryStatus'] == 'delivered' || p['status'] == 'delivered';
    final m = Message(
      id: mine ? clientId : id,
      senderId: senderId,
      targetId: target,
      type: type,
      content: failed ? 'Bu mesaj doğrulanamadı veya çözülemedi' : res.text!,
      timestamp: _timeOf(p['createdAt']),
      status: mine
          ? (delivered ? DeliveryStatus.delivered : DeliveryStatus.sent)
          : DeliveryStatus.sent,
      decryptFailed: failed,
      oldKeyVerified: res.oldKey,
    );

    // Okunmamış sayısı artmaz, ACK gönderilmez: bunlar eski mesajlardır.
    if (!MockService.addHistory(m)) return;
    if (mine) {
      _serverToClient[id] = clientId;
    } else if (failed) {
      _failedSeen.add(id); // canlı kopyası ikinci mesaj üretmesin
    } else {
      _seen.add(id);
      _seenClientIds.add('$senderId|$clientId');
    }
  }

  /// Geçmiş mesajı çözer: güncel + arşivdeki tüm özel anahtarlar denenir.
  Future<({String? text, bool oldKey})> _decryptHistory(
      Map<String, dynamic> p,
      MessageType type,
      String senderId,
      String sender,
      String clientId,
      String? signedTarget,
      bool mine) async {
    final crypto = CryptoService.instance;
    try {
      if (p['targetId'] != signedTarget) {
        throw CryptoException('Mesajın hedefi uyuşmuyor');
      }
      final String basePem;
      if (mine) {
        basePem = crypto.myPublicKeyPem!;
      } else {
        if (!await _ensureKeys({senderId})) {
          throw CryptoException('Gönderenin açık anahtarı alınamadı');
        }
        if (MockService.usernameOf(senderId) != sender) {
          throw CryptoException('Gönderen adı ile kimliği uyuşmuyor');
        }
        basePem = _pubKeys[senderId]!;
      }
      final at = _timeOf(p['createdAt']);
      // İmza anındaki gönderen anahtarı (sunucu verirse).
      final extra = [
        if (p['senderPublicKey'] is String) p['senderPublicKey'] as String
      ];
      DecryptResult open(String pem) => crypto.decryptDetailed(
            packet: p,
            sender: sender,
            targetType: type.name,
            targetId: signedTarget,
            clientMessageId: clientId,
            myUsername: myUsername,
            senderPublicPem: pem,
            extraSenderPems: extra,
            createdAt: at,
          );
      try {
        final r = open(basePem);
        return (text: r.text, oldKey: r.oldKeyVerified);
      } on CryptoException {
        if (mine) rethrow;
        // Gönderen anahtarını yenilemiş olabilir: bir kez tazeleyip dene.
        await _ensureKeys({senderId}, refresh: true);
        final r = open(_pubKeys[senderId] ?? basePem);
        return (text: r.text, oldKey: r.oldKeyVerified);
      }
    } on CryptoException catch (e) {
      debugPrint('Geçmiş mesaj çözülemedi: ${e.reason}');
      return (text: null, oldKey: false);
    } catch (_) {
      debugPrint('Geçmiş mesaj çözülemedi: beklenmeyen hata');
      return (text: null, oldKey: false);
    }
  }

  // ---------- Anahtar yedeği (başka cihaza taşıma) ----------

  /// Güncel + eski tüm özel anahtarları [password] ile şifreli tek metne çevirir.
  /// Kullanıcı bu metni güvenli bir yerde saklar; başka cihazda içe aktarır.
  Future<String> exportKeyBackup(String password) =>
      CryptoService.instance.exportBackup(myUsername, password);

  /// Başarılıysa null, değilse kullanıcıya gösterilecek hata metni.
  Future<String?> importKeyBackup(String password, String text) async {
    if (!_sessionActive) return 'Önce giriş yapmalısın';
    try {
      final added =
          await CryptoService.instance.importBackup(myUsername, password, text);
      showNotice(added == 0
          ? 'Yedekte yeni anahtar yoktu'
          : '$added anahtar eklendi, geçmiş yeniden yükleniyor');
      unawaited(_syncPublicKey());
      unawaited(reloadHistory());
      return null;
    } on CryptoException catch (e) {
      return e.reason;
    } catch (_) {
      return 'Yedek içe aktarılamadı';
    }
  }

  // ---------- Cevaplar ----------

  void _onSuccess(Map<String, dynamic> p) {
    final data = p['data'] is Map ? p['data'] as Map : const {};
    final requestId = p['requestId'] as String?;
    final waited = _completeWait(p);
    switch (p['code']) {
      case 'MESSAGE_STORED':
      case 'GROUP_MESSAGE_STORED':
      case 'BROADCAST_STORED':
        final clientId = data['clientMessageId'];
        if (clientId is! String) return;
        final serverId = data['messageId'];
        if (serverId is String) _serverToClient[serverId] = clientId;
        _outbox.remove(clientId);
        final cur = MockService.messageById(clientId);
        if (cur != null && cur.status == DeliveryStatus.sending) {
          _setStatus(clientId, DeliveryStatus.sent); // tek tik
        }
      case 'USER_LIST_OK':
      case 'PUBLIC_KEYS_OK':
        if (waited) _onDirectory(data);
      case 'USER_BLOCKED_OK':
        _pendingBlocks.remove(requestId);
        for (final id in data['cancelledMessageIds'] as List? ?? const []) {
          final clientId = _serverToClient[id];
          if (clientId != null) markFailed(clientId);
        }
      case 'USER_UNBLOCKED_OK':
        _pendingBlocks.remove(requestId);
      case 'INVITE_SETTINGS_OK':
      case 'INVITE_SETTINGS_UPDATED':
        if (data['enabled'] is bool) {
          _inviteApproval = data['enabled'] as bool;
          _notify();
        }
      case 'GROUP_LIST_OK':
        _onGroupList(data['groups']);
      case 'GROUP_INFO_OK':
      case 'GROUP_MEMBER_ADDED':
      case 'GROUP_MEMBER_REMOVED':
      case 'GROUP_OWNER_ADDED':
        _upsertGroup(data['group']);
        _notify();
      case 'GROUP_CREATED':
        final group = _upsertGroup(data['group']);
        for (final i in data['invitations'] as List? ?? const []) {
          _markPending(i);
        }
        if (group != null) _notify();
      case 'GROUP_INVITED':
        _markPending(data['invitation']);
      case 'GROUP_LEFT':
      case 'GROUP_DELETED':
        _pendingLeaves.remove(requestId);
        MockService.groups.removeWhere((g) => g.id == data['groupId']);
        _notify();
      case 'INVITATIONS_OK':
        _onInvitations(data['invitations']);
      case 'INVITATION_HANDLED':
        _upsertGroup(data['group']);
        SocketService.instance.send(_request({'type': 'list_groups'}));
        _notify();
    }
  }

  /// Alıcı bazında teslim bildirimi. Çift tik yalnızca özel mesajlarda.
  void _onDeliveryReceipt(Map<String, dynamic> p) {
    final clientId =
        p['clientMessageId'] as String? ?? _serverToClient[p['messageId']];
    if (clientId == null) return;
    final m = MockService.messageById(clientId);
    if (m == null || m.type != MessageType.private) return;
    switch (p['status']) {
      case 'delivered':
        markDelivered(clientId);
      case 'unconfirmed':
        // "Gönderilemedi" DEĞİL, "doğrulanamadı".
        if (m.status == DeliveryStatus.sent ||
            m.status == DeliveryStatus.sending) {
          _setStatus(clientId, DeliveryStatus.unconfirmed);
        }
      case 'cancelled':
        markFailed(clientId);
    }
  }

  void _onError(Map<String, dynamic> p) {
    final code = p['code']?.toString() ?? '';
    final requestId = p['requestId'] as String?;

    if (_authLostCodes.contains(code) && _sessionActive) {
      _expireSession();
      return;
    }

    if (code.startsWith('NOT_IMPLEMENTED')) {
      final action = p['action']?.toString();

      if (action == 'get_conversation_history' ||
          action == 'get_history') {
        _completeWait(p);
        showNotice('Sunucu geçmiş mesaj komutunu desteklemiyor');
        return;
      }

      if (action == 'list_users' ||
          action == 'get_public_keys') {
        if (!_directoryMissing) {
          _directoryMissing = true;
          showNotice(
            'Sunucu kullanıcı listesi ve açık anahtar '
            'komutlarını desteklemiyor',
          );
        }
        _completeWait(p);
        return;
      }
    }
    // Beklenen bir isteğin hatası: bekleyen taraf ele alır.
    if (_completeWait(p)) return;

    // Sunucu mesajı reddetti: o mesaj "failed" olur.
    if (requestId != null && _outbox.remove(requestId) != null) {
      markFailed(requestId);
    }

    final block = _pendingBlocks.remove(requestId);
    if (block != null) {
      if (block.blocked) {
        _blocked.remove(block.userId);
      } else {
        _blocked.add(block.userId);
      }
      _notify();
    }

    final left = _pendingLeaves.remove(requestId);
    if (left != null) {
      if (groupById(left.id) == null) MockService.groups.add(left);
      _notify();
    }

    if (_quietActions.contains(p['action'])) return;
    showNotice(_errorText(p));
  }

  // ---------- Kullanıcı / grup paketleri ----------

  void _ensureUser(String id, [String? name]) {
    if (name != null) MockService.rememberName(id, name);
    if (id == _myId) return;
    if (MockService.users.any((u) => u.id == id)) return;
    MockService.users = [
      ...MockService.users,
      User(id: id, username: MockService.usernameOf(id)),
    ];
  }

  /// Sunucunun grup nesnesi: {groupId, groupName, memberIds, ownerIds}
  Group? _upsertGroup(dynamic raw) {
    if (raw is! Map) return null;
    final id = raw['groupId'];
    if (id is! String) return null;
    final members = List<String>.from(
        (raw['memberIds'] ?? raw['members']) as List? ?? const []);
    final existing = groupById(id);
    final nameRaw = raw['groupName'];
    final g = Group(
      id: id,
      name: nameRaw is String && nameRaw.isNotEmpty
          ? nameRaw
          : (existing?.name ?? 'Grup'),
      memberIds: members,
      adminIds: List<String>.from(
          (raw['ownerIds'] ?? raw['owners']) as List? ?? const []),
      pendingIds: existing?.pendingIds
              .where((x) => !members.contains(x))
              .toList() ??
          const [],
    );
    final i = MockService.groups.indexWhere((x) => x.id == id);
    if (i >= 0) {
      MockService.groups[i] = g;
    } else {
      MockService.groups.add(g);
    }
    // Grup cevabında yalnızca kimlikler var; adları ayrıca istenir.
    final unknown = members.where((m) => !_knowsName(m)).toList();
    for (final m in members) {
      _ensureUser(m);
    }
    if (unknown.isNotEmpty) _ensureKeys(unknown).then((_) => _notify());
    return g;
  }

  void _onGroupList(dynamic raw) {
    if (raw is! List) return;
    final ids = <String>{};
    for (final g in raw) {
      final group = _upsertGroup(g);
      if (group != null) ids.add(group.id);
    }
    // Sunucuda artık olmayan gruplar silinir; davet yer tutucuları kalır.
    MockService.groups.removeWhere(
        (g) => !ids.contains(g.id) && g.memberIds.contains(_myId));
    _notify();
  }

  void _markPending(dynamic invitation) {
    if (invitation is! Map) return;
    final g = groupById(invitation['groupId'] as String? ?? '');
    final invitee = invitation['inviteeId'];
    if (g == null || invitee is! String || g.isPending(invitee)) return;
    _replaceGroup(g.copyWith(pendingIds: [...g.pendingIds, invitee]));
  }

  /// Canlı bildirimde alanlar "members"/"owners", istek cevaplarında
  /// "memberIds"/"ownerIds"; [_upsertGroup] ikisini de okur.
  void _onGroupEvent(Map<String, dynamic> p) {
    final id = p['groupId'];
    final members = p['members'];
    if (id is! String || members is! List) return;
    // Çıkarıldıysam / ayrıldıysam grup listeden kalkar.
    if (!members.contains(_myId)) {
      _removeGroup(id);
      return;
    }
    _invites.removeWhere((i) => i.groupId == id);
    _upsertGroup(p);
    _notify();
  }

  void _removeGroup(dynamic id) {
    MockService.groups.removeWhere((g) => g.id == id);
    _invites.removeWhere((i) => i.groupId == id);
    _notify();
  }

  void _onInvitationCancelled(dynamic groupId) {
    _invites.removeWhere((i) => i.groupId == groupId);
    MockService.groups.removeWhere(
        (g) => g.id == groupId && !g.memberIds.contains(_myId));
    _notify();
  }

  /// Canlı "group_invitation" ve "list_invitations" öğesi.
  void _addInvitation(Map e) {
    final gid = e['groupId'], id = e['invitationId'];
    final from = e['invitedBy'] ?? e['invitedById'];
    if (gid is! String || from is! String || id is! String) return;
    final fromName = e['invitedByUsername'];
    _ensureUser(from, fromName is String ? fromName : null);
    if (!_knowsName(from)) _ensureKeys({from}).then((_) => _notify());
    if (groupById(gid) == null) {
      final name = e['groupName'];
      MockService.addGroup(Group(
        id: gid,
        name: name is String && name.isNotEmpty ? name : 'Grup',
        memberIds: [from],
        adminIds: [from],
        pendingIds: [_myId],
      ));
    }
    // Aynı davet hem canlı hem yoklamayla gelebilir.
    _invites.removeWhere((x) => x.groupId == gid);
    _invites.add(Invite(
      groupId: gid,
      fromId: from,
      timestamp: DateTime.now(),
      invitationId: id,
    ));
  }

  /// Bana gelen bekleyen davetlerin tam listesi.
  void _onInvitations(dynamic raw) {
    if (raw is! List) return;
    final current = <String>{};
    for (final e in raw) {
      if (e is! Map) continue;
      _addInvitation(e);
      if (e['groupId'] is String) current.add(e['groupId'] as String);
    }
    // Süresi dolan / iptal edilen davetler ve yer tutucu grupları kalkar.
    _invites.removeWhere((i) => !current.contains(i.groupId));
    MockService.groups.removeWhere((g) =>
        !g.memberIds.contains(_myId) &&
        g.isPending(_myId) &&
        !current.contains(g.id));
    _notify();
  }

  // ====================================================================
  //  SAHTE AKIŞ (yalnızca AppConfig.useMock == true iken)
  // ====================================================================

  void startMockFeed() {
    if (_feed != null) return;
    _feed = Timer.periodic(AppConfig.mockFeedInterval, (_) {
      final s = _script[_feedIndex % _script.length];
      _feedIndex++;
      receive(
        Message(
          id: 'f${DateTime.now().microsecondsSinceEpoch}',
          senderId: s.sender,
          targetId: s.target == _meMarker ? _myId : s.target,
          type: s.type,
          content: s.text,
          timestamp: DateTime.now(),
        ),
      );
    });
    // Mehmet bir süre sonra sana grup daveti gönderir (bir kez).
    Future.delayed(AppConfig.mockFeedInterval, _mockIncomingInvite);
  }

  void stopMockFeed() {
    _feed?.cancel();
    _feed = null;
  }

  void _mockIncomingInvite() {
    if (_disposed || _mockInviteSent) return;
    _mockInviteSent = true;
    if (_blocked.contains('Mehmet')) return; // engelli kişi davet gönderemez

    const gid = 'g_hackathon';
    MockService.addGroup(
      Group(
        id: gid,
        name: 'Hackathon Takımı',
        memberIds: const ['Mehmet', 'Zeynep'],
        adminIds: const ['Mehmet'],
        pendingIds: [_myId],
      ),
    );
    _invites.add(
      Invite(groupId: gid, fromId: 'Mehmet', timestamp: DateTime.now()),
    );
    debugPrint('Sahte davet geldi: Mehmet -> Hackathon Takımı');
    _notify();
  }

  /// Davet edilen kişinin sahte cevabı:
  /// çevrimiçiler bir süre sonra cevap verir (Mehmet reddeder, diğerleri
  /// kabul eder), çevrimdışılar davet bekler durumda kalır.
  void _mockInviteResponse(String groupId, String userId) {
    if (!AppConfig.useMock) return;
    final user = MockService.userById(userId);
    if (user == null || !user.isOnline) {
      debugPrint('Davet bekliyor: $userId çevrimdışı');
      return;
    }
    final accept = userId != 'Mehmet';
    Future.delayed(AppConfig.mockReplyDelay, () {
      if (_disposed) return;
      final g = groupById(groupId);
      if (g == null || !g.isPending(userId)) return; // davet iptal edilmiş
      final pending = g.pendingIds.where((id) => id != userId).toList();
      if (accept) {
        _replaceGroup(
          g.copyWith(pendingIds: pending, memberIds: [...g.memberIds, userId]),
        );
      } else {
        _replaceGroup(
          g.copyWith(
            pendingIds: pending,
            adminIds: g.adminIds.where((id) => id != userId).toList(),
          ),
        );
      }
    });
  }

  void _mockReply(String userId) {
    final user = MockService.userById(userId);
    if (user == null || !user.isOnline) {
      debugPrint('Sahte cevap yok: $userId çevrimdışı');
      return;
    }
    debugPrint('Sahte cevap planlandı: $userId');
    Future.delayed(AppConfig.mockReplyDelay, () {
      if (_disposed) return;
      receive(
        Message(
          id: 'r${DateTime.now().microsecondsSinceEpoch}',
          senderId: userId,
          targetId: _myId,
          type: MessageType.private,
          content: _replies[_replyIndex++ % _replies.length],
          timestamp: DateTime.now(),
        ),
      );
    });
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _sessionActive = false;
    _feed?.cancel();
    _sub?.cancel();
    _pollTimer?.cancel();
    sessionEndedTick.dispose();
    super.dispose();
  }
}