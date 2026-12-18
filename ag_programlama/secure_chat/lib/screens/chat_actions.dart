import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../models/message.dart';
import '../providers/chat_provider.dart';
import '../widgets/hard_widgets.dart';
import 'group_info_screen.dart';

void appToast(BuildContext context, String msg) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        content: Text(msg, style: const TextStyle(color: AppColors.white)),
        backgroundColor: AppColors.ink,
        behavior: SnackBarBehavior.floating,
      ),
    );
}

const _sheetShape = RoundedRectangleBorder(
  borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
  side: BorderSide(color: AppColors.ink, width: 2.5),
);

/// Bir sohbet için işlem menüsü: arşivle, engelle, grup bilgisi.
/// [popAfterArchive] true ise (sohbet ekranından açıldıysa) arşivleyince
/// sohbet ekranı da kapanır.
Future<void> showChatActions(
  BuildContext context, {
  required String title,
  required MessageType type,
  required String targetId,
  bool popAfterArchive = false,
}) {
  final chat = context.read<ChatProvider>();
  final archived = chat.isArchived(type, targetId);
  final blocked = type == MessageType.private && chat.isBlocked(targetId);

  return showModalBottomSheet<void>(
    context: context,
    backgroundColor: AppColors.bg,
    shape: _sheetShape,
    builder: (sheetCtx) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 20, 24, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontSize: 22,
                fontWeight: FontWeight.w900,
                letterSpacing: -0.5,
                color: AppColors.ink,
              ),
            ),
            const SizedBox(height: 16),
            if (type == MessageType.group) ...[
              _ActionTile(
                icon: Icons.groups,
                label: 'Grup bilgisi ve üyeler',
                color: AppColors.mint,
                onTap: () {
                  Navigator.pop(sheetCtx);
                  Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) => GroupInfoScreen(groupId: targetId),
                    ),
                  );
                },
              ),
              const SizedBox(height: 14),
            ],
            _ActionTile(
              icon: archived ? Icons.unarchive : Icons.archive,
              label: archived ? 'Arşivden çıkar' : 'Arşivle',
              color: AppColors.sun,
              onTap: () {
                Navigator.pop(sheetCtx);
                chat.setArchived(type, targetId, !archived);
                appToast(context,
                    archived ? 'Arşivden çıkarıldı' : 'Sohbet arşivlendi');
                if (popAfterArchive && !archived && context.mounted) {
                  Navigator.pop(context);
                }
              },
            ),
            if (type == MessageType.private) ...[
              const SizedBox(height: 14),
              _ActionTile(
                icon: blocked ? Icons.lock_open : Icons.block,
                label: blocked ? 'Engeli kaldır' : 'Engelle',
                color: blocked ? AppColors.white : AppColors.coral,
                onTap: () {
                  Navigator.pop(sheetCtx);
                  chat.toggleBlock(targetId);
                  appToast(
                    context,
                    blocked
                        ? 'Engel kaldırıldı'
                        : '$title engellendi. Ondan mesaj almayacaksın.',
                  );
                },
              ),
            ],
          ],
        ),
      ),
    ),
  );
}

class _ActionTile extends StatelessWidget {
  final IconData icon;
  final String label;
  final Color color;
  final VoidCallback onTap;

  const _ActionTile({
    required this.icon,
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
        padding: const EdgeInsets.all(14),
        child: Row(
          children: [
            Icon(icon, color: AppColors.ink),
            const SizedBox(width: 12),
            Text(
              label,
              style: const TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w800,
                color: AppColors.ink,
              ),
            ),
          ],
        ),
      ),
    );
  }
}