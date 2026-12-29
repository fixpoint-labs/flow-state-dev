# Super app

Hosts Kitchen Sink, Shift Manager, Teammates and Claude Code Style behind one
port, one sub-route each, with a sign-in in front of all of them.

```bash
pnpm build                       # builds everything, plus Kitchen Sink under /kitchen-sink and the DevTool page
SUPER_APP_USERNAME=ops SUPER_APP_PASSWORD=… SUPER_APP_SECURE_COOKIE=1 pnpm serve   # port 80, all interfaces, HTTPS in front
pnpm super-app:dev               # http://localhost:8080, Kitchen Sink on `next dev`
```

| Route                 | App               | Behind it        |
| --------------------- | ----------------- | ---------------- |
| `/`                   | Landing page      | the proxy        |
| `/sign-in`            | Sign-in           | the proxy        |
| `/kitchen-sink`       | Kitchen Sink      | `127.0.0.1:3110` |
| `/shift-manager/`     | Shift Manager     | `127.0.0.1:3120` |
| `/teammates/`         | Teammates         | `127.0.0.1:3130` |
| `/claude-code-style/` | Claude Code Style | `127.0.0.1:3140` |
| `/devtool/`           | DevTool           | the proxy        |

## Deploying on Railway

Railway builds this repository's root with Railpack and runs it as one service. A service that
follows these settings has deployed and answered at its `*.up.railway.app` address.

| Setting | Value |
| --- | --- |
| Source | this repository, root directory empty (the whole workspace builds) |
| Builder | Railpack (Railway's default) |
| Node | 24, from `.node-version` at the repository root. Don't remove it: with no Node version named, Railpack uses the newest LTS (Node 26 in December 2026), `better-sqlite3` 11 has no binary for it and fails to compile, and `pnpm install` stops with `gyp ERR!` |
| Build command | `pnpm build` |
| Start command | `PORT=8080 pnpm serve` |
| Public domain | generate one with target port `8080` |
| Variables | `SUPER_APP_USERNAME`, `SUPER_APP_PASSWORD`, `SUPER_APP_SECURE_COOKIE=1`, `SUPER_APP_TEAMMATES_FOLDER` on the volume (for example `/fsdev/flow-state-dev`), and the model keys the apps read (`AI_GATEWAY_API_KEY`, `OPENAI_API_KEY`, ...). Add `SUPER_APP_SECRET` so sign-ins survive a redeploy. `TEAMMATES_WORKDIR` and `TEAMMATES_APP` are no longer read: with either set, Teammates is not started and the log names it |

The first build takes about eight minutes: it installs 51 workspace packages, compiles
`better-sqlite3` from source on Node 24, and builds every package and app.

Things that differ from a laptop:

- The proxy sends each app `Host: 127.0.0.1:<port>` and puts the public hostname in
  `X-Forwarded-Host`. Without that, Shift Manager (and the other labs) answer `403 Forbidden`:
  they bind only on loopback and refuse a public `Host` header.
- Teammates runs as `teammates start <folder>`, on one folder the super app names:
  `SUPER_APP_TEAMMATES_FOLDER`, or, unset, this checkout. The build has no `.git` folder, so set
  it to a path on the volume (for example `/fsdev/flow-state-dev`). On start the super app leaves
  that variable as you set it, and makes the path a shallow checkout of this repository on first
  start when the folder is missing or empty. The checkout's committed `.flow-state/` makes it a
  Teammates folder, and Teammates keeps its data in it, under `.flow-state/data/teammates/`.
  Later starts, crash restarts and redeploys keep the existing checkout, including Teammates
  worktrees, branches and unpushed commits, without running git in it. To get a fresh clone,
  delete the folder on the volume. A non-empty folder without `.git` is left alone and reported as an error.
  A checkout cloned before the repository committed `.flow-state/settings.json` is refused by
  `teammates start`, by name; pull it, or delete the folder for a fresh clone. The super app never
  trusts the folder (`teammates init --trust`), so its `setup`, `checks` and `.env` stay unread.
- A key typed on Teammates' Settings lives in the container's `~/.flow-state/`, which a redeploy
  loses. Keep keys in Railway's variables.
  The other apps start while that clone runs. The runtime image needs `git`; `railpack.json`
  installs it. In `deploy.aptPackages`, `"..."` [keeps the provider’s packages](https://railpack.com/config/file/#array-extending) and adds `git`.
  The repository is public, so no token is needed to clone. If it is made private, set
  `GITHUB_TOKEN` to a fine-grained token with Contents: Read on `fixpoint-labs/flow-state-dev`, or
  a classic token with the `repo` scope.
- By default, the other apps' data lives under `.fsdev/` in the deployed app tree, which is ephemeral. To keep
  it, mount a volume and point each app's data variable at it (`CLAUDE_CODE_STYLE_DATA`,
  `STORE_TYPE` and `FSD_DB_URL` for Kitchen Sink).
  A volume that is mounted but that no variable names is never written to.
- No coding harness is signed in on a fresh service; the apps' start-up lines say which harnesses
  they found.

## DevTool

Every app's pages carry a round button at the bottom right. It opens the DevTool
on that app in a new tab (`/devtool/?app=<id>`). The DevTool is one page with a
switcher across the top: pick another app and the same panel reconnects to it,
with that app's sessions, traces and state. The address holds the choice, so a
link opens straight on an app.

The page talks to each app through the flow API the proxy already serves at
`/<app>/api/flows`, so it needs nothing from the apps themselves. It opens an
app as the user that app declares: Kitchen Sink's one user, and for a lab the
`userId` (and token, if any) its pages carry. With none declared, the panel's own
user editor decides. It sits behind the same sign-in as everything else.

With a sign-in set, Teammates' own DevTool tab stays off (`TEAMMATES_DEVTOOL=false`): it would open
debug reads meant for this machine alone.

## App switcher

Above the DevTool button sits a second round button. It pops up the hosted apps,
read fresh from `/devtool/apps.json` each time it opens: the app you're on is
marked "here", and an app that isn't running shows its status. Picking one moves
the current tab to it, and "All apps" goes back to the landing page. A click
outside the menu or Escape closes it. Like the DevTool button, the proxy writes
it in (`button.mjs`), so the apps know nothing about it.

## Dependencies and packages in `pnpm super-app:dev`

`pnpm super-app:dev` runs `pnpm install --frozen-lockfile` before any app starts, so a pull
that changed the lockfile is installed without a separate step. Frozen means a dev
run never rewrites the lockfile; if the install fails (the lockfile moved under a
`package.json` edit, say) it logs that and starts the apps on what is installed:
run `pnpm install` by hand. The proxy listens while the install runs, so the
landing page is up during a slow first one. The install only happens at start:
replacing `node_modules` under a running server would break it.

Workspace packages need no build here. Each one's runtime entry is its `src/`
(`dist/` is types and publish output), so the pages bundle package source, the
labs run it through `tsx`, and Kitchen Sink transpiles it. A package edit reaches
a page through the page rebuild below (the build records package source files among
the ones it was made from). A lab's server side reads package source when it
starts, so it needs a restart: see [Server changes](#server-changes).

The page is a small Vite build (`pnpm build:devtool`, into `dist/`). `pnpm super-app:dev`
rebuilds it at start and again as its source changes; `pnpm serve` serves what `pnpm build` made, and warns when
there is none.

## Server changes

A lab's pages rebuild as their source changes, but its server loads its code
(flows, config, and the package source they use) once, when it starts. In
`pnpm super-app:dev`, each lab's server records the files it loaded, with a hash of each,
as it loads them. When one of those files now holds different content, the lab
is marked **changed**: on its landing page card, as `changed: true` in
`/devtool/apps.json`, and as an orange "Server code changed · Restart" pill
beside the DevTool button on the lab's own pages. A file the server never loaded
(a page component) doesn't mark it, and neither does a save that leaves a file's
content as it was.

**Restart** (on the card or the pill) asks first, then restarts that lab's server
alone: its whole process group is stopped, its port freed, and the server step
started again. Anything in flight in that lab stops with it: a coding run, a
turn, a stream a page was reading. The page build isn't run again (the rebuild
watcher keeps the pages current), and the other apps keep running with their
state. Nothing restarts on its own: the labs' coding agents write into this
repository, and an automatic restart would kill their runs. The card's button is
there whenever the lab can be restarted, changed or not, so a lab whose server
stopped on a bad edit can be started again once it's fixed.

The button sends `POST /__super/restart/<id>` with an `x-super-app-restart: 1`
header, behind the same sign-in as everything else. A request without the header
is refused, so a form on another page can't trigger one. Only the labs can be
restarted, and only in `pnpm super-app:dev`: Kitchen Sink's `next dev` reloads itself.

The record is written by a preload on the server step
(`record-server-inputs.mjs`, `tsx --import`) into
`node_modules/.cache/super-app/server-inputs/<id>/build-inputs.json`, the same
shape as a page build's record. `lifecycle.mjs` checks it and runs the restart.
Files a server reads without importing them (a `WORKER.md`) aren't recorded.
`teammates start` runs the app kit's restart parent, which re-runs itself as the
child that serves; there the child records and the parent records nothing
(`SUPER_APP_SERVER_INPUTS_CHILD`).

## Settings

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `80` (`serve`), `8080` (`dev`) | Where the proxy listens. Port 80 needs root on Linux; set `PORT` to listen elsewhere behind a load balancer. |
| `HOST` | `0.0.0.0` (`serve`), `127.0.0.1` (`dev`) | The interface the proxy binds. The apps always bind loopback. |
| `SUPER_APP_USERNAME`, `SUPER_APP_PASSWORD` | — | The one sign-in. Required for `serve`, and for `dev` on anything but loopback. |
| `SUPER_APP_SECRET` | random per process | Signs the session cookie. Set it so sign-ins survive a restart. |
| `SUPER_APP_SECURE_COOKIE` | off | `1` says HTTPS is in front of this server: the cookie is marked `Secure`. Off loopback, this or `SUPER_APP_ALLOW_HTTP` is required. |
| `SUPER_APP_ALLOW_HTTP` | off | `1` serves plain HTTP off loopback anyway. Use it only on a network you trust: the password and cookie cross it unencrypted. |
| `SUPER_APP_ONLY` | all | Comma-separated app ids to start, e.g. `teammates,shift-manager`. |
| `SUPER_APP_TEAMMATES_FOLDER` | this checkout | The folder Teammates opens (`teammates start <folder>`). An absolute path; cloned from this repository when missing or empty. |
| `SUPER_APP_TEAMMATES_REPO`, `SUPER_APP_TEAMMATES_BRANCH` | this repository, `main` | What that clone fetches. |

Each app also reads its own settings (models, data folders, harness sign-ins);
see its README. They load `.env.local` the way they do standalone.

## How it works

- **Sign-in** (`@flow-state-dev/node/sign-in`, shared with `teammates serve`).
  Until a request carries the session cookie `POST /sign-in` sets,
  a page load is sent to `/sign-in` and everything else (API calls, assets,
  streams, WebSocket upgrades) gets `401`. The cookie is `HttpOnly`,
  `SameSite=Lax`, lasts seven days, and is signed with HMAC-SHA256, so nothing
  is stored server-side. It is stripped before a request reaches an app.
  After five wrong passwords from one address (an IPv6 address counts as its
  /64), each further attempt waits twice as long, up to 15 minutes. Failures
  are remembered for 24 hours, so waiting a lockout out doesn't earn fresh
  tries; a correct sign-in clears them. Past 60 failures a minute across all
  addresses, addresses that have been failing wait out the minute; one that
  hasn't failed still signs in. An address may have two sign-ins in flight,
  and a form that hasn't arrived within 5 seconds is dropped. Behind a load
  balancer every attempt shares its address, so a guessing loop slows sign-in
  for everyone rather than trusting a forwarded header.
- **No sign-in** is allowed only for `pnpm super-app:dev` on loopback, and then the proxy
  answers only requests addressed to `localhost`, `127.0.0.1` or `[::1]`, so a
  web page can't reach the apps by rebinding its own domain to this machine.
- **Kitchen Sink** is a Next app, and Next reads `basePath` at build time, so
  `pnpm build` builds it a second time into `.next-super-app` with
  `KITCHEN_SINK_BASE_PATH=/kitchen-sink`. Its root-served `.next` build is untouched.
- **The labs** serve at the root of their own port. Their pages build with
  relative asset URLs against a `<base href="/">`, which the proxy rewrites to
  the app's prefix; the pages read their API's base from it
  (`readBasePath()` in `@flow-state-dev/devtool/react`). The same build works
  standalone and here.
- **The button** is written in by the proxy: a labs' page as it is rewritten, and
  a Next page as it streams past (the page is asked for uncompressed, on the
  loopback hop, so there is text to write into). The script adds the link after
  the page's `load`, to `<html>` rather than `<body>`, so a framework hydrating the
  body never meets a node it didn't render.
- An app that stops leaves the rest running: its route answers `502` and the
  landing page marks it stopped. Log lines carry the app's id.

## Restarting

Quitting with Ctrl-C (or closing the terminal) stops the proxy and every app. If
a run was killed instead and left something listening, the next start takes the
port back: anything on the proxy's or an app's port that is running from this
checkout is stopped, along with what it started, and the start says so. A
process from anywhere else is left alone: that app is marked stopped (or, for the
proxy's own port, the start refuses) with a message naming the holder. Finding
the holder needs `lsof`; without it the start behaves as before and fails on the
port.

## Limits

- The labs run as they run standalone: Teammates as `teammates start`, the others as
  `fsdev dev --app`. Each `fsdev dev --app` lab still
  starts its own DevTool on a random loopback port, which isn't proxied and which
  nothing here uses; use `/devtool/` instead. Their in-app "Open trace" links point
  at that port, so they only work on the machine itself.
- `pnpm super-app:dev` picks up client changes, but without HMR: each lab's pages (and the
  DevTool page) are rebuilt once the app is up, one ordinary `vite build` (about
  20 seconds) each time a file the last build was made from changes, and a
  browser refresh loads the new build. Nothing runs between builds:
  `vite build --watch` held about 1.5GB a page and grew with each rebuild until
  it ran out of heap. Vite's dev client loads from absolute
  paths that can't live under a prefix. Kitchen Sink keeps `next dev` HMR. A
  lab's server side is never restarted for you: it is marked changed and waits
  for its Restart button ([Server changes](#server-changes)).
- The button is an inline script, so a `Content-Security-Policy` an app sets
  that forbids inline scripts would stop it showing, with no error on the page.
  None of the hosted apps sets one.
- Kitchen Sink's Bull Board (`REDIS_URL` set) mounts at `/api/admin/queues`
  without the prefix and isn't reachable through the proxy.
- A lab page's relative URLs resolve against its `<base href>`, so a
  hash-only link (`href="#section"`) opens `/<prefix>/#section`, not the
  current page's anchor. None of the labs has one today; write
  `href={`${location.pathname}#section`}` (or scroll in code) if one is added.
