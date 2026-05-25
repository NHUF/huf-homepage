# Huf Homepage

Eine selbst gehostete Startseite fuer private Links mit Benutzerkonten, dauerhaft
vertrauenswuerdigen Geraeten, dynamischen Seiten und zentral konvertierten Icons.

Persoenliche Links und hochgeladene Bilder gehoeren ausschliesslich in die lokale
Datenbank oder in ein privates Backup. Das oeffentliche Repository enthaelt keine
vorkonfigurierten Nutzerdaten.

## Installation auf Ubuntu/Debian

Der Installer richtet Node.js 24, die Anwendung, einen systemd-Dienst und den
abgesicherten Update-Dienst ein. Er veraendert keine vorhandene Nginx- oder
Reverse-Proxy-Konfiguration.

```bash
curl -fsSL https://raw.githubusercontent.com/NHUF/huf-homepage/main/install.sh | sudo bash
```

Am Ende gibt der Installer die Einrichtungsadresse aus, beispielsweise:

```text
http://192.168.1.50:3000/setup
```

Dort wird der erste Administrator erstellt. Fuer den Betrieb ueber eine
HTTPS-Domain die Anwendung anschliessend per Reverse Proxy auf Port `3000`
weiterleiten und in `/etc/huf-homepage/homepage.env` einstellen:

```dotenv
COOKIE_SECURE=true
```

Danach neu starten:

```bash
sudo systemctl restart huf-homepage
```

## Verwaltung

Administratoren koennen in der Website:

- Benutzer und gespeicherte Geraete verwalten
- Seiten, Bereiche und Links dynamisch erstellen
- Icons als PNG, JPG, SVG, WebP, GIF, AVIF oder TIFF hochladen; gespeichert wird WebP
- ein vollstaendiges Backup herunterladen und auf einer anderen Installation wiederherstellen
- das neueste veroeffentlichte Release direkt ueber die Website installieren

Ein Backup enthaelt private Links, Bilder, Benutzerkonten, Passwort-Hashes und
gespeicherte Geraete. Es ist vertraulich aufzubewahren.

## Persistente Daten

Bei einer Installation durch `install.sh` werden alle persoenlichen Daten getrennt
vom Programmcode gespeichert:

```text
/var/lib/huf-homepage/homepage.sqlite
/var/lib/huf-homepage/app-secret
/var/lib/huf-homepage/icons/
```

Programmupdates ersetzen nur `/opt/huf-homepage/app` und erhalten dieses
Datenverzeichnis. Fuer einen Umzug oder ein zusaetzliches Backup eignet sich der
Export in der Admin-Oberflaeche.

## Updates und Releases

Web-Updates laden ausschliesslich das neueste GitHub-Release dieses Projekts.
Der Installer gibt dem Anwendungsbenutzer nur die Berechtigung, den fest
konfigurierten systemd-Update-Dienst zu starten.

Fuer ein neues Release im Repository eine Versionsmarke pushen:

```bash
git tag -a v1.0.1 -m "Huf Homepage v1.0.1"
git push origin main --tags
```

GitHub Actions erstellt daraus automatisch das Archiv
`huf-homepage.tar.gz`, das Installer und Web-Update verwenden.

## Lokale Entwicklung

Voraussetzung ist Node.js 24 oder neuer.

```bash
npm install
cp .env.example .env
npm start
```

Tests ausfuehren:

```bash
npm test
```
