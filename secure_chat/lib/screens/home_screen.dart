import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/constants.dart';
import '../models/group.dart';
import '../models/message.dart';
import '../models/user.dart';
import '../providers/chat_provider.dart';
import '../widgets/hard_widgets.dart';
import 'chat_screen.dart';
import 'create_group_screen.dart';
import 'login_screen.dart';
import 'offline_messages_screen.dart';

class HomeScreen extends StatefulWidget {
  final String username;
  const HomeScreen({super.key, required this.username});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabs;

  @override
  void initState() {
    super.initState();
    _tabs = TabController(length: 2, vsync: this);

    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      final chat = context.read<ChatProvider>();

      if (AppConfig.useMock) chat.startMockFeed();

      // Giriş sonrası: çevrimdışıyken gelen mesaj varsa önce onları göster.
      if (!chat.hasOffline) return;
      final msgs = chat.deliverOffline();
      await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => OfflineMessagesScreen(messages: msgs),
        ),
      );
    });
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  void _open(String title, MessageType type, String targetId, {bool? online}) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ChatScreen(
          title: title,
          type: type,
          targetId: targetId,
          online: online,
        ),
      ),
    );
  }

  Future<void> _createGroup() async {
    final created = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => const CreateGroupScreen()),
    );
    if (created == true && mounted) {
      _tabs.animateTo(1); // Gruplar sekmesine geç
    }
  }

  void _logout() {
    context.read<ChatProvider>().stopMockFeed();
    Navigator.pushReplacement(
      context,
      MaterialPageRoute(builder: (_) => const LoginScreen()),
    );
  }

  @override
  Widget build(BuildContext context) {
    final chat = context.watch<ChatProvider>();
    final broadcastLast = chat.lastMessageFor(MessageType.broadcast, 'all');

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Başlık
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Sohbetler',
                          style: TextStyle(
                            fontSize: 32,
                            fontWeight: FontWeight.w900,
                            letterSpacing: -1,
                            color: AppColors.ink,
                          ),
                        ),
                        Text(
                          '${widget.username} olarak giriş yaptın',
                          style: TextStyle(
                            color: AppColors.ink.withValues(alpha: 0.6),
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                  GestureDetector(
                    onTap: _createGroup,
                    child: const HardBox(
                      color: AppColors.mint,
                      radius: 12,
                      shadow: 3,
                      padding: EdgeInsets.all(10),
                      child: Icon(Icons.group_add,
                          color: AppColors.ink, size: 22),
                    ),
                  ),
                  const SizedBox(width: 12),
                  GestureDetector(
                    onTap: _logout,
                    child: const HardBox(
                      radius: 12,
                      shadow: 3,
                      padding: EdgeInsets.all(10),
                      child:
                          Icon(Icons.logout, color: AppColors.ink, size: 22),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),

              // Herkese açık sohbet
              _ChatTile(
                title: 'Genel sohbet',
                subtitle: broadcastLast.isEmpty
                    ? 'Sunucudaki herkese mesaj gönder'
                    : broadcastLast,
                unread: chat.unreadFor(MessageType.broadcast, 'all'),
                color: AppColors.sun,
                leading: const Icon(Icons.campaign, color: AppColors.ink),
                onTap: () =>
                    _open('Genel sohbet', MessageType.broadcast, 'all'),
              ),
              const SizedBox(height: 20),

              // Sekmeler
              TabBar(
                controller: _tabs,
                labelColor: AppColors.ink,
                unselectedLabelColor: const Color(0x881B1340),
                indicatorColor: AppColors.coral,
                indicatorWeight: 4,
                dividerColor: Colors.transparent,
                labelStyle:
                    const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                tabs: const [Tab(text: 'Kişiler'), Tab(text: 'Gruplar')],
              ),
              const SizedBox(height: 12),
              Expanded(
                child: TabBarView(
                  controller: _tabs,
                  children: [
                    _UserList(
                      chat: chat,
                      onOpen: (u) => _open(
                        u.username,
                        MessageType.private,
                        u.id,
                        online: u.isOnline,
                      ),
                    ),
                    _GroupList(
                      chat: chat,
                      onOpen: (g) => _open(g.name, MessageType.group, g.id),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _UserList extends StatelessWidget {
  final ChatProvider chat;
  final void Function(User) onOpen;
  const _UserList({required this.chat, required this.onOpen});

  @override
  Widget build(BuildContext context) {
    final users = chat.users;
    return ListView.separated(
      padding: const EdgeInsets.only(bottom: 20, right: 4),
      itemCount: users.length,
      separatorBuilder: (_, __) => const SizedBox(height: 14),
      itemBuilder: (_, i) {
        final u = users[i];
        final last = chat.lastMessageFor(MessageType.private, u.id);
        return _ChatTile(
          title: u.username,
          subtitle: last.isEmpty ? 'Henüz mesaj yok' : last,
          unread: chat.unreadFor(MessageType.private, u.id),
          leading: _Avatar(name: u.username, online: u.isOnline),
          onTap: () => onOpen(u),
        );
      },
    );
  }
}

class _GroupList extends StatelessWidget {
  final ChatProvider chat;
  final void Function(Group) onOpen;
  const _GroupList({required this.chat, required this.onOpen});

  @override
  Widget build(BuildContext context) {
    final groups = chat.groups;
    return ListView.separated(
      padding: const EdgeInsets.only(bottom: 20, right: 4),
      itemCount: groups.length,
      separatorBuilder: (_, __) => const SizedBox(height: 14),
      itemBuilder: (_, i) {
        final g = groups[i];
        final last = chat.lastMessageFor(MessageType.group, g.id);
        return _ChatTile(
          title: g.name,
          subtitle: last.isEmpty ? 'Henüz mesaj yok' : last,
          unread: chat.unreadFor(MessageType.group, g.id),
          leading: _Avatar(name: g.name, online: null),
          onTap: () => onOpen(g),
        );
      },
    );
  }
}

class _ChatTile extends StatelessWidget {
  final String title;
  final String subtitle;
  final Widget leading;
  final int unread;
  final Color color;
  final VoidCallback onTap;

  const _ChatTile({
    required this.title,
    required this.subtitle,
    required this.leading,
    required this.onTap,
    this.unread = 0,
    this.color = AppColors.white,
  });

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: HardBox(
        color: color,
        padding: const EdgeInsets.all(12),
        child: Row(
          children: [
            leading,
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w800,
                      color: AppColors.ink,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: AppColors.ink.withValues(alpha: 0.65),
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ],
              ),
            ),
            if (unread > 0)
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                decoration: BoxDecoration(
                  color: AppColors.coral,
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: AppColors.ink, width: 2),
                ),
                child: Text(
                  '$unread',
                  style: const TextStyle(
                    fontWeight: FontWeight.w900,
                    color: AppColors.ink,
                    fontSize: 13,
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _Avatar extends StatelessWidget {
  final String name;
  final bool? online; // null: grup, nokta gösterme

  const _Avatar({required this.name, required this.online});

  static const _palette = [
    AppColors.mint,
    AppColors.sun,
    AppColors.coral,
    Color(0xFFB9A8FF),
  ];

  @override
  Widget build(BuildContext context) {
    final color = _palette[name.hashCode.abs() % _palette.length];
    return Stack(
      clipBehavior: Clip.none,
      children: [
        Container(
          width: 48,
          height: 48,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: color,
            shape: BoxShape.circle,
            border: Border.all(color: AppColors.ink, width: 2.5),
          ),
          child: Text(
            name[0].toUpperCase(),
            style: const TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w900,
              color: AppColors.ink,
            ),
          ),
        ),
        if (online != null)
          Positioned(
            right: -2,
            bottom: -2,
            child: Container(
              width: 16,
              height: 16,
              decoration: BoxDecoration(
                color: online! ? const Color(0xFF2ECC71) : Colors.grey,
                shape: BoxShape.circle,
                border: Border.all(color: AppColors.ink, width: 2),
              ),
            ),
          ),
      ],
    );
  }
}