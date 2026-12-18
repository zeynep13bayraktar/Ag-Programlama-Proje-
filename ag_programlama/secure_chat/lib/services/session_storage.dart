import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Girişte sunucunun verdiği oturum bilgisi.
class SessionData {
  final String userId;
  final String username;
  final String token;
  final String? expiresAt; // sunucunun gönderdiği ham değer (ISO tarih bekleniyor)

  const SessionData({
    required this.userId,
    required this.username,
    required this.token,
    this.expiresAt,
  });

  DateTime? get expiresAtDate =>
      expiresAt == null ? null : DateTime.tryParse(expiresAt!);

  /// Süresi yerelde de dolmuş mu? (Tarih okunamıyorsa sunucuya sorulur.)
  bool get isExpiredLocally {
    final d = expiresAtDate;
    return d != null && DateTime.now().isAfter(d);
  }

  SessionData copyWith({String? token, String? expiresAt}) => SessionData(
        userId: userId,
        username: username,
        token: token ?? this.token,
        expiresAt: expiresAt ?? this.expiresAt,
      );

  Map<String, dynamic> toJson() => {
        'userId': userId,
        'username': username,
        'token': token,
        'expiresAt': expiresAt,
      };

  static SessionData? fromJson(dynamic j) {
    if (j is! Map) return null;
    final u = j['userId'], n = j['username'], t = j['token'];
    if (u is! String || n is! String || t is! String) return null;
    final e = j['expiresAt'];
    return SessionData(
        userId: u, username: n, token: t, expiresAt: e is String ? e : null);
  }
}

/// Oturum token'ını güvenli cihaz depolamasında (Android Keystore / iOS
/// Keychain) tutar. Parola ASLA saklanmaz.
class SessionStorage {
  SessionStorage._();
  static final SessionStorage instance = SessionStorage._();

  static const _key = 'session_v1';
  final FlutterSecureStorage _store = const FlutterSecureStorage();

  Future<void> save(SessionData s) async {
    await _store.write(key: _key, value: jsonEncode(s.toJson()));
  }

  Future<SessionData?> load() async {
    try {
      final raw = await _store.read(key: _key);
      if (raw == null) return null;
      return SessionData.fromJson(jsonDecode(raw));
    } catch (_) {
      return null;
    }
  }

  Future<void> clear() async {
    try {
      await _store.delete(key: _key);
    } catch (_) {}
  }
}