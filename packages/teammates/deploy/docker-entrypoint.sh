#!/bin/sh
# The image's start: make the app folder on the first run, make sure it has a sign-in password,
# then serve it. A password set in the environment (TEAMMATES_PASSWORD) is used as it is.
set -eu
APP="${TEAMMATES_APP:-/data}"

if [ ! -f "$APP/teammates.json" ]; then
  # --yes asks nothing: model keys come from the environment, and the team works in its own workspace.
  teammates init "$APP" --yes >/dev/null
  echo "Teammates: made the app folder $APP (the /data volume)."
fi

if [ -z "${TEAMMATES_PASSWORD:-}" ] && ! grep -q '^TEAMMATES_PASSWORD=' "$APP/.env.local" 2>/dev/null; then
  password=$(node -e "process.stdout.write(require('node:crypto').randomBytes(18).toString('base64url'))")
  umask 077
  printf 'TEAMMATES_PASSWORD=%s\n' "$password" >> "$APP/.env.local"
  echo "Teammates: made a sign-in password, kept in $APP/.env.local:"
  echo "    $password"
fi

exec teammates serve "$APP" --host 0.0.0.0 --port "${PORT:-8080}"
