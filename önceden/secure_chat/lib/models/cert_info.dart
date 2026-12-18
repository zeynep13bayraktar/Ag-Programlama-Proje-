enum CertStatus { valid, expired, untrusted }

class CertInfo {
  final String commonName; // sertifika sahibi
  final String issuer; // sertifikayı imzalayan otorite (CA)
  final String serial;
  final DateTime validFrom;
  final DateTime validTo;
  final String algorithm;
  final String fingerprint; // SHA-256, 64 karakter hex
  final CertStatus status;

  const CertInfo({
    required this.commonName,
    required this.issuer,
    required this.serial,
    required this.validFrom,
    required this.validTo,
    required this.algorithm,
    required this.fingerprint,
    required this.status,
  });
}