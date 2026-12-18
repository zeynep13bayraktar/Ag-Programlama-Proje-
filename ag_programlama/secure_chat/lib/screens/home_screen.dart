import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/constants.dart';
import '../models/group.dart';
import '../models/message.dart';
import '../models/user.dart';
import '../providers/chat_provider.dart';
import '../services/mock_service.dart';
import '../widgets/hard_widgets.dart';
import 'chat_actions.dart';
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
    _tabs = TabController(length: 3, vsync: this);

    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      final chat = context.read<ChatProvider>();

      if (AppConfig.useMock) chat.startMockFeed();

      // Giriş sonrası: çevrimdışıyken gelen mesaj varsa önce onları göster.
      // Gerçek modda bunlar, girişten hemen sonra sunucunun yolladığı
      // bekleyen mesajlardır.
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

  void _actions(String title, MessageType type, String targetId) {
    showChatActions(context, title: title, type: type, targetId: targetId);
  }

  Future<void> _createGroup() async {
    final created = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => const CreateGroupScreen()),
    );
    if (created == true && mounted) {
      _tabs.animateTo(1); // Gruplar sekmesine geç
      appToast(context, 'Grup kuruldu, davetler gönderildi');
    }
  }

  void _acceptInvite(String groupId) {
    context.read<ChatProvider>().acceptInvite(groupId);
    _tabs.animateTo(1);
    appToast(context, 'Gruba katıldın');
  }

  void _rejectInvite(String groupId) {
    context.read<ChatProvider>().rejectInvite(groupId);
    appToast(context, 'Davet reddedildi');
  }

  Future<void> _logout() async {
    // Sahte akışı durdurur ve sunucu bağlantısını kapatır.
    // Soket kapanmazsa kullanıcı adı sunucuda dolu görünmeye devam eder.
    await context.read<ChatProvider>().logout();
    if (!mounted) return;
    Navigator.pushReplacement(
      context,
      MaterialPageRoute(builder: (_) => const LoginScreen()),
    );
  }

  @override
  Widget build(BuildContext context) {
    final chat = context.watch<ChatProvider>();
    final broadcastLast = chat.lastMessageFor(MessageType.broadcast, 'all');
    final archivedUnread = chat.archivedUnread;
    final invites = chat.invites;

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

              // Grup daveti (varsa ilk davet, sırayla)
              if (invites.isNotEmpty) ...[
                _InviteCard(
                  fromName: MockService.nameOf(invites.first.fromId),
                  groupName:
                      chat.groupById(invites.first.groupId)?.name ?? 'Grup',
                  extra: invites.length - 1,
                  onAccept: () => _acceptInvite(invites.first.groupId),
                  onReject: () => _rejectInvite(invites.first.groupId),
                ),
                const SizedBox(height: 20),
              ],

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
                tabs: [
                  const Tab(text: 'Kişiler'),
                  const Tab(text: 'Gruplar'),
                  Tab(
                    text: archivedUnread > 0
                        ? 'Arşiv ($archivedUnread)'
                        : 'Arşiv',
                  ),
                ],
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
                      onActions: (u) =>
                          _actions(u.username, MessageType.private, u.id),
                    ),
                    _GroupList(
                      chat: chat,
                      onOpen: (g) => _open(g.name, MessageType.group, g.id),
                      onActions: (g) =>
                          _actions(g.name, MessageType.group, g.id),
                    ),
                    _ArchiveList(
                      chat: chat,
                      onOpenUser: (u) => _open(
                        u.username,
                        MessageType.private,
                        u.id,
                        online: u.isOnline,
                      ),
                      onActionsUser: (u) =>
                          _actions(u.username, MessageType.private, u.id),
                      onOpenGroup: (g) =>
                          _open(g.name, MessageType.group, g.id),
                      onActionsGroup: (g) =>
                          _actions(g.name, MessageType.group, g.id),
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

// ---------- Davet kartı ----------

class _InviteCard extends StatelessWidget {
  final String fromName;
  final String groupName;
  final int extra; // bekleyen diğer davet sayısı
  final VoidCallback onAccept;
  final VoidCallback onReject;

  const _InviteCard({
    required this.fromName,
    required this.groupName,
    required this.extra,
    required this.onAccept,
    required this.onReject,
  });

  @override
  Widget build(BuildContext context) {
    return HardBox(
      color: AppColors.mint,
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.mail_outline, size: 20, color: AppColors.ink),
              const SizedBox(width: 8),
              const Expanded(
                child: Text(
                  'Grup daveti',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w900,
                    color: AppColors.ink,
                  ),
                ),
              ),
              if (extra > 0)
                Text(
                  '+$extra daha',
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    color: AppColors.ink,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            '$fromName seni “$groupName” grubuna davet etti.',
            style: const TextStyle(
              fontWeight: FontWeight.w700,
              color: AppColors.ink,
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: _SmallButton(
                  label: 'Reddet',
                  color: AppColors.white,
                  onTap: onReject,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: _SmallButton(
                  label: 'Kabul et',
                  color: AppColors.coral,
                  onTap: onAccept,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _SmallButton extends StatelessWidget {
  final String label;
  final Color color;
  final VoidCallback onTap;

  const _SmallButton({
    required this.label,
    required this.color,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: HardBox(
        color: color,
        radius: 12,
        shadow: 3,
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Center(
          child: Text(
            label,
            style: const TextStyle(
              fontWeight: FontWeight.w800,
              color: AppColors.ink,
            ),
          ),
        ),
      ),
    );
  }
}

// ---------- Liste satırları (kişi ve grup) ----------

Widget _userTile(
  ChatProvider chat,
  User u,
  VoidCallback onTap,
  VoidCallback onLongPress,
) {
  final blocked = chat.isBlocked(u.id);
  final last = chat.lastMessageFor(MessageType.private, u.id);
  return _ChatTile(
    title: u.username,
    subtitle: blocked
        ? 'Engelledin'
        : (last.isEmpty ? 'Henüz mesaj yok' : last),
    unread: blocked ? 0 : chat.unreadFor(MessageType.private, u.id),
    blocked: blocked,
    leading: _Avatar(name: u.username, online: u.isOnline),
    onTap: onTap,
    onLongPress: onLongPress,
  );
}

Widget _groupTile(
  ChatProvider chat,
  Group g,
  VoidCallback onTap,
  VoidCallback onLongPress,
) {
  final last = chat.lastMessageFor(MessageType.group, g.id);
  return _ChatTile(
    title: g.name,
    subtitle: last.isEmpty ? 'Henüz mesaj yok' : last,
    unread: chat.unreadFor(MessageType.group, g.id),
    tag: g.isAdmin(MockService.myId) ? 'Yönetici' : null,
    leading: _Avatar(name: g.name, online: null),
    onTap: onTap,
    onLongPress: onLongPress,
  );
}

class _UserList extends StatelessWidget {
  final ChatProvider chat;
  final void Function(User) onOpen;
  final void Function(User) onActions;
  const _UserList({
    required this.chat,
    required this.onOpen,
    required this.onActions,
  });

  @override
  Widget build(BuildContext context) {
    final users = chat.users;
    if (users.isEmpty) {
      // Gerçek modda henüz başka kullanıcı bağlı değilse de bu boş liste görünür.
      return const _EmptyHint(
          'Henüz görünen kişi yok. Başka bir kullanıcı bağlanınca burada listelenir.');
    }
    return ListView.separated(
      padding: const EdgeInsets.only(bottom: 20, right: 4),
      itemCount: users.length,
      separatorBuilder: (_, __) => const SizedBox(height: 14),
      itemBuilder: (_, i) {
        final u = users[i];
        return _userTile(chat, u, () => onOpen(u), () => onActions(u));
      },
    );
  }
}

class _GroupList extends StatelessWidget {
  final ChatProvider chat;
  final void Function(Group) onOpen;
  final void Function(Group) onActions;
  const _GroupList({
    required this.chat,
    required this.onOpen,
    required this.onActions,
  });

  @override
  Widget build(BuildContext context) {
    final groups = chat.groups;
    if (groups.isEmpty) {
      return const _EmptyHint(
          'Henüz grubun yok. Sağ üstteki düğmeyle yeni grup kur.');
    }
    return ListView.separated(
      padding: const EdgeInsets.only(bottom: 20, right: 4),
      itemCount: groups.length,
      separatorBuilder: (_, __) => const SizedBox(height: 14),
      itemBuilder: (_, i) {
        final g = groups[i];
        return _groupTile(chat, g, () => onOpen(g), () => onActions(g));
      },
    );
  }
}

class _ArchiveList extends StatelessWidget {
  final ChatProvider chat;
  final void Function(User) onOpenUser;
  final void Function(User) onActionsUser;
  final void Function(Group) onOpenGroup;
  final void Function(Group) onActionsGroup;

  const _ArchiveList({
    required this.chat,
    required this.onOpenUser,
    required this.onActionsUser,
    required this.onOpenGroup,
    required this.onActionsGroup,
  });

  @override
  Widget build(BuildContext context) {
    final items = <Widget>[
      for (final u in chat.archivedUsers)
        _userTile(chat, u, () => onOpenUser(u), () => onActionsUser(u)),
      for (final g in chat.archivedGroups)
        _groupTile(chat, g, () => onOpenGroup(g), () => onActionsGroup(g)),
    ];

    if (items.isEmpty) {
      return const _EmptyHint(
          'Arşivde sohbet yok. Bir sohbete uzun basarak arşivleyebilirsin.');
    }
    return ListView.separated(
      padding: const EdgeInsets.only(bottom: 20, right: 4),
      itemCount: items.length,
      separatorBuilder: (_, __) => const SizedBox(height: 14),
      itemBuilder: (_, i) => items[i],
    );
  }
}

class _EmptyHint extends StatelessWidget {
  final String text;
  const _EmptyHint(this.text);

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Text(
          text,
          textAlign: TextAlign.center,
          style: TextStyle(
            fontWeight: FontWeight.w700,
            color: AppColors.ink.withValues(alpha: 0.65),
          ),
        ),
      ),
    );
  }
}

class _ChatTile extends StatelessWidget {
  final String title;
  final String subtitle;
  final Widget leading;
  final int unread;
  final Color color;
  final String? tag; // başlığın yanında küçük etiket (örn. Yönetici)
  final bool blocked;
  final VoidCallback onTap;
  final VoidCallback? onLongPress;

  const _ChatTile({
    required this.title,
    required this.subtitle,
    required this.leading,
    required this.onTap,
    this.onLongPress,
    this.unread = 0,
    this.color = AppColors.white,
    this.tag,
    this.blocked = false,
  });

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      onLongPress: onLongPress,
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
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w800,
                            color: AppColors.ink,
                          ),
                        ),
                      ),
                      if (tag != null) ...[
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(
                            color: AppColors.sun,
                            borderRadius: BorderRadius.circular(10),
                            border:
                                Border.all(color: AppColors.ink, width: 1.5),
                          ),
                          child: Text(
                            tag!,
                            style: const TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                              color: AppColors.ink,
                            ),
                          ),
                        ),
                      ],
                    ],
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
              )
            else if (blocked)
              Icon(Icons.block,
                  size: 20, color: AppColors.ink.withValues(alpha: 0.5)),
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