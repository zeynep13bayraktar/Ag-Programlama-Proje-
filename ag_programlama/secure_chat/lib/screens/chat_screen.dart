import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../core/constants.dart';
import '../models/message.dart';
import '../providers/chat_provider.dart';
import '../services/mock_service.dart';
import '../widgets/hard_widgets.dart';
import 'chat_actions.dart';
import 'group_info_screen.dart';
import 'security_screen.dart';

class ChatScreen extends StatefulWidget {
  final String title;
  final MessageType type;
  final String targetId;
  final bool? online; // sadece tek kişilik sohbette dolu

  const ChatScreen({
    super.key,
    required this.title,
    required this.type,
    required this.targetId,
    this.online,
  });

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _controller = TextEditingController();
  final _scroll = ScrollController();
  late final ChatProvider _chat;
  int _count = 0;

  @override
  void initState() {
    super.initState();
    _chat = context.read<ChatProvider>();
    _count = _chat.messagesFor(widget.type, widget.targetId).length;
    _chat.addListener(_onChatChanged);

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _chat.openChat(widget.type, widget.targetId); // okunmamışları sıfırlar
      _toBottom(animate: false);
    });
  }

  @override
  void dispose() {
    _chat.removeListener(_onChatChanged);
    _chat.closeChat();
    _controller.dispose();
    _scroll.dispose();
    super.dispose();
  }

  /// Yeni mesaj gelince (veya gönderince) en alta kaydır.
  void _onChatChanged() {
    final n = _chat.messagesFor(widget.type, widget.targetId).length;
    if (n != _count) {
      _count = n;
      WidgetsBinding.instance.addPostFrameCallback((_) => _toBottom());
    }
  }

  void _toBottom({bool animate = true}) {
    if (!_scroll.hasClients) return;
    final max = _scroll.position.maxScrollExtent;
    if (animate) {
      _scroll.animateTo(max,
          duration: const Duration(milliseconds: 200), curve: Curves.easeOut);
    } else {
      _scroll.jumpTo(max);
    }
  }

  void _send() {
    final text = _controller.text.trim();
    if (text.isEmpty) return;
    if (text.length > AppConfig.maxMessageLength) {
      appToast(context,
          'Mesaj en fazla ${AppConfig.maxMessageLength} karakter olabilir');
      return; // metin kutuda kalır, kullanıcı kısaltabilir
    }
    _chat.send(widget.type, widget.targetId, text);
    _controller.clear();
  }

  void _openSecurity() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => SecurityScreen(
          title: widget.title,
          type: widget.type,
          targetId: widget.targetId,
        ),
      ),
    );
  }

  /// Grup adına basınca üye listesi açılır.
  void _openGroupInfo() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => GroupInfoScreen(groupId: widget.targetId),
      ),
    );
  }

  String get _subtitle {
    switch (widget.type) {
      case MessageType.broadcast:
        return 'Sunucudaki herkese açık';
      case MessageType.group:
        return 'Üyeleri görmek için dokun';
      case MessageType.private:
        return widget.online == true ? 'Çevrimiçi' : 'Çevrimdışı';
    }
  }

  @override
  Widget build(BuildContext context) {
    final chat = context.watch<ChatProvider>();
    final messages = chat.messagesFor(widget.type, widget.targetId);
    final offline =
        widget.type == MessageType.private && widget.online == false;

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: SafeArea(
        child: Column(
          children: [
            // --- Üst çubuk ---
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
              child: Row(
                children: [
                  GestureDetector(
                    onTap: () => Navigator.pop(context),
                    child: const HardBox(
                      radius: 12,
                      shadow: 3,
                      padding: EdgeInsets.all(10),
                      child: Icon(Icons.arrow_back,
                          color: AppColors.ink, size: 22),
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: widget.type == MessageType.group
                          ? _openGroupInfo
                          : null,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            widget.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 22,
                              fontWeight: FontWeight.w900,
                              letterSpacing: -0.5,
                              color: AppColors.ink,
                            ),
                          ),
                          Text(
                            _subtitle,
                            style: TextStyle(
                              color: AppColors.ink.withValues(alpha: 0.6),
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  // Şifreli etiketi: basınca güvenlik ekranı açılır
                  GestureDetector(
                    onTap: _openSecurity,
                    child: const HardBox(
                      color: AppColors.sun,
                      radius: 12,
                      shadow: 3,
                      padding:
                          EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(Icons.lock, size: 16, color: AppColors.ink),
                          SizedBox(width: 4),
                          Text(
                            'Şifreli',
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
                ],
              ),
            ),

            // --- Çevrimdışı uyarısı ---
            if (offline)
              const Padding(
                padding: EdgeInsets.fromLTRB(16, 4, 16, 4),
                child: HardBox(
                  color: AppColors.sun,
                  radius: 12,
                  shadow: 3,
                  padding: EdgeInsets.all(10),
                  child: Row(
                    children: [
                      Icon(Icons.schedule, size: 18, color: AppColors.ink),
                      SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'Kullanıcı çevrimdışı. Mesajın saklanır, giriş yapınca iletilir.',
                          style: TextStyle(
                            fontWeight: FontWeight.w700,
                            color: AppColors.ink,
                            fontSize: 13,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),

            // --- Mesajlar ---
            Expanded(
              child: messages.isEmpty
                  ? const Center(
                      child: Text(
                        'Henüz mesaj yok.\nİlk mesajı sen gönder.',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          color: AppColors.ink,
                        ),
                      ),
                    )
                  : ListView.builder(
                      controller: _scroll,
                      padding: const EdgeInsets.fromLTRB(16, 12, 20, 12),
                      itemCount: messages.length,
                      itemBuilder: (_, i) => _MessageBubble(
                        message: messages[i],
                        showSender: widget.type != MessageType.private,
                      ),
                    ),
            ),

            // --- Yazma kutusu ---
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 20, 14),
              child: Row(
                children: [
                  Expanded(
                    child: HardBox(
                      radius: 20,
                      child: TextField(
                        controller: _controller,
                        textInputAction: TextInputAction.send,
                        onSubmitted: (_) => _send(),
                        style: const TextStyle(
                          fontWeight: FontWeight.w600,
                          color: AppColors.ink,
                        ),
                        decoration: InputDecoration(
                          hintText: 'Mesaj yaz',
                          hintStyle: TextStyle(
                              color: AppColors.ink.withValues(alpha: 0.45)),
                          border: InputBorder.none,
                          contentPadding: const EdgeInsets.symmetric(
                              horizontal: 16, vertical: 14),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  GestureDetector(
                    onTap: _send,
                    child: const HardBox(
                      color: AppColors.coral,
                      radius: 20,
                      padding: EdgeInsets.all(13),
                      child: Icon(Icons.send, color: AppColors.ink, size: 22),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MessageBubble extends StatelessWidget {
  final Message message;
  final bool showSender;

  const _MessageBubble({required this.message, required this.showSender});

  @override
  Widget build(BuildContext context) {
    final mine = message.senderId == MockService.myId;
    final maxWidth = MediaQuery.of(context).size.width * 0.75;

    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: maxWidth),
          child: HardBox(
            color: mine ? AppColors.mint : AppColors.white,
            radius: 18,
            shadow: 3,
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                if (showSender && !mine)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 2),
                    child: Text(
                      MockService.nameOf(message.senderId),
                      style: const TextStyle(
                        fontWeight: FontWeight.w900,
                        fontSize: 13,
                        color: AppColors.coral,
                      ),
                    ),
                  ),
                if (message.decryptFailed)
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.gpp_bad, size: 16, color: Colors.red),
                      const SizedBox(width: 6),
                      Flexible(
                        child: Text(
                          message.content,
                          style: const TextStyle(
                            fontSize: 14,
                            fontStyle: FontStyle.italic,
                            fontWeight: FontWeight.w700,
                            color: Colors.red,
                          ),
                        ),
                      ),
                    ],
                  )
                else
                  Text(
                    message.content,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w600,
                      color: AppColors.ink,
                    ),
                  ),
                if (message.oldKeyVerified)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      'Gönderenin eski anahtarıyla doğrulandı',
                      style: TextStyle(
                        fontSize: 11,
                        fontStyle: FontStyle.italic,
                        fontWeight: FontWeight.w700,
                        color: Colors.orange.shade800,
                      ),
                    ),
                  ),
                const SizedBox(height: 4),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    const Icon(Icons.lock, size: 11, color: AppColors.ink),
                    const SizedBox(width: 4),
                    Text(
                      DateFormat('HH:mm').format(message.timestamp),
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: AppColors.ink.withValues(alpha: 0.6),
                      ),
                    ),
                    if (mine) ...[
                      const SizedBox(width: 4),
                      _StatusTick(status: message.status),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Giden mesajın durum işareti: saat, tek tik, gri çift tik (teslim), mavi çift tik (okundu), ünlem.
class _StatusTick extends StatelessWidget {
  final DeliveryStatus status;
  const _StatusTick({required this.status});

  @override
  Widget build(BuildContext context) {
    switch (status) {
      case DeliveryStatus.sending:
        return Icon(Icons.schedule,
            size: 14, color: AppColors.ink.withValues(alpha: 0.6));
      case DeliveryStatus.sent:
        return Icon(Icons.done,
            size: 15, color: AppColors.ink.withValues(alpha: 0.6));
      case DeliveryStatus.delivered:
        return Icon(Icons.done_all,
            size: 15, color: AppColors.ink.withValues(alpha: 0.6));
      case DeliveryStatus.read:
        return const Icon(Icons.done_all, size: 15, color: Color(0xFF1E88E5));
      case DeliveryStatus.unconfirmed:
        // Teslim doğrulanamadı: mesaj kaybolmuş olmak zorunda değil.
        return const Icon(Icons.help_outline, size: 15, color: Colors.orange);
      case DeliveryStatus.failed:
        return const Icon(Icons.error_outline, size: 15, color: Colors.red);
    }
  }
}