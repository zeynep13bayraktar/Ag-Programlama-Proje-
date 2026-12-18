
"use strict";

const assert = require("node:assert/strict");

const {
    kimlikIsteginiDogrula
} = require("./kimlik_paketleri");

const kayit = kimlikIsteginiDogrula({
    type: "register",
    username: "zeynep",
    password: "ornek123"
});

assert.equal(kayit.ok, true);
assert.equal(kayit.username, "zeynep");

const giris = kimlikIsteginiDogrula({
    type: "login",
    username: "elsa",
    password: "ornek123"
});

assert.equal(giris.ok, true);

const gecersizAd = kimlikIsteginiDogrula({
    type: "login",
    username: "a",
    password: "ornek123"
});

assert.equal(gecersizAd.code, "INVALID_USERNAME");

const eksikParola = kimlikIsteginiDogrula({
    type: "register",
    username: "anna"
});

assert.equal(eksikParola.code, "INVALID_PASSWORD");

console.log("Kimlik paketi testleri basarili!");
