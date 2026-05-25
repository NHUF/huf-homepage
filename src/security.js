"use strict";

const crypto = require("node:crypto");

const KEY_LENGTH = 64;

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
    const derived = crypto.scryptSync(password, salt, KEY_LENGTH);
    return `scrypt$${salt}$${derived.toString("hex")}`;
}

function verifyPassword(password, storedHash) {
    const parts = String(storedHash || "").split("$");
    if (parts.length !== 3 || parts[0] !== "scrypt") {
        return false;
    }

    const candidate = crypto.scryptSync(password, parts[1], KEY_LENGTH);
    const saved = Buffer.from(parts[2], "hex");
    return saved.length === candidate.length && crypto.timingSafeEqual(saved, candidate);
}

function passwordError(password) {
    if (typeof password !== "string" || password.length < 10) {
        return "Das Passwort muss mindestens 10 Zeichen lang sein.";
    }
    if (password.length > 200) {
        return "Das Passwort ist zu lang.";
    }
    return null;
}

function randomToken() {
    return crypto.randomBytes(32).toString("base64url");
}

function tokenHash(token) {
    return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function csrfToken(secret, deviceToken) {
    return crypto.createHmac("sha256", secret).update(String(deviceToken)).digest("base64url");
}

function safeEqual(left, right) {
    const leftBuffer = Buffer.from(String(left || ""));
    const rightBuffer = Buffer.from(String(right || ""));
    return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function parseCookies(header) {
    return String(header || "")
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean)
        .reduce((cookies, part) => {
            const index = part.indexOf("=");
            if (index > 0) {
                const name = decodeURIComponent(part.slice(0, index));
                cookies[name] = decodeURIComponent(part.slice(index + 1));
            }
            return cookies;
        }, {});
}

module.exports = {
    csrfToken,
    hashPassword,
    parseCookies,
    passwordError,
    randomToken,
    safeEqual,
    tokenHash,
    verifyPassword
};
