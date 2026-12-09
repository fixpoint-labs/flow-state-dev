# FIX-3151 · Decisions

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
└─ What is the Mac app? ──────────────── D9 Electron over a bundled Node, running the same command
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
The monorepo keeps running it from source. **What would change my mind:** you want Teammates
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
researcher, writer, coder) is a kit inside the package, on unless `starterTeam: false`. A missing
working folder is allowed: the team works in a git workspace the app keeps under `.teammates/`.
**What would change my mind:** users want to write the server's wiring in code; then a
`teammates.config.ts` is added beside the file, not instead of it.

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
copied path are rewritten to the kit's own path. **What would change my mind:** a second app wants
several workforce roots; then the merge moves into workforce as a slot.

<a id="d4"></a>

## D4 · A kit's code imports the Teammates SDK, which resolves to the running copy

**Instead of** asking each app folder to `npm install` FSD's packages. **Because** the Mac app's
folder has no `node_modules`, and a kit that pinned its own FSD would drift from the Teammates it
runs in. **Locks in** two entries: the package root, `@flow-state-dev/teammates` (blocks, hooks,
capabilities, `z`, `defineTeammatesKit`), and `@flow-state-dev/teammates/ui` (React, the app client,
the design-system pieces). The `teammates` command registers a module resolve hook mapping them,
and `react` and `zod`, to its own copy. `kit pack` refuses any other bare import. **What would
change my mind:** kits that need npm packages; then `pack` bundles them.

*Amended while building kits:* the kit entry is the package root, not a `/kit` subpath. The
root was free once the `fsdev` app contract moved to `/app`, and it is the shortest import for a kit
author. The earlier reason that a second copy of core breaks blocks was wrong: core finds blocks by
shape and `Symbol.for` keys. `react` joins the mapping with `/ui`, since only screens import it; until
then the loader and `pack` refuse it alike.

*Amended while building screens:* `pack` and the screens build accept `react` and `react-dom`;
the server's loader still refuses them, naming the file, since nothing `kit.ts` reaches draws. So a
`kit.ts` that imports React packs and then fails at start with that message, not silently.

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

*Amended while building screens:* the Tailwind pass is `tailwindcss`'s own `compile()` over the
class names in the kit's files, against Tailwind's theme and utilities and the `@theme inline`
blocks the page itself is built from (`kit-theme.css`, written beside the page at build). So a kit
class like `bg-surface` or `text-muted-foreground` means what it means in Teammates, and a kit's CSS
carries no copy of the page's. A screen's action runs in a session of its own (`oneOffSessionId`),
not one per tab: what must last lives in the flow's user- or project-scoped state.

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

*Amended while building the screens:* the page reads and writes only through `teammates-admin`
(views for settings and kits, actions for each change), so the page keeps one client. Two things
are plain GETs beside the pages, because a browser fetches them itself: a kit's built screens
(`/kit-screens/<file>`, immutable by hash) and *Export* (`/kits/<name>.teammates-kit`, packed on
request, 422 with the reason when a kit can't be packed). A failed start is undone once: the
supervisor restores `last-good.json`, starts again, and the page shows what failed until dismissed.

<a id="d8"></a>

## D8 · A server is private behind a sign-in

**Instead of** the lab's model, where every caller is the one operator and the bind must be
loopback. **Because** a server is reached from other machines. **Locks in** `teammates serve`:
the Teammates server on loopback, and in front of it a sign-in gateway on the public port that asks
for `TEAMMATES_PASSWORD` (compared in constant time), sets a signed, `HttpOnly` cookie, and proxies
pages, API and WebSocket. One operator, as today. FIX-3155 decides whether the gateway is the super
app's `auth.mjs` moved into a package or its own. **What would change my mind:** teams want several
users on one server; that is per-user principals, a separate epic.

*Amended while building the server install:* the gateway is Teammates' own (`server/gateway.ts`),
built to the super app's design: constant-time compare, a stateless HMAC cookie, a per-address
wait that doubles after five failures, bounded forms, and the cookie taken off before the server
sees a request. It is not `auth.mjs` moved, because the super app runs as plain scripts on no
package, so sharing would mean moving that app onto built packages first; the two are flagged to
converge when it does. Password only, no user name, since a server has one operator. The cookie's
MAC covers a digest of the password, so a new password signs everyone out, and the gateway reads
it again at each server restart. The signing key is kept in the data folder, so a restart doesn't.
`GET /healthz` passes through for a container's health check. The page learns it sits behind the
sign-in from a meta tag and offers Sign out on the Settings screen.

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

*Amended while building the Mac app:* the window's own data (Chromium's storage, its size, the
port it last used) lives beside the app folder at `Application Support/com.fixpointlabs.teammates`,
not in it, so `init` finds the folder empty and nothing of the window's ends up in a kit or a
backup. The app runs `teammates start` with an IPC channel, and `start` reports over it (`ready`
with the URL, `restarting`, `recovered`) and stops when the app goes; `doctor --json` gives the
first-run window the coding agents' checks as data. The page learns of a kit file opened in Finder
and of the menu's screens through one preload global (`teammatesDesktop`, `src/lib/desktop.ts`);
the menu never reaches into the page any other way. Without signing secrets the app is ad-hoc signed,
not unsigned: Apple silicon refuses to run an unsigned app at all. The DMG is about 550 MB, most of
it the coding agents' native binaries, which bundling is what "comes with everything" costs.

## Who owns what

| Rule | Owner |
|---|---|
| **ER-1** Every route in (npx, server, Mac app) runs the `teammates` command; none forks the server's wiring | FIX-3152 |
| **ER-2** Settings have one home, `teammates.json`, with keys in `.env.local`; variables only override | FIX-3152 |
| **ER-3** A kit adds through the kit system's slots and the workforce convention; a framework change it needs is its own commit, with a test, named in its PR | FIX-3153 |
| **ER-4** Kit code is shown as code before it is installed, every time | FIX-3153, FIX-3154 |
| **ER-5** Nothing the app writes leaves the app folder, except coding runs in the working folder's worktrees | FIX-3152 |

## Coordination seams

- FIX-3153 ↔ FIX-3154: the kit's manifest and its screens' `defineScreens` shape are FIX-3153's; the
  Kits screen reads them through the admin flow's views.
- FIX-3155, FIX-3156 ↔ FIX-3152: both run the command; neither adds a setting the file doesn't have.
