import '../models/user.dart';
import '../models/group.dart';
import '../models/message.dart';

/// Uygulamanın veri deposu.
///
/// Sahte modda (AppConfig.useMock == true) içi örnek verilerle dolar.
/// Gerçek sunucu modunda (useMock == false) [resetForReal] ile boşaltılır ve
/// ChatProvider kullanıcıları, grupları ve mesajları sunucudan gelen
/// paketlerle doldurur.
///
/// Gerçek modda kimlikler sunucunun verdiği kalıcı UUID'lerdir (userId,
/// groupId); görünen adlar ayrı tutulur. Sahte modda kimlik = kullanıcı adı.
class MockService {
  /// Giriş yapan kullanıcının kimliği (gerçek modda userId UUID'si, sahte
  /// modda kullanıcı adı). Girişte [reset] veya [resetForReal] ile ayarlanır.
  static String myId = 'me';

  /// Giriş yapan kullanıcının görünen adı.
  static String myUsername = 'me';

  /// userId -> görünen ad (gerçek mod). Listede olmayan kişilerin adı da
  /// (ör. gruptan/davetten gelen) burada tutulur.
  static final Map<String, String> _names = {};

  /// Bir kullanıcının görünen adını kaydeder.
  static void rememberName(String id, String username) {
    if (username.isNotEmpty) _names[id] = username;
  }

  /// Sunucuya gönderilecek "username" alanı için ad (bilinmiyorsa id).
  static String usernameOf(String id) {
    if (id == myId) return myUsername;
    return _names[id] ?? userById(id)?.username ?? id;
  }

  /// true ise kullanıcı listesi sunucudan gelenlerden oluşur.
  static bool _useReal = false;

  static const _allUsers = [
    User(
      id: 'Ayse',
      username: 'Ayse',
      isOnline: true,
      unreadCount: 2,
      lastMessage: 'Toplantı 15.00\'te',
    ),
    User(
      id: 'Mehmet',
      username: 'Mehmet',
      isOnline: true,
      lastMessage: 'Tamamdır, görüşürüz',
    ),
    User(
      id: 'Zeynep',
      username: 'Zeynep',
      isOnline: false,
      unreadCount: 2,
      lastMessage: 'Public key\'i de ekledim',
    ),
    User(
      id: 'Can',
      username: 'Can',
      isOnline: false,
      unreadCount: 1,
      lastMessage: 'Yarın bakalım',
    ),
  ];

  /// Gerçek modda sunucudan öğrenilen kullanıcılar.
  static List<User> _realUsers = [];

  /// Kişi listesi (giriş yapan kullanıcı hariç).
  static List<User> get users {
    final source = _useReal ? _realUsers : _allUsers;
    return source.where((u) => u.id != myId).toList();
  }

  /// ChatProvider, sunucudan gelen kullanıcı listesini buradan yazar.
  static set users(List<User> value) {
    _realUsers = List<User>.of(value);
  }

  static List<Group> groups = _seedGroups();
  static List<Message> _messages = _seedMessages();
  static List<Message> _offline = _seedOffline();

  /// SAHTE mod: giriş yapınca çağrılır. Kullanıcı adını ayarlar, sahte veriyi sıfırlar.
  static void reset(String username) {
    _useReal = false;
    myId = username;
    myUsername = username;
    _names.clear();
    groups = _seedGroups();
    _messages = _seedMessages();
    _offline = _seedOffline();
  }

  /// GERÇEK mod: giriş yapınca çağrılır. Sahte verilerin hepsini temizler.
  static void resetForReal(String userId, String username) {
    _useReal = true;
    myId = userId;
    myUsername = username;
    _names
      ..clear()
      ..[userId] = username;
    _realUsers = [];
    groups = [];
    _messages = [];
    _offline = [];
  }

  static List<Group> _seedGroups() => [
        const Group(
          id: 'g1',
          name: 'Proje Ekibi',
          memberIds: ['Ayse', 'Mehmet', 'Zeynep'],
          unreadCount: 2,
          lastMessage: 'Zeynep: Diyagramı ben çizerim',
        ),
        const Group(
          id: 'g2',
          name: 'Ag Programlama',
          memberIds: ['Mehmet', 'Can'],
          lastMessage: 'Mehmet: Sunum cuma',
        ),
      ];

  static void addGroup(Group g) => groups.add(g);

  static List<Message> _seedMessages() => [
        Message(
          id: 'm1',
          senderId: 'Ayse',
          targetId: myId,
          type: MessageType.private,
          content: 'Selam! Toplantı 15.00\'te',
          timestamp: DateTime.now().subtract(const Duration(minutes: 25)),
        ),
        Message(
          id: 'm2',
          senderId: myId,
          targetId: 'Ayse',
          type: MessageType.private,
          content: 'Tamamdır, orada olacağım',
          timestamp: DateTime.now().subtract(const Duration(minutes: 20)),
          status: DeliveryStatus.read,
        ),
        Message(
          id: 'm3',
          senderId: 'Ayse',
          targetId: 'g1',
          type: MessageType.group,
          content: 'Arayüz hazır',
          timestamp: DateTime.now().subtract(const Duration(minutes: 40)),
        ),
        Message(
          id: 'm4',
          senderId: 'Mehmet',
          targetId: 'g1',
          type: MessageType.group,
          content: 'Backend bağlantısını akşam deneriz',
          timestamp: DateTime.now().subtract(const Duration(minutes: 30)),
        ),
        Message(
          id: 'm5',
          senderId: 'Mehmet',
          targetId: 'all',
          type: MessageType.broadcast,
          content: 'Herkese merhaba, sunucu çalışıyor',
          timestamp: DateTime.now().subtract(const Duration(hours: 1)),
        ),
      ];

  /// Kullanıcı çevrimdışıyken sunucuda biriken mesajlar (sahte mod).
  /// Gerçek modda bunlar girişten hemen sonra sunucunun yolladığı bekleyen
  /// mesajlardır ve [addOffline] ile eklenir.
  static List<Message> _seedOffline() => [
        Message(
          id: 'o1',
          senderId: 'Zeynep',
          targetId: myId,
          type: MessageType.private,
          content: 'Sertifikayı gönderdim',
          timestamp: DateTime.now().subtract(const Duration(hours: 2)),
        ),
        Message(
          id: 'o2',
          senderId: 'Zeynep',
          targetId: myId,
          type: MessageType.private,
          content: 'Public key\'i de ekledim',
          timestamp:
              DateTime.now().subtract(const Duration(hours: 1, minutes: 50)),
        ),
        Message(
          id: 'o3',
          senderId: 'Can',
          targetId: myId,
          type: MessageType.private,
          content: 'Yarın bakalım',
          timestamp: DateTime.now().subtract(const Duration(hours: 3)),
        ),
        Message(
          id: 'o4',
          senderId: 'Ayse',
          targetId: 'g1',
          type: MessageType.group,
          content: 'Rapor taslağı hazır',
          timestamp:
              DateTime.now().subtract(const Duration(hours: 1, minutes: 20)),
        ),
        Message(
          id: 'o5',
          senderId: 'Zeynep',
          targetId: 'g1',
          type: MessageType.group,
          content: 'Diyagramı ben çizerim',
          timestamp: DateTime.now().subtract(const Duration(hours: 1)),
        ),
        Message(
          id: 'o6',
          senderId: 'Mehmet',
          targetId: 'all',
          type: MessageType.broadcast,
          content: 'Sunucu 23.00\'te bakıma girecek',
          timestamp: DateTime.now().subtract(const Duration(minutes: 45)),
        ),
      ];

  static bool get hasOffline => _offline.isNotEmpty;

  /// Gerçek modda çevrimdışı mesajlar ekranında gösterilecek mesajı ekler.
  static void addOffline(Message m) => _offline.add(m);

  /// Biriken mesajları sohbetlere teslim eder ve listeyi döndürür.
  static List<Message> takeOffline() {
    final taken = List<Message>.of(_offline)
      ..sort((a, b) => a.timestamp.compareTo(b.timestamp));
    // Aynı mesaj geçmişten de yüklenmiş olabilir: tekrar eklenmez.
    for (final m in taken) {
      addHistory(m);
    }
    _offline.clear();
    return taken;
  }

  /// Bir sohbetin mesajlarını döndürür.
  /// private: targetId = karşıdaki kullanıcının adı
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

  static bool hasMessage(String id) => _messages.any((m) => m.id == id);

  /// Geçmişten yüklenen mesajı ekler. Aynı id zaten varsa TEK mesaj kalır:
  /// yalnızca "çözülemedi" olarak kayıtlı olan, şimdi çözülebilmişse değişir.
  /// true: liste değişti.
  static bool addHistory(Message m) {
    final i = _messages.indexWhere((x) => x.id == m.id);
    if (i < 0) {
      _messages.add(m);
      return true;
    }
    if (_messages[i].decryptFailed && !m.decryptFailed) {
      _messages[i] = m;
      return true;
    }
    return false;
  }

  /// Giden mesajın teslim durumunu günceller.
  static void setStatus(String messageId, DeliveryStatus status) {
    final i = _messages.indexWhere((m) => m.id == messageId);
    if (i >= 0) _messages[i] = _messages[i].copyWith(status: status);
  }

  /// Kimlikten görünen adı bulur (gerçek modda id bir UUID'dir).
  static String nameOf(String id) => id == myId ? 'Ben' : usernameOf(id);

  /// Mesajı kimliğinden bulur (yoksa null).
  static Message? messageById(String id) {
    for (final m in _messages) {
      if (m.id == id) return m;
    }
    return null;
  }

  static User? userById(String id) {
    final source = _useReal ? _realUsers : _allUsers;
    for (final u in source) {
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