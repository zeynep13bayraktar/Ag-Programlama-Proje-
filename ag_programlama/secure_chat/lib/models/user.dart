class User {
  final String id;
  final String username;
  final bool isOnline;
  final int unreadCount;
  final String? lastMessage;

  const User({
    required this.id,
    required this.username,
    this.isOnline = false,
    this.unreadCount = 0,
    this.lastMessage,
  });
}