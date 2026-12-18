class Group {
  final String id;
  final String name;
  final List<String> memberIds;
  final int unreadCount;
  final String? lastMessage;

  const Group({
    required this.id,
    required this.name,
    required this.memberIds,
    this.unreadCount = 0,
    this.lastMessage,
  });
}
