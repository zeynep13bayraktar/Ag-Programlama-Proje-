class Group {
  /// Sunucunun/DB'nin verdiği kalıcı UUID. Tüm işlemlerde bu kullanılır.
  final String id;

  /// Kullanıcıya görünen grup adı. Asla kimlik olarak kullanılmaz.
  final String name;
  final List<String> memberIds; // userId listesi
  final List<String> adminIds; // userId listesi (sahipler)
  final List<String> pendingIds; // davet edilmiş, henüz cevap vermemiş
  final int unreadCount;
  final String? lastMessage;

  const Group({
    required this.id,
    required this.name,
    required this.memberIds,
    this.adminIds = const [],
    this.pendingIds = const [],
    this.unreadCount = 0,
    this.lastMessage,
  });

  bool isAdmin(String userId) => adminIds.contains(userId);
  bool isPending(String userId) => pendingIds.contains(userId);

  Group copyWith({
    String? name,
    List<String>? memberIds,
    List<String>? adminIds,
    List<String>? pendingIds,
  }) {
    return Group(
      id: id,
      name: name ?? this.name,
      memberIds: memberIds ?? this.memberIds,
      adminIds: adminIds ?? this.adminIds,
      pendingIds: pendingIds ?? this.pendingIds,
      unreadCount: unreadCount,
      lastMessage: lastMessage,
    );
  }
}