"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const express = require("express");
const multer = require("multer");
const packageInfo = require("../package.json");
const { BackupError, createBackup, replaceDatabaseContents, validateBackupDocument } = require("./backup");
const { openDatabase } = require("./db");
const { createIconStore } = require("./icons");
const {
    csrfToken,
    hashPassword,
    parseCookies,
    passwordError,
    randomToken,
    safeEqual,
    tokenHash,
    verifyPassword
} = require("./security");
const {
    renderAccount,
    renderAdmin,
    renderAdminPage,
    renderHome,
    renderLogin,
    renderPage,
    renderSetup
} = require("./views");

const COOKIE_NAME = "homepage_device";

class InputError extends Error {}

function triggerInstalledUpdate() {
    return new Promise((resolve, reject) => {
        const updater = spawn(
            "/usr/bin/sudo",
            ["-n", "/usr/bin/systemctl", "start", "--no-block", "huf-homepage-update.service"],
            { stdio: ["ignore", "ignore", "pipe"] }
        );
        let stderr = "";
        updater.stderr.on("data", (chunk) => {
            stderr += chunk.toString();
        });
        updater.once("error", reject);
        updater.once("close", (code) => {
            if (code === 0) {
                resolve();
                return;
            }
            reject(new Error(stderr.trim() || "Der Update-Dienst konnte nicht gestartet werden."));
        });
    });
}

function loadSecret(dataDir) {
    if (process.env.APP_SECRET && process.env.APP_SECRET.length >= 32) {
        return process.env.APP_SECRET;
    }

    const secretPath = path.join(dataDir, "app-secret");
    try {
        const saved = fs.readFileSync(secretPath, "utf8").trim();
        if (saved.length >= 32) {
            return saved;
        }
    } catch (error) {
        if (error.code !== "ENOENT") {
            throw error;
        }
    }

    const secret = crypto.randomBytes(48).toString("base64url");
    fs.writeFileSync(secretPath, `${secret}\n`, { encoding: "utf8", mode: 0o600 });
    return secret;
}

function cleanText(value, label, maxLength = 100) {
    const result = String(value || "").trim();
    if (!result) {
        throw new InputError(`${label} darf nicht leer sein.`);
    }
    if (result.length > maxLength) {
        throw new InputError(`${label} ist zu lang.`);
    }
    return result;
}

function optionalText(value, maxLength = 180) {
    const result = String(value || "").trim();
    if (result.length > maxLength) {
        throw new InputError("Der eingegebene Text ist zu lang.");
    }
    return result;
}

function slug(value) {
    const result = String(value || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9 -]/g, "")
        .replace(/\s+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "");
    if (!result) {
        throw new InputError("Die Seitenadresse benoetigt mindestens einen Buchstaben oder eine Zahl.");
    }
    return result.slice(0, 80);
}

function orderValue(value) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? Math.max(-9999, Math.min(parsed, 9999)) : 0;
}

function webUrl(value) {
    let result;
    try {
        result = new URL(String(value || "").trim());
    } catch {
        throw new InputError("Bitte geben Sie eine gueltige Webadresse an.");
    }
    if (!["http:", "https:"].includes(result.protocol)) {
        throw new InputError("Links muessen mit http:// oder https:// beginnen.");
    }
    return result.toString();
}

function parseId(value) {
    const result = Number.parseInt(value, 10);
    if (!Number.isSafeInteger(result) || result <= 0) {
        throw new InputError("Eintrag nicht gefunden.");
    }
    return result;
}

function errorMessage(error) {
    if (error instanceof InputError || error instanceof BackupError) {
        return error.message;
    }
    if (String(error.message).includes("UNIQUE constraint failed: pages.slug")) {
        return "Diese Seitenadresse ist bereits vergeben.";
    }
    if (String(error.message).includes("UNIQUE constraint failed: users.username")) {
        return "Dieser Benutzername ist bereits vergeben.";
    }
    return "Die Aenderung konnte nicht gespeichert werden.";
}

function queryMessage(req) {
    return {
        notice: typeof req.query.notice === "string" ? req.query.notice : "",
        error: typeof req.query.error === "string" ? req.query.error : ""
    };
}

function redirectMessage(res, destination, key, message) {
    const connector = destination.includes("?") ? "&" : "?";
    res.redirect(`${destination}${connector}${key}=${encodeURIComponent(message)}`);
}

function asyncHandler(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

async function createApp(options = {}) {
    const rootDir = options.rootDir || path.resolve(__dirname, "..");
    const configuredDataDir = process.env.DATA_DIR
        ? path.resolve(rootDir, process.env.DATA_DIR)
        : path.join(rootDir, "data");
    const dataDir = options.dataDir || configuredDataDir;
    const iconsDir = path.join(dataDir, "icons");
    const db = openDatabase(dataDir);
    const iconStore = createIconStore({ iconsDir });

    await iconStore.prepare();

    const secret = loadSecret(dataDir);
    const trustDays = Math.max(1, Number.parseInt(process.env.TRUST_DEVICE_DAYS || "3650", 10) || 3650);
    const cookieSecure = options.secureCookies ?? process.env.COOKIE_SECURE === "true";
    const updatesEnabled = options.updatesEnabled ?? process.env.WEB_UPDATES_ENABLED === "true";
    const requestUpdate = options.requestUpdate || triggerInstalledUpdate;
    const app = express();
    const backupUpload = multer({
        storage: multer.memoryStorage(),
        limits: { files: 1, fileSize: 100 * 1024 * 1024 }
    });

    app.disable("x-powered-by");
    app.use((req, res, next) => {
        res.set({
            "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
            "Referrer-Policy": "same-origin",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY"
        });
        next();
    });
    app.use("/assets", express.static(path.join(rootDir, "public"), { index: false }));
    app.use(express.urlencoded({ extended: false, limit: "8mb" }));

    const visiblePagesStatement = db.prepare(`
        SELECT id, slug, title, description, sort_order
        FROM pages WHERE visible = 1 ORDER BY sort_order, title
    `);
    const findUserByUsername = db.prepare("SELECT * FROM users WHERE username = ? AND active = 1");
    const currentDeviceStatement = db.prepare(`
        SELECT d.id AS device_id, d.user_id, d.device_name, d.expires_at,
               u.username, u.display_name, u.role, u.active
        FROM trusted_devices d
        JOIN users u ON u.id = d.user_id
        WHERE d.token_hash = ? AND d.expires_at > ? AND u.active = 1
    `);

    function issueDevice(res, userId, deviceName, userAgent) {
        const token = randomToken();
        const now = new Date();
        const expiresAt = new Date(now.getTime() + trustDays * 24 * 60 * 60 * 1000);
        const label = String(deviceName || "").trim().slice(0, 80)
            || `Geraet vom ${new Intl.DateTimeFormat("de-AT").format(now)}`;

        db.prepare(`
            INSERT INTO trusted_devices
                (user_id, token_hash, device_name, user_agent, created_at, last_used_at, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
            userId,
            tokenHash(token),
            label,
            String(userAgent || "").slice(0, 300),
            now.toISOString(),
            now.toISOString(),
            expiresAt.toISOString()
        );

        res.cookie(COOKIE_NAME, token, {
            httpOnly: true,
            sameSite: "lax",
            secure: cookieSecure,
            path: "/",
            maxAge: trustDays * 24 * 60 * 60 * 1000
        });
    }

    app.use((req, res, next) => {
        const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
        req.user = null;
        req.deviceToken = null;
        req.deviceId = null;
        req.csrf = "";

        if (token) {
            const now = new Date().toISOString();
            const device = currentDeviceStatement.get(tokenHash(token), now);
            if (device) {
                req.user = {
                    id: device.user_id,
                    username: device.username,
                    display_name: device.display_name,
                    role: device.role
                };
                req.deviceToken = token;
                req.deviceId = device.device_id;
                req.csrf = csrfToken(secret, token);
                db.prepare("UPDATE trusted_devices SET last_used_at = ? WHERE id = ?").run(now, device.device_id);
            }
        }
        next();
    });

    function pages() {
        return visiblePagesStatement.all();
    }

    function requireAuth(req, res, next) {
        if (!req.user) {
            res.redirect("/login");
            return;
        }
        next();
    }

    function requireAdmin(req, res, next) {
        if (!req.user) {
            res.redirect("/login");
            return;
        }
        if (req.user.role !== "admin") {
            res.status(403).send("Zugriff verweigert.");
            return;
        }
        next();
    }

    function requireCsrf(req, res, next) {
        if (!req.deviceToken || !safeEqual(req.body._csrf, req.csrf)) {
            res.status(403).send("Ungueltige Anfrage. Bitte laden Sie die Seite neu.");
            return;
        }
        next();
    }

    app.use("/icons", requireAuth, express.static(iconsDir, {
        index: false,
        immutable: true,
        maxAge: "30d"
    }));

    function getPageById(id) {
        return db.prepare("SELECT * FROM pages WHERE id = ?").get(id);
    }

    function sectionsForPage(pageId) {
        const sections = db.prepare(`
            SELECT * FROM sections WHERE page_id = ? ORDER BY sort_order, title
        `).all(pageId);
        const linkStatement = db.prepare(`
            SELECT * FROM links WHERE section_id = ? ORDER BY sort_order, name
        `);
        return sections.map((section) => ({
            ...section,
            links: linkStatement.all(section.id)
        }));
    }

    function iconPathsForPage(pageId) {
        return db.prepare(`
            SELECT l.icon_path FROM links l
            JOIN sections s ON s.id = l.section_id
            WHERE s.page_id = ? AND l.icon_path IS NOT NULL
        `).all(pageId).map((link) => link.icon_path);
    }

    app.get("/setup", (req, res) => {
        if (db.prepare("SELECT COUNT(*) AS count FROM users").get().count > 0) {
            res.redirect(req.user ? "/" : "/login");
            return;
        }
        res.send(renderSetup({ error: typeof req.query.error === "string" ? req.query.error : "" }));
    });

    app.post("/setup", (req, res) => {
        if (db.prepare("SELECT COUNT(*) AS count FROM users").get().count > 0) {
            res.redirect("/login");
            return;
        }
        try {
            const displayName = cleanText(req.body.displayName, "Anzeigename", 80);
            const username = cleanText(req.body.username, "Benutzername", 80);
            const invalidPassword = passwordError(req.body.password);
            if (invalidPassword) {
                throw new InputError(invalidPassword);
            }
            if (req.body.password !== req.body.passwordConfirm) {
                throw new InputError("Die Passwoerter stimmen nicht ueberein.");
            }
            const now = new Date().toISOString();
            const userId = Number(db.prepare(`
                INSERT INTO users (username, display_name, password_hash, role, active, created_at)
                VALUES (?, ?, ?, 'admin', 1, ?)
            `).run(username, displayName, hashPassword(req.body.password), now).lastInsertRowid);
            issueDevice(res, userId, req.body.deviceName, req.headers["user-agent"]);
            res.redirect("/admin");
        } catch (error) {
            redirectMessage(res, "/setup", "error", errorMessage(error));
        }
    });

    app.get("/login", (req, res) => {
        if (req.user) {
            res.redirect("/");
            return;
        }
        const hasUsers = db.prepare("SELECT COUNT(*) AS count FROM users").get().count > 0;
        res.send(renderLogin({
            notice: typeof req.query.notice === "string" ? req.query.notice : "",
            error: typeof req.query.error === "string" ? req.query.error : "",
            setupAvailable: !hasUsers
        }));
    });

    app.post("/login", (req, res) => {
        const user = findUserByUsername.get(String(req.body.username || "").trim());
        if (!user || !verifyPassword(String(req.body.password || ""), user.password_hash)) {
            redirectMessage(res, "/login", "error", "Benutzername oder Passwort ist falsch.");
            return;
        }
        issueDevice(res, user.id, req.body.deviceName, req.headers["user-agent"]);
        res.redirect("/");
    });

    app.post("/logout", requireAuth, requireCsrf, (req, res) => {
        db.prepare("DELETE FROM trusted_devices WHERE id = ?").run(req.deviceId);
        res.clearCookie(COOKIE_NAME, { path: "/" });
        res.redirect("/login");
    });

    app.get("/", requireAuth, (req, res) => {
        res.send(renderHome({ user: req.user, pages: pages(), csrf: req.csrf }));
    });

    app.get(["/index.html"], (req, res) => res.redirect("/"));
    app.get("/intern.html", (req, res) => res.redirect("/page/intern"));
    app.get("/extern.html", (req, res) => res.redirect("/page/extern"));

    app.get("/page/:slug", requireAuth, (req, res) => {
        const page = db.prepare(`
            SELECT * FROM pages WHERE slug = ? AND (visible = 1 OR ? = 'admin')
        `).get(req.params.slug, req.user.role);
        if (!page) {
            res.status(404).send("Seite nicht gefunden.");
            return;
        }
        res.send(renderPage({
            user: req.user,
            pages: pages(),
            page,
            sections: sectionsForPage(page.id),
            csrf: req.csrf
        }));
    });

    app.get("/account", requireAuth, (req, res) => {
        const devices = db.prepare(`
            SELECT id, device_name, last_used_at, expires_at
            FROM trusted_devices WHERE user_id = ? ORDER BY last_used_at DESC
        `).all(req.user.id);
        res.send(renderAccount({
            user: req.user,
            pages: pages(),
            devices,
            currentDeviceId: req.deviceId,
            csrf: req.csrf,
            ...queryMessage(req)
        }));
    });

    app.post("/account/devices/:id/revoke", requireAuth, requireCsrf, (req, res) => {
        try {
            const id = parseId(req.params.id);
            const result = db.prepare("DELETE FROM trusted_devices WHERE id = ? AND user_id = ?").run(id, req.user.id);
            if (!result.changes) {
                throw new InputError("Dieses Geraet wurde nicht gefunden.");
            }
            if (id === req.deviceId) {
                res.clearCookie(COOKIE_NAME, { path: "/" });
                res.redirect("/login");
                return;
            }
            redirectMessage(res, "/account", "notice", "Das Geraet wurde entfernt.");
        } catch (error) {
            redirectMessage(res, "/account", "error", errorMessage(error));
        }
    });

    app.post("/account/password", requireAuth, requireCsrf, (req, res) => {
        try {
            const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
            if (!verifyPassword(String(req.body.currentPassword || ""), user.password_hash)) {
                throw new InputError("Das aktuelle Passwort ist falsch.");
            }
            const invalidPassword = passwordError(req.body.password);
            if (invalidPassword) {
                throw new InputError(invalidPassword);
            }
            if (req.body.password !== req.body.passwordConfirm) {
                throw new InputError("Die neuen Passwoerter stimmen nicht ueberein.");
            }
            db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(req.body.password), req.user.id);
            db.prepare("DELETE FROM trusted_devices WHERE user_id = ?").run(req.user.id);
            issueDevice(res, req.user.id, "Aktuelles Geraet", req.headers["user-agent"]);
            redirectMessage(res, "/account", "notice", "Passwort gespeichert. Andere Geraete wurden abgemeldet.");
        } catch (error) {
            redirectMessage(res, "/account", "error", errorMessage(error));
        }
    });

    app.get("/admin", requireAdmin, (req, res) => {
        const adminPages = db.prepare(`
            SELECT p.*, COUNT(l.id) AS link_count
            FROM pages p
            LEFT JOIN sections s ON s.page_id = p.id
            LEFT JOIN links l ON l.section_id = s.id
            GROUP BY p.id ORDER BY p.sort_order, p.title
        `).all();
        const users = db.prepare(`
            SELECT u.*, COUNT(d.id) AS device_count
            FROM users u LEFT JOIN trusted_devices d ON d.user_id = u.id
            GROUP BY u.id ORDER BY u.display_name
        `).all();
        res.send(renderAdmin({
            user: req.user,
            pages: pages(),
            adminPages,
            users,
            applicationVersion: packageInfo.version,
            updatesEnabled,
            csrf: req.csrf,
            ...queryMessage(req)
        }));
    });

    app.get("/admin/system/backup", requireAdmin, asyncHandler(async (req, res) => {
        const backup = await createBackup(db, iconsDir, packageInfo.version);
        const date = new Date().toISOString().slice(0, 10);
        res.set({
            "Cache-Control": "no-store",
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="huf-homepage-backup-${date}.json"`
        });
        res.send(`${JSON.stringify(backup, null, 2)}\n`);
    }));

    app.post(
        "/admin/system/restore",
        requireAdmin,
        backupUpload.single("backup"),
        requireCsrf,
        asyncHandler(async (req, res) => {
            let stagedIcons = null;
            let activeIcons = null;
            try {
                if (!req.file) {
                    throw new InputError("Bitte waehlen Sie eine Backup-Datei aus.");
                }
                const data = validateBackupDocument(JSON.parse(req.file.buffer.toString("utf8")));
                stagedIcons = await iconStore.stageBackupIcons(data.icons);
                activeIcons = await stagedIcons.activate();
                replaceDatabaseContents(db, data);
                await activeIcons.complete().catch((error) => {
                    console.error("Altes Icon-Verzeichnis konnte nach Restore nicht entfernt werden:", error);
                });
                activeIcons = null;
                res.clearCookie(COOKIE_NAME, { path: "/" });
                redirectMessage(res, "/login", "notice", "Backup wiederhergestellt. Bitte mit einem Konto aus der Sicherung anmelden.");
            } catch (error) {
                if (activeIcons) {
                    await activeIcons.rollback().catch(() => {});
                } else if (stagedIcons) {
                    await stagedIcons.discard().catch(() => {});
                }
                const message = error instanceof SyntaxError
                    ? "Die Backup-Datei ist kein gueltiges JSON-Dokument."
                    : errorMessage(error);
                redirectMessage(res, "/admin", "error", message);
            }
        })
    );

    app.post("/admin/system/update", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
        if (!updatesEnabled) {
            redirectMessage(res, "/admin", "error", "Web-Updates sind in dieser Installation nicht aktiviert.");
            return;
        }
        try {
            await requestUpdate();
            redirectMessage(res, "/admin", "notice", "Update gestartet. Die Seite ist waehrend des Neustarts kurz nicht erreichbar.");
        } catch (error) {
            redirectMessage(res, "/admin", "error", "Update konnte nicht gestartet werden. Bitte Server-Protokoll pruefen.");
        }
    }));

    app.post("/admin/pages", requireAdmin, requireCsrf, (req, res) => {
        try {
            const result = db.prepare(`
                INSERT INTO pages (slug, title, description, sort_order, visible, created_at)
                VALUES (?, ?, ?, 0, 1, ?)
            `).run(
                slug(req.body.slug),
                cleanText(req.body.title, "Titel"),
                optionalText(req.body.description),
                new Date().toISOString()
            );
            redirectMessage(res, `/admin/pages/${Number(result.lastInsertRowid)}`, "notice", "Seite erstellt. Legen Sie nun Bereiche und Links an.");
        } catch (error) {
            redirectMessage(res, "/admin", "error", errorMessage(error));
        }
    });

    app.get("/admin/pages/:id", requireAdmin, (req, res) => {
        try {
            const page = getPageById(parseId(req.params.id));
            if (!page) {
                res.status(404).send("Seite nicht gefunden.");
                return;
            }
            res.send(renderAdminPage({
                user: req.user,
                pages: pages(),
                page,
                sections: sectionsForPage(page.id),
                csrf: req.csrf,
                ...queryMessage(req)
            }));
        } catch (error) {
            redirectMessage(res, "/admin", "error", errorMessage(error));
        }
    });

    app.post("/admin/pages/:id", requireAdmin, requireCsrf, (req, res) => {
        const destination = `/admin/pages/${req.params.id}`;
        try {
            const id = parseId(req.params.id);
            db.prepare(`
                UPDATE pages SET slug = ?, title = ?, description = ?, sort_order = ?, visible = ?
                WHERE id = ?
            `).run(
                slug(req.body.slug),
                cleanText(req.body.title, "Titel"),
                optionalText(req.body.description),
                orderValue(req.body.sortOrder),
                req.body.visible ? 1 : 0,
                id
            );
            redirectMessage(res, destination, "notice", "Seite gespeichert.");
        } catch (error) {
            redirectMessage(res, destination, "error", errorMessage(error));
        }
    });

    app.post("/admin/pages/:id/delete", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
        try {
            const id = parseId(req.params.id);
            const icons = iconPathsForPage(id);
            db.prepare("DELETE FROM pages WHERE id = ?").run(id);
            await Promise.all(icons.map((icon) => iconStore.removeUserIcon(icon)));
            redirectMessage(res, "/admin", "notice", "Seite geloescht.");
        } catch (error) {
            redirectMessage(res, "/admin", "error", errorMessage(error));
        }
    }));

    app.post("/admin/sections", requireAdmin, requireCsrf, (req, res) => {
        const pageId = String(req.body.pageId || "");
        try {
            const id = parseId(pageId);
            if (!getPageById(id)) {
                throw new InputError("Seite nicht gefunden.");
            }
            db.prepare("INSERT INTO sections (page_id, title, sort_order) VALUES (?, ?, 0)")
                .run(id, cleanText(req.body.title, "Bereichstitel"));
            redirectMessage(res, `/admin/pages/${id}`, "notice", "Bereich erstellt.");
        } catch (error) {
            redirectMessage(res, `/admin/pages/${pageId}`, "error", errorMessage(error));
        }
    });

    app.post("/admin/sections/:id", requireAdmin, requireCsrf, (req, res) => {
        try {
            const id = parseId(req.params.id);
            const section = db.prepare("SELECT * FROM sections WHERE id = ?").get(id);
            if (!section) {
                throw new InputError("Bereich nicht gefunden.");
            }
            db.prepare("UPDATE sections SET title = ?, sort_order = ? WHERE id = ?")
                .run(cleanText(req.body.title, "Bereichstitel"), orderValue(req.body.sortOrder), id);
            redirectMessage(res, `/admin/pages/${section.page_id}`, "notice", "Bereich gespeichert.");
        } catch (error) {
            redirectMessage(res, "/admin", "error", errorMessage(error));
        }
    });

    app.post("/admin/sections/:id/delete", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
        try {
            const id = parseId(req.params.id);
            const section = db.prepare("SELECT * FROM sections WHERE id = ?").get(id);
            if (!section) {
                throw new InputError("Bereich nicht gefunden.");
            }
            const icons = db.prepare("SELECT icon_path FROM links WHERE section_id = ?").all(id);
            db.prepare("DELETE FROM sections WHERE id = ?").run(id);
            await Promise.all(icons.map((icon) => iconStore.removeUserIcon(icon.icon_path)));
            redirectMessage(res, `/admin/pages/${section.page_id}`, "notice", "Bereich geloescht.");
        } catch (error) {
            redirectMessage(res, "/admin", "error", errorMessage(error));
        }
    }));

    app.post("/admin/links", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
        const sectionId = String(req.body.sectionId || "");
        try {
            const section = db.prepare("SELECT * FROM sections WHERE id = ?").get(parseId(sectionId));
            if (!section) {
                throw new InputError("Bereich nicht gefunden.");
            }
            const name = cleanText(req.body.name, "Linkname");
            const url = webUrl(req.body.url);
            const iconPath = await iconStore.normalizeUpload(req.body.iconData, name);
            db.prepare(`
                INSERT INTO links (section_id, name, url, icon_path, disabled, sort_order)
                VALUES (?, ?, ?, ?, ?, ?)
            `).run(
                section.id,
                name,
                url,
                iconPath,
                req.body.disabled ? 1 : 0,
                orderValue(req.body.sortOrder)
            );
            redirectMessage(res, `/admin/pages/${section.page_id}`, "notice", "Link erstellt.");
        } catch (error) {
            const section = db.prepare("SELECT page_id FROM sections WHERE id = ?").get(Number(sectionId));
            redirectMessage(res, section ? `/admin/pages/${section.page_id}` : "/admin", "error", errorMessage(error));
        }
    }));

    app.post("/admin/links/:id", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
        try {
            const id = parseId(req.params.id);
            const link = db.prepare(`
                SELECT l.*, s.page_id FROM links l JOIN sections s ON s.id = l.section_id WHERE l.id = ?
            `).get(id);
            if (!link) {
                throw new InputError("Link nicht gefunden.");
            }
            const name = cleanText(req.body.name, "Linkname");
            const url = webUrl(req.body.url);
            const newIcon = await iconStore.normalizeUpload(req.body.iconData, name);
            db.prepare(`
                UPDATE links SET name = ?, url = ?, icon_path = ?, disabled = ?, sort_order = ? WHERE id = ?
            `).run(
                name,
                url,
                newIcon || link.icon_path,
                req.body.disabled ? 1 : 0,
                orderValue(req.body.sortOrder),
                id
            );
            if (newIcon) {
                await iconStore.removeUserIcon(link.icon_path);
            }
            redirectMessage(res, `/admin/pages/${link.page_id}`, "notice", "Link gespeichert.");
        } catch (error) {
            redirectMessage(res, "/admin", "error", errorMessage(error));
        }
    }));

    app.post("/admin/links/:id/delete", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
        try {
            const id = parseId(req.params.id);
            const link = db.prepare(`
                SELECT l.icon_path, s.page_id FROM links l JOIN sections s ON s.id = l.section_id WHERE l.id = ?
            `).get(id);
            if (!link) {
                throw new InputError("Link nicht gefunden.");
            }
            db.prepare("DELETE FROM links WHERE id = ?").run(id);
            await iconStore.removeUserIcon(link.icon_path);
            redirectMessage(res, `/admin/pages/${link.page_id}`, "notice", "Link geloescht.");
        } catch (error) {
            redirectMessage(res, "/admin", "error", errorMessage(error));
        }
    }));

    app.post("/admin/users", requireAdmin, requireCsrf, (req, res) => {
        try {
            const invalidPassword = passwordError(req.body.password);
            if (invalidPassword) {
                throw new InputError(invalidPassword);
            }
            const role = req.body.role === "admin" ? "admin" : "user";
            db.prepare(`
                INSERT INTO users (username, display_name, password_hash, role, active, created_at)
                VALUES (?, ?, ?, ?, 1, ?)
            `).run(
                cleanText(req.body.username, "Benutzername", 80),
                cleanText(req.body.displayName, "Anzeigename", 80),
                hashPassword(req.body.password),
                role,
                new Date().toISOString()
            );
            redirectMessage(res, "/admin", "notice", "Benutzer erstellt.");
        } catch (error) {
            redirectMessage(res, "/admin", "error", errorMessage(error));
        }
    });

    app.post("/admin/users/:id/toggle", requireAdmin, requireCsrf, (req, res) => {
        try {
            const id = parseId(req.params.id);
            if (id === req.user.id) {
                throw new InputError("Das eigene Konto kann hier nicht gesperrt werden.");
            }
            const active = req.body.active === "1" ? 1 : 0;
            db.prepare("UPDATE users SET active = ? WHERE id = ?").run(active, id);
            if (!active) {
                db.prepare("DELETE FROM trusted_devices WHERE user_id = ?").run(id);
            }
            redirectMessage(res, "/admin", "notice", active ? "Benutzer aktiviert." : "Benutzer gesperrt und Geraete abgemeldet.");
        } catch (error) {
            redirectMessage(res, "/admin", "error", errorMessage(error));
        }
    });

    app.post("/admin/users/:id/password", requireAdmin, requireCsrf, (req, res) => {
        try {
            const id = parseId(req.params.id);
            const invalidPassword = passwordError(req.body.password);
            if (invalidPassword) {
                throw new InputError(invalidPassword);
            }
            const result = db.prepare("UPDATE users SET password_hash = ? WHERE id = ?")
                .run(hashPassword(req.body.password), id);
            if (!result.changes) {
                throw new InputError("Benutzer nicht gefunden.");
            }
            db.prepare("DELETE FROM trusted_devices WHERE user_id = ?").run(id);
            if (id === req.user.id) {
                res.clearCookie(COOKIE_NAME, { path: "/" });
                redirectMessage(res, "/login", "error", "Passwort geaendert. Bitte melden Sie dieses Geraet erneut an.");
                return;
            }
            redirectMessage(res, "/admin", "notice", "Passwort zurueckgesetzt; vertraute Geraete wurden entfernt.");
        } catch (error) {
            redirectMessage(res, "/admin", "error", errorMessage(error));
        }
    });

    app.use((req, res) => {
        res.status(404).send("Seite nicht gefunden.");
    });

    app.use((error, req, res, next) => {
        console.error(error);
        if (res.headersSent) {
            next(error);
            return;
        }
        res.status(500).send("Interner Fehler.");
    });

    return {
        app,
        db,
        close() {
            db.close();
        }
    };
}

module.exports = {
    createApp
};
