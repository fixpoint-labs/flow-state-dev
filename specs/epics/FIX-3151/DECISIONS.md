# FIX-3151 · Decisions

> **Amended 2026-12-10.** D1 and D8 stand. D2–D6 and D10 are superseded by the kit/plugin model
> and the app kit; see the note at the top of [SPEC.md](SPEC.md). What that means for the work in
> flight:
>
> - **ER-2 and ER-3** below are superseded with D2–D6; the tree's D2 line is history. **ER-4** is
>   kept, reworded for plugins, and moves to FIX-3166.
> - **FIX-3152** (#6282, D1) merges now, by the product owner's call on 2026-12-10: it ships
>   `teammates.json` and `.teammates/` but no `kits/`. [FIX-3165](https://linear.app/fixpoint-labs/issue/FIX-3165)
>   (app kit) moves them into `.flow-state/` and refuses the old layout by name, with no dual-read
>   (BP-034). Nothing has been released, so the cost is one layout change for early users.
> - **FIX-3153** (#6284) moves to [FIX-3166](https://linear.app/fixpoint-labs/issue/FIX-3166) (plugins),
>   and **FIX-3161** (#6297) to [FIX-3167](https://linear.app/fixpoint-labs/issue/FIX-3167) (Plugin Builder).
>   **FIX-3154** (#6285) splits: its Settings screen and restart stay in this epic, and its kit screens
>   go to FIX-3165's UI slots. The drafts stay open for the new epics to borrow from.
> - <a id="d8-amend"></a>**D8 is tightened** (SPEC sign-off item 4, decided 2026-12-10): off loopback,
>   `serve` refuses plain HTTP unless `TEAMMATES_ALLOW_HTTP=1` (or `TEAMMATES_SECURE_COOKIE=1` when
>   TLS ends in front) and refuses with no credential, exiting 2; environment variables, not a flag,
>   read only from the environment `serve` was started with (Docker or the systemd unit) and, as a new
>   rule, never from the app folder's `.env.local`, because anything that can write to the folder must
>   not be able to turn off the refusal (`serve` copies its start-up environment before loading any env
>   file and reads the opt-in only from that copy, and `install.sh` sets it in root's
>   `/etc/teammates/serve.env`, 0600 and outside the app folder, through systemd's `EnvironmentFile=`);
>   following super-app's rule; built in #6322; this line wins over D8's body below.
> - **FIX-3155** (#6287, server) rebases onto #6282 and stays in this epic. **FIX-3156** (#6288, Mac
>   app) waits until after 1.0.

[Spec](SPEC.md) · **Decisions**

## The tree

```
Can anyone install, extend and share Teammates without FSD's repository?
├─ What do they install? ─────────────── D1 @flow-state-dev/teammates, a `teammates` command
├─ What is "their app"? ──────────────── D2 a folder: teammates.json, .env.local, kits/
├─ How does a kit reach the team? ────── D3 as an FSD kit, its workforce/ tree merged with the others
├─ What may a kit's code import? ─────── D4 the Teammates SDK, resolved to the running copy
├─ Can a kit change the screen? ──────── D5 yes, into named places Teammates owns
├─ What is the file you send a friend? ─ D6 a .teammates-kit: a checked tar of the kit folder
├─ How does the app change itself? ───── D7 it writes the folder and restarts its own server
├─ How is a server kept private? ─────── D8 a sign-in in front of a loopback server
├─ What is the Mac app? ──────────────── D9 Electron over a bundled Node, running the same command
└─ Who changes the app when you ask? ─── D10 Kit Builder, writing kits, never the app's own code
```

<a id="d1"></a>

## D1 · One package, `@flow-state-dev/teammates`, with a `teammates` command

**Instead of** a `create-teammates` starter that copies the lab's source into the user's folder, or
keeping the lab where it is and publishing it from `labs/`. **Because** a copied starter can't be
updated and every extension becomes a fork, which is what you asked to avoid; and published apps
live in `packages/` (Shift Manager moved the same way). **Locks in** a `git mv` to
`packages/teammates` with every path that names it, `dependencies` for each package the server
imports at run time (so "it comes with every kit it needs" is the install itself), `dist/` built
by `tsc` and `dist-client/` by Vite, and a publish check that refuses a tarball without either.
`teammates start` runs fsdev's `executeDevCommand` with the app's pages, as `shift-manager` does,
with the DevTool turned off: an earlier draft served with `@flow-state-dev/node` directly to avoid
the DevTool's second port, but fsdev's app hook already owns page routes, config loading and
restarts, and a `devtool: false` switch costs one option where a second server path costs a copy
of all three. The switch is needed even with no DevTool installed: on loopback fsdev also opens its
debug routes to anonymous callers, which an installed Teammates must not do. The monorepo keeps running it from source. **What would change my mind:** you want Teammates
versioned apart from FSD, which is a separate repository, not a different package.

<a id="d2"></a>

## D2 · An app folder is settings, secrets and kits

```
my-team/
  teammates.json   settings: name, model, models, harness, working folder, setup, checks, kits on/off
  .env.local       keys, written 0600, ignored by git
  kits/            the kits you made and the ones you installed, one folder each
  .teammates/      what the app keeps: the store, coding runs, the merged team, built screens
```

**Instead of** a `teammates.config.ts` that the user writes code in. **Because** the app has to
change its own settings from the Settings screen, and a program can't be rewritten safely; code has
one home, a kit, so there is one thing to learn and one thing to share. **Locks in** JSON settings
with a schema, and one rule for where a setting comes from: its `TEAMMATES_*` variable when that is
set, else `teammates.json`, else the default (a container sets variables; a person edits the file).
An error names the variable when the variable holds the bad value. The starter team (Lead,
researcher, writer, coder) is a kit inside the package named `starter`, on unless `disabledKits`
lists it, the one switch that turns any kit off. A missing
working folder is allowed: the team works in a git workspace the app keeps under `.teammates/`.
**What would change my mind:** users want to write the server's wiring in code; then a
`teammates.config.ts` is added beside the file, not instead of it.

> **Amended while building: the schema is the zod schema.** "With a schema" is met by the settings'
> zod schema, which `teammates start`, `doctor` and the Settings screen all read; no JSON Schema
> file ships, and `teammates.json` carries no `$schema`. A `$schema` path into `node_modules` finds
> nothing in the folders D4 is about (the Mac app, Docker, `npx`), which have no `node_modules`. If
> editor completion is wanted later, it comes from `inlinedJsonSchema` in
> `@flow-state-dev/core/internal`, not a converter of Teammates' own.

<a id="d3"></a>

## D3 · A Teammates kit installs as an FSD kit; Teammates merges the kits' trees

A kit is a folder:

```
kits/standup/
  kit.json         name, version, description, author, the Teammates range it runs on
  workforce/       workers, skills, packages, blocks, references: the workforce folder's convention
  kit.ts           optional: hooks, capabilities for every worker, flows
  components.tsx   optional: screens (D5)
  README.md        optional: shown on the Kits screen
```

**Instead of** a new loader that reads several workforce roots inside the workforce package, or
Teammates filling the workforce kit's slots by hand. **Because** `defineKit` already gives a kit
a name, a folder with a claim pass (a stray file is named at start), `requires: [workforce]` and
`contributes` into workforce's `hooks` and `uses` slots, so `kit.ts` maps onto slots that exist.
The workforce kit reads one folder, and teaching its six readers several roots is a framework
change this epic doesn't need. **Locks in** Teammates copying each enabled kit's `workforce/` into
one tree under `.teammates/team/` before start, refusing two kits that declare the same worker,
skill, package or block (naming both kits), and writing that tree's `workforce.gen.ts` with
imports of the kits' own files, so a block's relative imports keep working. Load errors that name a
copied path are rewritten to the kit's own path. Workforce's own codegen
(`discoverWorkforceCode`, `renderWorkforceCode`, what `fsdev gen` runs) writes that file over the
merged tree; Teammates owns only the merge, the collision check and the path rewrite. The merged
tree lives in `.teammates/`, where nothing else runs `fsdev gen`, and each start rebuilds it: the
merge, calling that codegen, is the only writer of its `workforce.gen.ts`. **What would change my mind:** a second app wants
several workforce roots; then the merge moves into workforce as a slot.

<a id="d4"></a>

## D4 · A kit's code imports the Teammates SDK, which resolves to the running copy

**Instead of** asking each app folder to `npm install` FSD's packages. **Because** the Mac app's
folder has no `node_modules`, and a kit that pinned its own FSD would drift from the Teammates it
runs in. **Locks in** two entries: the package root, `@flow-state-dev/teammates` (blocks, hooks,
capabilities, `z`, and FSD's own `defineKit` and `workforce`, re-exported, so a kit's `kit.ts` is a
plain FSD kit with no second definition beside it), and `@flow-state-dev/teammates/ui` (React, the
app client, the design-system pieces). The root is free because the `fsdev` app contract lives on
`/app`. The `teammates` command registers a module resolve hook mapping them, and `zod`, to its own
copy; `react` joins the mapping with `/ui`, since only screens import it, and until then the loader
and `kit pack` refuse it alike. `kit pack` refuses any other bare import. **What would change my
mind:** kits that need npm packages; then `pack` bundles them.

<a id="d5"></a>

## D5 · A kit can add screens, into named places Teammates owns

**Instead of** kits shipping prebuilt bundles, or no screens at all. **Because** you asked for
components, and a prebuilt bundle would carry its own React. **Locks in** `components.tsx`
default-exporting `defineScreens({ panelTabs, pages })`: a tab in a teammate's panel, and a page in
the sidebar. Teammates bundles each with esbuild at start, React and the UI SDK as page globals,
compiles the Tailwind classes the kit uses against Teammates' tokens, and serves the result beside
its pages. A screen that throws shows an error box in its place, not a blank app. This is
Teammates' loader; FSD's kits keep no client half (FIX-2626 D1). **What would change my mind:** a
second app wants kit screens; then the loader moves to `@flow-state-dev/ui`.

<a id="d6"></a>

## D6 · The file you send is a `.teammates-kit`

**Instead of** a zip, a git URL or a registry. **Because** a friend has only a file, and a registry
is a non-goal (`docs/objectives.md`). **Locks in** a gzip tar of the kit folder, without `.teammates/`
or `node_modules`, with a `kit.json` read before anything is written. `kit add` (and *Install kit…*)
refuses absolute paths, `..`, links, and more than 20 MB or 2,000 files. A kit is known by its
name, and nothing proves who made it: `author` in `kit.json` is what the file says. So a file named
like an installed kit replaces it only after the person sees it does: `kit add` shows `0.1.0 →
0.2.0`, that it replaces that kit's code, the installed kit's author beside the file's (with a
warning when they differ), the sha256, and that the code runs with your permissions, and asks. Then
it extracts to `kits/<name>/`, keeps the replaced folder under `.teammates/replaced-kits/`, and
records the file's sha256 in `kits/kits.lock.json`. **What would change my mind:** a signed kit
format, once kits pass between people who don't know each other; then identity is the signing key.

<a id="d7"></a>

## D7 · The app changes its own folder and restarts its own server

**Instead of** applying settings live. **Because** a model, a working folder or a kit changes how
the server is built, and every one of those is read once at start. **Locks in** `teammates start`
as a small supervisor over the server process: the Settings and Kits screens write the folder
through a `teammates-admin` flow (operator only) and ask for a restart; the server exits with a
restart code, the supervisor starts it again, and the page's existing connection screen covers the
gap. A server that fails to start after a change keeps the previous settings in
`.teammates/last-good.json` and the page says what failed. **What would change my mind:** restarts
take long enough to annoy; then the cheap settings (model list, checks) go live.

> **Amended while building: the server is `fsdev dev`'s app hook.** The supervisor's child serves
> through `executeDevCommand` (as Shift Manager's command does), with the package's
> `fsdev.config.mts` as the one wiring: it opens the app folder `TEAMMATES_APP` names with
> `openTeammatesApp`, so the `TEAMMATES_*` variables map to options in one place, and the checkout's
> `fsdev dev` opens a folder the same way. Port, host, page meta, the network-bind guard and opening
> the browser are fsdev's. Teammates passes fsdev's `devtool: false`: an install would find no
> DevTool anyway, but fsdev also opens the anonymous debug surface and verbose tracing on loopback
> for the DevTool to read, and a product's server keeps both off. The supervisor stays, and its one
> job is restarting on exit code 75; `--open` goes to the first start only. The lab's
> `TEAMMATES_STORE`, `TEAMMATES_RUNS` and `TEAMMATES_TREE` are gone: an app folder's data is its
> `.teammates/`.

<a id="d8"></a>

## D8 · A server is private behind a sign-in

**Instead of** the lab's model, where every caller is the one operator and the bind must be
loopback, and instead of a gateway of Teammates' own beside the super app's. **Because** a server is
reached from other machines, and the super app already signs people in and proxies Teammates
(FIX-2485): two cookie-signing sign-ins are two to secure. **Locks in** `teammates serve`: the
Teammates server on loopback, and in front of it the super app's sign-in and proxy moved into one
shared module that both `apps/super-app` and `teammates serve` import. Its user name is optional, so
password-only is the Teammates case. <a id="d8-hash"></a>The server stores only a scrypt hash of the
password (`TEAMMATES_PASSWORD_HASH`), read only from the start-up environment, the same channel as [the amendment](#d8-amend)
(`/etc/teammates/serve.env` in a systemd install), and verified in constant time; the cookie is signed with a key
random per process, with no stored sign-in secret file, so a stolen hash forges no session cookie and sessions end on restart (amended 2026-12-10,
the product owner's decision: a coding run on the server can read the app folder and the server's
environment, Cursor's security review on #6322; sandboxing Claude Code runs is a follow-up that
doesn't block 1.0, FIX-3183). `@flow-state-dev/node`'s shared sign-in takes one credential, a scrypt hash, and
verifies against it: the super app hashes its env password once at start-up and passes the hash in,
so its operators see no change (whether it should also refuse a plaintext password at rest is a
follow-up that doesn't block 1.0), and the cookie is bound to the hash instead of a digest of the
password, so a new password still signs everyone out. A coding run can still read the hash and guess at it offline, so the
password then rests on scrypt's cost and its own strength: generated passwords are 24 random
characters, and an operator's own must be at least 10 (`MIN_PASSWORD_LENGTH`). It sets a signed, `HttpOnly` cookie and proxies pages, API and WebSocket. One operator, as today. It binds
`0.0.0.0` and refuses to start without `TEAMMATES_PASSWORD_HASH`; plain HTTP and TLS follow
[the amendment](#d8-amend). The Docker
image builds on the Docker deploy guide (`apps/docs/docs/build/deploy/docker.md`), and differs where Teammates does: it runs `teammates
serve` on Node 24 with the app folder (SQLite inside it) in its volume, not Postgres and Redis; the hash file sits in
the volume beside the app folder, not inside it (`/data/sign-in.hash`, app folder `/data/app`), and the
entrypoint reads it into `TEAMMATES_PASSWORD_HASH` before `serve` starts, so `serve` reads the
credential one way only. **What would change my mind:** teams want several
users on one server; that is per-user principals, a separate epic.

<a id="d9"></a>

## D9 · The Mac app is Electron over a bundled Node, running `teammates start`

**Instead of** a native Swift shell with a WebView, or Electron running the server on its own
Node. **Because** Electron is the only shell here a person on this repository can maintain, and a
bundled Node 24 runs the published package exactly as `npx` does, with its native SQLite build for
that Node. **Locks in** the app folder at `~/Library/Application Support/Teammates/`, a first-run
window (model key, working folder, harness sign-ins), the menu (Settings, Kits, Install kit…, Open
app folder, Logs, Restart), `.teammates-kit` as a document type, a DMG for Apple silicon and Intel
built on a macOS runner, signed and notarized when the signing secrets are set and unsigned with a
first-open note when they aren't. **What would change my mind:** the download size matters more
than the time to build; then a Swift shell.

<a id="d10"></a>

## D10 · Kit Builder writes kits, never the app's own code

**Instead of** a coding task on Teammates' source, or a coding task with the app folder as its
working folder. **Because** a change to *your* Teammates is a kit: it lives in `kits/`, is checked
at start, loads on a restart, and exports like any other. A coding task on the source makes a
branch the running app never sees until a rebuild. **Locks in** a built-in teammate, Kit Builder,
whose tools list, read, write and delete files only inside `kits/<name>/` (never `teammates.json`,
`.env.local`, `.teammates/` or the built-in kit), and apply a kit only on the person's yes: then a
check with start's own path, then a restart. The check loads the kit's code, so none of it runs
before that yes. The file tools are a thin layer over a host place
(`createHostPlace` from `@flow-state-dev/workspace`) opened at `kits/<name>/`, which owns
containment and refusing links; delete is added to that place, not to a Teammates-only guard. A
link is refused wherever it is, `kits/`, a kit's folder or a file in it, a kit made new included. A
kit name is one segment that `kitNameSchema` takes. It works locally: no shell, no git, no coding run, no pull request.
Chief of Staff sends a change to Teammates itself to Kit Builder, a change to the project to a
coding task, and a plain new teammate with no code to `hire`. **What would change my mind:** people
want kit code reviewed as a diff before it runs; then Kit Builder's changes go through the
review a coding task gets.

## Who owns what

| Rule | Owner |
|---|---|
| **ER-1** Every route in (npx, server, Mac app) runs the `teammates` command; none forks the server's wiring | FIX-3152 |
| ~~**ER-2** Settings have one home, `teammates.json`, with keys in `.env.local`; variables only override~~ (superseded) | FIX-3152 |
| ~~**ER-3** A kit adds through the kit system's slots and the workforce convention; a framework change it needs is its own commit, with a test, named in its PR~~ (superseded) | FIX-3153 |
| **ER-4** A plugin's code is shown as code before it is installed, and again on any upgrade that changes its code | [FIX-3166](https://linear.app/fixpoint-labs/issue/FIX-3166) |
| **ER-5** What the app writes stays in the working folder, except coding runs' worktrees and the person's own key scope (`~/.flow-state/`, per principal under FIX-3165 ER-11): the trust record and their keys (reworded by FIX-3169) | FIX-3152 |

## Coordination seams

- FIX-3153 ↔ FIX-3154: the kit's manifest and its screens' `defineScreens` shape are FIX-3153's; the
  Kits screen reads them through the admin flow's views.
- FIX-3155, FIX-3156 ↔ FIX-3152: both run the command; neither adds a setting the file doesn't have.
