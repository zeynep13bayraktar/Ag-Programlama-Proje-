import 'package:flutter/material.dart';
import '../services/mock_service.dart';
import '../widgets/hard_widgets.dart';
import 'package:provider/provider.dart';
import '../providers/chat_provider.dart';

class CreateGroupScreen extends StatefulWidget {
  const CreateGroupScreen({super.key});

  @override
  State<CreateGroupScreen> createState() => _CreateGroupScreenState();
}

class _CreateGroupScreenState extends State<CreateGroupScreen> {
  final _nameController = TextEditingController();
  final Set<String> _selected = {};

  @override
  void dispose() {
    _nameController.dispose();
    super.dispose();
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

  void _create() {
    final name = _nameController.text.trim();
    if (name.isEmpty) {
      _toast('Grup adı gerekli');
      return;
    }
    if (_selected.isEmpty) {
      _toast('En az bir kişi seç');
      return;
    }

    // burada grup bilgisi sunucuya gönderilecek.
        // İLERİDE: burada grup bilgisi sunucuya gönderilecek.
    context.read<ChatProvider>().createGroup(name, _selected.toList());
    Navigator.pop(context, true);
    Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) {
    final users = MockService.users;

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
                    'Yeni grup',
                    style: TextStyle(
                      fontSize: 28,
                      fontWeight: FontWeight.w900,
                      letterSpacing: -1,
                      color: AppColors.ink,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 24),

              // --- Grup adı ---
              HardBox(
                child: TextField(
                  controller: _nameController,
                  style: const TextStyle(
                    fontWeight: FontWeight.w600,
                    color: AppColors.ink,
                  ),
                  decoration: InputDecoration(
                    hintText: 'Grup adı',
                    hintStyle:
                        TextStyle(color: AppColors.ink.withValues(alpha: 0.45)),
                    prefixIcon: const Icon(Icons.groups, color: AppColors.ink),
                    border: InputBorder.none,
                    contentPadding: const EdgeInsets.symmetric(vertical: 16),
                  ),
                ),
              ),
              const SizedBox(height: 24),

              // --- Üye seçimi ---
              Text(
                'Üyeleri seç (${_selected.length})',
                style: const TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w800,
                  color: AppColors.ink,
                ),
              ),
              const SizedBox(height: 12),
              Expanded(
                child: ListView.separated(
                  padding: const EdgeInsets.only(bottom: 8),
                  itemCount: users.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 14),
                  itemBuilder: (_, i) {
                    final u = users[i];
                    final selected = _selected.contains(u.id);
                    return GestureDetector(
                      onTap: () => setState(() {
                        selected
                            ? _selected.remove(u.id)
                            : _selected.add(u.id);
                      }),
                      child: HardBox(
                        color: selected ? AppColors.mint : AppColors.white,
                        padding: const EdgeInsets.all(12),
                        child: Row(
                          children: [
                            Container(
                              width: 44,
                              height: 44,
                              alignment: Alignment.center,
                              decoration: BoxDecoration(
                                color: AppColors.sun,
                                shape: BoxShape.circle,
                                border: Border.all(
                                    color: AppColors.ink, width: 2.5),
                              ),
                              child: Text(
                                u.username[0].toUpperCase(),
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
                                    u.username,
                                    style: const TextStyle(
                                      fontSize: 17,
                                      fontWeight: FontWeight.w800,
                                      color: AppColors.ink,
                                    ),
                                  ),
                                  Text(
                                    u.isOnline ? 'Çevrimiçi' : 'Çevrimdışı',
                                    style: TextStyle(
                                      fontWeight: FontWeight.w600,
                                      color: AppColors.ink
                                          .withValues(alpha: 0.6),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            Container(
                              width: 28,
                              height: 28,
                              decoration: BoxDecoration(
                                color: selected
                                    ? AppColors.ink
                                    : Colors.transparent,
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(
                                    color: AppColors.ink, width: 2.5),
                              ),
                              child: selected
                                  ? const Icon(Icons.check,
                                      size: 18, color: AppColors.white)
                                  : null,
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),
              const SizedBox(height: 12),

              // --- Oluştur ---
              HardButton(
                label: 'Grubu oluştur',
                icon: Icons.group_add,
                onPressed: _create,
              ),
            ],
          ),
        ),
      ),
    );
  }
}