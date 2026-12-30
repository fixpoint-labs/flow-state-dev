#!/bin/sh
# The image's start: make the folder on the first run, make sure there is a sign-in password
# hash, then serve. Given a command (`docker run … flow-state hash-password`), it runs that instead.
#
# The server keeps only the password's hash. A WORKSTATION_PASSWORD_HASH from the container's
# environment is used as it is. Without one, the hash kept in /data/sign-in.hash is used, and on the
# first start a password is made, printed once to this log, and only its hash is kept there, beside
# the folder (/data/app), not in it. `serve` reads the hash from its environment only.
set -eu
if [ "$#" -gt 0 ]; then exec "$@"; fi

APP=/data/app
HASH_FILE=/data/sign-in.hash

# HOME is /data/home (the Dockerfile's), so the trust record survives a new container. Keys saved on the
# Settings screen go in the folder's $APP/.flow-state/.env, in the volume too.
mkdir -p "$HOME"
if [ ! -f "$APP/.flow-state/settings.json" ]; then
  # Made here, so trusted here. `init` makes the folder a git repository when none holds it, and a
  # .git already there is the volume's own, left as it is. A volume from before Workstation's
  # .flow-state/ layout is refused by name, with nothing written: say so once and stop, rather
  # than restart over it.
  if ! flow-state init "$APP" --trust >/dev/null 2>/tmp/workstation-init.log; then
    cat /tmp/workstation-init.log >&2
    echo "Workstation: $APP wasn't made into a Workstation folder (the reason is above). Fix it and start the container again." >&2
    exit 0
  fi
  echo "Workstation: made the folder $APP (in the /data volume)."
fi

# The hash's name before the app was called Workstation still works; `serve` drops it from its environment.
WORKSTATION_PASSWORD_HASH="${WORKSTATION_PASSWORD_HASH:-${TEAMMATES_PASSWORD_HASH:-}}"
if [ -z "$WORKSTATION_PASSWORD_HASH" ]; then
  if [ ! -s "$HASH_FILE" ]; then
    password=$(node -e "process.stdout.write(require('node:crypto').randomBytes(18).toString('base64url'))")
    umask 077
    printf '%s\n' "$password" | flow-state hash-password > "$HASH_FILE"
    echo "Workstation: made a sign-in password. It is shown only here; the server keeps its hash in $HASH_FILE:"
    echo "    $password"
    unset password
  fi
  WORKSTATION_PASSWORD_HASH=$(cat "$HASH_FILE")
fi
export WORKSTATION_PASSWORD_HASH

exec flow-state serve "$APP" --host 0.0.0.0 --port "${PORT:-8080}"
