import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

enum SocketStatus { disconnected, connecting, connected, error }

/// Sunucuyla WebSocket bağlantısını yönetir.
/// JSON gönderir ve alır.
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

  /// Test CA'sının AÇIK sertifikası (özel anahtar ASLA uygulamaya konmaz).
  static const _caAsset = 'assets/certs/test_ca.pem';

  /// Sistem sertifikalarına ek olarak test CA'sına güvenir. Sertifika
  /// doğrulaması hiçbir zaman kapatılmaz.
  Future<HttpClient> _client() async {
    final context = SecurityContext(withTrustedRoots: true);
    try {
      final ca = await rootBundle.load(_caAsset);
      context.setTrustedCertificatesBytes(
          ca.buffer.asUint8List(ca.offsetInBytes, ca.lengthInBytes));
    } catch (_) {
      debugPrint('Test CA yüklenemedi: $_caAsset');
    }
    return HttpClient(context: context);
  }

  Future<bool> connect(String url) async {
    await disconnect();
    status.value = SocketStatus.connecting;
    try {
      final uri = Uri.parse(url);
      if (uri.scheme != 'wss') throw ArgumentError('Yalnızca wss:// desteklenir');
      final channel = IOWebSocketChannel.connect(uri,
          customClient: await _client(),
          connectTimeout: const Duration(seconds: 8));
      await channel.ready; // bağlantı kurulana kadar bekler
      _channel = channel;
      status.value = SocketStatus.connected;

      _sub = channel.stream.listen(
        _onData,
        // Eski bir bağlantının geç gelen kapanış olayı, yeni bağlantının
        // durumunu bozmasın diye kanal kontrolü yapılır.
        onError: (_) {
          if (identical(_channel, channel)) status.value = SocketStatus.error;
        },
        onDone: () {
          if (identical(_channel, channel)) {
            status.value = SocketStatus.disconnected;
          }
        },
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
      // Güvenlik: paket içeriği (parola/token olabilir) loglanmaz.
      debugPrint('Geçersiz JSON geldi');
    }
  }

  /// Sunucuya JSON gönderir. Bağlı değilse false döner.
  bool send(Map<String, dynamic> data) {
    if (!isConnected) return false;
    try {
      _channel?.sink.add(jsonEncode(data));
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<void> disconnect() async {
    final ch = _channel;
    _channel = null; // önce null: eski kanalın onDone'u durumu değiştirmesin
    await _sub?.cancel();
    _sub = null;
    try {
      await ch?.sink.close();
    } catch (_) {}
    status.value = SocketStatus.disconnected;
  }
}