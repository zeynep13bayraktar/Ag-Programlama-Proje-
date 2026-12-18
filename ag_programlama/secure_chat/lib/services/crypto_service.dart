import 'dart:convert';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:pointycastle/export.dart';

/// Şifreleme / çözme / imza hatası. [reason] kullanıcıya değil log'a yöneliktir.
class CryptoException implements Exception {
  final String reason;
  CryptoException(this.reason);
  @override
  String toString() => 'CryptoException: $reason';
}

// ============================================================================
//  Fatima'nın guvenlik/sifreleme.js sözleşmesiyle birebir aynı:
//   - AES-256-GCM, 12 bayt IV, 16 bayt authTag (ciphertext'ten ayrı)
//   - AES anahtarı: RSA-OAEP (SHA-256, MGF1-SHA256)
//   - messageHash: SHA-256 hex, girdi "ciphertext:iv:authTag" (base64 metinler)
//   - İmza: RSASSA-PKCS1-v1_5 / SHA-256, metin: [imzaVerisi]
//   - encryptedKeys anahtarları KULLANICI ADI (userId DEĞİL)
// ============================================================================
const int _ivLen = 12;
const int _tagLen = 16;
const int _tagBits = 128;
const int _rsaBits = 2048;

/// Node'daki mesajOzetiHesapla.
String mesajOzeti(String ciphertext, String iv, String authTag) =>
    CryptoService._hex(SHA256Digest().process(
        Uint8List.fromList(utf8.encode('$ciphertext:$iv:$authTag'))));

/// Node'daki imzaVerisiOlustur. Alan sırası değiştirilmemeli.
String imzaVerisi({
  required String messageHash,
  required Map<String, String> encryptedKeys,
  required String sender,
  required String targetType,
  required String? targetId,
  required String clientMessageId,
}) =>
    jsonEncode({
      'messageHash': messageHash,
      'encryptedKeys': {
        for (final k in _jsAnahtarSirasi(encryptedKeys.keys)) k: encryptedKeys[k]
      },
      'sender': sender,
      'targetType': targetType,
      'targetId': targetId,
      'clientMessageId': clientMessageId,
    });

/// JSON.stringify, "12" gibi tam sayıya benzeyen anahtarları her zaman önce ve
/// sayısal sırayla yazar (kullanıcı adı sadece rakam olabilir).
List<String> _jsAnahtarSirasi(Iterable<String> keys) {
  int? index(String k) {
    final n = int.tryParse(k);
    return n != null && n >= 0 && n < 4294967295 && '$n' == k ? n : null;
  }

  final numbers = keys.where((k) => index(k) != null).toList()
    ..sort((a, b) => index(a)!.compareTo(index(b)!));
  final others = keys.where((k) => index(k) == null).toList()..sort();
  return [...numbers, ...others];
}

/// Çözme sonucu.
class DecryptResult {
  final String text;

  /// true: imza yalnızca SUNUCUNUN verdiği eski bir gönderen anahtarıyla
  /// doğrulandı (yerelde güvenilir bir kayıt yok). Sertifika zinciri
  /// (Fatima) olmadan bu zayıf bir güvencedir; arayüz bunu belirtir.
  final bool oldKeyVerified;
  const DecryptResult(this.text, {this.oldKeyVerified = false});
}

/// Bir RSA anahtar çifti ve geçerli olduğu dönem.
class _KeyEntry {
  final RSAPrivateKey priv;
  final String pem;
  final DateTime? from; // üretildiği an (eski anahtarlarda bilinmeyebilir)
  final DateTime? until; // emekliye ayrıldığı an (güncel anahtarda null)
  const _KeyEntry(this.priv, this.pem, this.from, this.until);

  bool fits(DateTime at) =>
      (from == null || !at.isBefore(from!)) &&
      (until == null || at.isBefore(until!));
}

class CryptoService {
  CryptoService._();
  static final CryptoService instance = CryptoService._();

  final FlutterSecureStorage _store = const FlutterSecureStorage();
  final Random _rnd = Random.secure();

  // Bellekteki anahtarlar (özel anahtar yalnızca bellekte + güvenli depoda).
  RSAPrivateKey? _priv;
  String? _pubPem;
  String? _loadedFor;

  /// Güncel anahtar ve ARŞİVLENMİŞ eski anahtarlar (yeniden eskiye).
  /// Eski anahtarla şifrelenmiş geçmiş mesajları çözmek için tutulur.
  _KeyEntry? _cur;
  List<_KeyEntry> _archive = [];

  String? get myPublicKeyPem => _pubPem;
  bool get hasKeys => _priv != null;

  // Kayıt sırasında userId henüz yok; bu yüzden anahtar kullanıcı adıyla saklanır.
  String _keyName(String username) => 'rsa_private_user_$username';

  /// Bu cihazda [username] için anahtar varsa belleğe yükler.
  Future<bool> loadKeys(String username) async {
    if (_loadedFor == username && _priv != null) return true;
    forgetInMemory();
    final raw = await _store.read(key: _keyName(username));
    if (raw == null) return false;
    try {
      _use(Map<String, dynamic>.from(jsonDecode(raw) as Map), username);
      _archive = await _readArchive(username);
      return true;
    } catch (_) {
      forgetInMemory();
      return false;
    }
  }

  // ---------- Eski anahtar arşivi ----------
  //
  // Anahtar yenilenince eski özel anahtar SİLİNMEZ, arşive taşınır. Çünkü
  // geçmişteki mesajlar eski açık anahtarla sarmalanmıştır. Arşiv, güncel
  // anahtarla aynı güvenli depoda, kullanıcı adına bağlı tutulur.

  String _archiveName(String username) => 'rsa_archive_user_$username';

  Future<List<Map<String, dynamic>>> _readRawArchive(String username) async {
    final raw = await _store.read(key: _archiveName(username));
    if (raw == null) return [];
    try {
      return [
        for (final e in jsonDecode(raw) as List)
          Map<String, dynamic>.from(e as Map)
      ];
    } catch (_) {
      return [];
    }
  }

  Future<List<_KeyEntry>> _readArchive(String username) async {
    final out = <_KeyEntry>[];
    for (final parts in await _readRawArchive(username)) {
      try {
        out.add(_entryFrom(parts));
      } catch (_) {
        // Bozuk kayıt diğerlerini engellemesin.
      }
    }
    // En yeni emekli olan başta.
    out.sort((a, b) => (b.until ?? DateTime(0)).compareTo(a.until ?? DateTime(0)));
    return out;
  }

  /// [parts] anahtarını arşive ekler (aynı modül zaten varsa eklemez).
  Future<void> _archiveKey(String username, Map<String, dynamic> parts) async {
    final list = await _readRawArchive(username);
    if (list.any((e) => e['n'] == parts['n'])) return;
    list.add({
      ...parts,
      'retiredAt':
          parts['retiredAt'] ?? DateTime.now().toUtc().toIso8601String(),
    });
    await _store.write(key: _archiveName(username), value: jsonEncode(list));
  }

  /// Mesajın tarihine uyan anahtarlar önce, sonra kalanlar (hepsi denenir).
  List<_KeyEntry> _candidates(DateTime? at) {
    final all = <_KeyEntry>[
      if (_cur != null)
        _cur!
      else if (_priv != null)
        _KeyEntry(_priv!, _pubPem ?? '', null, null),
      ..._archive,
    ];
    if (at == null) return all;
    return [
      ...all.where((e) => e.fits(at)),
      ...all.where((e) => !e.fits(at)),
    ];
  }

  /// Bu cihazdaki tüm (güncel + eski) açık anahtarlar.
  List<String> get ownPublicPems =>
      [for (final e in _candidates(null)) if (e.pem.isNotEmpty) e.pem];

  /// Arşivdeki eski anahtar sayısı (arayüzde bilgi için).
  int get archivedKeyCount => _archive.length;

  /// Yalnızca KAYIT sırasında: anahtar yoksa üretir. true: yeni üretildi.
  Future<bool> createKeysIfMissing(String username) async {
    if (await loadKeys(username)) return false;
    // Anahtar üretimi pahalıdır: arayüzü dondurmamak için ayrı isolate.
    final parts = await compute(_generateKeyParts, _rsaBits);
    await _store.write(key: _keyName(username), value: jsonEncode(parts));
    _use(parts, username);
    return true;
  }

  // ---------- İmza kanıtı ve anahtar yenileme ----------

  String _pendingName(String username) => 'rsa_pending_user_$username';

  /// Sunucunun anahtar kanıtı metnini yüklü özel anahtarla imzalar.
  String signText(String text) {
    final priv = _priv;
    if (priv == null) throw CryptoException('Özel anahtar yüklü değil');
    return base64Encode(_sign(priv, Uint8List.fromList(utf8.encode(text))));
  }

  /// Yeni anahtar çifti üretip "beklemede" saklar; asıl anahtar DEĞİŞMEZ.
  Future<void> createPendingKeys(String username) async {
    final parts = await compute(_generateKeyParts, _rsaBits);
    await _store.write(key: _pendingName(username), value: jsonEncode(parts));
  }

  /// Bekleyen anahtarın açık kısmı ve imzalayıcısı (yoksa null).
  Future<({String pem, String Function(String) sign})?> pendingKeys(
      String username) async {
    final raw = await _store.read(key: _pendingName(username));
    if (raw == null) return null;
    final parts = Map<String, dynamic>.from(jsonDecode(raw) as Map);
    BigInt part(String k) => BigInt.parse(parts[k] as String, radix: 16);
    final n = part('n');
    final priv = RSAPrivateKey(n, part('d'), part('p'), part('q'));
    return (
      pem: publicKeyToPem(RSAPublicKey(n, part('e'))),
      sign: (String text) =>
          base64Encode(_sign(priv, Uint8List.fromList(utf8.encode(text)))),
    );
  }

  /// Sunucu yeni anahtarı onayladıktan SONRA çağrılır.
  Future<void> commitPendingKeys(String username) async {
    final raw = await _store.read(key: _pendingName(username));
    if (raw == null) return;
    // ÖNCE eski anahtarı arşivle, SONRA üzerine yaz: yarıda kesilirse eski
    // anahtar hiçbir durumda kaybolmaz.
    final old = await _store.read(key: _keyName(username));
    if (old != null) {
      await _archiveKey(
          username, Map<String, dynamic>.from(jsonDecode(old) as Map));
    }
    await _store.write(key: _keyName(username), value: raw);
    await _store.delete(key: _pendingName(username));
    _use(Map<String, dynamic>.from(jsonDecode(raw) as Map), username);
    _archive = await _readArchive(username);
  }

  Future<void> discardPendingKeys(String username) =>
      _store.delete(key: _pendingName(username));

  /// Sunucu istediği metni imzalatamasın diye kanıt metni denetlenir.
  static bool isKeyProof(String proof,
      {required String challengeId,
      required String userId,
      required String publicKeyPem}) {
    final lines = proof.split('\n');
    return lines.length == 5 &&
        lines[0] == 'BSM451-PUBLIC-KEY-UPDATE-v1' &&
        lines[1] == challengeId &&
        lines[2] == userId &&
        lines[3] ==
            _hex(SHA256Digest()
                .process(Uint8List.fromList(utf8.encode(publicKeyPem))));
  }

  Future<void> deleteKeys(String username) async {
    await _store.delete(key: _keyName(username));
    await _store.delete(key: _archiveName(username));
    forgetInMemory();
  }

  _KeyEntry _entryFrom(Map<String, dynamic> parts) {
    BigInt part(String k) => BigInt.parse(parts[k] as String, radix: 16);
    DateTime? time(String k) =>
        parts[k] is String ? DateTime.tryParse(parts[k] as String) : null;
    final n = part('n');
    return _KeyEntry(
      RSAPrivateKey(n, part('d'), part('p'), part('q')),
      publicKeyToPem(RSAPublicKey(n, part('e'))),
      time('createdAt'),
      time('retiredAt'),
    );
  }

  void _use(Map<String, dynamic> parts, String username) {
    final e = _entryFrom(parts);
    _cur = e;
    _priv = e.priv;
    _pubPem = e.pem;
    _loadedFor = username;
  }

  @visibleForTesting
  void usePrivateKeyForTest(RSAPrivateKey key) {
    _priv = key;
    _loadedFor = null;
  }

  /// Çıkışta bellekteki anahtarları temizler. Güvenli depodaki özel anahtar
  /// kalır ki aynı kullanıcı tekrar girince eski mesajları çözebilsin.
  void forgetInMemory() {
    _priv = null;
    _pubPem = null;
    _loadedFor = null;
    _cur = null;
    _archive = [];
  }

  // --------------------------------------------------------------------------
  //  ŞİFRELEME
  // --------------------------------------------------------------------------

  /// [recipientPems]: kullanıcı adı -> açık anahtar PEM. Gönderen de eklenmeli.
  /// Dönen alanlar doğrudan sunucu paketine yazılır.
  Map<String, dynamic> encrypt({
    required String plaintext,
    required String sender,
    required String targetType,
    required String? targetId,
    required String clientMessageId,
    required Map<String, String> recipientPems,
  }) {
    final priv = _priv;
    if (priv == null) throw CryptoException('Özel anahtar yüklü değil');
    if (recipientPems.isEmpty) throw CryptoException('Alıcı yok');

    final aesKey = _randomBytes(32);
    final iv = _randomBytes(_ivLen);
    // Çıktı = şifreli metin || 16 bayt tag
    final sealed =
        _aesGcm(true, aesKey, iv, Uint8List.fromList(utf8.encode(plaintext)));
    final ciphertext = base64Encode(sealed.sublist(0, sealed.length - _tagLen));
    final authTag = base64Encode(sealed.sublist(sealed.length - _tagLen));
    final ivB64 = base64Encode(iv);

    final encryptedKeys = <String, String>{
      for (final e in recipientPems.entries)
        e.key: base64Encode(_oaep(true, publicKeyFromPem(e.value), aesKey)),
    };
    final hash = mesajOzeti(ciphertext, ivB64, authTag);
    final signed = imzaVerisi(
      messageHash: hash,
      encryptedKeys: encryptedKeys,
      sender: sender,
      targetType: targetType,
      targetId: targetId,
      clientMessageId: clientMessageId,
    );

    return {
      'ciphertext': ciphertext,
      'iv': ivB64,
      'authTag': authTag,
      'encryptedKeys': encryptedKeys,
      'messageHash': hash,
      'signature':
          base64Encode(_sign(priv, Uint8List.fromList(utf8.encode(signed)))),
    };
  }

  // --------------------------------------------------------------------------
  //  ÇÖZME (önce doğrula, sonra çöz)
  // --------------------------------------------------------------------------

  /// Sırayla: biçim -> hash -> imza -> anahtar çözme -> AES-GCM.
  /// Herhangi biri başarısızsa [CryptoException] fırlatır.
  String decrypt({
    required Map<String, dynamic> packet,
    required String sender,
    required String targetType,
    required String? targetId,
    required String clientMessageId,
    required String myUsername,
    required String senderPublicPem,
    List<String> extraSenderPems = const [],
    DateTime? createdAt,
  }) =>
      decryptDetailed(
        packet: packet,
        sender: sender,
        targetType: targetType,
        targetId: targetId,
        clientMessageId: clientMessageId,
        myUsername: myUsername,
        senderPublicPem: senderPublicPem,
        extraSenderPems: extraSenderPems,
        createdAt: createdAt,
      ).text;

  /// [decrypt] ile aynı; ek olarak doğrulamanın hangi güvenle yapıldığını söyler.
  ///
  ///  - [senderPublicPem]: sunucu dizinindeki GÜNCEL gönderen anahtarı.
  ///  - [extraSenderPems]: sunucunun geçmiş mesajla birlikte verdiği, gönderenin
  ///    imza anındaki (eski) anahtarı. Yalnızca bununla doğrulanırsa sonuç
  ///    `oldKeyVerified: true` olur.
  ///  - Gönderen BEN isem, bu cihazdaki tüm eski anahtarlarım da güvenilirdir.
  ///  - Özel anahtar olarak güncel + arşivdeki tüm anahtarlar denenir;
  ///    [createdAt]'e uyan dönemin anahtarı önce denenir.
  DecryptResult decryptDetailed({
    required Map<String, dynamic> packet,
    required String sender,
    required String targetType,
    required String? targetId,
    required String clientMessageId,
    required String myUsername,
    required String senderPublicPem,
    List<String> extraSenderPems = const [],
    DateTime? createdAt,
  }) {
    final keysToTry = _candidates(createdAt);
    if (keysToTry.isEmpty) throw CryptoException('Özel anahtar yüklü değil');

    final ciphertext = packet['ciphertext'], iv = packet['iv'];
    final authTag = packet['authTag'], hash = packet['messageHash'];
    final signature = packet['signature'], rawKeys = packet['encryptedKeys'];
    if (ciphertext is! String ||
        iv is! String ||
        authTag is! String ||
        hash is! String ||
        signature is! String ||
        rawKeys is! Map ||
        rawKeys.values.any((v) => v is! String)) {
      throw CryptoException('Paket alanları eksik veya hatalı');
    }
    final keys = Map<String, String>.from(rawKeys);

    if (mesajOzeti(ciphertext, iv, authTag) != hash) {
      throw CryptoException('Hash uyuşmuyor');
    }
    final signed = Uint8List.fromList(utf8.encode(imzaVerisi(
      messageHash: hash,
      encryptedKeys: keys,
      sender: sender,
      targetType: targetType,
      targetId: targetId,
      clientMessageId: clientMessageId,
    )));

    // İmza: güvenilir anahtarlar önce, sunucunun verdiği eski anahtar sonra.
    String strip(String s) => s.replaceAll(RegExp(r'\s'), '');
    final trusted = <String>[
      senderPublicPem,
      if (sender == myUsername) ...ownPublicPems,
    ];
    final trustedSet = trusted.map(strip).toSet();
    final untrusted = [
      for (final p in extraSenderPems)
        if (!trustedSet.contains(strip(p))) p,
    ];
    final sigBytes = _tryB64(signature);
    if (sigBytes == null) throw CryptoException('İmza biçimi hatalı');
    var verified = false;
    var viaUntrusted = false;
    for (final pem in [...trusted, ...untrusted]) {
      try {
        if (_verify(publicKeyFromPem(pem), signed, sigBytes)) {
          verified = true;
          viaUntrusted = !trustedSet.contains(strip(pem));
          break;
        }
      } catch (_) {
        // Okunamayan anahtar diğerlerini engellemesin.
      }
    }
    if (!verified) throw CryptoException('İmza geçersiz');

    final wrapped = keys[myUsername];
    if (wrapped == null) {
      throw CryptoException('Bu mesaj benim için şifrelenmemiş');
    }
    final wrappedBytes = _tryB64(wrapped);
    final ivBytes = _tryB64(iv), tag = _tryB64(authTag), ct = _tryB64(ciphertext);
    if (wrappedBytes == null || ivBytes == null || tag == null || ct == null) {
      throw CryptoException('Base64 alanı hatalı');
    }
    if (ivBytes.length != _ivLen || tag.length != _tagLen) {
      throw CryptoException('IV / tag boyu hatalı');
    }
    final joined = Uint8List.fromList([...ct, ...tag]);

    // Hangi özel anahtar? Önce dönemine uyanlar; tag doğrulaması kesinleştirir.
    var reason = 'AES anahtarı çözülemedi';
    for (final k in keysToTry) {
      final Uint8List aesKey;
      try {
        aesKey = _oaep(false, k.priv, wrappedBytes);
      } catch (_) {
        continue;
      }
      if (aesKey.length != 32) {
        reason = 'AES anahtar boyu hatalı';
        continue;
      }
      try {
        final text = utf8.decode(_aesGcm(false, aesKey, ivBytes, joined));
        return DecryptResult(text, oldKeyVerified: viaUntrusted);
      } catch (_) {
        reason = 'AES-GCM çözme / tag doğrulama başarısız';
      }
    }
    throw CryptoException(reason);
  }

  Uint8List? _tryB64(String s) {
    try {
      return base64Decode(s);
    } catch (_) {
      return null;
    }
  }

  // --------------------------------------------------------------------------
  //  ANAHTAR YEDEĞİ (başka cihaza taşıma)
  // --------------------------------------------------------------------------
  //
  // Geçmiş mesajları başka bir cihazda okuyabilmek için güncel + eski TÜM özel
  // anahtarlar, kullanıcının seçtiği parolayla (PBKDF2-SHA256 + AES-256-GCM)
  // şifrelenmiş tek bir metin olarak dışa aktarılır. Parola kaybolursa yedek
  // açılamaz; sunucu hiçbir aşamada yedeği veya parolayı görmez.

  static const int _kdfIter = 150000;

  Future<String> exportBackup(String username, String password) async {
    if (_priv == null || _loadedFor != username) {
      throw CryptoException('Önce hesabın anahtarı yüklenmeli');
    }
    if (password.length < 8) {
      throw CryptoException('Yedek parolası en az 8 karakter olmalı');
    }
    final curRaw = await _store.read(key: _keyName(username));
    if (curRaw == null) throw CryptoException('Güncel anahtar bulunamadı');
    final plain = jsonEncode({
      'v': 1,
      'username': username,
      'keys': [
        {...Map<String, dynamic>.from(jsonDecode(curRaw) as Map), 'current': true},
        ...await _readRawArchive(username),
      ],
    });
    final salt = _randomBytes(16);
    final iv = _randomBytes(_ivLen);
    final key = await compute(_pbkdf2, <Object>[password, base64Encode(salt), _kdfIter]);
    final sealed =
        _aesGcm(true, key, iv, Uint8List.fromList(utf8.encode(plain)));
    return jsonEncode({
      'format': 'secure_chat_key_backup',
      'v': 1,
      'kdf': 'PBKDF2-HMAC-SHA256',
      'iter': _kdfIter,
      'salt': base64Encode(salt),
      'iv': base64Encode(iv),
      'ct': base64Encode(sealed),
    });
  }

  /// Yedeği içe aktarır; eklenen anahtar sayısını döndürür.
  /// Cihazda güncel anahtar yoksa yedekteki güncel anahtar güncel olur;
  /// varsa yedekteki anahtarlar ARŞİVE eklenir (güncel anahtar değişmez).
  Future<int> importBackup(
      String username, String password, String text) async {
    final Map<String, dynamic> outer;
    try {
      outer = Map<String, dynamic>.from(jsonDecode(text.trim()) as Map);
    } catch (_) {
      throw CryptoException('Yedek metni okunamadı');
    }
    final salt = outer['salt'], iv = outer['iv'], ct = outer['ct'];
    final iter = outer['iter'];
    if (outer['format'] != 'secure_chat_key_backup' ||
        salt is! String ||
        iv is! String ||
        ct is! String ||
        iter is! int ||
        iter < 10000 ||
        iter > 2000000) {
      throw CryptoException('Bu bir anahtar yedeği değil');
    }
    final key = await compute(_pbkdf2, <Object>[password, salt, iter]);
    final Map<String, dynamic> inner;
    try {
      final plain = _aesGcm(false, key, base64Decode(iv), base64Decode(ct));
      inner = Map<String, dynamic>.from(jsonDecode(utf8.decode(plain)) as Map);
    } catch (_) {
      throw CryptoException('Parola yanlış veya yedek bozuk');
    }
    if (inner['username'] != username) {
      throw CryptoException('Bu yedek başka bir hesaba ait');
    }
    final list = <Map<String, dynamic>>[
      for (final e in inner['keys'] as List) Map<String, dynamic>.from(e as Map)
    ];
    // Her anahtarın alanları doğrulanır (bozuk yedek depoyu bozmasın).
    for (final k in list) {
      _entryFrom(k);
    }

    var added = 0;
    final hasCurrent = await _store.read(key: _keyName(username)) != null;
    final curRaw = await _store.read(key: _keyName(username));
    final curN = curRaw == null
        ? null
        : (jsonDecode(curRaw) as Map)['n'];
    Map<String, dynamic>? backupCurrent;
    for (final k in list) {
      if (k['current'] == true) backupCurrent = k;
    }
    for (final k in list) {
      final parts = {...k}..remove('current');
      if (!hasCurrent && identical(k, backupCurrent)) {
        await _store.write(key: _keyName(username), value: jsonEncode(parts));
        added++;
        continue;
      }
      if (parts['n'] == curN) continue; // zaten güncel anahtar
      final before = (await _readRawArchive(username)).length;
      await _archiveKey(username, parts);
      if ((await _readRawArchive(username)).length > before) added++;
    }
    // Bellekteki durumu depodan yeniden kur.
    forgetInMemory();
    await loadKeys(username);
    return added;
  }

  // --------------------------------------------------------------------------
  //  İlkel işlemler
  // --------------------------------------------------------------------------

  Uint8List _randomBytes(int n) =>
      Uint8List.fromList(List<int>.generate(n, (_) => _rnd.nextInt(256)));

  Uint8List _aesGcm(bool encrypt, Uint8List key, Uint8List iv, Uint8List data) {
    final c = GCMBlockCipher(AESEngine())
      ..init(encrypt, AEADParameters(KeyParameter(key), _tagBits, iv, Uint8List(0)));
    return c.process(data);
  }

  Uint8List _oaep(bool encrypt, dynamic key, Uint8List data) {
    final c = OAEPEncoding.withSHA256(RSAEngine());
    if (encrypt) {
      c.init(true, PublicKeyParameter<RSAPublicKey>(key as RSAPublicKey));
    } else {
      c.init(false, PrivateKeyParameter<RSAPrivateKey>(key as RSAPrivateKey));
    }
    return c.process(data);
  }

  Uint8List _sign(RSAPrivateKey key, Uint8List data) {
    // 0609608648016503040201 = SHA-256 DigestInfo OID (PKCS#1 v1.5)
    final s = RSASigner(SHA256Digest(), '0609608648016503040201')
      ..init(true, PrivateKeyParameter<RSAPrivateKey>(key));
    return s.generateSignature(data).bytes;
  }

  bool _verify(RSAPublicKey key, Uint8List data, Uint8List sig) {
    try {
      final s = RSASigner(SHA256Digest(), '0609608648016503040201')
        ..init(false, PublicKeyParameter<RSAPublicKey>(key));
      return s.verifySignature(data, RSASignature(sig));
    } catch (_) {
      return false;
    }
  }

  static String _hex(Uint8List b) =>
      b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();

  // --------------------------------------------------------------------------
  //  SPKI / PEM (Node'un "BEGIN PUBLIC KEY" biçimiyle uyumlu, elle DER)
  // --------------------------------------------------------------------------

  static String publicKeyToPem(RSAPublicKey k) {
    final der = _spkiDer(k.modulus!, k.publicExponent!);
    final b64 = base64Encode(der);
    final lines = <String>[];
    for (var i = 0; i < b64.length; i += 64) {
      lines.add(b64.substring(i, min(i + 64, b64.length)));
    }
    return '-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----';
  }

  static RSAPublicKey publicKeyFromPem(String pem) {
    final body = pem
        .replaceAll('-----BEGIN PUBLIC KEY-----', '')
        .replaceAll('-----END PUBLIC KEY-----', '')
        .replaceAll(RegExp(r'\s'), '');
    final der = base64Decode(body);
    // SEQUENCE { SEQUENCE { OID, NULL }, BIT STRING { SEQUENCE { n, e } } }
    final top = _readTlv(der, 0);
    if (top.tag != 0x30) throw CryptoException('SPKI değil');
    final algo = _readTlv(der, top.start);
    if (algo.tag != 0x30) throw CryptoException('SPKI algoritma hatalı');
    final bits = _readTlv(der, algo.end);
    if (bits.tag != 0x03) throw CryptoException('SPKI bit string yok');
    // ilk bayt "kullanılmayan bit sayısı"
    final inner = _readTlv(der, bits.start + 1);
    if (inner.tag != 0x30) throw CryptoException('RSA dizisi yok');
    final nTlv = _readTlv(der, inner.start);
    final eTlv = _readTlv(der, nTlv.end);
    if (nTlv.tag != 0x02 || eTlv.tag != 0x02) {
      throw CryptoException('RSA tamsayıları yok');
    }
    return RSAPublicKey(
      _bigFrom(der.sublist(nTlv.start, nTlv.end)),
      _bigFrom(der.sublist(eTlv.start, eTlv.end)),
    );
  }

  static Uint8List _spkiDer(BigInt n, BigInt e) {
    final rsaSeq = _tlv(0x30, [..._intDer(n), ..._intDer(e)]);
    final bitString = _tlv(0x03, [0x00, ...rsaSeq]);
    // rsaEncryption OID 1.2.840.113549.1.1.1 + NULL
    const algo = <int>[
      0x30, 0x0D, 0x06, 0x09, 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01,
      0x01, 0x05, 0x00,
    ];
    return Uint8List.fromList(_tlv(0x30, [...algo, ...bitString]));
  }

  static List<int> _intDer(BigInt v) {
    var bytes = _bigToBytes(v);
    if (bytes.isEmpty) bytes = [0];
    if (bytes.first & 0x80 != 0) bytes = [0, ...bytes];
    return _tlv(0x02, bytes);
  }

  static List<int> _tlv(int tag, List<int> value) {
    final len = value.length;
    final List<int> lenBytes;
    if (len < 128) {
      lenBytes = [len];
    } else {
      final b = <int>[];
      var x = len;
      while (x > 0) {
        b.insert(0, x & 0xFF);
        x >>= 8;
      }
      lenBytes = [0x80 | b.length, ...b];
    }
    return [tag, ...lenBytes, ...value];
  }

  static _Tlv _readTlv(Uint8List d, int off) {
    if (off + 2 > d.length) throw CryptoException('DER kısa');
    final tag = d[off];
    var len = d[off + 1];
    var pos = off + 2;
    if (len & 0x80 != 0) {
      final n = len & 0x7F;
      if (n == 0 || n > 4 || pos + n > d.length) {
        throw CryptoException('DER uzunluk hatalı');
      }
      len = 0;
      for (var i = 0; i < n; i++) {
        len = (len << 8) | d[pos + i];
      }
      pos += n;
    }
    if (pos + len > d.length) throw CryptoException('DER taşması');
    return _Tlv(tag, pos, pos + len);
  }

  static List<int> _bigToBytes(BigInt v) {
    if (v == BigInt.zero) return [0];
    final out = <int>[];
    var x = v;
    final mask = BigInt.from(0xFF);
    while (x > BigInt.zero) {
      out.insert(0, (x & mask).toInt());
      x >>= 8;
    }
    return out;
  }

  static BigInt _bigFrom(List<int> bytes) {
    var r = BigInt.zero;
    for (final b in bytes) {
      r = (r << 8) | BigInt.from(b);
    }
    return r;
  }
}

class _Tlv {
  final int tag;
  final int start; // değerin başlangıcı
  final int end; // değerin sonu (hariç)
  const _Tlv(this.tag, this.start, this.end);
}

/// compute() ile ayrı isolate'ta çalışır (top-level olmak zorunda).
/// Sonuç yalnızca String içerir, isolate sınırından güvenle geçer.
Map<String, dynamic> _generateKeyParts(int bits) {
  final seedSource = Random.secure();
  final seed = Uint8List.fromList(
      List<int>.generate(32, (_) => seedSource.nextInt(256)));
  final fortuna = FortunaRandom()..seed(KeyParameter(seed));
  final gen = RSAKeyGenerator()
    ..init(ParametersWithRandom(
      RSAKeyGeneratorParameters(BigInt.from(65537), bits, 64),
      fortuna,
    ));
  final pair = gen.generateKeyPair();
  final pub = pair.publicKey as RSAPublicKey;
  final priv = pair.privateKey as RSAPrivateKey;
  String h(BigInt? b) => b!.toRadixString(16);
  return {
    'n': h(pub.modulus),
    'e': h(pub.publicExponent),
    'd': h(priv.privateExponent),
    'p': h(priv.p),
    'q': h(priv.q),
    'createdAt': DateTime.now().toUtc().toIso8601String(),
  };
}

/// compute() ile çalışır: [parola, salt(base64), tekrar sayısı] -> 32 bayt anahtar.
Uint8List _pbkdf2(List<Object> a) {
  final d = PBKDF2KeyDerivator(HMac(SHA256Digest(), 64))
    ..init(Pbkdf2Parameters(base64Decode(a[1] as String), a[2] as int, 32));
  return d.process(Uint8List.fromList(utf8.encode(a[0] as String)));
}