"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

const BACKUP_FORMAT = "huf-homepage-backup";
const BACKUP_VERSION = 1;
const TABLE_FIELDS = {
    users: ["id", "username", "display_name", "password_hash", "role", "active", "created_at"],
    trusted_devices: ["id", "user_id", "token_hash", "device_name", "user_agent", "created_at", "last_used_at", "expires_at"],
    pages: ["id", "slug", "title", "description", "sort_order", "visible", "created_at"],
    sections: ["id", "page_id", "title", "sort_order"],
    links: ["id", "section_id", "name", "url", "icon_path", "disabled", "sort_order"]
};

class BackupError extends Error {}

function ensureObject(value, message) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new BackupError(message);
    }
}

function ensureRows(backup, table) {
    const rows = backup.tables[table];
    if (!Array.isArray(rows)) {
        throw new BackupError(`Die Sicherung enthaelt keine gueltige Tabelle "${table}".`);
    }
    for (const row of rows) {
        ensureObject(row, `Ein Eintrag in "${table}" ist ungueltig.`);
        for (const field of TABLE_FIELDS[table]) {
            if (!(field in row)) {
                throw new BackupError(`Ein Feld in "${table}" fehlt: ${field}.`);
            }
        }
    }
    return rows;
}

function ensureReference(rows, field, allowed, label) {
    for (const row of rows) {
        if (!allowed.has(row[field])) {
            throw new BackupError(`${label} verweist auf einen fehlenden Eintrag.`);
        }
    }
}

function safeIconPath(iconPath) {
    if (typeof iconPath !== "string" || !/^\/icons\/[A-Za-z0-9._-]+\.webp$/.test(iconPath)) {
        throw new BackupError("Die Sicherung enthaelt einen ungueltigen Icon-Pfad.");
    }
    return iconPath;
}

function ensureWebUrl(value) {
    try {
        const parsed = new URL(String(value));
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
            return;
        }
    } catch {
        // Handled with the shared backup message below.
    }
    throw new BackupError("Die Sicherung enthaelt eine ungueltige Link-Adresse.");
}

async function createBackup(db, iconsDir, applicationVersion) {
    const tables = {};
    for (const [table, fields] of Object.entries(TABLE_FIELDS)) {
        tables[table] = db.prepare(`SELECT ${fields.join(", ")} FROM ${table} ORDER BY id`).all();
    }

    const icons = [];
    const paths = new Set(
        tables.links
            .map((link) => link.icon_path)
            .filter(Boolean)
            .map(safeIconPath)
    );
    for (const iconPath of paths) {
        const content = await fs.readFile(path.join(iconsDir, path.basename(iconPath)));
        icons.push({ path: iconPath, content: content.toString("base64") });
    }

    return {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        applicationVersion,
        createdAt: new Date().toISOString(),
        tables,
        icons
    };
}

function validateBackupDocument(backup) {
    ensureObject(backup, "Die hochgeladene Datei ist keine gueltige Sicherung.");
    if (backup.format !== BACKUP_FORMAT || backup.version !== BACKUP_VERSION) {
        throw new BackupError("Diese Sicherungsversion wird nicht unterstuetzt.");
    }
    ensureObject(backup.tables, "Die Sicherung enthaelt keine Datenbanktabellen.");

    const users = ensureRows(backup, "users");
    const devices = ensureRows(backup, "trusted_devices");
    const pages = ensureRows(backup, "pages");
    const sections = ensureRows(backup, "sections");
    const links = ensureRows(backup, "links");
    if (!users.some((user) => user.role === "admin" && user.active === 1)) {
        throw new BackupError("Die Sicherung enthaelt keinen aktiven Administrator.");
    }

    ensureReference(devices, "user_id", new Set(users.map((user) => user.id)), "Ein Geraet");
    ensureReference(sections, "page_id", new Set(pages.map((page) => page.id)), "Ein Bereich");
    ensureReference(links, "section_id", new Set(sections.map((section) => section.id)), "Ein Link");

    if (!Array.isArray(backup.icons)) {
        throw new BackupError("Die Sicherung enthaelt keine gueltige Icon-Liste.");
    }
    const iconPaths = new Set();
    for (const icon of backup.icons) {
        ensureObject(icon, "Ein Icon in der Sicherung ist ungueltig.");
        safeIconPath(icon.path);
        if (iconPaths.has(icon.path) || typeof icon.content !== "string") {
            throw new BackupError("Ein Icon in der Sicherung ist ungueltig.");
        }
        iconPaths.add(icon.path);
    }
    for (const link of links) {
        ensureWebUrl(link.url);
        if (link.icon_path && !iconPaths.has(safeIconPath(link.icon_path))) {
            throw new BackupError("Ein Link verweist auf ein Icon, das in der Sicherung fehlt.");
        }
    }

    return { users, devices, pages, sections, links, icons: backup.icons };
}

function replaceDatabaseContents(db, data) {
    const insert = {
        users: db.prepare(`
            INSERT INTO users (id, username, display_name, password_hash, role, active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `),
        devices: db.prepare(`
            INSERT INTO trusted_devices
                (id, user_id, token_hash, device_name, user_agent, created_at, last_used_at, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `),
        pages: db.prepare(`
            INSERT INTO pages (id, slug, title, description, sort_order, visible, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `),
        sections: db.prepare(`
            INSERT INTO sections (id, page_id, title, sort_order) VALUES (?, ?, ?, ?)
        `),
        links: db.prepare(`
            INSERT INTO links (id, section_id, name, url, icon_path, disabled, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
    };

    db.exec("BEGIN");
    try {
        db.exec(`
            DELETE FROM trusted_devices;
            DELETE FROM links;
            DELETE FROM sections;
            DELETE FROM pages;
            DELETE FROM users;
        `);
        for (const row of data.users) {
            insert.users.run(row.id, row.username, row.display_name, row.password_hash, row.role, row.active, row.created_at);
        }
        for (const row of data.devices) {
            insert.devices.run(
                row.id,
                row.user_id,
                row.token_hash,
                row.device_name,
                row.user_agent,
                row.created_at,
                row.last_used_at,
                row.expires_at
            );
        }
        for (const row of data.pages) {
            insert.pages.run(row.id, row.slug, row.title, row.description, row.sort_order, row.visible, row.created_at);
        }
        for (const row of data.sections) {
            insert.sections.run(row.id, row.page_id, row.title, row.sort_order);
        }
        for (const row of data.links) {
            insert.links.run(row.id, row.section_id, row.name, row.url, row.icon_path, row.disabled, row.sort_order);
        }
        db.exec("COMMIT");
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}

module.exports = {
    BackupError,
    createBackup,
    replaceDatabaseContents,
    validateBackupDocument
};
