enum MessageType { broadcast, group, private }

class Message {
  final String id;
  final String senderId;
  final String targetId; // broadcast: 'all', group: grup id, private: kullanıcı id
  final MessageType type;
  final String content;
  final DateTime timestamp;

  const Message({
    required this.id,
    required this.senderId,
    required this.targetId,
    required this.type,
    required this.content,
    required this.timestamp,
  });
}