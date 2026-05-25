"use strict";

function e(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function checked(value) {
    return value ? " checked" : "";
}

function csrfField(token) {
    return `<input type="hidden" name="_csrf" value="${e(token)}">`;
}

function noticeBlock(notice, kind = "success") {
    return notice ? `<div class="notice ${e(kind)}">${e(notice)}</div>` : "";
}

function layout({ title, user, pages = [], activeSlug = "", csrf = "", content, pageClass = "" }) {
    const nav = user
        ? `
            <nav class="nav" aria-label="Navigation">
                <a class="${activeSlug === "home" ? "active" : ""}" href="/">Hauptseite</a>
                ${pages.map((page) => `
                    <a class="${activeSlug === page.slug ? "active" : ""}" href="/page/${encodeURIComponent(page.slug)}">${e(page.title)}</a>
                `).join("")}
            </nav>
        `
        : "";

    const account = user
        ? `
            <div class="account-bar">
                <span>Hallo, ${e(user.display_name)}</span>
                <a href="/account">Geraete</a>
                ${user.role === "admin" ? '<a href="/admin">Verwaltung</a>' : ""}
                <form action="/logout" method="post">
                    ${csrfField(csrf)}
                    <button class="link-button" type="submit">Dieses Geraet abmelden</button>
                </form>
            </div>
        `
        : "";

    return `<!DOCTYPE html>
<html lang="de">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${e(title)} | 0nly 4 Huf</title>
    <link rel="stylesheet" href="/assets/style.css">
    <script src="/assets/client.js" defer></script>
</head>
<body class="${e(pageClass)}">
    <div class="container">
        ${account}
        ${nav}
        ${content}
    </div>
</body>
</html>`;
}

function renderLogin({ notice = "", error = "", setupAvailable = false }) {
    return layout({
        title: "Anmeldung",
        pageClass: "auth-page",
        content: `
            <main class="auth-card">
                <p class="eyebrow">0nly 4 Huf</p>
                <h1>Anmelden</h1>
                <p class="muted">Nach der erfolgreichen Anmeldung wird dieses Geraet gespeichert und bleibt angemeldet.</p>
                ${noticeBlock(notice)}
                ${noticeBlock(error, "error")}
                <form class="stack-form" action="/login" method="post">
                    <label>Benutzername
                        <input name="username" autocomplete="username" required autofocus>
                    </label>
                    <label>Passwort
                        <input name="password" type="password" autocomplete="current-password" required>
                    </label>
                    <label>Geraetename
                        <input name="deviceName" maxlength="80" placeholder="z. B. Notebook Wohnzimmer">
                    </label>
                    <button class="primary" type="submit">Anmelden und Geraet merken</button>
                </form>
                ${setupAvailable ? '<p class="auth-link"><a href="/setup">Ersten Administrator einrichten</a></p>' : ""}
            </main>
        `
    });
}

function renderSetup({ error = "" }) {
    return layout({
        title: "Einrichtung",
        pageClass: "auth-page",
        content: `
            <main class="auth-card">
                <p class="eyebrow">Ersteinrichtung</p>
                <h1>Administrator anlegen</h1>
                <p class="muted">Dieser Schritt ist nur moeglich, solange noch kein Benutzer existiert.</p>
                ${noticeBlock(error, "error")}
                <form class="stack-form" action="/setup" method="post">
                    <label>Anzeigename
                        <input name="displayName" maxlength="80" required autofocus>
                    </label>
                    <label>Benutzername
                        <input name="username" autocomplete="username" maxlength="80" required>
                    </label>
                    <label>Passwort
                        <input name="password" type="password" autocomplete="new-password" required>
                    </label>
                    <label>Passwort wiederholen
                        <input name="passwordConfirm" type="password" autocomplete="new-password" required>
                    </label>
                    <label>Name dieses Geraets
                        <input name="deviceName" maxlength="80" placeholder="z. B. Admin-PC">
                    </label>
                    <button class="primary" type="submit">Administrator erstellen</button>
                </form>
            </main>
        `
    });
}

function renderHome({ user, pages, csrf }) {
    return layout({
        title: "Hauptseite",
        user,
        pages,
        activeSlug: "home",
        csrf,
        content: `
            <header class="home-header">
                <div class="clock-card">
                    <div class="clock-time" id="clock">--:--:--</div>
                    <div class="clock-date" id="date"></div>
                </div>
                <h1 class="title">Willkommen, ${e(user.display_name)}</h1>
            </header>
            <main class="content">
                <div class="page-grid">
                    ${pages.map((page) => `
                        <a class="page-card" href="/page/${encodeURIComponent(page.slug)}">
                            <h2>${e(page.title)}</h2>
                            <p>${e(page.description || "Links anzeigen")}</p>
                        </a>
                    `).join("") || '<p class="empty-state">Noch keine Seiten vorhanden.</p>'}
                </div>
            </main>
        `
    });
}

function iconMarkup(link) {
    return link.icon_path
        ? `<img src="${e(link.icon_path)}" alt="">`
        : `<span class="fallback-icon">${e(String(link.name).slice(0, 1).toUpperCase())}</span>`;
}

function renderPage({ user, pages, page, sections, csrf }) {
    return layout({
        title: page.title,
        user,
        pages,
        activeSlug: page.slug,
        csrf,
        content: `
            <header class="content-header">
                <h1 class="title">${e(page.title)}</h1>
                ${page.description ? `<p>${e(page.description)}</p>` : ""}
            </header>
            <main class="content">
                ${sections.map((section) => `
                    <section>
                        <h2>${e(section.title)}</h2>
                        <div class="link-grid">
                            ${section.links.map((link) => `
                                <a class="link-item${link.disabled ? " disabled" : ""}" href="${e(link.url)}" target="_blank" rel="noreferrer noopener">
                                    ${iconMarkup(link)}
                                    <span>${e(link.name)}</span>
                                </a>
                            `).join("") || '<p class="empty-state">Noch keine Links.</p>'}
                        </div>
                    </section>
                `).join("") || '<p class="empty-state">Diese Seite hat noch keine Bereiche.</p>'}
            </main>
        `
    });
}

function renderAccount({ user, pages, devices, currentDeviceId, csrf, notice = "", error = "" }) {
    return layout({
        title: "Geraete und Konto",
        user,
        pages,
        csrf,
        content: `
            <header class="content-header compact">
                <h1 class="title">Konto und Geraete</h1>
                <p>Vertrauenswuerdige Geraete melden Sie automatisch an, bis Sie sie hier entfernen.</p>
            </header>
            ${noticeBlock(notice)}
            ${noticeBlock(error, "error")}
            <main class="admin-columns">
                <section class="panel">
                    <h2>Angemeldete Geraete</h2>
                    <div class="device-list">
                        ${devices.map((device) => `
                            <article class="device">
                                <div>
                                    <strong>${e(device.device_name)}</strong>
                                    ${device.id === currentDeviceId ? '<span class="badge">dieses Geraet</span>' : ""}
                                    <small>Zuletzt aktiv: ${e(formatDate(device.last_used_at))}</small>
                                    <small>Gueltig bis: ${e(formatDate(device.expires_at))}</small>
                                </div>
                                <form action="/account/devices/${device.id}/revoke" method="post">
                                    ${csrfField(csrf)}
                                    <button class="danger subtle" type="submit">Entfernen</button>
                                </form>
                            </article>
                        `).join("")}
                    </div>
                </section>
                <section class="panel">
                    <h2>Passwort aendern</h2>
                    <p class="muted">Beim Aendern werden alle anderen Geraete abgemeldet.</p>
                    <form class="stack-form" action="/account/password" method="post">
                        ${csrfField(csrf)}
                        <label>Aktuelles Passwort
                            <input name="currentPassword" type="password" autocomplete="current-password" required>
                        </label>
                        <label>Neues Passwort
                            <input name="password" type="password" autocomplete="new-password" required>
                        </label>
                        <label>Neues Passwort wiederholen
                            <input name="passwordConfirm" type="password" autocomplete="new-password" required>
                        </label>
                        <button class="primary" type="submit">Passwort speichern</button>
                    </form>
                </section>
            </main>
        `
    });
}

function renderAdmin({
    user,
    pages,
    adminPages,
    users,
    applicationVersion,
    updatesEnabled,
    csrf,
    notice = "",
    error = ""
}) {
    return layout({
        title: "Verwaltung",
        user,
        pages,
        csrf,
        content: `
            <header class="content-header compact">
                <h1 class="title">Verwaltung</h1>
                <p>Seiten, Benutzer und deren Zugang zentral verwalten.</p>
            </header>
            ${noticeBlock(notice)}
            ${noticeBlock(error, "error")}
            <main class="admin-columns">
                <section class="panel">
                    <h2>Seiten</h2>
                    <div class="admin-list">
                        ${adminPages.map((page) => `
                            <a class="admin-row" href="/admin/pages/${page.id}">
                                <span><strong>${e(page.title)}</strong><small>/${e(page.slug)} &middot; ${page.link_count} Links</small></span>
                                <span class="badge">${page.visible ? "sichtbar" : "verborgen"}</span>
                            </a>
                        `).join("")}
                    </div>
                    <h3>Neue Seite</h3>
                    <form class="stack-form" action="/admin/pages" method="post">
                        ${csrfField(csrf)}
                        <label>Titel<input name="title" maxlength="100" required></label>
                        <label>Adresse / Slug<input name="slug" maxlength="80" placeholder="z. B. arbeit" required></label>
                        <label>Beschreibung<input name="description" maxlength="180"></label>
                        <button class="primary" type="submit">Seite erstellen</button>
                    </form>
                </section>
                <section class="panel">
                    <h2>Benutzer</h2>
                    <div class="user-list">
                        ${users.map((account) => `
                            <article class="user-row">
                                <div>
                                    <strong>${e(account.display_name)}</strong>
                                    <small>${e(account.username)} &middot; ${e(account.role)} &middot; ${account.device_count} Geraete</small>
                                </div>
                                <form action="/admin/users/${account.id}/toggle" method="post">
                                    ${csrfField(csrf)}
                                    <input type="hidden" name="active" value="${account.active ? "0" : "1"}">
                                    <button class="subtle" type="submit"${account.id === user.id ? " disabled" : ""}>${account.active ? "Sperren" : "Aktivieren"}</button>
                                </form>
                                <form class="reset-form" action="/admin/users/${account.id}/password" method="post">
                                    ${csrfField(csrf)}
                                    <input name="password" type="password" placeholder="Neues Passwort" required>
                                    <button class="subtle" type="submit">Zuruecksetzen</button>
                                </form>
                            </article>
                        `).join("")}
                    </div>
                    <h3>Neuer Benutzer</h3>
                    <form class="stack-form" action="/admin/users" method="post">
                        ${csrfField(csrf)}
                        <label>Anzeigename<input name="displayName" maxlength="80" required></label>
                        <label>Benutzername<input name="username" maxlength="80" required></label>
                        <label>Passwort<input name="password" type="password" required></label>
                        <label>Rolle
                            <select name="role">
                                <option value="user">Benutzer</option>
                                <option value="admin">Administrator</option>
                            </select>
                        </label>
                        <button class="primary" type="submit">Benutzer erstellen</button>
                    </form>
                </section>
                <section class="panel system-panel">
                    <h2>System</h2>
                    <div class="system-grid">
                        <div>
                            <h3>Backup</h3>
                            <p class="muted">Exportiert Benutzer, Geraete, Seiten, Links und Bilder. Die Datei enthaelt private Daten und Passwort-Hashes; bitte sicher verwahren.</p>
                            <a class="button-link primary" href="/admin/system/backup">Backup herunterladen</a>
                        </div>
                        <div>
                            <h3>Wiederherstellen</h3>
                            <p class="muted">Ersetzt alle vorhandenen Inhalte und Anmeldungen durch eine zuvor exportierte Sicherung.</p>
                            <form class="stack-form" action="/admin/system/restore" method="post" enctype="multipart/form-data" data-confirm="Vorhandene Daten durch dieses Backup ersetzen?">
                                ${csrfField(csrf)}
                                <label>Backup-Datei<input name="backup" type="file" accept="application/json,.json" required></label>
                                <button class="danger" type="submit">Backup wiederherstellen</button>
                            </form>
                        </div>
                        <div>
                            <h3>Updates</h3>
                            <p class="muted">Installierte Version: ${e(applicationVersion)}. Updates installieren jeweils das neueste GitHub-Release; die Daten bleiben erhalten.</p>
                            ${updatesEnabled ? `
                                <form action="/admin/system/update" method="post" data-confirm="Jetzt das neueste Release installieren? Die Seite wird kurz neu gestartet.">
                                    ${csrfField(csrf)}
                                    <button class="primary" type="submit">Update jetzt installieren</button>
                                </form>
                            ` : '<p class="badge">Nur bei Server-Installation aktiv</p>'}
                        </div>
                    </div>
                </section>
            </main>
        `
    });
}

function linkEditor(link, section, csrf) {
    const endpoint = link ? `/admin/links/${link.id}` : "/admin/links";
    const prefix = link ? `link-${link.id}` : `new-${section.id}`;
    return `
        <form class="link-editor" action="${endpoint}" method="post" data-icon-form>
            ${csrfField(csrf)}
            <input type="hidden" name="sectionId" value="${section.id}">
            <input type="hidden" name="iconData">
            <label>Name<input name="name" maxlength="100" value="${e(link?.name)}" required></label>
            <label>URL<input name="url" type="url" value="${e(link?.url)}" required></label>
            <label>Sortierung<input name="sortOrder" type="number" value="${e(link?.sort_order ?? 0)}"></label>
            <label class="check"><input name="disabled" type="checkbox"${checked(link?.disabled)}> Deaktiviert</label>
            <label>Icon (PNG, JPG, SVG, WebP, GIF, AVIF oder TIFF)
                <input name="${prefix}-icon" type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp,image/gif,image/avif,image/tiff" data-icon-input>
            </label>
            <div class="icon-preview" data-icon-preview>${link ? iconMarkup(link) : ""}</div>
            <button class="primary" type="submit">${link ? "Link speichern" : "Link hinzufuegen"}</button>
        </form>
    `;
}

function renderAdminPage({ user, pages, page, sections, csrf, notice = "", error = "" }) {
    return layout({
        title: `${page.title} bearbeiten`,
        user,
        pages,
        csrf,
        content: `
            <header class="content-header compact">
                <a class="back-link" href="/admin">&larr; Verwaltung</a>
                <h1 class="title">${e(page.title)} bearbeiten</h1>
            </header>
            ${noticeBlock(notice)}
            ${noticeBlock(error, "error")}
            <main class="editor-layout">
                <section class="panel">
                    <h2>Seiteneinstellungen</h2>
                    <form class="stack-form" action="/admin/pages/${page.id}" method="post">
                        ${csrfField(csrf)}
                        <label>Titel<input name="title" value="${e(page.title)}" maxlength="100" required></label>
                        <label>Adresse / Slug<input name="slug" value="${e(page.slug)}" maxlength="80" required></label>
                        <label>Beschreibung<input name="description" value="${e(page.description)}" maxlength="180"></label>
                        <label>Sortierung<input name="sortOrder" type="number" value="${e(page.sort_order)}"></label>
                        <label class="check"><input name="visible" type="checkbox"${checked(page.visible)}> In Navigation anzeigen</label>
                        <button class="primary" type="submit">Seite speichern</button>
                    </form>
                    <form class="delete-form" action="/admin/pages/${page.id}/delete" method="post" data-confirm="Diese Seite und alle Links wirklich loeschen?">
                        ${csrfField(csrf)}
                        <button class="danger" type="submit">Seite loeschen</button>
                    </form>
                    <h3>Neuer Bereich</h3>
                    <form class="inline-form" action="/admin/sections" method="post">
                        ${csrfField(csrf)}
                        <input type="hidden" name="pageId" value="${page.id}">
                        <input name="title" maxlength="100" placeholder="z. B. Service" required>
                        <button class="primary" type="submit">Hinzufuegen</button>
                    </form>
                </section>
                <div class="sections-editor">
                    ${sections.map((section) => `
                        <section class="panel section-editor">
                            <form class="section-title" action="/admin/sections/${section.id}" method="post">
                                ${csrfField(csrf)}
                                <input name="title" value="${e(section.title)}" maxlength="100" required>
                                <input name="sortOrder" type="number" value="${e(section.sort_order)}" aria-label="Sortierung">
                                <button class="subtle" type="submit">Bereich speichern</button>
                            </form>
                            <form class="delete-form small" action="/admin/sections/${section.id}/delete" method="post" data-confirm="Bereich samt Links loeschen?">
                                ${csrfField(csrf)}
                                <button class="danger subtle" type="submit">Bereich loeschen</button>
                            </form>
                            <div class="link-edit-grid">
                                ${section.links.map((link) => `
                                    <article class="editor-card">
                                        ${linkEditor(link, section, csrf)}
                                        <form action="/admin/links/${link.id}/delete" method="post" data-confirm="Diesen Link loeschen?">
                                            ${csrfField(csrf)}
                                            <button class="danger subtle" type="submit">Link loeschen</button>
                                        </form>
                                    </article>
                                `).join("")}
                                <article class="editor-card add-card">
                                    <h3>Neuer Link</h3>
                                    ${linkEditor(null, section, csrf)}
                                </article>
                            </div>
                        </section>
                    `).join("") || '<section class="panel"><p class="empty-state">Legen Sie zuerst einen Bereich an.</p></section>'}
                </div>
            </main>
        `
    });
}

function formatDate(value) {
    return new Intl.DateTimeFormat("de-AT", {
        dateStyle: "medium",
        timeStyle: "short"
    }).format(new Date(value));
}

module.exports = {
    renderAccount,
    renderAdmin,
    renderAdminPage,
    renderHome,
    renderLogin,
    renderPage,
    renderSetup
};
