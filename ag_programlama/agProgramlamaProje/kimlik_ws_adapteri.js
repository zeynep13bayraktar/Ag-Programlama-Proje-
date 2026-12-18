
"use strict";

const WebSocket = require("ws");

// Bu adapter yalnizca kimlik akisini test etmek icindir.
// Mevcut sunucu.js mesaj dinleyicisine paralel eklenmemelidir.
function kimlikWsBagla(socket, akis) {
    if (!socket || typeof socket.on !== "function" ||
        !akis || typeof akis.istekIsle !== "function" ||
        typeof akis.baglantiTemizle !== "function") {
        throw new TypeError("Gecerli socket ve kimlik akisi gerekli");
    }

    function yanitGonder(yanit) {
        if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(yanit));
        }
    }

    socket.on("message", (hamVeri, ikiliMi) => {
        if (ikiliMi || Buffer.byteLength(hamVeri) > 16 * 1024) {
            yanitGonder({
                type: "error",
                code: "INVALID_PACKET",
                message: "JSON metin paketi gerekli."
            });
            return;
        }

        let istek;

        try {
            istek = JSON.parse(hamVeri.toString("utf8"));
        } catch (_) {
            yanitGonder({
                type: "error",
                code: "INVALID_PACKET",
                message: "Gecersiz JSON."
            });
            return;
        }

        if (!istek || typeof istek !== "object" ||
            Array.isArray(istek)) {
            yanitGonder({
                type: "error",
                code: "INVALID_PACKET",
                message: "JSON nesnesi gerekli."
            });
            return;
        }

        // Diger mesajlasma komutlari burada bilerek aktif degil.
        if (istek.type !== "register" &&
            istek.type !== "login") {
            yanitGonder({
                type: "error",
                code: "AUTH_ONLY_TEST_SERVER",
                message: "Bu test sunucusu sadece register/login kabul eder."
            });
            return;
        }

        try {
            yanitGonder(akis.istekIsle(socket, istek));
        } catch (_) {
            // Istek, parola ve token degerlerini loglama.
            yanitGonder({
                type: "error",
                action: istek.type,
                code: "AUTH_SERVICE_ERROR",
                message: "Kimlik islemi gerceklestirilemedi."
            });
        }
    });

    socket.on("close", () => {
        akis.baglantiTemizle(socket);
    });
}

module.exports = { kimlikWsBagla };
