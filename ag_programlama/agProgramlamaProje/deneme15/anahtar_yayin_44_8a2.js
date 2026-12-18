"use strict";
// Public key degisimi: yeni ozel anahtarin kontrolu; varsa ESKI ozel anahtarin
// da onayi gerekir. Sadece token/publicKey ile anahtar degisimi YASAK.
const crypto = require("node:crypto");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const komutlar = new Set(["publish_public_key", "confirm_public_key_update"]);

function pemNormal(pem) {
    if (typeof pem !== "string" || pem.length > 8192) return null;
    try {
        const k = crypto.createPublicKey(pem);
        if (k.asymmetricKeyType !== "rsa" || (k.asymmetricKeyDetails?.modulusLength || 0) < 2048) return null;
        return k.export({type:"spki",format:"pem"}).trim();
    } catch (_) { return null; }
}
function imzaGecerli(pem, data, base64) {
    if (typeof base64 !== "string" || base64.length > 1024 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) return false;
    try { return crypto.verify("sha256",Buffer.from(data,"utf8"),pem,Buffer.from(base64,"base64")); }
    catch (_) { return false; }
}
function anahtarYayinOlustur({db,ttlMs=60_000}) {
    if (typeof db?.publicKeyGuncelle !== "function" || typeof db?.oturumDogrula !== "function")
        throw new TypeError("DB anahtar/oturum fonksiyonlari gerekli");
    const bekleyen = new WeakMap(); // tek aktif challenge / WebSocket
    function yanit(p,code,data,error=false) {
        return {type:error?"error":"success",action:p.type,code,
            ...(UUID.test(p.requestId||"")?{requestId:p.requestId}:{}),
            ...(error?{message:code}:{data})};
    }
    function islemYap(p,kimlik,socket,token) {
        const auth=token?db.oturumDogrula(token):null;
        if (!auth?.ok || auth.user?.userId!==kimlik.userId || auth.user?.username!==kimlik.username)
            return yanit(p,"SESSION_INVALID",null,true);
        if (p.type==="publish_public_key") {
            const publicKeyPem=pemNormal(p.publicKey);
            if (!publicKeyPem) return yanit(p,"INVALID_PUBLIC_KEY",null,true);
            const onceki=db.kullaniciGetirById(kimlik.userId);
            if (!onceki) return yanit(p,"USER_NOT_FOUND",null,true);
            const eskiKey=pemNormal(onceki.public_key_pem);
            if (eskiKey===publicKeyPem && onceki.certificate_pem)
                return yanit(p,"KEY_ALREADY_PUBLISHED",null,true);
            const challengeId=crypto.randomUUID();
            const nonce=crypto.randomBytes(32).toString("base64");
            const hash=crypto.createHash("sha256").update(publicKeyPem,"utf8").digest("hex");
            const proof=`BSM451-PUBLIC-KEY-UPDATE-v1\n${challengeId}\n${kimlik.userId}\n${hash}\n${nonce}`;
            const expiresAt=new Date(Date.now()+ttlMs).toISOString();
            bekleyen.set(socket,{challengeId,expiresAt,proof,publicKeyPem,oldPublicKeyPem:eskiKey,
                userId:kimlik.userId,username:kimlik.username,
                requireOldKeyProof:Boolean(eskiKey && eskiKey!==publicKeyPem)});
            return {type:"public_key_challenge",action:p.type,
                ...(UUID.test(p.requestId||"")?{requestId:p.requestId}:{}),
                challengeId,proof,expiresAt,requiresCurrentSignature:Boolean(eskiKey && eskiKey!==publicKeyPem)};
        }
        if (p.type==="confirm_public_key_update") {
            const x=bekleyen.get(socket);
            bekleyen.delete(socket); // tek kullanimlik; basarisiz kanit tekrar kullanilamaz
            if (!x || p.challengeId!==x.challengeId || x.userId!==kimlik.userId ||
                Date.now()>=Date.parse(x.expiresAt)) return yanit(p,"INVALID_OR_EXPIRED_CHALLENGE",null,true);
            const user=db.kullaniciGetirById(kimlik.userId);
            if (!user || pemNormal(user.public_key_pem)!==x.oldPublicKeyPem)
                return yanit(p,"KEY_CHANGED_SINCE_CHALLENGE",null,true);
            if (!imzaGecerli(x.publicKeyPem,x.proof,p.newSignature))
                return yanit(p,"NEW_KEY_PROOF_FAILED",null,true);
            if (x.requireOldKeyProof && !imzaGecerli(x.oldPublicKeyPem,x.proof,p.currentSignature))
                return yanit(p,"CURRENT_KEY_PROOF_FAILED",null,true);
            const r=db.publicKeyGuncelle(token,x.publicKeyPem);
            if (!r?.ok) return yanit(p,r?.error||"KEY_UPDATE_FAILED",null,true);
            return yanit(p,"PUBLIC_KEY_UPDATED",{
                userId:kimlik.userId,publicKey:r.publicKeyPem,
                certificatePem:r.certificatePem,certFingerprint:r.certFingerprint,
                revokedPreviousCert:Boolean(r.revokedPreviousCert)
            });
        }
        return yanit(p,"UNSUPPORTED_KEY_ACTION",null,true);
    }
    return {komutlar,islemYap,temizle(socket){bekleyen.delete(socket);}};
}
module.exports={anahtarYayinOlustur};
