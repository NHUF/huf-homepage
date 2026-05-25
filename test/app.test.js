"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createApp } = require("../src/app");

async function startApplication(t, options = {}) {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "huf-homepage-test-"));
    const context = await createApp({
        rootDir: path.resolve(__dirname, ".."),
        dataDir,
        secureCookies: false,
        ...options
    });
    const server = await new Promise((resolve) => {
        const active = context.app.listen(0, "127.0.0.1", () => resolve(active));
    });
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;

    t.after(async () => {
        await new Promise((resolve) => server.close(resolve));
        context.close();
        await fs.rm(dataDir, { recursive: true, force: true });
    });

    return { baseUrl };
}

function cookieFrom(response) {
    return response.headers.get("set-cookie").split(";")[0];
}

function csrfFrom(html) {
    const match = html.match(/name="_csrf" value="([^"]+)"/);
    assert.ok(match, "CSRF token should be present in authenticated pages");
    return match[1];
}

async function setupAdmin(baseUrl) {
    const response = await fetch(`${baseUrl}/setup`, {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({
            displayName: "Admin",
            username: "admin",
            password: "very-secure-password",
            passwordConfirm: "very-secure-password",
            deviceName: "Testgeraet"
        })
    });
    assert.equal(response.status, 302);
    return cookieFrom(response);
}

test("setup issues a persistent device login and starts without published private content", async (t) => {
    const { baseUrl } = await startApplication(t);

    const login = await fetch(`${baseUrl}/login`);
    assert.match(await login.text(), /Ersten Administrator einrichten/);

    const cookie = await setupAdmin(baseUrl);
    const homeResponse = await fetch(`${baseUrl}/`, {
        headers: { cookie }
    });
    assert.equal(homeResponse.status, 200);
    const home = await homeResponse.text();
    assert.match(home, /Willkommen, Admin/);
    assert.match(home, /Noch keine Seiten vorhanden/);
    assert.doesNotMatch(home, /\/page\//);
});

test("admin creates pages and links while uploaded SVG icons are normalized to WebP", async (t) => {
    const { baseUrl } = await startApplication(t);
    const cookie = await setupAdmin(baseUrl);

    let response = await fetch(`${baseUrl}/admin`, { headers: { cookie } });
    const csrf = csrfFrom(await response.text());

    response = await fetch(`${baseUrl}/admin/pages`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: new URLSearchParams({
            _csrf: csrf,
            title: "Labor",
            slug: "labor",
            description: "Testseite"
        })
    });
    assert.equal(response.status, 302);
    const pageLocation = response.headers.get("location");
    const pageId = pageLocation.match(/\/admin\/pages\/(\d+)/)[1];

    response = await fetch(`${baseUrl}/admin/sections`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: new URLSearchParams({
            _csrf: csrf,
            pageId,
            title: "Systeme"
        })
    });
    assert.equal(response.status, 302);

    response = await fetch(`${baseUrl}/admin/pages/${pageId}`, { headers: { cookie } });
    const editor = await response.text();
    const sectionId = editor.match(/name="sectionId" value="(\d+)"/)[1];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#60a5fa"/></svg>';

    response = await fetch(`${baseUrl}/admin/links`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: new URLSearchParams({
            _csrf: csrf,
            sectionId,
            name: "Dashboard",
            url: "https://example.test/dashboard",
            sortOrder: "1",
            iconData: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
        })
    });
    assert.equal(response.status, 302);

    response = await fetch(`${baseUrl}/page/labor`, { headers: { cookie } });
    const rendered = await response.text();
    assert.match(rendered, /Dashboard/);
    const iconPath = rendered.match(/src="(\/icons\/dashboard-[^"]+\.webp)"/)[1];

    response = await fetch(`${baseUrl}${iconPath}`, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/webp");

    response = await fetch(`${baseUrl}${iconPath}`, { redirect: "manual" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/login");
});

test("state-changing admin actions reject requests without the device CSRF token", async (t) => {
    const { baseUrl } = await startApplication(t);
    const cookie = await setupAdmin(baseUrl);

    const response = await fetch(`${baseUrl}/admin/pages`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: new URLSearchParams({ title: "Nicht erlaubt", slug: "verboten" })
    });
    assert.equal(response.status, 403);
});

test("regular users receive remembered devices, remain outside administration, and can revoke access", async (t) => {
    const { baseUrl } = await startApplication(t);
    const adminCookie = await setupAdmin(baseUrl);
    let response = await fetch(`${baseUrl}/admin`, { headers: { cookie: adminCookie } });
    const adminCsrf = csrfFrom(await response.text());

    response = await fetch(`${baseUrl}/admin/users`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie: adminCookie },
        body: new URLSearchParams({
            _csrf: adminCsrf,
            displayName: "Gast",
            username: "gast",
            password: "guest-password-2026",
            role: "user"
        })
    });
    assert.equal(response.status, 302);

    response = await fetch(`${baseUrl}/login`, {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({
            username: "gast",
            password: "guest-password-2026",
            deviceName: "Gast Notebook"
        })
    });
    const userCookie = cookieFrom(response);
    assert.equal(response.status, 302);

    response = await fetch(`${baseUrl}/`, { headers: { cookie: userCookie } });
    assert.match(await response.text(), /Willkommen, Gast/);
    response = await fetch(`${baseUrl}/admin`, { headers: { cookie: userCookie } });
    assert.equal(response.status, 403);

    response = await fetch(`${baseUrl}/account`, { headers: { cookie: userCookie } });
    const account = await response.text();
    const csrf = csrfFrom(account);
    const deviceId = account.match(/\/account\/devices\/(\d+)\/revoke/)[1];
    assert.match(account, /Gast Notebook/);

    response = await fetch(`${baseUrl}/account/devices/${deviceId}/revoke`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie: userCookie },
        body: new URLSearchParams({ _csrf: csrf })
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/login");

    response = await fetch(`${baseUrl}/`, {
        redirect: "manual",
        headers: { cookie: userCookie }
    });
    assert.equal(response.headers.get("location"), "/login");
});

test("backup and restore preserve dynamic pages and converted icons", async (t) => {
    const { baseUrl } = await startApplication(t);
    let cookie = await setupAdmin(baseUrl);
    let response = await fetch(`${baseUrl}/admin`, { headers: { cookie } });
    const csrf = csrfFrom(await response.text());

    response = await fetch(`${baseUrl}/admin/pages`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: new URLSearchParams({ _csrf: csrf, title: "Privat", slug: "privat", description: "Meine Daten" })
    });
    const pageId = response.headers.get("location").match(/\/admin\/pages\/(\d+)/)[1];
    await fetch(`${baseUrl}/admin/sections`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: new URLSearchParams({ _csrf: csrf, pageId, title: "Links" })
    });
    response = await fetch(`${baseUrl}/admin/pages/${pageId}`, { headers: { cookie } });
    const sectionId = (await response.text()).match(/name="sectionId" value="(\d+)"/)[1];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="10" fill="#4ade80"/></svg>';
    await fetch(`${baseUrl}/admin/links`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: new URLSearchParams({
            _csrf: csrf,
            sectionId,
            name: "Eigener Link",
            url: "https://private.example.test",
            iconData: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
        })
    });

    response = await fetch(`${baseUrl}/admin/system/backup`, { headers: { cookie } });
    assert.equal(response.status, 200);
    const backupText = await response.text();
    assert.match(backupText, /private\.example\.test/);
    assert.match(backupText, /"icons": \[/);

    const unsafeBackup = JSON.parse(backupText);
    unsafeBackup.tables.links[0].url = "javascript:alert(1)";
    const unsafeForm = new FormData();
    unsafeForm.set("_csrf", csrf);
    unsafeForm.set("backup", new Blob([JSON.stringify(unsafeBackup)], { type: "application/json" }), "unsafe.json");
    response = await fetch(`${baseUrl}/admin/system/restore`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: unsafeForm
    });
    assert.match(response.headers.get("location"), /ungueltige%20Link-Adresse/);

    response = await fetch(`${baseUrl}/admin/pages/${pageId}/delete`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: new URLSearchParams({ _csrf: csrf })
    });
    assert.equal(response.status, 302);

    const form = new FormData();
    form.set("_csrf", csrf);
    form.set("backup", new Blob([backupText], { type: "application/json" }), "backup.json");
    response = await fetch(`${baseUrl}/admin/system/restore`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: form
    });
    assert.equal(response.status, 302);
    assert.match(response.headers.get("location"), /^\/login\?notice=/);

    response = await fetch(`${baseUrl}/login`, {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({
            username: "admin",
            password: "very-secure-password",
            deviceName: "Restore Testgeraet"
        })
    });
    cookie = cookieFrom(response);
    response = await fetch(`${baseUrl}/page/privat`, { headers: { cookie } });
    const restored = await response.text();
    assert.match(restored, /Eigener Link/);
    const restoredIconPath = restored.match(/src="(\/icons\/eigener-link-[^"]+\.webp)"/)[1];
    response = await fetch(`${baseUrl}${restoredIconPath}`, { headers: { cookie } });
    assert.equal(response.headers.get("content-type"), "image/webp");
});

test("an installed administrator can request the prepared server update service", async (t) => {
    let updateRequests = 0;
    const { baseUrl } = await startApplication(t, {
        updatesEnabled: true,
        requestUpdate: async () => {
            updateRequests += 1;
        }
    });
    const cookie = await setupAdmin(baseUrl);
    let response = await fetch(`${baseUrl}/admin`, { headers: { cookie } });
    const csrf = csrfFrom(await response.text());

    response = await fetch(`${baseUrl}/admin/system/update`, {
        method: "POST",
        redirect: "manual",
        headers: { cookie },
        body: new URLSearchParams({ _csrf: csrf })
    });
    assert.equal(response.status, 302);
    assert.equal(updateRequests, 1);
    assert.match(response.headers.get("location"), /Update%20gestartet/);
});
