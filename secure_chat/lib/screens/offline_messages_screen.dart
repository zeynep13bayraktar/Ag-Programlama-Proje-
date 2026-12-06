import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../models/message.dart';
import '../services/mock_service.dart';
import '../widgets/hard_widgets.dart';
import 'chat_screen.dart';

/// Tek bir sohbette biriken mesajlar
class _Convo {
  final MessageType type;
  final String chatId; // private: gönderen id, group: grup id, broadcast: 'all'
  final String title;
  final bool? online;
  final List<Message> messages = [];

  _Convo({
    required this.type,
    required this.chatId,
    required this.title,
    this.online,
  });
}

class OfflineMessagesScreen extends StatefulWidget {
  final List<Message> messages;
  const OfflineMessagesScreen({super.key, required this.messages});

  @override
  State<OfflineMessagesScreen> createState() => _OfflineMessagesScreenState();
}

class _OfflineMessagesScreenState extends State<OfflineMessagesScreen> {
  late final List<_Convo> _convos;
  late final int _total;

  @override
  void initState() {
    super.initState();
    // Mesajlar sohbetlere teslim edilir ve burada gösterilmek üzere alınır.
        final msgs = widget.messages;
    _total = msgs.length;
    _convos = _group(msgs);
  }

  List<_Convo> _group(List<Message> msgs) {
    final map = <String, _Convo>{};
    for (final m in msgs) {
      late final String chatId;
      late final String title;
      bool? online;

      switch (m.type) {
        case MessageType.private:
          chatId = m.senderId;
          title = MockService.nameOf(m.senderId);
          online = MockService.userById(m.senderId)?.isOnline;
          break;
        case MessageType.group:
          chatId = m.targetId;
          title = MockService.groupName(m.targetId);
          break;
        case MessageType.broadcast:
          chatId = 'all';
          title = 'Genel sohbet';
          break;
      }

      final key = '${m.type.name}:$chatId';
      map
          .putIfAbsent(
            key,
            () => _Convo(
              type: m.type,
              chatId: chatId,
              title: title,
              online: online,
            ),
          )
          .messages
          .add(m);
    }
    return map.values.toList();
  }

  void _openChat(_Convo c) {
    Navigator.pushReplacement(
      context,
      MaterialPageRoute(
        builder: (_) => ChatScreen(
          title: c.title,
          type: c.type,
          targetId: c.chatId,
          online: c.online,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 16, 24, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Transform.rotate(
                    angle: -0.05,
                    child: const HardBox(
                      color: AppColors.sun,
                      radius: 12,
                      shadow: 3,
                      padding:
                          EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(Icons.cloud_off, size: 16, color: AppColors.ink),
                          SizedBox(width: 6),
                          Text(
                            'Çevrimdışıydın',
                            style: TextStyle(
                              fontSize: 13,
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
              const SizedBox(height: 16),
              Text(
                'Sen yokken\n$_total mesaj geldi.',
                style: const TextStyle(
                  fontSize: 34,
                  height: 1.05,
                  letterSpacing: -1,
                  fontWeight: FontWeight.w900,
                  color: AppColors.ink,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                'Mesajlar sunucuda saklandı, şimdi cihazında çözüldü.',
                style: TextStyle(
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink.withValues(alpha: 0.65),
                ),
              ),
              const SizedBox(height: 20),
              Expanded(
                child: ListView.separated(
                  padding: const EdgeInsets.only(bottom: 12, right: 4),
                  itemCount: _convos.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 16),
                  itemBuilder: (_, i) => _ConvoCard(
                    convo: _convos[i],
                    onTap: () => _openChat(_convos[i]),
                  ),
                ),
              ),
              const SizedBox(height: 8),
              HardButton(
                label: 'Sohbetlere geç',
                icon: Icons.forum,
                onPressed: () => Navigator.pop(context),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ConvoCard extends StatelessWidget {
  final _Convo convo;
  final VoidCallback onTap;

  const _ConvoCard({required this.convo, required this.onTap});

  static const _maxShown = 3;

  @override
  Widget build(BuildContext context) {
    final shown = convo.messages.length > _maxShown
        ? convo.messages.sublist(convo.messages.length - _maxShown)
        : convo.messages;
    final hidden = convo.messages.length - shown.length;
    final isGroup = convo.type == MessageType.group;
    final isBroadcast = convo.type == MessageType.broadcast;

    return GestureDetector(
      onTap: onTap,
      child: HardBox(
        color: isBroadcast ? AppColors.sun : AppColors.white,
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  width: 42,
                  height: 42,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: isBroadcast ? AppColors.white : AppColors.mint,
                    shape: BoxShape.circle,
                    border: Border.all(color: AppColors.ink, width: 2.5),
                  ),
                  child: isBroadcast
                      ? const Icon(Icons.campaign,
                          size: 22, color: AppColors.ink)
                      : Text(
                          convo.title[0].toUpperCase(),
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w900,
                            color: AppColors.ink,
                          ),
                        ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        convo.title,
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                          color: AppColors.ink,
                        ),
                      ),
                      Text(
                        isGroup
                            ? 'Grup'
                            : isBroadcast
                                ? 'Herkese açık'
                                : 'Özel mesaj',
                        style: TextStyle(
                          fontWeight: FontWeight.w600,
                          color: AppColors.ink.withValues(alpha: 0.6),
                        ),
                      ),
                    ],
                  ),
                ),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: AppColors.coral,
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(color: AppColors.ink, width: 2),
                  ),
                  child: Text(
                    '${convo.messages.length}',
                    style: const TextStyle(
                      fontWeight: FontWeight.w900,
                      color: AppColors.ink,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            for (final m in shown)
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Padding(
                      padding: EdgeInsets.only(top: 3),
                      child: Icon(Icons.lock, size: 12, color: AppColors.ink),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        isGroup || isBroadcast
                            ? '${MockService.nameOf(m.senderId)}: ${m.content}'
                            : m.content,
                        style: const TextStyle(
                          fontWeight: FontWeight.w600,
                          color: AppColors.ink,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      DateFormat('HH:mm').format(m.timestamp),
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: AppColors.ink.withValues(alpha: 0.55),
                      ),
                    ),
                  ],
                ),
              ),
            if (hidden > 0)
              Text(
                '+$hidden mesaj daha',
                style: TextStyle(
                  fontWeight: FontWeight.w700,
                  color: AppColors.ink.withValues(alpha: 0.6),
                ),
              ),
          ],
        ),
      ),
    );
  }
}