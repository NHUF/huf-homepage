"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const sharp = require("sharp");

const ALLOWED_FORMATS = new Set(["avif", "gif", "heif", "jpeg", "jpg", "png", "svg", "tiff", "webp"]);
const MAX_ICON_BYTES = 5 * 1024 * 1024;

function safeBaseName(value) {
    return String(value || "icon")
        .normalize("NFKD")
        .replace(/[^\w -]/g, "")
        .trim()
        .replace(/\s+/g, "-")
        .toLowerCase()
        .slice(0, 40) || "icon";
}

function createIconStore({ iconsDir }) {
    async function prepare() {
        await fs.mkdir(iconsDir, { recursive: true });
    }

    async function convert(buffer, destination) {
        const image = sharp(buffer, { animated: false, limitInputPixels: 25000000 });
        const metadata = await image.metadata();
        if (!metadata.format || !ALLOWED_FORMATS.has(metadata.format)) {
            throw new Error("Dieses Icon-Format wird nicht unterstuetzt.");
        }

        await image
            .resize(96, 96, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .webp({ quality: 90 })
            .toFile(destination);
    }

    async function normalizeUpload(dataUrl, label) {
        if (!dataUrl) {
            return null;
        }
        const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
        if (!match) {
            throw new Error("Das hochgeladene Icon konnte nicht gelesen werden.");
        }

        const buffer = Buffer.from(match[2].replace(/\s/g, ""), "base64");
        if (!buffer.length || buffer.length > MAX_ICON_BYTES) {
            throw new Error("Icons duerfen maximal 5 MB gross sein.");
        }

        const outputName = `${safeBaseName(label)}-${crypto.randomUUID()}.webp`;
        await convert(buffer, path.join(iconsDir, outputName));
        return `/icons/${outputName}`;
    }

    async function removeUserIcon(iconPath) {
        if (!String(iconPath || "").startsWith("/icons/")) {
            return;
        }
        try {
            await fs.unlink(path.join(iconsDir, path.basename(iconPath)));
        } catch (error) {
            if (error.code !== "ENOENT") {
                throw error;
            }
        }
    }

    async function stageBackupIcons(icons) {
        const suffix = crypto.randomUUID();
        const stagedDir = `${iconsDir}.restore-${suffix}`;
        const previousDir = `${iconsDir}.previous-${suffix}`;
        await fs.mkdir(stagedDir, { recursive: true });

        try {
            for (const icon of icons) {
                const buffer = Buffer.from(icon.content, "base64");
                if (!buffer.length || buffer.length > MAX_ICON_BYTES) {
                    throw new Error("Ein Icon der Sicherung ist zu gross oder leer.");
                }
                await convert(buffer, path.join(stagedDir, path.basename(icon.path)));
            }
        } catch (error) {
            await fs.rm(stagedDir, { recursive: true, force: true });
            throw error;
        }

        return {
            async activate() {
                await fs.rename(iconsDir, previousDir);
                try {
                    await fs.rename(stagedDir, iconsDir);
                } catch (error) {
                    await fs.rename(previousDir, iconsDir);
                    throw error;
                }
                return {
                    async complete() {
                        await fs.rm(previousDir, { recursive: true, force: true });
                    },
                    async rollback() {
                        await fs.rm(iconsDir, { recursive: true, force: true });
                        await fs.rename(previousDir, iconsDir);
                    }
                };
            },
            async discard() {
                await fs.rm(stagedDir, { recursive: true, force: true });
            }
        };
    }

    return {
        normalizeUpload,
        prepare,
        removeUserIcon,
        stageBackupIcons
    };
}

module.exports = {
    createIconStore
};
