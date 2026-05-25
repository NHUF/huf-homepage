#!/usr/bin/env bash
set -Eeuo pipefail

REPOSITORY="${HUF_HOMEPAGE_REPOSITORY:-NHUF/huf-homepage}"
APP_ROOT="/opt/huf-homepage"
APP_DIR="${APP_ROOT}/app"
DATA_DIR="/var/lib/huf-homepage"
CONFIG_DIR="/etc/huf-homepage"
CONFIG_FILE="${CONFIG_DIR}/homepage.env"
SERVICE_USER="hufhomepage"
ARCHIVE_URL="https://github.com/${REPOSITORY}/releases/latest/download/huf-homepage.tar.gz"

if [[ "${EUID}" -ne 0 ]]; then
    echo "Bitte als root ausfuehren, zum Beispiel: curl -fsSL <installer-url> | sudo bash"
    exit 1
fi

if [[ ! -f /etc/os-release ]]; then
    echo "Diese Installation erwartet Ubuntu oder Debian mit systemd."
    exit 1
fi

. /etc/os-release
case "${ID:-}" in
    ubuntu|debian) ;;
    *)
        echo "Nicht unterstuetztes Betriebssystem: ${PRETTY_NAME:-unbekannt}"
        exit 1
        ;;
esac

echo "[1/6] Systempakete vorbereiten"
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl tar

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)"
if (( NODE_MAJOR < 24 )); then
    echo "[2/6] Node.js 24 LTS installieren"
    SETUP_SCRIPT="$(mktemp)"
    curl -fsSL "https://deb.nodesource.com/setup_24.x" -o "${SETUP_SCRIPT}"
    bash "${SETUP_SCRIPT}"
    rm -f "${SETUP_SCRIPT}"
    DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
else
    echo "[2/6] Node.js $(node --version) ist bereits geeignet"
fi

if ! id "${SERVICE_USER}" >/dev/null 2>&1; then
    useradd --system --home-dir "${DATA_DIR}" --create-home --shell /usr/sbin/nologin "${SERVICE_USER}"
fi
install -d -o root -g root -m 755 "${APP_ROOT}"
install -d -o "${SERVICE_USER}" -g "${SERVICE_USER}" -m 750 "${DATA_DIR}"
install -d -o root -g "${SERVICE_USER}" -m 750 "${CONFIG_DIR}"

TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TEMP_DIR}"' EXIT
echo "[3/6] Neueste Anwendungsversion herunterladen"
curl -fsSL "${ARCHIVE_URL}" -o "${TEMP_DIR}/huf-homepage.tar.gz"
mkdir -p "${TEMP_DIR}/app"
tar -xzf "${TEMP_DIR}/huf-homepage.tar.gz" -C "${TEMP_DIR}/app"
test -f "${TEMP_DIR}/app/server.js"
test -f "${TEMP_DIR}/app/package-lock.json"

echo "[4/6] Produktionsabhaengigkeiten installieren"
(
    cd "${TEMP_DIR}/app"
    npm ci --omit=dev --no-audit --no-fund
)

if [[ ! -f "${CONFIG_FILE}" ]]; then
    cat > "${CONFIG_FILE}" <<EOF
PORT=3000
HOST=0.0.0.0
DATA_DIR=${DATA_DIR}
COOKIE_SECURE=false
TRUST_DEVICE_DAYS=3650
WEB_UPDATES_ENABLED=true
EOF
    chown root:"${SERVICE_USER}" "${CONFIG_FILE}"
    chmod 640 "${CONFIG_FILE}"
fi

echo "[5/6] Dienst und sicheren Web-Updater einrichten"
systemctl stop huf-homepage.service 2>/dev/null || true
rm -rf "${APP_DIR}.previous"
if [[ -d "${APP_DIR}" ]]; then
    mv "${APP_DIR}" "${APP_DIR}.previous"
fi
mv "${TEMP_DIR}/app" "${APP_DIR}"
chown -R root:root "${APP_DIR}"
chmod 755 "${APP_DIR}"

install -o root -g root -m 755 "${APP_DIR}/deploy/update.sh" /usr/local/sbin/huf-homepage-update

cat > /etc/systemd/system/huf-homepage.service <<EOF
[Unit]
Description=Huf Homepage
After=network.target

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${CONFIG_FILE}
ExecStart=/usr/bin/node --env-file-if-exists=${CONFIG_FILE} ${APP_DIR}/server.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=${DATA_DIR}

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/huf-homepage-update.service <<EOF
[Unit]
Description=Install latest Huf Homepage release
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/huf-homepage-update
EOF

cat > /etc/sudoers.d/huf-homepage-update <<EOF
${SERVICE_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl start --no-block huf-homepage-update.service
EOF
chmod 440 /etc/sudoers.d/huf-homepage-update
visudo -cf /etc/sudoers.d/huf-homepage-update >/dev/null

systemctl daemon-reload
systemctl enable --now huf-homepage.service
rm -rf "${APP_DIR}.previous"

echo "[6/6] Installation abgeschlossen"
ADDRESS="$(hostname -I 2>/dev/null | awk '{print $1}')"
if [[ -z "${ADDRESS}" ]]; then
    ADDRESS="SERVER-IP"
fi
echo
echo "Homepage eingerichtet:"
echo "  http://${ADDRESS}:3000/setup"
echo
echo "Nach Einrichtung eines HTTPS-Reverse-Proxys setzen Sie in ${CONFIG_FILE}:"
echo "  COOKIE_SECURE=true"
echo "und starten den Dienst neu:"
echo "  sudo systemctl restart huf-homepage"
