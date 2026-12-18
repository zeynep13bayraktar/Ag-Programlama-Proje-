/// Sana gelen grup daveti
class Invite {
  final String groupId;
  final String fromId; // daveti gönderen kişi
  final DateTime timestamp;

  /// Sunucunun verdiği davet kimliği (gerçek sunucu modunda dolu olur).
  final String? invitationId;

  const Invite({
    required this.groupId,
    required this.fromId,
    required this.timestamp,
    this.invitationId,
  });
}