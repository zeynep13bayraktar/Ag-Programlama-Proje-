import '../models/cert_info.dart';

class MockCerts {
  static final Map<String, CertInfo> _certs = {
    'Ayse': CertInfo(
      commonName: 'ayse@securechat.local',
      issuer: 'SecureChat Kök CA',
      serial: '4A:19:C3:07:E2',
      validFrom: DateTime(2026, 9, 1),
      validTo: DateTime(2027, 9, 1),
      algorithm: 'RSA-2048 / SHA-256',
      fingerprint:
          '9F2B6C41D8A3E07514BC9A60F3D2718E5C04B9AA27D1E36F80C5B4792A1D3E6F',
      status: CertStatus.valid,
    ),
    'Mehmet': CertInfo(
      commonName: 'mehmet@securechat.local',
      issuer: 'SecureChat Kök CA',
      serial: '4A:19:C3:07:E3',
      validFrom: DateTime(2026, 9, 1),
      validTo: DateTime(2027, 9, 1),
      algorithm: 'RSA-2048 / SHA-256',
      fingerprint:
          '1C7E90B3A5D2468F0E91C7B35A4D8206F9E1B73C5D0A2846E7F19B3C60D5A82E',
      status: CertStatus.valid,
    ),
    'Zeynep': CertInfo(
      commonName: 'zeynep@securechat.local',
      issuer: 'SecureChat Kök CA',
      serial: '4A:19:C3:07:E4',
      validFrom: DateTime(2026, 9, 2),
      validTo: DateTime(2027, 9, 2),
      algorithm: 'RSA-2048 / SHA-256',
      fingerprint:
          'B40D58E2916C3A7F05D8B1E4C97A2306F5E8D1B94C3A7026E1F5B8D49C07A3E2',
      status: CertStatus.valid,
    ),
    'Can': CertInfo(
      commonName: 'can@securechat.local',
      issuer: 'SecureChat Kök CA',
      serial: '3F:02:A8:11:5B',
      validFrom: DateTime(2025, 3, 1),
      validTo: DateTime(2026, 3, 1),
      algorithm: 'RSA-2048 / SHA-256',
      fingerprint:
          '7A3E1D95C4B80F26E3A917D5C08B4F62A9E1D37C5B04F8A26E91D3C70B5A4F18',
      status: CertStatus.expired,
    ),
  };

  /// İLERİDE: sertifikalar sunucudan alınacak ve istemcide doğrulanacak.
  static CertInfo? of(String userId) => _certs[userId];
}