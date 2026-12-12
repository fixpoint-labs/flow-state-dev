# @flow-state-dev/teammates

## 0.1.0

### Minor Changes

- 14e7850: Teammates installs from npm as the `teammates` command, and runs from a folder of your own (FIX-3152).

  - **`npx @flow-state-dev/teammates init my-team`** makes an app folder: `teammates.json` (the settings), `.env.local` (model keys, readable by you only), and a `.gitignore` that keeps keys and data out of git. At a terminal, it asks for a model key and a working folder; `--yes` takes the defaults. A folder that already holds an app, or other files, is refused.
  - **`teammates start`** serves the team at `http://localhost:4400` and opens the browser. Data lives in the folder's `.teammates/`. With no working folder set, the team works in a git workspace of its own there. Ctrl+C stops it.
  - **`teammates doctor`** lists what the folder needs and has: Node 24, git, the settings, each model and how this machine reaches it, the working folder, each coding agent's sign-in, and a GitHub token. Each line that isn't ready says what to do.
  - **Settings**: `name`, `model`, `models`, `harness`, `workdir`, `setup`, `checks`, `runTimeoutMs`, `user` and `port`. A `TEAMMATES_<SETTING>` variable overrides each one (`TEAMMATES_CHECKS` splits on `;`, `TEAMMATES_MODELS` on `,`). An unknown key, or a bad value, is refused at start, naming the key or the variable.
  - The package ships the Claude Code and Codex SDKs and the OpenAI and Anthropic model providers, so every coding agent and both providers work from one install. Node 24 or later.

- 187964b: Teammates runs as a server other machines reach, behind a password (FIX-3155).

  - **`teammates serve [folder]`** listens on every interface (`--host` to narrow it) on `--port`, `$PORT` or the app's port setting, and asks for a password before anything else. The server never holds the password: it takes only its hash, `TEAMMATES_PASSWORD_HASH`, read from the environment it was started with and never from the app folder's `.env.local`, and refuses to start without one. The Teammates server behind it doesn't inherit the hash; a coding run under the same operating-system user can still read it from `teammates serve`'s own process environment, which allows only an offline guess at the password. **`teammates hash-password`** reads a password on stdin (at least 10 characters) and prints that hash. With the hash alone nobody can sign in or make a session cookie. A request without a session is answered this way: a page load goes to the sign-in page, any other request gets 401. Signed in, the browser reaches the page, the flow API, live streams and sockets as `teammates start` serves them. The session cookie is named after the app folder, so two folders served on one host stay signed in side by side. It is `HttpOnly` and `SameSite=Lax`, lasts seven days, and is `Secure` behind HTTPS (`x-forwarded-proto`) or with `TEAMMATES_SECURE_COOKIE=1`. Repeated wrong passwords from one address wait longer each time. Behind a reverse proxy on the same machine (Caddy, nginx), set `TEAMMATES_TRUST_PROXY=1` so each person's wrong passwords count against their own address, read from the proxy's `X-Forwarded-For`, rather than one shared by everyone. Like the two below, it is read only from the environment Teammates was started with. The cookie is signed with a key made fresh each time `teammates serve` starts, so every restart signs everyone out, and so does a new password; the start-up line says so. `GET /healthz` answers without signing in, with `{"status":"ok"}` while the server is up and 503 with `{"status":"unavailable"}` otherwise, never the reason.
  - **Off loopback, plain HTTP is refused.** With `--host` anything but a loopback address (the default, `0.0.0.0`, included), `teammates serve` exits with code 2, saying the password and session cookie would cross the network unencrypted, unless `TEAMMATES_SECURE_COOKIE=1` says HTTPS is in front or `TEAMMATES_ALLOW_HTTP=1` allows plain HTTP on a network you trust. Both are read only from the environment Teammates was started with, never from the app folder's `.env.local`, so nothing that can write the app folder can opt the server into plain HTTP. On a loopback host it starts as before. The password is required on every host.
  - The Settings screen has **Sign out** when the page is served this way.
  - **Docker**: the package ships `deploy/Dockerfile` and `deploy/compose.yaml`. The image runs `teammates serve` on port 8080 with the app folder at `/data/app` in the `/data` volume, and makes the app folder on the first start. Give it `TEAMMATES_PASSWORD_HASH` in compose's `.env`, or leave it out: the first start then makes a 24-character password, prints it once to the container log, and keeps only its hash in `/data/sign-in.hash`, beside the app folder. `docker compose run --rm -T teammates teammates hash-password` makes a hash from a password you choose. It starts once `TEAMMATES_SECURE_COOKIE=1` or `TEAMMATES_ALLOW_HTTP=1` is set; compose passes both through.
  - **A Linux server with systemd**: `deploy/install.sh` installs the package with npm, makes a `teammates` user and an app folder in `/var/lib/teammates/app`, makes a 24-character sign-in password, shows it once, and runs `teammates serve` as the `teammates` service. Only the password's hash is written down. The service reads `TEAMMATES_PASSWORD_HASH`, `TEAMMATES_SECURE_COOKIE`, `TEAMMATES_ALLOW_HTTP` and `TEAMMATES_TRUST_PROXY` from `/etc/teammates/serve.env` (root's, mode 0600, outside the app folder). Until that file sets one of the first two, the service is installed but not started, and the script says which line to uncomment. Run it again to upgrade; the app folder and the password are kept.
  - An empty variable where Teammates is started counts as unset, so `.env.local` supplies that key.
  - **Known risk on a server install:** Claude Code coding runs are not sandboxed yet. A run works as the same operating-system user as the server, so it can read the model keys and the app folder and act as that user. Sandboxing Claude Code runs on a server is coming in a later release; until then, give a server only work you would let that user do.

- ae65366: Teammates has a Settings screen, and restarts itself to apply what you change there (FIX-3154).

  - **Settings** (sidebar foot) edits `teammates.json`: the team's name, model and model list, the working folder, coding agent, setup command, checks and run timeout, and the port. Each group saves on its own. A setting pinned by a variable where Teammates was started is shown read-only, naming the variable. **Keys** sets, replaces or removes each provider key in `.env.local`, and writes its value nowhere else; a key set where Teammates was started is shown as such and can't be changed here.
  - Only the app's operator (its `user` setting) can read or change the settings and keys.
  - **Restart from the page.** A saved change shows _Restart now_. `teammates start` runs the server under a supervisor that starts it again, and the page follows it to a new port. A change that stops Teammates from starting is undone (the last settings that started are restored, and it starts again), and the page and the terminal say what failed.
  - `teammates start` reads `.env.local` without changing the environment it was started from.

  Docs: packages/teammates/README.md gains the Settings screen, the keys it sets, and restarting from the page.

- 9159061: A plugin can add to Teammates' sidebar. `@flow-state-dev/teammates/kit` exports `teammates`, whose three UI slots a kit that requires it fills: `teammates.slots.tabs` (a tab, keyed by id: `title`, optional `order`, and `entry`, the module whose default export is the tab's body, drawn with `{ collapsed }`), `teammates.slots.tabItems` (an item in a tab, keyed `<tab>/<item>`: `entry`, and optional `opens`, the key of a sheet) and `teammates.slots.sheets` (what an item opens, keyed by id: `entry`, optional `title`; it opens over the conversation as a task does). Teammates draws each tab's header, its fold and its remembered open state, so a plugin's tab looks like the built-in ones, which are fills of the same slot from `teammatesSidebar`: `workers` (the team list, titled Team) and `contributors`. Tabs go lowest `order` first (Team is 10, Contributors 20); unordered ones come last. The host takes `kits` to install beside its own and `sidebar` to replace the built-in tabs: `teammatesSidebar().without(teammates.slots.tabs, "contributors")` leaves Contributors out (its teammates are then reached through the switcher). An item whose tab isn't drawn isn't drawn either, and the page logs it. The team list now has a foldable Team header like every tab (FIX-3179).

### Patch Changes

- Updated dependencies [1e37284]
- Updated dependencies [d9c3ded]
- Updated dependencies [ffe148d]
- Updated dependencies [858493a]
- Updated dependencies [9576300]
- Updated dependencies [92085d2]
- Updated dependencies [1e37284]
- Updated dependencies [8e79a8c]
- Updated dependencies [719fd01]
- Updated dependencies [cf0bc25]
- Updated dependencies [cbd536e]
- Updated dependencies [d1cebb2]
- Updated dependencies [ecb0df1]
- Updated dependencies [57c5dfa]
- Updated dependencies [9159061]
- Updated dependencies [bc5eb2f]
- Updated dependencies [ae65366]
- Updated dependencies [ae65366]
- Updated dependencies [fde45a5]
- Updated dependencies [06edd17]
- Updated dependencies [a6f5a11]
- Updated dependencies [e5237cf]
- Updated dependencies
- Updated dependencies [e5237cf]
- Updated dependencies [1e37284]
- Updated dependencies [187964b]
- Updated dependencies [0f58984]
- Updated dependencies [08e5a3f]
- Updated dependencies [b63162a]
- Updated dependencies [e3bfe8e]
- Updated dependencies [187964b]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/engine@0.8.0
  - @flow-state-dev/workforce@2.1.0
  - @flow-state-dev/harness-manager@0.8.0
  - @flow-state-dev/app@0.1.0
  - @flow-state-dev/fsdev@2.1.0
  - @flow-state-dev/tools@0.5.0
  - @flow-state-dev/workspace@0.7.0
  - @flow-state-dev/claude-code@0.6.0
  - @flow-state-dev/memory@0.4.0
  - @flow-state-dev/node@0.4.2
  - @flow-state-dev/client@0.7.1
  - @flow-state-dev/codex@0.4.1
  - @flow-state-dev/cursor@0.4.1
  - @flow-state-dev/store-sqlite@0.6.1
