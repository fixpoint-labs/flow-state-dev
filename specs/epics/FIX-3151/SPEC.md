# FIX-3151 · Teammates 1.0: install it anywhere, extend it from your own folder, share kits

**Spec** · [Decisions](DECISIONS.md)

> **Amended 2026-12-10, before merge.** Packaging (D1) and the server's sign-in (D8) stand. The
> extension model in D2–D6 and D10 is superseded: a **kit** declares extension points (slots, hooks,
> and file conventions as slots filled from files), and a **plugin** is a folder that fills them
> and may carry a kit. Kit screens become UI slots in a new app kit; the app folder becomes
> `.flow-state/` (settings namespaced per app, data under `.flow-state/data/<app>/`), replacing
> `teammates.json`, `.teammates/` and `kits/`; Kit Builder becomes Plugin Builder. Those parts
> move to [FIX-3165](https://linear.app/fixpoint-labs/issue/FIX-3165) (app kit), [FIX-3166](https://linear.app/fixpoint-labs/issue/FIX-3166) (plugins)
> and [FIX-3167](https://linear.app/fixpoint-labs/issue/FIX-3167) (Plugin Builder). In Linear, this epic is re-scoped to Teammates 1.0 on
> top of FIX-3165 and FIX-3166, and [DECISIONS.md](DECISIONS.md) says where each in-flight PR goes.
> The text below is kept as the design history it was reviewed as.

## The problem

Teammates runs only from a clone of the FSD repository, set up through twenty environment
variables. To keep a change of your own (a worker, a tool, a screen) you edit FSD's code or fork
it, and there is no way to hand what you built to a friend who also runs Teammates. You asked for
Teammates as something anyone installs (with npm, on a server, or as a Mac app), sets up and
extends from a folder of their own, and shares as a file.

**What's asked of you:** the goal below, and the two decisions under
[Need your sign-off](#need-your-sign-off).

## Three people, before and after

| Someone who… | Today | After this epic |
|---|---|---|
| **wants to try Teammates** | Clones the FSD monorepo, installs 51 workspace packages, and runs `pnpm --filter @flow-state-dev/teammates dev` from inside it. The settings are 20 environment variables in a README table | Runs `npx @flow-state-dev/teammates init my-team`, then `npx teammates start` in that folder, or drags *Teammates.app* to Applications and opens it. A setup screen asks for the one key and the one folder it needs. Every kit Teammates runs on comes with it |
| **wants their own team** | Edits `labs/teammates/workforce/` inside FSD's repository, or forks it, and opens a PR to FSD to keep a change | Changes settings in the app's *Settings* screen (or `teammates.json`) and adds workers, skills, tools, hooks and screens in a kit under their own app folder's `kits/`. Nothing in FSD changes |
| **built something a friend should have** | Sends a branch of a fork | Runs `teammates kit pack standup` (or *Export* on the kit in the app) and sends `standup-0.1.0.teammates-kit`. The friend runs `teammates kit add` on it (or *Install kit…*, or double-clicks it on a Mac), sees what it adds and that it runs code, and installs it |

**Why now.** The alpha ([FIX-3025](https://linear.app/fixpoint-labs/issue/FIX-3025)) made
Teammates good to use from a clone, and its D1 deferred packaging. You have now asked for the
packaging, an extension path that doesn't go through FSD, and two ways to install it: a server and a
macOS app. This epic is that work. FIX-3025 stays the alpha and its open children stay there.

## The goal, and how we'll know it's met

**On a machine that has never seen this repository, a person installs Teammates (npm, server
or Mac app), sets up their own team, adds a worker, a tool, a hook and a screen in a kit in their
own app folder, packs that kit, and a second install adds it and uses all four, with no change to
FSD.**

```mermaid
flowchart LR
  I[Install: npx init / docker / Teammates.app] --> S[Settings: key, folder, model]
  S --> T[Talk to the starter team]
  T --> K[kit create: worker, tool, hook, screen]
  K --> P[kit pack: one .teammates-kit file]
  P --> A[Second install: kit add / Install kit…]
  A --> U[The friend's team has the worker, the tool runs, the hook fires, the tab shows]
```

How we'll know: a goal under `goals/teammates-install/` packs `@flow-state-dev/teammates` with
`pnpm pack`, installs the tarball into an empty folder outside the workspace, runs `teammates init`,
`kit create`, `kit pack`, then installs the packed kit into a second fresh app folder and drives the
second app with a scripted model. It fails if the second app's roster lacks the kit's worker, a turn
can't call the kit's tool, the hook's mark is missing, or the page has no kit tab. The Docker image and
the Mac app run the same `teammates` command, so each gets a smoke check of its own (container
health; the Electron main process booting the server headless in CI).

## What's in the box

1. **[FIX-3152](https://linear.app/fixpoint-labs/issue/FIX-3152) · The package and the command.**
   `labs/teammates` moves to `packages/teammates` and publishes as `@flow-state-dev/teammates`, with
   workforce, harnesses, memory, tools, SQLite and the three coding harnesses as dependencies.
   `teammates init | start | doctor`. An app folder is `teammates.json`, `.env.local` and `kits/`
   ([D2](DECISIONS.md#d2)). The starter team is a kit inside the package, on by default.
2. **[FIX-3153](https://linear.app/fixpoint-labs/issue/FIX-3153) · Teammates kits.** A kit folder
   (`kit.json`, `workforce/`, `kit.ts`, `components.tsx`) installs as an FSD kit that requires
   workforce ([D3](DECISIONS.md#d3)). `teammates kit create | pack | add | remove | list`. The
   `.teammates-kit` file ([D6](DECISIONS.md#d6)).
3. **[FIX-3154](https://linear.app/fixpoint-labs/issue/FIX-3154) · Settings and kits in the app.**
   A *Settings* screen and a *Kits* screen; a kit's screen components load into named places
   ([D5](DECISIONS.md#d5)); the server restarts itself to apply a change ([D7](DECISIONS.md#d7)).
4. **[FIX-3155](https://linear.app/fixpoint-labs/issue/FIX-3155) · Server install.** `teammates
   serve` behind a password sign-in, a Docker image and compose file, `install.sh` with a systemd
   unit ([D8](DECISIONS.md#d8)).
5. **[FIX-3156](https://linear.app/fixpoint-labs/issue/FIX-3156) · Teammates for macOS.** An
   Electron app over a bundled Node that runs the same command, a first-run setup, `.teammates-kit`
   files opened from Finder, and a DMG built on a macOS runner ([D9](DECISIONS.md#d9)).
6. **[FIX-3161](https://linear.app/fixpoint-labs/issue/FIX-3161) · Kit Builder.** A teammate that
   builds and changes kits in the app folder's `kits/` when you ask for a change to Teammates
   itself, and once you approve, checks them the way start does and applies them by a restart
   ([D10](DECISIONS.md#d10)).
7. **[FIX-3162](https://linear.app/fixpoint-labs/issue/FIX-3162) · Closure.** The QA pass over the
   assembled set: the goal above, on a clean machine, by every route.

**Docs:** user docs come at release through `/release-docs`; each PR's changeset says what a user
needs, the package's new README included. The lab's README, a guide to running it from a checkout,
moves to `docs/contributing/teammates-from-a-checkout.md`. The kit format is shown by the example
kit the package ships, `examples/kits/release-notes`.

## The set · as of 2026-12-09

| Issue | What it does | Spec |
|---|---|---|
| FIX-3152 | Package, `teammates` command, app folder, starter kit | This set (D1, D2, D4) |
| FIX-3153 | Kit format, merge, pack and add | This set (D3, D6) |
| FIX-3154 | Settings and Kits screens, screen components, restart | This set (D5, D7) |
| FIX-3155 | Sign-in, Docker, install script | This set (D8) |
| FIX-3156 | macOS app | This set (D9) |
| FIX-3161 | Kit Builder: a teammate that writes kits | This set (D10) |
| FIX-3162 | Closure: clean-machine install, customize and share a kit · **closure · required** | The goal under "How we'll know" |

The children carry no issue specs of their own, an exception to the spec-set route: each one's
direction is a decision card here, and you asked for the set built tonight without a gate in
between. The closure issue is blocked by every other child.

## How the issues flow into each other

```mermaid
flowchart TD
  P[FIX-3152 package + command] --> K[FIX-3153 kits]
  K --> UI[FIX-3154 settings + kits screens]
  UI --> SV[FIX-3155 server install]
  UI --> MAC[FIX-3156 macOS app]
  UI --> KB[FIX-3161 Kit Builder]
  SV --> C[FIX-3162 closure]
  KB --> C
  X3025[FIX-3025 alpha]:::input -.-> P
  classDef input stroke-dasharray: 5 5
```

One stack of PRs in that order; the top PR carries all of it, so it can be pulled and tried without
merging the ones under it.

## What stays as it is

- **What Teammates does on screen**: conversations, tasks, review, routines. This epic packages and
  extends it; FIX-3025 owns its behaviour.
- **FSD's packages.** No framework package changes its API. A kit is built from what the kit
  system, the workforce folder and the hook slots already offer ([D3](DECISIONS.md#d3)).
- **Running from the monorepo.** `pnpm --filter @flow-state-dev/teammates dev` and the goals that
  open the host with `openTeammates` keep working on this repository as their working folder.
- **Out of this epic:** a kit registry, search or update feed (still a non-goal,
  `docs/objectives.md`); kits with npm dependencies of their own; Windows and Linux desktop apps;
  several users on one server.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| `openTeammates` (`host.mts`): the whole server from package pieces | **Builds on.** The app folder's settings become its options; nothing is rebuilt |
| The kit system (`defineKit`, slots, `onStarted`, the claim pass) | **Builds on.** Each Teammates kit installs as a kit that requires workforce |
| The workforce folder and `fsdev gen`'s `discoverWorkforceCode` / `renderWorkforceCode` | **Builds on.** A kit's `workforce/` is that convention; Teammates merges the kits' trees into one folder the workforce kit reads |
| Workforce's `hooks` slot (`requestStarted`, `requestFinished`, `taskSettled`) and `uses` slot | **Builds on.** A kit's hooks and capabilities fill them |
| Shift Manager's packaging (`cli/bin.ts`, `dist` + `dist-client`, `check-pages.mjs`) | **Builds on.** `teammates start` runs fsdev's `executeDevCommand` with the app's pages, as `shift-manager` does, with the DevTool off, so the server is wired in one place (`fsdev.config.mts`); [D1](DECISIONS.md#d1) says why |
| The super app's sign-in and proxy (`apps/super-app/auth.mjs`, FIX-2485) | **Builds on.** Moved into one shared module that `teammates serve` and the super app both use ([D8](DECISIONS.md#d8)) |
| The self-host artifact and Docker guide (FIX-712) | **Builds on.** The Teammates image follows it, differing only where Teammates does: `teammates serve`, Node 24, the app folder as the volume ([D8](DECISIONS.md#d8)) |

| The debt | |
|---|---|
| **Removes** | The 20-variable setup as the only way in (the variables stay as overrides for containers) |
| **Adds** | A published package with a command; the kit format and its merge; a page-side loader for kit screens; the super app's sign-in as a shared module; an Electron app. The Electron app is the largest new surface and has no precedent in this repository |
| **Leaves** | The lab's goals keep naming the host by file path; the docs site's starter pages keep `labs/teammates` until `/release-docs` |

## Need your sign-off

**[The goal](#the-goal-and-how-well-know-its-met):** install on a clean machine, extend from your
own folder, pack, and a second install uses the kit. If wrong: we ship a package that only works
next to this repository, or kits that only work on the machine that made them.

### 1. The Mac app: Electron, or a native shell ([D9](DECISIONS.md#d9))

- **Plain terms.** The Mac app is a window over the same local server `npx` runs. Electron draws
  the window with its own Chromium and runs the server on a Node we bundle; a Swift shell would draw
  it with the system's WebView.
- **The trade-off.** Electron carries its own Chromium, so the download is a few hundred megabytes,
  and anyone here can maintain it in TypeScript. A Swift shell is mostly the bundled Node, a fraction
  of that, and nobody here maintains Swift.
- **My recommendation:** Electron, so the app gets built and kept up by the people here.
- **What would change my mind:** the download size matters more to the people you show it to than
  the time to build and keep it.
- **If wrong:** a large download for a window over a local server; the server and the kits don't
  change, so moving to Swift later replaces only the shell.

### 2. Kits may add screens, through Teammates' own loader ([D5](DECISIONS.md#d5))

- **Plain terms.** You asked to extend Teammates with components. FSD's kits have no screen half,
  so a kit's `components.tsx` is bundled by Teammates at start and shown in named places: a tab in a
  teammate's panel, a page in the sidebar.
- **The trade-off.** Teammates-only means kit screens work in Teammates and nowhere else, and a
  second app would need a loader of its own. Putting it in the kit system now means designing a
  client half for every FSD app before anyone but Teammates uses it.
- **My recommendation:** Teammates' loader now; it moves to `@flow-state-dev/ui` when a second app
  wants kit screens.
- **What would change my mind:** another app on the roadmap that needs kit screens soon.
- **If wrong:** that app builds a second loader, and one of the two is later folded into the other.

### 3. A teammate that changes Teammates by writing kit code ([D10](DECISIONS.md#d10))

- **Plain terms.** Ask for a change to Teammates itself (a new teammate with code, a tool, a hook,
  a screen) and Kit Builder writes it as a kit in your app folder's `kits/`. Once you approve, it
  checks the kit the way the next start would and restarts Teammates. It never touches the app's
  own code and opens no pull request.
- **The trade-off.** You approve running the kit (its check, then a restart), not a diff: the kit's
  code runs with your permissions from that yes, as a kit you install does, and none of it before. Reviewing every change as a diff first makes each one
  slower and needs a review screen that doesn't exist yet.
- **My recommendation:** ship it with the approved restart. The kit is plain files in your folder,
  the Kits screen shows them, and turning a kit off undoes it.
- **What would change my mind:** people want to read kit code before it runs; then Kit Builder's
  changes go through the review a coding task gets.
- **If wrong:** a change you didn't read runs until you turn its kit off; the app folder and the
  rest of your kits are untouched.

### 4. A server signs people in over plain HTTP unless a proxy adds TLS ([D8](DECISIONS.md#d8))

> **Decided 2026-12-10 by the product owner, against this recommendation:** off loopback, `serve`
> refuses plain HTTP unless `TEAMMATES_ALLOW_HTTP=1` (or `TEAMMATES_SECURE_COOKIE=1` behind TLS) is
> set, exiting 2, and refuses to start with no password; the rule follows super-app's `settings.mjs`
> under Teammates' own `TEAMMATES_` prefix and exit code. #6287 builds it. Kept below as asked.

- **Plain terms.** `teammates serve` puts a password sign-in in front of Teammates and listens on
  every address (`0.0.0.0`) over plain HTTP. HTTPS comes from a proxy you put in front (Caddy,
  nginx, a cloud load balancer); the install script and the Docker guide say so.
- **The trade-off.** Allowing plain HTTP keeps the one-command `docker run` working on a private
  network or behind a proxy that ends TLS. The cost: without that proxy, the password and the
  session cookie cross the network in clear text. Refusing plain HTTP off loopback unless a flag
  says a proxy is in front is safer by default, and adds a step to every first install.
- **My recommendation:** keep plain HTTP allowed, with the password required and the proxy named in
  every install path; refuse to start with no password set, as today.
- **What would change my mind:** people expose `serve` straight to the internet; then it refuses
  plain HTTP off loopback unless `--behind-proxy` (or a TLS certificate) is given.
- **If wrong:** a password sent in clear text on a network someone else can read; the fix is a
  refusal at start, not a change to the app folder or to kits.

Decided, no sign-off needed: Claude Code and Cursor run uncontained by default and can already write
anywhere the user can, so `kits/` adds no reach; a kit one writes loads on the next restart like any
other. Would change: Teammates starts running harnesses contained by default; then `kits/` joins the
paths they can't write.

Decided, no sign-off needed: a Teammates kit installs as an FSD kit and its `workforce/` tree is
merged with the others into one folder ([D3](DECISIONS.md#d3)); an error in the merged tree names
the kit file it came from.
