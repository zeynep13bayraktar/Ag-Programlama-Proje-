"use strict";

// Sadece localhost:18080 uzerinde SAHTE DB ile calisir.
// Test edilen: eski parolasiz kaydin reddi, oturum, ozel mesaj,
// ACK, grup UUID ve cevrimdisi mesajin yeniden teslimi.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const WebSocket = require("ws");
const path = require("node:path");

const URL = "ws://127.0.0.1:18080";
const CLIENTS = [];
let serverOutput = "";

async function baglan() {
    const ws = new WebSocket(URL);
    ws.kuyruk = [];
    ws.bekleyenler = [];
    ws.on("message", (veri) => {
        const paket = JSON.parse(veri.toString("utf8"));
        const index = ws.bekleyenler.findIndex(x => x.filtre(paket));
        if (index >= 0) {
            const item = ws.bekleyenler.splice(index, 1)[0];
            clearTimeout(item.timer);
            item.resolve(paket);
        } else {
            ws.kuyruk.push(paket);
        }
    });
    await once(ws, "open");
    CLIENTS.push(ws);
    return ws;
}

function cevapBekle(ws, filtre, aciklama) {
    const index = ws.kuyruk.findIndex(filtre);
    if (index >= 0) return Promise.resolve(ws.kuyruk.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
        const item = { filtre, resolve, timer: null };
        item.timer = setTimeout(() => {
            ws.bekleyenler = ws.bekleyenler.filter(x => x !== item);
            reject(new Error("Paket gelmedi: " + aciklama + " | biriken=" + JSON.stringify(ws.kuyruk)));
        }, 4000);
        ws.bekleyenler.push(item);
    });
}

async function gonderBekle(ws, paket, filtre, aciklama) {
    const bekle = cevapBekle(ws, filtre, aciklama);
    ws.send(JSON.stringify(paket));
    return await bekle;
}

async function baslat() {
    const cp = spawn(process.execPath,
        [path.join(__dirname, "sunucu_deneme.js")],
        { cwd: __dirname, stdio: ["ignore", "pipe", "pipe"] }
    );
    cp.stdout.on("data", b => serverOutput += b.toString());
    cp.stderr.on("data", b => serverOutput += b.toString());
    await new Promise((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error("Sunucu acilmadi: " + serverOutput)), 4500);
        const check = () => {
            if (serverOutput.includes("43.10 DENEME sunucusu")) {
                clearTimeout(deadline); resolve(); return;
            }
            if (cp.exitCode !== null) {
                clearTimeout(deadline); reject(new Error("Sunucu kapandi: " + serverOutput)); return;
            }
            setTimeout(check, 30);
        };
        check();
    });
    return cp;
}

async function main() {
    let cp;
    try {
        cp = await baslat();
        const kontrol = await baglan();

        // 1) Kimligi olmayan kullanici listeyi goremez.
        const ilk = await gonderBekle(
            kontrol, { type: "list_users" }, p => p.code === "NOT_AUTHENTICATED", "giris oncesi engel"
        );
        assert.equal(ilk.type, "error");

        // 2) Parolasiz eski register isleyemez.
        const eski = await gonderBekle(
            kontrol, { type: "register", username: "eskiden" },
            p => p.code === "INVALID_PASSWORD", "eski kayit engeli"
        );
        assert.equal(eski.type, "error");
        kontrol.close();

        async function kaydol(username) {
            const ws = await baglan();
            const cevap = await gonderBekle(ws, {
                type: "register", username, password: "yalnizca-test-parolasi"
            }, p => p.code === "ACCOUNT_CREATED", username + " kayit");
            assert.ok(cevap.data.user.userId);
            return { ws, userId: cevap.data.user.userId };
        }

        const z = await kaydol("zeynep");
        const e = await kaydol("elsa");
        const a = await kaydol("anna");
        assert.notEqual(z.userId, e.userId);

        // 3) Mesaj gonderenin kimligi paketten DEGIL oturumdan gelir.
        const gelen = cevapBekle(e.ws,
            p => p.type === "private_message", "ozel mesaj");
        z.ws.send(JSON.stringify({
            type: "private_message", sender: "anna", recipient: "elsa",
            content: "43.7 merhaba", clientMessageId: randomUUID()
        }));
        const mesaj = await gelen;
        assert.equal(mesaj.sender, "zeynep");
        assert.equal(mesaj.content, "43.7 merhaba");

        // 4) Gercek ACK alici->sunucu->gonderen.
        const teslim = cevapBekle(z.ws,
            p => p.type === "delivery_receipt" && p.messageId === mesaj.messageId,
            "ACK teslim bildirimi");
        e.ws.send(JSON.stringify({ type: "message_ack", messageId: mesaj.messageId }));
        assert.equal((await teslim).status, "delivered");

        // 5) Uc kullanicili grup UUID si her uye icin ayni.
        const eklenenZ = cevapBekle(z.ws, p => p.type === "group_added" && p.groupId === "ekipp", "grup z");
        const eklenenE = cevapBekle(e.ws, p => p.type === "group_added" && p.groupId === "ekipp", "grup e");
        const eklenenA = cevapBekle(a.ws, p => p.type === "group_added" && p.groupId === "ekipp", "grup a");
        z.ws.send(JSON.stringify({ type: "group_create", groupId: "ekipp", members: ["elsa", "anna"] }));
        const [gz, ge, ga] = await Promise.all([eklenenZ, eklenenE, eklenenA]);
        assert.ok(gz.groupUuid);
        assert.equal(gz.groupUuid, ge.groupUuid);
        assert.equal(gz.groupUuid, ga.groupUuid);

        // 6) Ayrilan kullaniciya ozel mesaj kuyruga girer.
        const eKapandi = once(e.ws, "close");
        e.ws.close();
        await eKapandi;
        const queueSuccess = await gonderBekle(z.ws, {
            type: "private_message", recipient: "elsa", content: "offline test",
            clientMessageId: randomUUID()
        }, p => p.code === "MESSAGE_QUEUED", "offline kuyruk");
        assert.equal(queueSuccess.type, "success");

        // 7) Ayni hesap, daha sonra ayni UUID ile girip mesajini alir.
        const e2 = await baglan();
        const onay = cevapBekle(e2, p => p.code === "LOGIN_OK", "yeniden login");
        const geriGelen = cevapBekle(e2, p => p.type === "private_message" && p.content === "offline test", "offline replay");
        e2.send(JSON.stringify({ type: "login", username: "elsa", password: "yalnizca-test-parolasi" }));
        assert.equal((await onay).data.user.userId, e.userId);
        const yenidenMesaj = await geriGelen;
        assert.equal(yenidenMesaj.sender, "zeynep");

        // 43.8 - 8) "logout" tokeni iptal edip baglantiyi kapatir.
        const zClose = once(z.ws, "close");
        const cikis = await gonderBekle(z.ws,
            { type: "logout" },
            p => p.code === "LOGOUT_OK", "zeynep cikis");
        assert.equal(cikis.type, "success");
        assert.equal(cikis.action, "logout");
        await zClose;

        // 43.8 - 9) Logout sonrasi yeniden parola ile girilebilir.
        // userId hesaba bagli oldugundan degismez.
        const z2 = await baglan();
        const tekrarGiris = await gonderBekle(z2, {
            type: "login", username: "zeynep",
            password: "yalnizca-test-parolasi"
        }, p => p.code === "LOGIN_OK", "logout sonrasi login");
        assert.equal(tekrarGiris.data.user.userId, z.userId);

        // 43.8 - 10) Logout yapmamis girisin normal baglanti
        // kapanmasi tokeni iptal etme KURALI degildir.
        // Bu ayrim ek birim testinde dogrulanir.

        // 43.9 - 10) Normal kopma: token DB'de durur ve yeni
        // websocket uzerinden resume ile ayni userId geri gelir.
        const devamTokeni = tekrarGiris.data.token;
        const z2Close = once(z2, "close");
        z2.close();
        await z2Close;

        // Koptugu surede gelen mesaj kuyruga alinir.
        const kuyrukYaniti = await gonderBekle(e2, {
            type: "private_message", recipient: "zeynep",
            content: "resume offline test", clientMessageId: randomUUID()
        }, p => p.code === "MESSAGE_QUEUED", "resume offline kuyruk");
        assert.equal(kuyrukYaniti.type, "success");

        const z3 = await baglan();
        const tekrarMesaj = cevapBekle(z3,
            p => p.type === "private_message" && p.content === "resume offline test",
            "resume offline teslim");
        const resume = await gonderBekle(z3, {
            type: "resume", token: devamTokeni
        }, p => p.code === "SESSION_RESUMED", "resume basari");
        assert.equal(resume.data.user.userId, z.userId);
        assert.equal("token" in resume.data, false);
        assert.equal((await tekrarMesaj).sender, "elsa");

        // 43.9 - 11) Kopya socket, ayni tokenla aktif
        // hesabi ele gecirip Map icindeki baglantiyi EZEMEZ.
        const z4 = await baglan();
        const z4Kapanis = once(z4, "close");
        const reddedildi = await gonderBekle(z4, {
            type: "resume", token: devamTokeni
        }, p => p.code === "ALREADY_LOGGED_IN", "ikinci aktif baglanti");
        assert.equal(reddedildi.type, "error");
        await z4Kapanis;

        // Asil websocket ayni hesabin islemlerini yapabilir.
        const liste = await gonderBekle(z3, {type:"list_users"},
            p => p.type === "user_list", "asil socket korundu");
        assert.ok(liste.users.includes("zeynep"));

        // 43.9 - 12) Bozuk token bicimi reddedilir.
        const k = await baglan();
        assert.equal((await gonderBekle(k, {
            type:"resume", token:"gecersiz"
        }, p => p.code === "INVALID_TOKEN_FORMAT", "token format")).type, "error");

        // 43.9 - 13) Logout sonrasi ayni token gecersiz.
        const z3Kapanis = once(z3, "close");
        assert.equal((await gonderBekle(z3, {type:"logout"},
            p => p.code === "LOGOUT_OK", "logout")).type, "success");
        await z3Kapanis;
        assert.equal((await gonderBekle(k, {
            type:"resume",token:devamTokeni
        }, p => p.code === "INVALID_TOKEN", "iptal edilmis token")).type, "error");

        console.log("43.10: Onceki yeniden baglanma + mesajlasma WebSocket regresyon testleri BASARILI (13 kontrol).");
    } finally {
        for (const ws of CLIENTS) {
            if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
        }
        if (cp) cp.kill();
    }
}

main().catch(err => {
    console.error("43.9 BASARISIZ:", err.message, "\nSunucu:", serverOutput.slice(-3000));
    process.exitCode = 1;
});
