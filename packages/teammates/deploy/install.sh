#!/usr/bin/env bash
# Install Teammates as a service on a Linux server with systemd:
#
#   curl -fsSL <this file's URL> | sudo bash
#   sudo bash install.sh [--port 8080] [--from <dir of .tgz files>]
#
# It installs @flow-state-dev/teammates with npm in /opt/teammates, makes a `teammates` system user and an app folder
# at /var/lib/teammates/app, gives the sign-in a password (printed once, kept in the app folder's
# .env.local), and runs `teammates serve` as the `teammates` service. Run it again to upgrade: the
# app folder, its keys and its kits are kept.
#
# Needs: root, Node 24 or later, npm and git. Set model keys after, on the Settings screen, or in
# /var/lib/teammates/app/.env.local.
set -euo pipefail

PORT=8080
FROM=""
SERVICE_USER=teammates
HOME_DIR=/var/lib/teammates
APP_DIR="$HOME_DIR/app"
UNIT=/etc/systemd/system/teammates.service
INSTALL_DIR=/opt/teammates

say() { printf '%s\n' "$*"; }
fail() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:-}"; shift 2 ;;
    --from) FROM="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown option $1 (try --help)" ;;
  esac
done

[[ "$PORT" =~ ^[0-9]+$ ]] || fail "--port must be a number, not \"$PORT\""
if [ -n "$FROM" ]; then FROM="$(cd "$FROM" && pwd)" || fail "no folder $FROM"; fi
[ "$(id -u)" -eq 0 ] || fail "run it as root: sudo bash install.sh"
command -v node >/dev/null || fail "Node isn't installed. Install Node 24 or later (https://nodejs.org/en/download), then run this again."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 24 ] || fail "Teammates needs Node 24 or later; this machine has $(node --version)."
command -v npm >/dev/null || fail "npm isn't installed (it comes with Node)."
command -v git >/dev/null || fail "git isn't installed. Install it (apt-get install git, dnf install git), then run this again."

say "Installing Teammates …"
NPM_FAILED="npm couldn't install Teammates (its log is above). If it shows node-gyp, this machine needs a compiler for the SQLite module: apt-get install -y build-essential python3 (or dnf install -y gcc-c++ make python3), then run this again."
# One folder of its own, as the Docker image has: the package and every package it needs, side by side.
mkdir -p "$INSTALL_DIR"
[ -f "$INSTALL_DIR/package.json" ] || printf '{ "name": "teammates-install", "private": true }\n' > "$INSTALL_DIR/package.json"
if [ -n "$FROM" ]; then
  compgen -G "$FROM/*.tgz" >/dev/null || fail "no .tgz files in $FROM"
  (cd "$INSTALL_DIR" && npm install --omit=dev --no-audit --no-fund "$FROM"/*.tgz) || fail "$NPM_FAILED"
else
  (cd "$INSTALL_DIR" && npm install --omit=dev --no-audit --no-fund @flow-state-dev/teammates@latest) || fail "$NPM_FAILED"
fi
ln -sf "$INSTALL_DIR/node_modules/.bin/teammates" /usr/local/bin/teammates
BIN=/usr/local/bin/teammates
say "  Teammates $("$BIN" --version), command at $BIN"

if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "$HOME_DIR" --shell "$(command -v nologin || echo /bin/false)" "$SERVICE_USER"
fi
mkdir -p "$HOME_DIR"
chown "$SERVICE_USER:" "$HOME_DIR"
as_service() { runuser -u "$SERVICE_USER" -- "$@"; }

if [ ! -f "$APP_DIR/teammates.json" ]; then
  as_service "$BIN" init "$APP_DIR" --yes >/dev/null
  say "  Made the app folder $APP_DIR"
fi

PASSWORD=""
if ! grep -q '^TEAMMATES_PASSWORD=' "$APP_DIR/.env.local" 2>/dev/null; then
  PASSWORD="$(node -e "process.stdout.write(require('node:crypto').randomBytes(18).toString('base64url'))")"
  as_service sh -c "umask 077 && printf 'TEAMMATES_PASSWORD=%s\n' '$PASSWORD' >> '$APP_DIR/.env.local'"
fi

cat > "$UNIT" <<UNIT
[Unit]
Description=Teammates
Documentation=https://www.npmjs.com/package/@flow-state-dev/teammates
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SERVICE_USER
Group=$SERVICE_USER
WorkingDirectory=$HOME_DIR
Environment=NODE_ENV=production
Environment=PATH=$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin
ExecStart=$BIN serve $APP_DIR --port $PORT
Restart=on-failure
RestartSec=5
# The server drains its running work before it stops.
KillSignal=SIGTERM
TimeoutStopSec=30
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
UNIT

if [ -d /run/systemd/system ]; then
  systemctl daemon-reload
  systemctl enable teammates >/dev/null 2>&1
  systemctl restart teammates
  STARTED="✓ Teammates is running as the teammates service. Logs: journalctl -u teammates -f"
else
  STARTED="! systemd isn't running here, so the service isn't started. Start it yourself with:
    runuser -u $SERVICE_USER -- $BIN serve $APP_DIR --port $PORT"
fi

say ""
say "$STARTED"
say "  Open http://$(hostname -f 2>/dev/null || hostname):$PORT/ and sign in."
if [ -n "$PASSWORD" ]; then
  say "  Sign-in password: $PASSWORD"
  say "  (kept in $APP_DIR/.env.local as TEAMMATES_PASSWORD; change it there and restart the service)"
fi
say "  Add a model key on the Settings screen, or in $APP_DIR/.env.local."
say "  Reached over the internet? Put HTTPS in front (Caddy, nginx), and add TEAMMATES_SECURE_COOKIE=1 to .env.local,"
say "  with TEAMMATES_TRUST_PROXY=1 when that proxy runs on this machine, so one person's wrong passwords don't lock out everyone."
