class AppConfig {
  /// true: sahte verilerle çalışır (sunucu gerekmez)
  /// false: gerçek WebSocket sunucusuna bağlanır
  static const bool useMock = false;

  /// Sunucu yalnızca 127.0.0.1'de WSS dinliyor. Android emülatörde önce:
  ///   adb reverse tcp:8443 tcp:8443
  /// Farklı port için: flutter run --dart-define=SERVER_URL=wss://127.0.0.1:PORT
  static const String serverUrl = String.fromEnvironment(
    'SERVER_URL',
    defaultValue: 'wss://127.0.0.1:8443',
  );

  /// Sunucu kuralları
  static final RegExp usernamePattern = RegExp(r'^[a-zA-Z0-9_]{2,20}$');
  static const int maxMessageLength = 4096;
  static const int maxGroupMembers = 21; // kurucu dahil

  /// Sahte akış süreleri 
  static const Duration mockFeedInterval = Duration(seconds: 10);
  static const Duration mockReplyDelay = Duration(seconds: 10);

  /// Sahte teslim bildirimi (tek tik → çift tik) gecikmesi
  static const Duration mockDeliveryDelay = Duration(seconds: 2);

  /// Teslimden sonra alıcının "okuması" (çift tik → mavi) gecikmesi
  static const Duration mockReadDelay = Duration(seconds: 3);
}