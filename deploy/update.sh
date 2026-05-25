#!/usr/bin/env bash
set -Eeuo pipefail

REPOSITORY="${HUF_HOMEPAGE_REPOSITORY:-NHUF/huf-homepage}"
APP_DIR="/opt/huf-homepage/app"
SERVICE="huf-homepage.service"
ARCHIVE_URL="https://github.com/${REPOSITORY}/releases/latest/download/huf-homepage.tar.gz"
LOCK_FILE="/run/lock/huf-homepage-update.lock"

if [[ "${EUID}" -ne 0 ]]; then
    echo "Das Update muss als root gestartet werden."
    exit 1
fi

exec 9>"${LOCK_FILE}"
flock -n 9 || {
    echo "Ein Update laeuft bereits."
    exit 0
}

TEMP_DIR="$(mktemp -d)"
PREVIOUS_DIR="${APP_DIR}.previous"
cleanup() {
    rm -rf "${TEMP_DIR}"
}
rollback() {
    local code=$?
    if [[ -d "${PREVIOUS_DIR}" ]]; then
        rm -rf "${APP_DIR}"
        mv "${PREVIOUS_DIR}" "${APP_DIR}"
        systemctl start "${SERVICE}" || true
    fi
    cleanup
    exit "${code}"
}
trap cleanup EXIT

echo "Neueste Version von ${REPOSITORY} herunterladen"
curl -fsSL "${ARCHIVE_URL}" -o "${TEMP_DIR}/huf-homepage.tar.gz"
mkdir -p "${TEMP_DIR}/app"
tar -xzf "${TEMP_DIR}/huf-homepage.tar.gz" -C "${TEMP_DIR}/app"
test -f "${TEMP_DIR}/app/server.js"
test -f "${TEMP_DIR}/app/package-lock.json"

(
    cd "${TEMP_DIR}/app"
    npm ci --omit=dev --no-audit --no-fund
)

systemctl stop "${SERVICE}"
rm -rf "${PREVIOUS_DIR}"
mv "${APP_DIR}" "${PREVIOUS_DIR}"
trap rollback ERR
mv "${TEMP_DIR}/app" "${APP_DIR}"
chown -R root:root "${APP_DIR}"
chmod 755 "${APP_DIR}"
install -o root -g root -m 755 "${APP_DIR}/deploy/update.sh" /usr/local/sbin/huf-homepage-update
systemctl start "${SERVICE}"
rm -rf "${PREVIOUS_DIR}"
trap - ERR
echo "Huf Homepage wurde erfolgreich aktualisiert."
