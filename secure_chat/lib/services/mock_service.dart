import '../models/user.dart';
import '../models/group.dart';
import '../models/message.dart';

class MockService {
  static const myId = 'me';

  static const users = [
    User(
      id: 'u1',
      username: 'Ayşe',
      isOnline: true,
      unreadCount: 2,
      lastMessage: 'Toplantı 15.00\'te',
    ),
    User(
      id: 'u2',
      username: 'Mehmet',
      isOnline: true,
      lastMessage: 'Tamamdır, görüşürüz',
    ),
    User(
      id: 'u3',
      username: 'Zeynep',
      isOnline: false,
      unreadCount: 2,
      lastMessage: 'Public key\'i de ekledim',
    ),
    User(
      id: 'u4',
      username: 'Can',
      isOnline: false,
      unreadCount: 1,
      lastMessage: 'Yarın bakalım',
    ),
  ];

  static final List<Group> groups = [
    const Group(
      id: 'g1',
      name: 'Proje Ekibi',
      memberIds: ['u1', 'u2', 'u3'],
      unreadCount: 2,
      lastMessage: 'Zeynep: Diyagramı ben çizerim',
    ),
    const Group(
      id: 'g2',
      name: 'Ağ Programlama',
      memberIds: ['u2', 'u4'],
      lastMessage: 'Mehmet: Sunum cuma',
    ),
  ];

  static void addGroup(Group g) => groups.add(g);

  static final List<Message> _messages = [
    Message(
      id: 'm1',
      senderId: 'u1',
      targetId: myId,
      type: MessageType.private,
      content: 'Selam! Toplantı 15.00\'te',
      timestamp: DateTime.now().subtract(const Duration(minutes: 25)),
    ),
    Message(
      id: 'm2',
      senderId: myId,
      targetId: 'u1',
      type: MessageType.private,
      content: 'Tamamdır, orada olacağım',
      timestamp: DateTime.now().subtract(const Duration(minutes: 20)),
    ),
    Message(
      id: 'm3',
      senderId: 'u1',
      targetId: 'g1',
      type: MessageType.group,
      content: 'Arayüz hazır',
      timestamp: DateTime.now().subtract(const Duration(minutes: 40)),
    ),
    Message(
      id: 'm4',
      senderId: 'u2',
      targetId: 'g1',
      type: MessageType.group,
      content: 'Backend bağlantısını akşam deneriz',
      timestamp: DateTime.now().subtract(const Duration(minutes: 30)),
    ),
    Message(
      id: 'm5',
      senderId: 'u2',
      targetId: 'all',
      type: MessageType.broadcast,
      content: 'Herkese merhaba, sunucu çalışıyor',
      timestamp: DateTime.now().subtract(const Duration(hours: 1)),
    ),
  ];

  /// Kullanıcı çevrimdışıyken sunucuda biriken mesajlar.
  /// İLERİDE: bunlar giriş yapınca sunucudan (veritabanından) çekilecek.
  static final List<Message> _offline = [
    Message(
      id: 'o1',
      senderId: 'u3',
      targetId: myId,
      type: MessageType.private,
      content: 'Sertifikayı gönderdim',
      timestamp: DateTime.now().subtract(const Duration(hours: 2)),
    ),
    Message(
      id: 'o2',
      senderId: 'u3',
      targetId: myId,
      type: MessageType.private,
      content: 'Public key\'i de ekledim',
      timestamp: DateTime.now().subtract(const Duration(hours: 1, minutes: 50)),
    ),
    Message(
      id: 'o3',
      senderId: 'u4',
      targetId: myId,
      type: MessageType.private,
      content: 'Yarın bakalım',
      timestamp: DateTime.now().subtract(const Duration(hours: 3)),
    ),
    Message(
      id: 'o4',
      senderId: 'u1',
      targetId: 'g1',
      type: MessageType.group,
      content: 'Rapor taslağı hazır',
      timestamp: DateTime.now().subtract(const Duration(hours: 1, minutes: 20)),
    ),
    Message(
      id: 'o5',
      senderId: 'u3',
      targetId: 'g1',
      type: MessageType.group,
      content: 'Diyagramı ben çizerim',
      timestamp: DateTime.now().subtract(const Duration(hours: 1)),
    ),
    Message(
      id: 'o6',
      senderId: 'u2',
      targetId: 'all',
      type: MessageType.broadcast,
      content: 'Sunucu 23.00\'te bakıma girecek',
      timestamp: DateTime.now().subtract(const Duration(minutes: 45)),
    ),
  ];

  static bool get hasOffline => _offline.isNotEmpty;

  /// Biriken mesajları sohbetlere teslim eder ve listeyi döndürür.
  static List<Message> takeOffline() {
    final taken = List<Message>.of(_offline)
      ..sort((a, b) => a.timestamp.compareTo(b.timestamp));
    _messages.addAll(taken);
    _offline.clear();
    return taken;
  }

  /// Bir sohbetin mesajlarını döndürür.
  /// private: targetId = karşıdaki kullanıcının id'si
  /// group: grup id, broadcast: 'all'
  static List<Message> messagesFor(MessageType type, String targetId) {
    return _messages.where((m) {
      if (m.type != type) return false;
      if (type == MessageType.private) {
        return (m.senderId == targetId && m.targetId == myId) ||
            (m.senderId == myId && m.targetId == targetId);
      }
      return m.targetId == targetId;
    }).toList()
      ..sort((a, b) => a.timestamp.compareTo(b.timestamp));
  }

  static void add(Message m) => _messages.add(m);

  static String nameOf(String id) {
    if (id == myId) return 'Ben';
    for (final u in users) {
      if (u.id == id) return u.username;
    }
    return id;
  }

  static User? userById(String id) {
    for (final u in users) {
      if (u.id == id) return u;
    }
    return null;
  }

  static String groupName(String id) {
    for (final g in groups) {
      if (g.id == id) return g.name;
    }
    return id;
  }
}