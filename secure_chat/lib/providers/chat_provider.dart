import 'dart:async';
import 'package:flutter/foundation.dart';
import '../core/constants.dart';
import '../models/group.dart';
import '../models/message.dart';
import '../models/user.dart';
import '../services/mock_service.dart';

class _Scripted {
  final String sender;
  final MessageType type;
  final String target;
  final String text;
  const _Scripted(this.sender, this.type, this.target, this.text);
}

/// Mesajları, okunmamış sayılarını ve sohbet durumunu yönetir.
/// Ekranlar bu sınıfı dinler, veri değişince kendiliğinden yenilenir.
///
/// İLERİDE: MockService yerine SocketService + şifreleme buraya bağlanacak.
class ChatProvider extends ChangeNotifier {
  final Map<String, int> _unread = {};
  String? _openKey; // şu an ekranda açık olan sohbet
  Timer? _feed;
  int _feedIndex = 0;
  int _replyIndex = 0;
  bool _disposed = false;

  static const _myId = MockService.myId;

  static const _script = [
    _Scripted('u1', MessageType.private, _myId, 'Dosyayı gönderdin mi?'),
    _Scripted('u2', MessageType.group, 'g1', 'Sunum için hazır mıyız?'),
    _Scripted('u2', MessageType.broadcast, 'all', 'Sunucu yeniden başlatıldı'),
    _Scripted('u1', MessageType.private, _myId, 'Rapor için yardım lazım mı?'),
    _Scripted('u1', MessageType.group, 'g1', 'Diyagramı akşama bitiriyorum'),
  ];

  static const _replies = [
    'Tamam, anladım',
    'Şimdi bakıyorum',
    'Süper, teşekkürler',
    'Biraz sonra yazarım',
  ];

  // ---------- Okuma ----------

  List<User> get users => MockService.users;
  List<Group> get groups => MockService.groups;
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

  // ---------- Mesaj alma / gönderme ----------

  /// Sunucudan (şimdilik sahte akıştan) gelen her mesaj buradan geçer.
  void receive(Message m) {
    debugPrint(
        'Mesaj geldi: ${m.senderId} -> ${m.targetId} (${m.type.name}), açık sohbet: $_openKey');
    MockService.add(m);
    final key = _keyOfMessage(m);
    if (m.senderId != _myId && key != _openKey) {
      _unread[key] = (_unread[key] ?? 0) + 1;
    }
    _notify();
  }

  void send(MessageType type, String targetId, String text) {
    _unread[keyOf(type, targetId)] = 0; // cevap yazmak = okumak
    // İLERİDE: önce crypto_service ile şifrelenecek,
    // sonra SocketService.instance.send(...) ile sunucuya gidecek.
    receive(
      Message(
        id: DateTime.now().microsecondsSinceEpoch.toString(),
        senderId: _myId,
        targetId: targetId,
        type: type,
        content: text,
        timestamp: DateTime.now(),
      ),
    );
    if (AppConfig.useMock && type == MessageType.private) {
      _mockReply(targetId);
    }
  }

  void createGroup(String name, List<String> memberIds) {
    // İLERİDE: grup bilgisi sunucuya gönderilecek.
    MockService.addGroup(
      Group(
        id: 'g${DateTime.now().millisecondsSinceEpoch}',
        name: name,
        memberIds: [_myId, ...memberIds],
      ),
    );
    _notify();
  }

  /// Çevrimdışıyken biriken mesajları teslim eder.
  /// İLERİDE: sunucudan "offline_messages" cevabı gelince çalışacak.
  List<Message> deliverOffline() {
    final msgs = MockService.takeOffline();
    for (final m in msgs) {
      final key = _keyOfMessage(m);
      if (key != _openKey) _unread[key] = (_unread[key] ?? 0) + 1;
    }
    _notify();
    return msgs;
  }

  // ---------- Sahte akış (sunucu gelince silinecek) ----------

  void startMockFeed() {
    if (_feed != null) return;
    _feed = Timer.periodic(AppConfig.mockFeedInterval, (_) {
      final s = _script[_feedIndex % _script.length];
      _feedIndex++;
      receive(
        Message(
          id: 'f${DateTime.now().microsecondsSinceEpoch}',
          senderId: s.sender,
          targetId: s.target,
          type: s.type,
          content: s.text,
          timestamp: DateTime.now(),
        ),
      );
    });
  }

  void stopMockFeed() {
    _feed?.cancel();
    _feed = null;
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
    _feed?.cancel();
    super.dispose();
  }
}

