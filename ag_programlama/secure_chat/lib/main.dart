import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'core/constants.dart';
import 'core/notify.dart';
import 'core/theme.dart';
import 'widgets/hard_widgets.dart';
import 'providers/chat_provider.dart';
import 'screens/home_screen.dart';
import 'screens/login_screen.dart';

void main() {
  runApp(
    ChangeNotifierProvider(
      create: (_) => ChatProvider(),
      child: const SecureChatApp(),
    ),
  );
}

class SecureChatApp extends StatefulWidget {
  const SecureChatApp({super.key});

  @override
  State<SecureChatApp> createState() => _SecureChatAppState();
}

class _SecureChatAppState extends State<SecureChatApp> {
  late final ChatProvider _chat;

  @override
  void initState() {
    super.initState();
    _chat = context.read<ChatProvider>();
    // Sunucu oturumu bitirirse (token süresi doldu / reddedildi) giriş
    // ekranına dön. Basit internet kopmasında bu tetiklenmez.
    _chat.sessionEndedTick.addListener(_onSessionEnded);
  }

  void _onSessionEnded() {
    navigatorKey.currentState?.pushAndRemoveUntil(
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (_) => false,
    );
  }

  @override
  void dispose() {
    _chat.sessionEndedTick.removeListener(_onSessionEnded);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Güvenli Mesajlaşma',
      debugShowCheckedModeBanner: false,
      // ChatProvider gibi ekran dışı sınıfların bildirim göstermesini sağlar.
      scaffoldMessengerKey: messengerKey,
      navigatorKey: navigatorKey,
      theme: AppTheme.light,
      home: const _StartupGate(),
    );
  }
}

/// Açılışta kayıtlı token varsa oturumu sürdürmeyi dener (resume).
/// Başarılıysa giriş ekranı hiç gösterilmez.
class _StartupGate extends StatefulWidget {
  const _StartupGate();

  @override
  State<_StartupGate> createState() => _StartupGateState();
}

class _StartupGateState extends State<_StartupGate> {
  late final Future<ResumeResult> _future;

  @override
  void initState() {
    super.initState();
    final chat = context.read<ChatProvider>();
    _future = AppConfig.useMock ? Future.value(ResumeResult.none) : chat.tryResume();
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<ResumeResult>(
      future: _future,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) {
          return const Scaffold(
            backgroundColor: AppColors.bg,
            body: Center(child: CircularProgressIndicator()),
          );
        }
        final result = snap.data ?? ResumeResult.none;
        if (result == ResumeResult.resumed) {
          return HomeScreen(username: context.read<ChatProvider>().myUsername);
        }
        if (result == ResumeResult.offline) {
          WidgetsBinding.instance.addPostFrameCallback((_) =>
              showNotice('Sunucuya ulaşılamadı. Oturumun korunuyor, tekrar dene.'));
        } else if (result == ResumeResult.expired) {
          WidgetsBinding.instance.addPostFrameCallback(
              (_) => showNotice('Oturum süresi doldu, tekrar giriş yap'));
        }
        return const LoginScreen();
      },
    );
  }
}