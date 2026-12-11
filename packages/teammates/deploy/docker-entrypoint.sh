#!/bin/sh
# The image's start: make the app folder on the first run, make sure there is a sign-in password
# hash, then serve. Given a command (`docker run … teammates hash-password`), it runs that instead.
#
# The server keeps only the password's hash. A TEAMMATES_PASSWORD_HASH from the container's
# environment is used as it is. Without one, the hash kept in /data/sign-in.hash is used, and on the
# first start a password is made, printed once to this log, and only its hash is kept there, beside
# the app folder (/data/app), not in it. `serve` reads the hash from its environment only.
set -eu
if [ "$#" -gt 0 ]; then exec "$@"; fi

APP="${TEAMMATES_APP:-/data/app}"
HASH_FILE=/data/sign-in.hash

if [ ! -f "$APP/teammates.json" ]; then
  # --yes asks nothing: model keys come from the environment, and the team works in its own workspace.
  teammates init "$APP" --yes >/dev/null
  echo "Teammates: made the app folder $APP (in the /data volume)."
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
