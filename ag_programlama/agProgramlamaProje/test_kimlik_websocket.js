
"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const WebSocket = require("ws");
const { WebSocketServer } = WebSocket;

const { kimlikAkisiOlustur } = require("./kimlik_akisi");
const { kimlikWsBagla } = require("./kimlik_ws_adapteri");

// GERCEK veritabani, parola veya token kullanilmaz.
const kullanicilar = new Map();
const oturumlar = new Map();

function oturumAc(user) {
    const token = "SAHTE_" + randomUUID();

    oturumlar.set(token, user);

    return {
        ok: true,
        user,
        token,
        expiresAt: "2030-01-01T00:00:00.000Z"
    };
}

const sahteDb = {
    kayitOl({ username }) {
        const anahtar = username.toLowerCase();

        if (kullanicilar.has(anahtar)) {
            return { ok: false, error: "USERNAME_TAKEN" };
        }

        const user = {
            userId: randomUUID(),
            username
        };

        kullanicilar.set(anahtar, user);
        return oturumAc(user);
    },

    girisYap({ username, password }) {
        const user = kullanicilar.get(username.toLowerCase());

        if (!user || password !== "test-parola") {
            return {
                ok: false,
                error: "INVALID_CREDENTIALS"
            };
        }

        return oturumAc(user);
    },

    oturumDogrula(token) {
        const user = oturumlar.get(token);

        return user
            ? { ok: true, user }
            : { ok: false, error: "INVALID_TOKEN" };
    },

    cikisYap(token) {
        oturumlar.delete(token);
        return { ok: true };
    }
};

async function test() {
    const akis = kimlikAkisiOlustur(sahteDb);

    const sunucu = new WebSocketServer({
        host: "127.0.0.1",
        port: 0,
        maxPayload: 16 * 1024
    });

    let sunucuSocketi;

    sunucu.on("connection", (socket) => {
        sunucuSocketi = socket;
        kimlikWsBagla(socket, akis);
    });

    const istemciler = [];

    try {
        if (!sunucu.address()) {
            await once(sunucu, "listening");
        }

        const url =
            `ws://127.0.0.1:${sunucu.address().port}`;

        async function baglan() {
            const istemci = new WebSocket(url);
            istemciler.push(istemci);

            await once(istemci, "open");
            return istemci;
        }

        async function gonderVeBekle(istemci, veri) {
            // Cevap dinleyicisini gondermeden ONCE hazirla.
            const cevapSozu = once(istemci, "message");

            istemci.send(
                typeof veri === "string"
                    ? veri
                    : JSON.stringify(veri)
            );

            const [cevap] = await cevapSozu;
            return JSON.parse(cevap.toString("utf8"));
        }

        const a = await baglan();

        // TEST 1: Gecersiz JSON reddediliyor.
        assert.equal(
            (await gonderVeBekle(a, "{")).code,
            "INVALID_PACKET"
        );

        // TEST 2: JSON dizisi reddediliyor.
        assert.equal(
            (await gonderVeBekle(a, [])).code,
            "INVALID_PACKET"
        );

        // TEST 3: Test sunucusunda diger komutlar kapali.
        assert.equal(
            (await gonderVeBekle(a, {
                type: "list_users"
            })).code,
            "AUTH_ONLY_TEST_SERVER"
        );

        // TEST 4: Hesap kaydi.
        const kayit = await gonderVeBekle(a, {
            type: "register",
            username: "zeynep",
            password: "test-parola",
            requestId:
                "22222222-2222-4222-8222-222222222222"
        });

        assert.equal(kayit.code, "ACCOUNT_CREATED");
        assert.ok(kayit.data.user.userId);

        assert.equal(
            akis.oturumuDogrula(sunucuSocketi).ok,
            true
        );

        // TEST 5: Ayni baglantida ikinci giris engelleniyor.
        const tekrar = await gonderVeBekle(a, {
            type: "login",
            username: "zeynep",
            password: "test-parola"
        });

        assert.equal(
            tekrar.code,
            "ALREADY_AUTHENTICATED"
        );

        // TEST 6: Ikinci istemci yanlis parola kullaniyor.
        const b = await baglan();

        const yanlis = await gonderVeBekle(b, {
            type: "login",
            username: "zeynep",
            password: "yanlis"
        });

        assert.equal(yanlis.code, "AUTH_FAILED");

        // TEST 7: Dogru parola ile giris.
        const dogru = await gonderVeBekle(b, {
            type: "login",
            username: "zeynep",
            password: "test-parola"
        });

        assert.equal(dogru.code, "LOGIN_OK");

        // Her giriste ayni kalici userId.
        assert.equal(
            dogru.data.user.userId,
            kayit.data.user.userId
        );

        a.close();
        b.close();

        await Promise.all([
            once(a, "close"),
            once(b, "close")
        ]);

        console.log(
            "43.5 WebSocket kimlik testleri basarili!"
        );

    } finally {
        for (const istemci of istemciler) {
            if (istemci.readyState !== WebSocket.CLOSED) {
                istemci.terminate();
            }
        }

        await new Promise((resolve) => {
            sunucu.close(resolve);
        });
    }
}

test().catch((hata) => {
    console.error(
        "43.5 TEST BASARISIZ:",
        hata.message
    );

    process.exitCode = 1;
});
