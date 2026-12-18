import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../models/group.dart';
import '../providers/chat_provider.dart';
import '../services/mock_service.dart';
import '../widgets/hard_widgets.dart';
import 'chat_actions.dart';

class GroupInfoScreen extends StatelessWidget {
  final String groupId;
  const GroupInfoScreen({super.key, required this.groupId});

  static String _name(String id) =>
      id == MockService.myId ? 'Sen' : MockService.nameOf(id);

  /// Sıra: sen, yöneticiler, diğer üyeler
  List<String> _sortedMembers(Group g) {
    int rank(String id) {
      if (id == MockService.myId) return 0;
      if (g.isAdmin(id)) return 1;
      return 2;
    }

    final ids = List<String>.of(g.memberIds);
    ids.sort((a, b) {
      final r = rank(a).compareTo(rank(b));
      return r != 0 ? r : _name(a).compareTo(_name(b));
    });
    return ids;
  }

  void _onMemberAction(
      BuildContext context, ChatProvider chat, String action, String userId) {
    final wasPending = chat.groupById(groupId)?.isPending(userId) ?? false;
    String? err;
    String ok;
    switch (action) {
      case 'promote':
        err = chat.makeAdmin(groupId, userId);
        ok = '${_name(userId)} artık yönetici';
        break;
      case 'demote':
        err = chat.removeAdmin(groupId, userId);
        ok = '${_name(userId)} yöneticilikten alındı';
        break;
      default:
        err = chat.removeMember(groupId, userId);
        ok = wasPending
            ? '${_name(userId)} için davet iptal edildi'
            : '${_name(userId)} gruptan çıkarıldı';
    }
    appToast(context, err ?? ok);
  }

  void _invite(BuildContext context, ChatProvider chat, Group group) {
    final candidates = MockService.users
        .where((u) =>
            !group.memberIds.contains(u.id) && !group.isPending(u.id))
        .toList();
    if (candidates.isEmpty) {
      appToast(context, 'Davet edilebilecek kişi kalmadı');
      return;
    }

    showModalBottomSheet<void>(
      context: context,
      backgroundColor: AppColors.bg,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        side: BorderSide(color: AppColors.ink, width: 2.5),
      ),
      builder: (sheetCtx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 20, 24, 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Gruba davet et',
                style: TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.w900,
                  letterSpacing: -0.5,
                  color: AppColors.ink,
                ),
              ),
              const SizedBox(height: 16),
              Flexible(
                child: ListView.separated(
                  shrinkWrap: true,
                  padding: const EdgeInsets.only(bottom: 8, right: 4),
                  itemCount: candidates.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 14),
                  itemBuilder: (_, i) {
                    final u = candidates[i];
                    return GestureDetector(
                      onTap: () {
                        Navigator.pop(sheetCtx);
                        final err = chat.inviteMember(groupId, u.id);
                        appToast(
                          context,
                          err ?? '${u.username} davet edildi',
                        );
                      },
                      child: HardBox(
                        padding: const EdgeInsets.all(12),
                        child: Row(
                          children: [
                            _Letter(u.username),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                u.username,
                                style: const TextStyle(
                                  fontSize: 17,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.ink,
                                ),
                              ),
                            ),
                            const Icon(Icons.send, color: AppColors.ink),
                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _leave(BuildContext context, ChatProvider chat) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.white,
        title: const Text('Gruptan ayrıl?',
            style: TextStyle(fontWeight: FontWeight.w900)),
        content: const Text(
            'Gruptan ayrılırsan yeni mesajları artık görmezsin.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Vazgeç'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Ayrıl',
                style: TextStyle(
                    color: AppColors.coral, fontWeight: FontWeight.w900)),
          ),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;

    final err = chat.leaveGroup(groupId);
    if (err != null) {
      appToast(context, err);
      return;
    }
    appToast(context, 'Gruptan ayrıldın');
    Navigator.of(context).popUntil((r) => r.isFirst);
  }

  @override
  Widget build(BuildContext context) {
    final chat = context.watch<ChatProvider>();
    final group = chat.groupById(groupId);
    if (group == null) {
      return const Scaffold(backgroundColor: AppColors.bg, body: SizedBox());
    }

    final iAmAdmin = group.isAdmin(MockService.myId);
    final members = _sortedMembers(group);
    final pending = List<String>.of(group.pendingIds)
      ..sort((a, b) => _name(a).compareTo(_name(b)));

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 24, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // --- Üst çubuk ---
              Row(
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
                  const Text(
                    'Grup bilgisi',
                    style: TextStyle(
                      fontSize: 28,
                      fontWeight: FontWeight.w900,
                      letterSpacing: -1,
                      color: AppColors.ink,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),

              Expanded(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.only(bottom: 16, right: 4),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // --- Grup kartı ---
                      HardBox(
                        color: AppColors.mint,
                        padding: const EdgeInsets.all(16),
                        child: Row(
                          children: [
                            Container(
                              width: 56,
                              height: 56,
                              alignment: Alignment.center,
                              decoration: BoxDecoration(
                                color: AppColors.white,
                                shape: BoxShape.circle,
                                border: Border.all(
                                    color: AppColors.ink, width: 2.5),
                              ),
                              child: Text(
                                group.name[0].toUpperCase(),
                                style: const TextStyle(
                                  fontSize: 24,
                                  fontWeight: FontWeight.w900,
                                  color: AppColors.ink,
                                ),
                              ),
                            ),
                            const SizedBox(width: 14),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    group.name,
                                    style: const TextStyle(
                                      fontSize: 22,
                                      fontWeight: FontWeight.w900,
                                      color: AppColors.ink,
                                    ),
                                  ),
                                  Text(
                                    '${group.memberIds.length} üye'
                                    '${pending.isEmpty ? '' : ' · ${pending.length} davet bekliyor'}',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.ink,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 20),

                      Text(
                        'Üyeler (${members.length})',
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                          color: AppColors.ink,
                        ),
                      ),
                      const SizedBox(height: 12),

                      for (final id in members)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 14),
                          child: _MemberRow(
                            userId: id,
                            isMe: id == MockService.myId,
                            isAdmin: group.isAdmin(id),
                            pending: false,
                            canManage: iAmAdmin && id != MockService.myId,
                            onAction: (action) =>
                                _onMemberAction(context, chat, action, id),
                          ),
                        ),

                      if (pending.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        Text(
                          'Bekleyen davetler (${pending.length})',
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w800,
                            color: AppColors.ink,
                          ),
                        ),
                        const SizedBox(height: 12),
                        for (final id in pending)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 14),
                            child: _MemberRow(
                              userId: id,
                              isMe: false,
                              isAdmin: group.isAdmin(id),
                              pending: true,
                              canManage: iAmAdmin,
                              onAction: (action) =>
                                  _onMemberAction(context, chat, action, id),
                            ),
                          ),
                      ],

                      const SizedBox(height: 4),
                      if (iAmAdmin)
                        HardButton(
                          label: 'Kişi davet et',
                          icon: Icons.person_add,
                          color: AppColors.sun,
                          onPressed: () => _invite(context, chat, group),
                        )
                      else
                        Text(
                          'Kişi davet etme, üye çıkarma ve yönetici atama işlemlerini sadece yöneticiler yapabilir.',
                          style: TextStyle(
                            fontWeight: FontWeight.w600,
                            color: AppColors.ink.withValues(alpha: 0.65),
                          ),
                        ),
                    ],
                  ),
                ),
              ),

              HardButton(
                label: 'Gruptan ayrıl',
                icon: Icons.logout,
                onPressed: () => _leave(context, chat),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Letter extends StatelessWidget {
  final String name;
  const _Letter(this.name);

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 42,
      height: 42,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: AppColors.sun,
        shape: BoxShape.circle,
        border: Border.all(color: AppColors.ink, width: 2.5),
      ),
      child: Text(
        name[0].toUpperCase(),
        style: const TextStyle(
          fontSize: 18,
          fontWeight: FontWeight.w900,
          color: AppColors.ink,
        ),
      ),
    );
  }
}

class _MemberRow extends StatelessWidget {
  final String userId;
  final bool isMe;
  final bool isAdmin;
  final bool pending;
  final bool canManage;
  final void Function(String action) onAction;

  const _MemberRow({
    required this.userId,
    required this.isMe,
    required this.isAdmin,
    required this.pending,
    required this.canManage,
    required this.onAction,
  });

  @override
  Widget build(BuildContext context) {
    final name = isMe ? 'Sen' : MockService.nameOf(userId);
    final user = MockService.userById(userId);

    String? subtitle;
    if (pending) {
      subtitle = isAdmin ? 'Lider olarak davet edildi' : 'Davet bekliyor';
    } else if (user != null) {
      subtitle = user.isOnline ? 'Çevrimiçi' : 'Çevrimdışı';
    }

    return HardBox(
      color: pending ? const Color(0xFFF6F3FF) : AppColors.white,
      padding: const EdgeInsets.fromLTRB(12, 10, 4, 10),
      child: Row(
        children: [
          _Letter(name),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  name,
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                    color: AppColors.ink,
                  ),
                ),
                if (subtitle != null)
                  Text(
                    subtitle,
                    style: TextStyle(
                      fontWeight: FontWeight.w600,
                      color: AppColors.ink.withValues(alpha: 0.6),
                    ),
                  ),
              ],
            ),
          ),
          if (pending)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
              decoration: BoxDecoration(
                color: AppColors.white,
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: AppColors.ink, width: 2),
              ),
              child: const Text(
                'Bekliyor',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w800,
                  color: AppColors.ink,
                ),
              ),
            )
          else if (isAdmin)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
              decoration: BoxDecoration(
                color: AppColors.sun,
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: AppColors.ink, width: 2),
              ),
              child: const Text(
                'Yönetici',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w800,
                  color: AppColors.ink,
                ),
              ),
            ),
          if (canManage)
            PopupMenuButton<String>(
              icon: const Icon(Icons.more_vert, color: AppColors.ink),
              color: AppColors.white,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: const BorderSide(color: AppColors.ink, width: 2),
              ),
              onSelected: onAction,
              itemBuilder: (_) => pending
                  ? const [
                      PopupMenuItem(
                        value: 'remove',
                        child: Text('Daveti iptal et'),
                      ),
                    ]
                  : [
                      PopupMenuItem(
                        value: isAdmin ? 'demote' : 'promote',
                        child:
                            Text(isAdmin ? 'Yöneticiliği al' : 'Yönetici yap'),
                      ),
                      const PopupMenuItem(
                        value: 'remove',
                        child: Text('Gruptan çıkar'),
                      ),
                    ],
            )
          else
            const SizedBox(width: 8),
        ],
      ),
    );
  }
}