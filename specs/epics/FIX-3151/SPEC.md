# FIX-3151 · Teammates 1.0: install it anywhere, extend it from your own folder, share kits

**Spec** · [Decisions](DECISIONS.md)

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

**Docs:** user docs come at release through `/release-docs`; each PR's changeset says what a user
needs. The package README is written in FIX-3152 (a new published package has none to keep
current), and the kit format's reference lives beside the code in `packages/teammates/docs/`.

## The set · as of 2026-12-09

| Issue | What it does | Spec |
|---|---|---|
| FIX-3152 | Package, `teammates` command, app folder, starter kit | This set (D1, D2, D4) |
| FIX-3153 | Kit format, merge, pack and add | This set (D3, D6) |
| FIX-3154 | Settings and Kits screens, screen components, restart | This set (D5, D7) |
| FIX-3155 | Sign-in, Docker, install script | This set (D8) |
| FIX-3156 | macOS app | This set (D9) |

The children carry no issue specs of their own: each one's direction is a decision card here, and
you asked for the set built tonight without a gate in between.

## How the issues flow into each other

```mermaid
flowchart TD
  P[FIX-3152 package + command] --> K[FIX-3153 kits]
  K --> UI[FIX-3154 settings + kits screens]
  UI --> SV[FIX-3155 server install]
  UI --> MAC[FIX-3156 macOS app]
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
| Shift Manager's packaging (`cli/bin.ts`, `dist` + `dist-client`, `check-pages.mjs`) | **Copies the shape**, not the code: Teammates serves with `@flow-state-dev/node`'s `serve` directly, since it needs its own page routes and no DevTool port |
| The super app's sign-in (`apps/super-app/auth.mjs`) | **Considered** for FIX-3155; that child decides between reusing it and its own gateway ([D8](DECISIONS.md#d8)) |

| The debt | |
|---|---|
| **Removes** | The 20-variable setup as the only way in (the variables stay as overrides for containers) |
| **Adds** | A published package with a command; the kit format and its merge; a page-side loader for kit screens; a sign-in gateway; an Electron app. The Electron app is the largest new surface and has no precedent in this repository |
| **Leaves** | The lab's goals keep naming the host by file path; the docs site's starter pages keep `labs/teammates` until `/release-docs` |

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met):** install on a clean machine, extend from your
own folder, pack, and a second install uses the kit. If wrong: we ship a package that only works
next to this repository, or kits that only work on the machine that made them.

1. **[D3](DECISIONS.md#d3) · A Teammates kit installs as an FSD kit, and Teammates merges the kits'
   `workforce/` trees into one.** If wrong: a kit's worker fails to load and its error names a copied
   path; the card says how errors are mapped back.
2. **[D5](DECISIONS.md#d5) · A kit can bring screen components, which the kit system itself never
   has.** It is Teammates' own loader, not the kit system's. If wrong: a second app wants kit screens
   and builds a second loader.
3. **[D9](DECISIONS.md#d9) · The Mac app is Electron over a bundled Node.** If wrong: a 250 MB
   download for a window over a local server.
