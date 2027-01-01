#!/usr/bin/env bash
# Install Workstation as a service on a Linux server with systemd:
#
#   curl -fsSL <this file's URL> | sudo bash
#   sudo bash install.sh [--port 8080] [--from <dir of .tgz files>]
#
# It installs @flow-state-dev/workstation with npm in /opt/workstation, makes a `workstation` system user and its
# folder at /var/lib/workstation/app (a git repository the team works in, trusted with `flow-state init --trust`),
# gives the sign-in a password (printed once; only its hash is kept, in root's /etc/workstation/serve.env),
# and runs `flow-state serve` as the `workstation` service. Run it again to upgrade: the folder, the keys and
# the password are kept, those of the older `teammates` service too. A folder from before Workstation's .flow-state/ layout is refused by name.
#
# The service starts once /etc/workstation/serve.env (root's, outside the app folder) says how the
# password reaches it: WORKSTATION_SECURE_COOKIE=1 (HTTPS in front) or WORKSTATION_ALLOW_HTTP=1 (plain
# HTTP, on a network you trust). Until then it is installed but not started, and the output says so.
#
# Needs: root, Node 24 or later, npm and git. Set model keys after, on the Settings screen, or in the
# app folder's key file, /var/lib/workstation/app/.flow-state/.env (keys are per install; the service
# user's own ~/.flow-state/ holds no keys).
set -euo pipefail

PORT=8080
FROM=""
SERVICE_USER=workstation
HOME_DIR=/var/lib/workstation
APP_DIR="$HOME_DIR/app"
UNIT=/etc/systemd/system/workstation.service
# The service's own settings, root's: anything that can write the app folder can't change them.
SERVE_ENV=/etc/workstation/serve.env
INSTALL_DIR=/opt/workstation

say() { printf '%s\n' "$*"; }
fail() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:-}"; shift 2 ;;
    --from) FROM="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown option $1 (try --help)" ;;
  esac
done

[[ "$PORT" =~ ^[0-9]+$ ]] || fail "--port must be a number, not \"$PORT\""
if [ -n "$FROM" ]; then FROM="$(cd "$FROM" && pwd)" || fail "no folder $FROM"; fi
[ "$(id -u)" -eq 0 ] || fail "run it as root: sudo bash install.sh"
command -v node >/dev/null || fail "Node isn't installed. Install Node 24 or later (https://nodejs.org/en/download), then run this again."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 24 ] || fail "Workstation needs Node 24 or later; this machine has $(node --version)."
command -v npm >/dev/null || fail "npm isn't installed (it comes with Node)."
command -v git >/dev/null || fail "git isn't installed. Install it (apt-get install git, dnf install git), then run this again."

# An install from before the app was called Workstation keeps its user and its folder, since its trust and its
# git worktrees name them by path. Its service is replaced below, once everything is ready to take over.
OLD_UNIT=/etc/systemd/system/teammates.service # retired-name-refusal
OLD_ENV=/etc/teammates/serve.env # retired-name-refusal
if [ -d /var/lib/teammates/app ]; then
  SERVICE_USER=teammates
  HOME_DIR=/var/lib/teammates
  APP_DIR="$HOME_DIR/app"
  say "Keeping the team in $APP_DIR."
fi

say "Installing Workstation …"
NPM_FAILED="npm couldn't install Workstation (its log is above). If it shows node-gyp, this machine needs a compiler for the SQLite module: apt-get install -y build-essential python3 (or dnf install -y gcc-c++ make python3), then run this again."
# One folder of its own, as the Docker image has: the package and every package it needs, side by side.
mkdir -p "$INSTALL_DIR"
[ -f "$INSTALL_DIR/package.json" ] || printf '{ "name": "workstation-install", "private": true }\n' > "$INSTALL_DIR/package.json"
if [ -n "$FROM" ]; then
  compgen -G "$FROM/*.tgz" >/dev/null || fail "no .tgz files in $FROM"
  (cd "$INSTALL_DIR" && npm install --omit=dev --no-audit --no-fund "$FROM"/*.tgz) || fail "$NPM_FAILED"
else
  (cd "$INSTALL_DIR" && npm install --omit=dev --no-audit --no-fund @flow-state-dev/workstation@latest) || fail "$NPM_FAILED"
fi
ln -sf "$INSTALL_DIR/node_modules/.bin/flow-state" /usr/local/bin/flow-state
BIN=/usr/local/bin/flow-state
say "  Workstation $("$BIN" --version), command at $BIN"

if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "$HOME_DIR" --shell "$(command -v nologin || echo /bin/false)" "$SERVICE_USER"
fi
mkdir -p "$HOME_DIR"
chown "$SERVICE_USER:" "$HOME_DIR"
as_service() { runuser -u "$SERVICE_USER" -- "$@"; }

# Made once, here, where it is confirmed. `init` makes the folder a git repository when none holds
# it, and a .git already there is left as it is. A folder on the old layout stops this with init's
# refusal, naming what to move, and nothing written.
if [ ! -f "$APP_DIR/.flow-state/settings.json" ]; then
  as_service "$BIN" init "$APP_DIR" --trust >/dev/null || fail "flow-state init refused $APP_DIR (its reason is above)."
  say "  Made the folder $APP_DIR"
fi

if [ ! -f "$SERVE_ENV" ] && [ -f "$OLD_ENV" ]; then
  mkdir -p "$(dirname "$SERVE_ENV")"
  (umask 077 && sed 's/TEAMMATES_/WORKSTATION_/g; s/teammates hash-password/flow-state hash-password/; s/restart teammates/restart workstation/' "$OLD_ENV" > "$SERVE_ENV") # retired-name-refusal
  say "  Kept the sign-in password and settings from $OLD_ENV, now in $SERVE_ENV"
fi
if [ ! -f "$SERVE_ENV" ]; then
  mkdir -p "$(dirname "$SERVE_ENV")"
  (umask 077 && cat > "$SERVE_ENV" <<'ENV'
# The workstation service's start-up environment. Workstation reads these only from here, never from a
# key file (the folder's .flow-state/.env). After a change: systemctl restart workstation (it signs everyone out).
#
# The sign-in password's hash; the server never holds the password. A new one, from a password of at
# least 10 characters: flow-state hash-password, then replace the WORKSTATION_PASSWORD_HASH line below.
#
# How the password reaches the service. Uncomment one:
# WORKSTATION_SECURE_COOKIE=1   # HTTPS is in front of it (Caddy, nginx)
# WORKSTATION_ALLOW_HTTP=1      # plain HTTP, on a network you trust: the password crosses it unencrypted
# WORKSTATION_TRUST_PROXY=1     # with a proxy on this machine: wrong passwords count against each client's address
# WORKSTATION_ADDRESS=https://   # the address you open it at: signing in to a plugin's service comes back there
ENV
  )
fi
chown root:root "$SERVE_ENV"
chmod 600 "$SERVE_ENV"

# A password of 24 characters, shown once here; only its hash is written down.
PASSWORD=""
if ! grep -q '^WORKSTATION_PASSWORD_HASH=' "$SERVE_ENV"; then
  PASSWORD="$(node -e "process.stdout.write(require('node:crypto').randomBytes(18).toString('base64url'))")"
  HASH="$(printf '%s\n' "$PASSWORD" | "$BIN" hash-password)" || fail "couldn't hash the sign-in password"
  printf 'WORKSTATION_PASSWORD_HASH=%s\n' "$HASH" >> "$SERVE_ENV"
fi

if [ -e "$OLD_UNIT" ]; then
  if [ -d /run/systemd/system ]; then systemctl disable --now teammates; fi
  rm -f "$OLD_UNIT"
  say "  The workstation service takes over from the teammates one."
fi

cat > "$UNIT" <<UNIT
[Unit]
Description=Workstation
Documentation=https://www.npmjs.com/package/@flow-state-dev/workstation
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SERVICE_USER
Group=$SERVICE_USER
WorkingDirectory=$HOME_DIR
Environment=NODE_ENV=production
Environment=PATH=$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin
# systemd reads it as root, before dropping to the service user.
EnvironmentFile=$SERVE_ENV
ExecStart=$BIN serve $APP_DIR --port $PORT
Restart=on-failure
RestartSec=5
# A start serve refuses (exit 2: no password, or plain HTTP not chosen) waits for the operator.
RestartPreventExitStatus=2
# The server drains its running work before it stops.
KillSignal=SIGTERM
TimeoutStopSec=30
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
UNIT

# `flow-state serve` listens on every interface, so it refuses plain HTTP until its environment says
# HTTPS is in front (WORKSTATION_SECURE_COOKIE=1) or plain HTTP is allowed (WORKSTATION_ALLOW_HTTP=1).
# It reads neither, nor WORKSTATION_TRUST_PROXY, from a key file.
CHOSEN="$(grep -E '^WORKSTATION_(SECURE_COOKIE|ALLOW_HTTP)=1$' "$SERVE_ENV" | tr '\n' ' ' || true)"
CHOOSE="  It won't take the password over plain HTTP until you choose. Uncomment one line in $SERVE_ENV:
    WORKSTATION_SECURE_COOKIE=1   HTTPS is in front of it (Caddy, nginx)
    WORKSTATION_ALLOW_HTTP=1      plain HTTP, on a network you trust: the password crosses it unencrypted"

if [ -d /run/systemd/system ]; then
  systemctl daemon-reload
  systemctl enable workstation >/dev/null 2>&1
  if [ -n "$CHOSEN" ]; then
    systemctl restart workstation
    STARTED="✓ Workstation is running as the workstation service. Logs: journalctl -u workstation -f"
  else
    STARTED="! The workstation service is installed but not started.
$CHOOSE
  then start it: systemctl restart workstation"
  fi
elif [ -n "$CHOSEN" ]; then
  STARTED="! systemd isn't running here, so the service isn't started. Start it yourself, with what $SERVE_ENV sets:
    sh -c 'set -a; . $SERVE_ENV; exec runuser -u $SERVICE_USER -- $BIN serve $APP_DIR --port $PORT'"
else
  STARTED="! systemd isn't running here, so the service isn't started.
$CHOOSE
  then run this again for the command that starts it."
fi

say ""
say "$STARTED"
say "  Open http://$(hostname -f 2>/dev/null || hostname):$PORT/ and sign in."
if [ -n "$PASSWORD" ]; then
  say "  Sign-in password: $PASSWORD"
  say "  It is shown only now: the server keeps only its hash, in $SERVE_ENV. To change it, run"
  say "  flow-state hash-password, replace that file's WORKSTATION_PASSWORD_HASH line, and restart the service."
fi
say "  Each restart of the service signs everyone out."
say "  Add a model key on the Settings screen, or in $APP_DIR/.flow-state/.env."
say "  Reached over the internet? Put HTTPS in front (Caddy, nginx) and set WORKSTATION_SECURE_COOKIE=1 in $SERVE_ENV, with"
say "  WORKSTATION_TRUST_PROXY=1 when that proxy runs on this machine, so one person's wrong passwords don't lock out everyone."
