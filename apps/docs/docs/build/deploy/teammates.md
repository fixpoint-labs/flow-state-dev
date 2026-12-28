---
title: Deploy Teammates on a server
sidebar_label: Teammates
type: recipe
description: "Run Teammates behind a password on a server, with Docker or as a systemd service."
---

# Deploy Teammates on a server

[Teammates](../../catalog/starters/teammates.md) on your own machine listens only to that machine. To reach it from others, run `teammates serve`, which asks for a password before anything else. Everyone who has the password acts as the same user.

:::warning[Coding runs are not sandboxed]
Claude Code and Cursor runs work as the same operating-system user as the server. A run can read the model keys and the folder Teammates is opened on, and act as that user. Codex runs are contained: they write only their checkout and its git directories and reach only GitHub, but they can read what that user can. Give a server only work you would let that user do.
:::

## 1. Run `teammates serve`

On a machine with Teammates installed, make the folder, hash a password of at least 10 characters, and serve:

```bash title="Terminal"
teammates init my-team --trust
export OPENAI_API_KEY=...   # or set a key on the Settings screen after signing in
export TEAMMATES_PASSWORD_HASH=$(teammates hash-password)   # type the password, then Enter
TEAMMATES_SECURE_COOKIE=1 teammates serve my-team
```

It listens on every interface, on `--port`, `$PORT` or 4400. Set these where you start the command. They are never read from the folder's `.env`.

| Variable | Effect |
| --- | --- |
| `TEAMMATES_PASSWORD_HASH` | Required. The server takes only the hash, never the password |
| `TEAMMATES_SECURE_COOKIE=1` | HTTPS is in front of the server |
| `TEAMMATES_ALLOW_HTTP=1` | Allows plain HTTP, on a network you trust. The password crosses it unencrypted |
| `TEAMMATES_TRUST_PROXY=1` | A reverse proxy on the same machine forwards every request |

Without a hash, or on a non-loopback host with neither `TEAMMATES_SECURE_COOKIE` nor `TEAMMATES_ALLOW_HTTP`, the command exits with code 2 and says why. These variables follow the [sign-in rules](../../reference/app-kit.md#sign-in) of every app run from a folder.

Behind Caddy or nginx on the same machine, add `--host 127.0.0.1`, set `TEAMMATES_SECURE_COOKIE=1` and `TEAMMATES_TRUST_PROXY=1`. Without the last one, a proxy that keeps the public `Host` header gets 403 on every request.

The next two steps do this for you. Pick one.

## 2. Run it in Docker

The package ships a Dockerfile and a compose file in `deploy/`:

```bash title="Terminal"
npm pack @flow-state-dev/teammates
tar -xzf flow-state-dev-teammates-*.tgz
cd package/deploy
echo "TEAMMATES_ALLOW_HTTP=1" > .env    # or TEAMMATES_SECURE_COOKIE=1 behind HTTPS
docker compose up -d
docker compose logs teammates           # the password, printed on the first start
```

Open port 8080. The `/data` volume holds the folder Teammates is opened on (`/data/app`). It starts as a new git repository, where `init` commits two files. Put model keys in the same `.env`, or set them on the Settings screen.

To choose the password, set `TEAMMATES_PASSWORD_HASH` in `.env` to the output of `docker compose run --rm -T teammates teammates hash-password`, which reads the password on standard input. The compose file doesn't pass `TEAMMATES_TRUST_PROXY` through, so add it under `environment:` if you need it.

## 3. Or run it as a systemd service

On a Linux server with Node 24, npm and git:

```bash title="Terminal"
npm pack @flow-state-dev/teammates
tar -xzf flow-state-dev-teammates-*.tgz
sudo bash package/deploy/install.sh
```

The script installs Teammates, creates a `teammates` user that opens Teammates on `/var/lib/teammates/app`, and prints a sign-in password once. `--port` changes the port from 8080.

It installs the service without starting it. In `/etc/teammates/serve.env`, add a line that is exactly `TEAMMATES_SECURE_COOKIE=1` or `TEAMMATES_ALLOW_HTTP=1`, with nothing after it. Then run `systemctl restart teammates`. Logs are in `journalctl -u teammates`. Run the script again to upgrade; the folder and password are kept.

## 4. Check it

`GET /healthz` answers without signing in: `{"status":"ok"}` once the server is ready, 503 with `{"status":"initializing"}` before that, and 500 with `{"status":"error","message":...}` if start-up failed. A server that is starting or restarting may not answer at all.

Open the server in a browser and sign in. Without a session, a page goes to the sign-in page and any other request gets 401.

- A session lasts seven days. Stopping the command signs everyone out. A restart from the Settings screen doesn't.
- Repeated wrong passwords from one address wait longer each time.
- **Sign out** is on the Settings screen.

Restarting from the screen and changing plugins also need a secret made at each start. Copy the `?fsd-start-secret=…` part from the `App:` line in the log and add it to your server's address. Open that address once, after signing in.
