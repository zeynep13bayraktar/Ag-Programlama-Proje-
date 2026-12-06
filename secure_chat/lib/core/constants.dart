class AppConfig {
  /// true: sahte verilerle çalışır (sunucu gerekmez)
  /// false: gerçek WebSocket sunucusuna bağlanır
  static const bool useMock = true;

  /// Android emülatörde bilgisayardaki sunucu: 10.0.2.2
  /// Gerçek telefonda: bilgisayarın yerel IP'si 
  static const String serverUrl = 'ws://10.0.2.2:8765';

  /// Sahte akış süreleri 
  static const Duration mockFeedInterval = Duration(seconds: 10);
  static const Duration mockReplyDelay = Duration(seconds: 10);
}