import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/constants.dart';
import '../providers/chat_provider.dart';
import '../widgets/hard_widgets.dart';
import 'home_screen.dart';

/// Karışık harflerden çözülerek okunur hale gelen metin
class ScrambleText extends StatefulWidget {
  final String text;
  final TextStyle style;

  const ScrambleText({super.key, required this.text, required this.style});

  @override
  State<ScrambleText> createState() => _ScrambleTextState();
}

class _ScrambleTextState extends State<ScrambleText> {
  static const _chars = '#@%&*+=?ABCDEFGHJKLMNPQRSTUVWXYZ0123456789';
  final _rnd = Random();
  Timer? _timer;
  int _revealed = -10; // başta kısa bir süre karışık kalır
  late String _display;

  @override
  void initState() {
    super.initState();
    _display = _build();
    play();
  }

  String _build() {
    final t = widget.text;
    final buf = StringBuffer();
    for (var i = 0; i < t.length; i++) {
      if (t[i] == ' ' || i < _revealed) {
        buf.write(t[i]);
      } else {
        buf.write(_chars[_rnd.nextInt(_chars.length)]);
      }
    }
    return buf.toString();
  }

  void play() {
    _timer?.cancel();
    _revealed = -10;
    _timer = Timer.periodic(const Duration(milliseconds: 45), (t) {
      if (!mounted) {
        t.cancel();
        return;
      }
      setState(() {
        _revealed++;
        if (_revealed >= widget.text.length) {
          _revealed = widget.text.length;
          t.cancel();
        }
        _display = _build();
      });
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: play,
      child: Text(_display, style: widget.style),
    );
  }
}

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _usernameController = TextEditingController();
  final _passwordController = TextEditingController();
  bool _hidePassword = true;
  bool _isRegister = false;
  bool _busy = false;

  @override
  void dispose() {
    _usernameController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;

    final username = _usernameController.text.trim();
    final password = _passwordController.text;

    if (username.isEmpty || password.isEmpty) {
      _toast('Kullanıcı adı ve parola gerekli');
      return;
    }

    if (!AppConfig.usernamePattern.hasMatch(username)) {
      _toast('Kullanıcı adı 2-20 karakter olmalı: İngilizce harf, rakam veya _');
      return;
    }

    final chat = context.read<ChatProvider>();

    if (AppConfig.useMock) {
      // Sahte mod: sunucu yok, sahte verilerle başlat.
      chat.startSession(username);
      _openHome(username);
      return;
    }

    // Gerçek mod: sunucu ACCOUNT_CREATED / LOGIN_OK demeden sohbet ekranı
    // AÇILMAZ. Kayıt ve giriş ayrı isteklerdir (_isRegister).
    setState(() => _busy = true);
    final error = await chat.authenticate(
      username: username,
      password: password,
      register: _isRegister,
    );
    if (!mounted) return;
    setState(() => _busy = false);

    if (error != null) {
      _toast(error); // INVALID_CREDENTIALS, USERNAME_TAKEN vb. burada görünür
      return;
    }
    // Sunucunun döndürdüğü kullanıcı adıyla (userId'ye bağlı) ana ekrana geç.
    _passwordController.clear();
    _openHome(chat.myUsername);
  }

  void _openHome(String username) {
    Navigator.pushReplacement(
      context,
      MaterialPageRoute(builder: (_) => HomeScreen(username: username)),
    );
  }

  void _toast(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg, style: const TextStyle(color: AppColors.white)),
        backgroundColor: AppColors.ink,
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  Widget _field({
    required TextEditingController controller,
    required String hint,
    required IconData icon,
    bool obscure = false,
    Widget? suffix,
  }) {
    return HardBox(
      child: TextField(
        controller: controller,
        obscureText: obscure,
        style:
            const TextStyle(fontWeight: FontWeight.w600, color: AppColors.ink),
        decoration: InputDecoration(
          hintText: hint,
          hintStyle: TextStyle(color: AppColors.ink.withValues(alpha: 0.45)),
          prefixIcon: Icon(icon, color: AppColors.ink),
          suffixIcon: suffix,
          border: InputBorder.none,
          contentPadding: const EdgeInsets.symmetric(vertical: 16),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 20, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // --- Üst kısım: şifre çözülen mesaj ---
              SizedBox(
                height: 215,
                child: Stack(
                  children: [
                    Positioned(
                      left: 0,
                      top: 28,
                      child: Transform.rotate(
                        angle: -0.03,
                        child: const HardBox(
                          color: AppColors.white,
                          radius: 20,
                          padding:
                              EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                          child: ScrambleText(
                            text: 'Toplantı 15.00\'te',
                            style: TextStyle(
                              fontFamily: 'monospace',
                              fontSize: 17,
                              fontWeight: FontWeight.w700,
                              color: AppColors.ink,
                            ),
                          ),
                        ),
                      ),
                    ),
                    Positioned(
                      right: 0,
                      top: 118,
                      child: Transform.rotate(
                        angle: 0.03,
                        child: const HardBox(
                          color: AppColors.mint,
                          radius: 20,
                          padding:
                              EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                'Tamamdır, orada olacağım',
                                style: TextStyle(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w700,
                                  color: AppColors.ink,
                                ),
                              ),
                              SizedBox(width: 8),
                              Icon(Icons.lock, size: 16, color: AppColors.ink),
                            ],
                          ),
                        ),
                      ),
                    ),
                    Positioned(
                      right: 8,
                      top: 0,
                      child: Transform.rotate(
                        angle: 0.14,
                        child: const HardBox(
                          color: AppColors.sun,
                          radius: 12,
                          padding:
                              EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(Icons.verified,
                                  size: 16, color: AppColors.ink),
                              SizedBox(width: 4),
                              Text(
                                'Uçtan uca şifreli',
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.ink,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 20),

              // --- Başlık ---
              Text(
                _isRegister
                    ? 'Hesabını\noluştur.'
                    : 'Mesajların\nsadece sana ait.',
                style: const TextStyle(
                  fontSize: 36,
                  height: 1.05,
                  letterSpacing: -1,
                  fontWeight: FontWeight.w900,
                  color: AppColors.ink,
                ),
              ),
              const SizedBox(height: 28),

              // --- Form ---
              _field(
                controller: _usernameController,
                hint: 'Kullanıcı adı',
                icon: Icons.person_outline,
              ),
              const SizedBox(height: 16),
              _field(
                controller: _passwordController,
                hint: 'Parola',
                icon: Icons.key,
                obscure: _hidePassword,
                suffix: IconButton(
                  icon: Icon(
                    _hidePassword ? Icons.visibility : Icons.visibility_off,
                    color: AppColors.ink,
                  ),
                  onPressed: () =>
                      setState(() => _hidePassword = !_hidePassword),
                ),
              ),
              const SizedBox(height: 24),
              HardButton(
                label: _busy
                    ? 'Bağlanıyor...'
                    : (_isRegister ? 'Kayıt ol' : 'Giriş yap'),
                onPressed: _busy ? () {} : _submit,
              ),
              const SizedBox(height: 16),
              HardButton(
                label: 'Sertifikayla giriş yap',
                icon: Icons.badge_outlined,
                color: AppColors.white,
                onPressed: () =>
                    _toast('Sertifika girişi backend ile bağlanacak'),
              ),
              const SizedBox(height: 20),
              Center(
                child: TextButton(
                  onPressed: () => setState(() => _isRegister = !_isRegister),
                  child: Text(
                    _isRegister
                        ? 'Zaten hesabın var mı? Giriş yap'
                        : 'Hesabın yok mu? Kayıt ol',
                    style: const TextStyle(
                      color: AppColors.ink,
                      fontWeight: FontWeight.w700,
                      decoration: TextDecoration.underline,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}