---
"@flow-state-dev/teammates": minor
---

Teammates runs as a server other machines reach, behind a password (FIX-3155).

- **`teammates serve [folder]`** listens on every interface (`--host` to narrow it) on `--port`, `$PORT` or the app's port setting, and asks for `TEAMMATES_PASSWORD` (from where it was started, or the app folder's `.env.local`; at least 10 characters) before anything else: a page load goes to the sign-in page, any other request gets 401. Signed in, the browser reaches the page, the flow API, live streams and sockets as `teammates start` serves them. The session cookie is `HttpOnly` and `SameSite=Lax`, lasts 14 days, and is `Secure` behind HTTPS (`x-forwarded-proto`) or with `TEAMMATES_SECURE_COOKIE=1`. Repeated wrong passwords from one address wait longer each time. A new password applies when Teammates restarts and signs everyone out. `GET /healthz` answers without signing in.
- The Settings screen has **Sign out** when the page is served this way.
- **Docker**: the package ships `deploy/Dockerfile` and `deploy/compose.yaml`. The image runs `teammates serve` on port 8080 with the app folder in the `/data` volume, makes the app folder on the first start, and makes a sign-in password (printed in the log, kept in `/data/.env.local`) when none is set.
- **A Linux server with systemd**: `deploy/install.sh` installs the package with npm, makes a `teammates` user and an app folder in `/var/lib/teammates/app`, makes a sign-in password, and runs `teammates serve` as the `teammates` service. Run it again to upgrade; the app folder is kept.
- An empty variable where Teammates is started counts as unset, so `.env.local` supplies that key.

Docs: packages/teammates/README.md gains "Run it on a server": `teammates serve` and `TEAMMATES_PASSWORD`, Docker (build, compose, the volume, the first-start password), `install.sh` (what it does, upgrading, logs), HTTPS in front and `TEAMMATES_SECURE_COOKIE`, and Sign out.
