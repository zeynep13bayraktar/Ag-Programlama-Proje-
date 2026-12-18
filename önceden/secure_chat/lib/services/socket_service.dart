import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

enum SocketStatus { disconnected, connecting, connected, error }

/// Sunucuyla WebSocket bağlantısını yönetir.
///  JSON gönderir ve alır.
class SocketService {
  SocketService._();
  static final SocketService instance = SocketService._();

  WebSocketChannel? _channel;
  StreamSubscription? _sub;

  final _incoming = StreamController<Map<String, dynamic>>.broadcast();
  final ValueNotifier<SocketStatus> status =
      ValueNotifier(SocketStatus.disconnected);

  /// Sunucudan gelen her JSON mesajı buradan akar.
  Stream<Map<String, dynamic>> get messages => _incoming.stream;

  bool get isConnected => status.value == SocketStatus.connected;

  Future<bool> connect(String url) async {
    await disconnect();
    status.value = SocketStatus.connecting;
    try {
      final channel = WebSocketChannel.connect(Uri.parse(url));
      await channel.ready; // bağlantı kurulana kadar bekler
      _channel = channel;
      status.value = SocketStatus.connected;

      _sub = channel.stream.listen(
        _onData,
        onError: (_) => status.value = SocketStatus.error,
        onDone: () => status.value = SocketStatus.disconnected,
      );
      return true;
    } catch (_) {
      status.value = SocketStatus.error;
      return false;
    }
  }

  void _onData(dynamic data) {
    if (data is! String) return;
    try {
      final decoded = jsonDecode(data);
      if (decoded is Map<String, dynamic>) _incoming.add(decoded);
    } on FormatException {
      debugPrint('Geçersiz JSON geldi: $data');
    }
  }

  /// Sunucuya JSON gönderir. Bağlı değilse false döner.
  bool send(Map<String, dynamic> data) {
    if (!isConnected) return false;
    _channel?.sink.add(jsonEncode(data));
    return true;
  }

  Future<void> disconnect() async {
    await _sub?.cancel();
    _sub = null;
    await _channel?.sink.close();
    _channel = null;
    status.value = SocketStatus.disconnected;
  }
}