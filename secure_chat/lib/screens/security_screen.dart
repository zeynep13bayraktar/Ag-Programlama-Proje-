import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import '../models/cert_info.dart';
import '../models/message.dart';
import '../models/user.dart';
import '../services/mock_certs.dart';
import '../services/mock_service.dart';
import '../widgets/hard_widgets.dart';

class SecurityScreen extends StatelessWidget {
  final String title;
  final MessageType type;
  final String targetId;

  const SecurityScreen({
    super.key,
    required this.title,
    required this.type,
    required this.targetId,
  });

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 24, 0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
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
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Güvenlik',
                          style: TextStyle(
                            fontSize: 28,
                            fontWeight: FontWeight.w900,
                            letterSpacing: -1,
                            color: AppColors.ink,
                          ),
                        ),
                        Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontWeight: FontWeight.w600,
                            color: AppColors.ink.withValues(alpha: 0.6),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              Expanded(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.only(bottom: 24, right: 4),
                  child: type == MessageType.private
                      ? _PrivateBody(userId: targetId)
                      : _MembersBody(type: type, targetId: targetId),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

// ---------- Ortak yardımcılar ----------

Color _statusColor(CertStatus s) {
  switch (s) {
    case CertStatus.valid:
      return AppColors.mint;
    case CertStatus.expired:
      return AppColors.coral;
    case CertStatus.untrusted:
      return AppColors.sun;
  }
}

IconData _statusIcon(CertStatus s) {
  switch (s) {
    case CertStatus.valid:
      return Icons.verified;
    case CertStatus.expired:
      return Icons.warning_amber_rounded;
    case CertStatus.untrusted:
      return Icons.help_outline;
  }
}

String _statusTitle(CertStatus s) {
  switch (s) {
    case CertStatus.valid:
      return 'Sertifika doğrulandı';
    case CertStatus.expired:
      return 'Sertifikanın süresi dolmuş';
    case CertStatus.untrusted:
      return 'Sertifikaya güvenilmiyor';
  }
}

String _statusText(CertStatus s) {
  switch (s) {
    case CertStatus.valid:
      return 'Mesajların bu kişinin geçerli sertifikasına bağlı anahtarla şifreleniyor.';
    case CertStatus.expired:
      return 'Mesaj göndermeden önce karşı tarafın sertifikasını yenilemesini iste.';
    case CertStatus.untrusted:
      return 'Sertifikayı imzalayan otorite tanınmıyor. Bu kişiye hassas bilgi gönderme.';
  }
}

String _shortStatus(CertStatus s) {
  switch (s) {
    case CertStatus.valid:
      return 'Doğrulandı';
    case CertStatus.expired:
      return 'Süresi doldu';
    case CertStatus.untrusted:
      return 'Güvenilmiyor';
  }
}

// ---------- Özel sohbet ----------

class _PrivateBody extends StatelessWidget {
  final String userId;
  const _PrivateBody({required this.userId});

  String _fingerprintLines(String hex) {
    final pairs = <String>[];
    for (var i = 0; i + 1 < hex.length; i += 2) {
      pairs.add(hex.substring(i, i + 2));
    }
    final lines = <String>[];
    for (var i = 0; i < pairs.length; i += 8) {
      final end = i + 8 > pairs.length ? pairs.length : i + 8;
      lines.add(pairs.sublist(i, end).join(' '));
    }
    return lines.join('\n');
  }

  @override
  Widget build(BuildContext context) {
    final cert = MockCerts.of(userId);

    if (cert == null) {
      return const HardBox(
        color: AppColors.sun,
        padding: EdgeInsets.all(16),
        child: Text(
          'Bu kişi için sertifika bulunamadı. Mesaj şifrelenemez.',
          style: TextStyle(fontWeight: FontWeight.w800, color: AppColors.ink),
        ),
      );
    }

    final df = DateFormat('dd.MM.yyyy');

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Durum kartı
        HardBox(
          color: _statusColor(cert.status),
          padding: const EdgeInsets.all(16),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(_statusIcon(cert.status), size: 34, color: AppColors.ink),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _statusTitle(cert.status),
                      style: const TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w900,
                        color: AppColors.ink,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      _statusText(cert.status),
                      style: const TextStyle(
                        fontWeight: FontWeight.w600,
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

        // Sertifika bilgileri
        const Text(
          'Sertifika bilgileri',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w800,
            color: AppColors.ink,
          ),
        ),
        const SizedBox(height: 10),
        HardBox(
          padding: const EdgeInsets.all(14),
          child: Column(
            children: [
              _InfoRow('Sahibi', cert.commonName),
              _InfoRow('İmzalayan', cert.issuer),
              _InfoRow('Seri no', cert.serial),
              _InfoRow('Başlangıç', df.format(cert.validFrom)),
              _InfoRow('Bitiş', df.format(cert.validTo)),
              _InfoRow('Algoritma', cert.algorithm, last: true),
            ],
          ),
        ),
        const SizedBox(height: 20),

        // Parmak izi
        const Text(
          'Parmak izi (SHA-256)',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w800,
            color: AppColors.ink,
          ),
        ),
        const SizedBox(height: 10),
        HardBox(
          color: AppColors.white,
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                _fingerprintLines(cert.fingerprint),
                style: const TextStyle(
                  fontFamily: 'monospace',
                  fontSize: 14,
                  height: 1.6,
                  fontWeight: FontWeight.w700,
                  color: AppColors.ink,
                ),
              ),
              const SizedBox(height: 10),
              Text(
                'Bu diziyi karşındaki kişiyle başka bir kanaldan (yüz yüze veya telefonla) karşılaştır. Aynıysa araya kimse girmemiştir.',
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink.withValues(alpha: 0.65),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        HardButton(
          label: 'Parmak izini kopyala',
          icon: Icons.copy,
          color: AppColors.sun,
          onPressed: () {
            Clipboard.setData(ClipboardData(text: cert.fingerprint));
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(
                content: Text('Parmak izi kopyalandı',
                    style: TextStyle(color: AppColors.white)),
                backgroundColor: AppColors.ink,
                behavior: SnackBarBehavior.floating,
              ),
            );
          },
        ),
      ],
    );
  }
}

class _InfoRow extends StatelessWidget {
  final String label;
  final String value;
  final bool last;

  const _InfoRow(this.label, this.value, {this.last = false});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(bottom: last ? 0 : 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 92,
            child: Text(
              label,
              style: TextStyle(
                fontWeight: FontWeight.w700,
                color: AppColors.ink.withValues(alpha: 0.6),
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: const TextStyle(
                fontWeight: FontWeight.w800,
                color: AppColors.ink,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ---------- Grup ve genel sohbet ----------

class _MembersBody extends StatelessWidget {
  final MessageType type;
  final String targetId;

  const _MembersBody({required this.type, required this.targetId});

  List<User> _members() {
    if (type == MessageType.broadcast) return MockService.users;
    final ids = MockService.groups
        .firstWhere((g) => g.id == targetId)
        .memberIds
        .where((id) => id != MockService.myId);
    return ids
        .map(MockService.userById)
        .whereType<User>()
        .toList();
  }

  @override
  Widget build(BuildContext context) {
    final members = _members();
    final hasProblem = members.any((u) {
      final c = MockCerts.of(u.id);
      return c == null || c.status != CertStatus.valid;
    });

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        HardBox(
          color: hasProblem ? AppColors.sun : AppColors.mint,
          padding: const EdgeInsets.all(16),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                hasProblem ? Icons.warning_amber_rounded : Icons.verified,
                size: 34,
                color: AppColors.ink,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      hasProblem
                          ? 'Bazı sertifikalar sorunlu'
                          : 'Tüm sertifikalar doğrulandı',
                      style: const TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w900,
                        color: AppColors.ink,
                      ),
                    ),
                    const SizedBox(height: 4),
                    const Text(
                      'Mesaj her üyenin kendi sertifikasına bağlı anahtarla ayrı ayrı şifrelenir.',
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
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
        const SizedBox(height: 10),
        for (final u in members)
          Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: _MemberTile(user: u),
          ),
      ],
    );
  }
}

class _MemberTile extends StatelessWidget {
  final User user;
  const _MemberTile({required this.user});

  @override
  Widget build(BuildContext context) {
    final cert = MockCerts.of(user.id);
    final status = cert?.status;

    return HardBox(
      padding: const EdgeInsets.all(12),
      child: Row(
        children: [
          Container(
            width: 42,
            height: 42,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: AppColors.sun,
              shape: BoxShape.circle,
              border: Border.all(color: AppColors.ink, width: 2.5),
            ),
            child: Text(
              user.username[0].toUpperCase(),
              style: const TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w900,
                color: AppColors.ink,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              user.username,
              style: const TextStyle(
                fontSize: 17,
                fontWeight: FontWeight.w800,
                color: AppColors.ink,
              ),
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            decoration: BoxDecoration(
              color: status == null ? AppColors.white : _statusColor(status),
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: AppColors.ink, width: 2),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  status == null ? Icons.help_outline : _statusIcon(status),
                  size: 14,
                  color: AppColors.ink,
                ),
                const SizedBox(width: 4),
                Text(
                  status == null ? 'Sertifika yok' : _shortStatus(status),
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                    color: AppColors.ink,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}