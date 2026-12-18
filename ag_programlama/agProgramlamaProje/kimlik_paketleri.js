
"use strict";

const USERNAME_REGEX = /^[a-zA-Z0-9_]{2,20}$/;

const UUID_V4_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function kimlikIsteginiDogrula(paket) {

    // Gelen veri JSON nesnesi olmali.
    if (!paket || typeof paket !== "object" ||
        Array.isArray(paket)) {

        return { ok: false, code: "INVALID_PACKET" };
    }

    // Yalnizca hesap kaydi ve girisi kontrol ediyoruz.
    if (paket.type !== "register" &&
        paket.type !== "login") {

        return { ok: false, code: "UNSUPPORTED_AUTH_ACTION" };
    }

    // requestId gonderilmisse UUID v4 olmali.
    if (paket.requestId !== undefined &&
        (typeof paket.requestId !== "string" ||
         !UUID_V4_REGEX.test(paket.requestId))) {

        return { ok: false, code: "INVALID_REQUEST_ID" };
    }

    // Kullanici adi kurallara uymali.
    if (typeof paket.username !== "string" ||
        !USERNAME_REGEX.test(paket.username.trim())) {

        return { ok: false, code: "INVALID_USERNAME" };
    }

    // Parola bos olamaz.
    if (typeof paket.password !== "string" ||
        !paket.password) {

        return { ok: false, code: "INVALID_PASSWORD" };
    }

    // Kayit paketinde acik anahtar varsa metin olmali.
    if (paket.type === "register" &&
        paket.publicKey !== undefined &&
        typeof paket.publicKey !== "string") {

        return { ok: false, code: "INVALID_PUBLIC_KEY" };
    }

    return {
        ok: true,
        username: paket.username.trim()
    };
}

module.exports = { kimlikIsteginiDogrula };
