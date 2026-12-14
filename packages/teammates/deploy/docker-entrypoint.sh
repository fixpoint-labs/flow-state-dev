#!/bin/sh
# The image's start: make the folder on the first run, make sure there is a sign-in password
# hash, then serve. Given a command (`docker run … teammates hash-password`), it runs that instead.
#
# The server keeps only the password's hash. A TEAMMATES_PASSWORD_HASH from the container's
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
  # .git already there is the volume's own, left as it is. A volume from before Teammates'
  # .flow-state/ layout is refused by name, with nothing written: say so once and stop, rather
  # than restart over it.
  if ! teammates init "$APP" --trust >/dev/null 2>/tmp/teammates-init.log; then
    cat /tmp/teammates-init.log >&2
    echo "Teammates: $APP wasn't made into a Teammates folder (the reason is above). Fix it and start the container again." >&2
    exit 0
  fi
  echo "Teammates: made the folder $APP (in the /data volume)."
fi

if [ -z "${TEAMMATES_PASSWORD_HASH:-}" ]; then
  if [ ! -s "$HASH_FILE" ]; then
    password=$(node -e "process.stdout.write(require('node:crypto').randomBytes(18).toString('base64url'))")
    umask 077
    printf '%s\n' "$password" | teammates hash-password > "$HASH_FILE"
    echo "Teammates: made a sign-in password. It is shown only here; the server keeps its hash in $HASH_FILE:"
    echo "    $password"
    unset password
  fi
  TEAMMATES_PASSWORD_HASH=$(cat "$HASH_FILE")
  export TEAMMATES_PASSWORD_HASH
fi

exec teammates serve "$APP" --host 0.0.0.0 --port "${PORT:-8080}"
