# FIX-3156 · Teammates desktop: a desktop app (`teammates-desktop`), macOS first

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **wants Teammates on a Mac and has never used a terminal** | Installs Node 24, opens a terminal, runs `npx @flow-state-dev/teammates init`, then `teammates start` | Downloads one DMG, drags Teammates to Applications and opens it. It brings its own Node. One window asks which folder holds the team (`~/Teammates` unless they pick another) and asks trust's one question. Then Teammates opens, on Settings while no model key is set |
| **already runs `teammates start` from a terminal** | Has a team in `~/Teammates` | Opens the desktop app and sees the same team, the same conversations and the same plugins. The app and the command are two doors to one folder ([D2](DECISIONS.md#d2)) |
| **is sent a plugin pack** | Runs `teammates add standup-0.1.0.fsd-plugin.tgz` in a terminal | Double-clicks the pack, or drops it on the window or the Dock icon. Teammates shows what the plugin adds and that it runs code, and installs it only on their yes ([D3](DECISIONS.md#d3)) |
| **quits the app** | n/a | The server, its restarts and every check it started stop with it. Nothing keeps running or writing under their home folder |
| **will want it on Windows or Linux** ([FIX-3228](https://linear.app/fixpoint-labs/issue/FIX-3228)) | No desktop app | The same app, built from the same code. FIX-3228 adds installers and signing, not a second app ([D1](DECISIONS.md#d1)) |

**An Electron app, platform-neutral; macOS is where it is tested and verified first.** Windows and
Linux are packaging only, installers and signing ([FIX-3228](https://linear.app/fixpoint-labs/issue/FIX-3228)), and the self-check on a Linux
build in CI is the guard that keeps it that way ([D1](DECISIONS.md#d1)).

The prior attempt, [#6288](https://github.com/fixpoint-labs/flow-state-dev/pull/6288), was a Mac app
built before the app host, `.flow-state/` and plugins. It is the source of the DMG build, the CI
job and the window code. Its own setup wizard, its own app folder and its macOS-only paths are
what this spec does not carry over.

## The goal, and how we'll know it's met

**On a Mac with no Node and no terminal setup, a person downloads the DMG, opens Teammates, sets
up a team, talks to a teammate, installs a plugin pack they were sent by opening it, and quits
with nothing left running; and the same app code passes the same check on Linux, so Windows and
Linux need installers, not a rewrite.**

| Is it the right goal? | |
|---|---|
| **The real need** | "A desktop app for Teammates … runs the Teammates app host on a bundled Node … walks a first-run setup, and installs … plugins from inside the app … named and built as a desktop app, not a Mac app … the shape must not rule out Windows or Linux" (the issue), and "keep desktop code platform-neutral … so FIX-3228 is packaging, not a rewrite" (the owner's standing call) |
| **Smaller, and rejected** | "An Electron window over `teammates start` that opens on a developer's Mac." It passes where Node and a login shell are already set up, and fails on the clean Mac the app is for. Also rejected: "a Mac app now, ported later", which is #6288's shape and makes FIX-3228 a rewrite |
| **Bigger, and not this issue's** | Windows and Linux installers and signing (FIX-3228); the plugin install screen itself ([FIX-3227](https://linear.app/fixpoint-labs/issue/FIX-3227)); updates in place (a new version is a new download) |
| **Not done if** | The check ran on a runner with Node on `PATH` · the page loads but the server is the system's Node · the pack installed without the person's yes · a process from the app outlives Quit · the Linux leg was skipped, or passes only because it never reaches the per-OS code · the DMG was never opened, only built |

```mermaid
flowchart LR
  B["the packaged app · no node on PATH · scripted model"] --> S["first run: default folder · trust yes"]
  S --> T["a turn answered · a pack opened by the OS · yes · plugin listed"]
  T --> Q["Quit"]
  Q -->|"page served by the bundled Node · plugin on disk · no process · port closed"| P["PASS · macOS and Linux"]
  C["control · system-node or leave-host"] -.-> B
  Q -.->|"under a control"| F["must FAIL · named signal"]
```

The check drives the packaged app, not the checkout, and reads the folder on disk and the
processes after Quit, never the app's own report.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-desktop/a-clean-machine-opens-the-app/`: its `goal.md` names a CI job that builds the app, then runs the packaged app's self-check, on a macOS runner (the DMG, mounted) and on a Linux runner (the unpacked build, under a virtual display). Scripted model. Run by the implementer at completion; verdict in the implementation PR |
| **Signal** | **a** the page answers from the server the app started, and that process's executable is the bundled Node; with another process already listening on a loopback port, or taking the port the restart parent picked before the child binds it, the window never loads that process's page, and the reported port is the one the serving child's listen returned. **b** after first run, the folder holds `.flow-state/settings.json` and is trusted. **c** a turn gets the scripted answer. **d** a pack delivered as the OS delivers an opened file shows the install question; nothing is on disk before yes; after yes the plugin is in the folder and listed. **e** after Quit, the server process the app started and its children have exited and the port refuses connections, within 10 seconds |
| **Input** | A fresh home folder and the example plugin, packed. A folder the person picks instead of the default, or a second plugin, must pass too |
| **Anti-game** | Don't assert on the app's log lines, on a mocked server process, or on the checkout run. Run with no `node` on `PATH`, so a system Node can't stand in |
| **Control that must fail** | `GOAL_CONTROL=system-node` (start the server on the first `node` on `PATH`) must FAIL **a**. `GOAL_CONTROL=trust-healthz` (the window loads on a `/healthz` 200 instead of the reported port), with a stand-in process that binds the port the restart parent picked and serves `/healthz` and a page before the child listens, must FAIL **a**: the window shows the stand-in's page. `GOAL_CONTROL=leave-host` (Quit closes the window only) must FAIL **e**. Both on both runners, shown in the PR before the PASS |

## What changes

```mermaid
flowchart LR
  subgraph prior["PR 6288 · a Mac app"]
    P1["own app folder · Application Support"]
    P2["own setup wizard · key, folder, agents"]
    P3["macOS-only PATH and paths"]
    P4[".teammates-kit document type"]
  end
  subgraph after["teammates-desktop"]
    A1["~/Teammates · the command's own default"]
    A2["first run: folder + trust · then Settings"]
    A3["one table of per-OS differences"]
    A4["plugin pack · a single-part extension"]
    A5["bundled Node runs teammates start"]
  end
  P1 -.->|"D2"| A1
  P2 -.->|"D2"| A2
  P3 -.->|"D1"| A3
  P4 -.->|"D3"| A4
```

Left is what #6288 built; right is what this builds. Everything on the right composes something
the command already has; the only thing that is new is the window around it.

**What a person types for a pack** ([D3](DECISIONS.md#d3)):

```diff
- teammates pack ./standup     # → standup-0.1.0.fsd-plugin.tgz
- teammates add standup-0.1.0.fsd-plugin.tgz
+ teammates pack ./standup     # → standup-0.1.0.fsd-plugin
+ teammates add standup-0.1.0.fsd-plugin      # or double-click it
```

**Docs:** update the Teammates starter page (`apps/docs/docs/catalog/starters/teammates.md`) with
an *Install the desktop app* section beside the npm and server routes: download, first open on an
unsigned build, where the team lives, opening a pack. Update `docs/architecture/kits.md` for the
pack's new extension. No new page. A changeset for `@flow-state-dev/app` (the pack extension); the
desktop app is private and gets none.

## How it starts and stops

```mermaid
flowchart LR
  W["desktop window"] -->|"spawn · launcher channel"| N["bundled Node · teammates start · --port 0"]
  N --> R["restart parent"]
  R --> H["app host · the port it bound"]
  N -->|"reports that port · first start and each restart"| W
  W -->|"loads only the reported port"| H
  W -->|"Quit closes the channel"| N
  O["OS: open file · drop"] --> W
  W -->|"the pack's bytes · upload"| I["the Plugins screen · FIX-3227"]
```

The window starts the one command every route runs, on port 0, and loads only the port `start`
reports back over the channel it started it with. The port reported is the one the serving
child actually bound, sent after its listen succeeds, never the number the restart parent picked
for `0` and released: that pick-and-release is the same gap one level down. The window picks no
port and probes none, so a process that holds or takes a port can't be loaded in its place. If
`start` exits before it reports, the window shows the error. The window leaves the page, for a
local status screen, whenever the server it loaded can stop answering: when `start` reports a
restart, when `start` exits, or when the channel closes. It goes back only on the next port report.
So nothing the page sends, a key typed into Settings included, can reach a process that takes the
port while it is free. Quit closes the same channel. The
restart parent then asks its serving child to close over the channel it already has with it, and
the child drains and exits; a repeated SIGTERM is only the fallback after a timeout. Channels work
on every OS; a signal on Windows is a forced kill that skips the drain.

## What stays as it is

- The command, the app host, the restart parent and the rollback on a failed restart (FIX-3191).
  The desktop runs them. The menu's *Restart* is the app's own restart, so a bad save is rolled
  back as it is from Settings.
- Sign-in: the window opens a loopback `start`, which needs no password. `serve` is unchanged.
- Where keys are kept: whatever FIX-3230 settles. The desktop never writes a key; Settings does.
- Electron over a bundled Node, a DMG for Apple silicon and Intel built on a macOS runner, signed
  and notarized when the secrets are set (epic [D9](../../epics/FIX-3151/DECISIONS.md#d9), kept).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Ways to serve Teammates on a machine (job: serve the app and show it): `teammates start` (mechanisms `app-cli` → `app-host`), `serve`, the Docker image, `install.sh` | **Builds on.** The desktop is a fifth door that runs `start`; it is not a second server. Epic ER-1 is kept |
| `createAppCli`'s `defaultFolder` (`~/Teammates`) and `resolveFolder` | **Builds on.** The desktop's default folder is that value ([D2](DECISIONS.md#d2)) |
| `confirmTrust` (trust's one confirmation) | **Builds on.** The window asks its question; nothing else grants trust |
| The Settings screen's keys and coding-agent fields, and the harness readiness pill | **Builds on.** They are the rest of first run, in place of a desktop wizard |
| `packPlugin` / `addPlugin` and `PLUGIN_ARCHIVE_EXTENSION` (FIX-3173) | **Amends** the extension only ([D3](DECISIONS.md#d3)). Same archive, same checks |
| The Plugins screen and its upload route (FIX-3227, spec draft [#6472](https://github.com/fixpoint-labs/flow-state-dev/pull/6472)) | **Builds on.** The desktop hands it an opened pack's bytes, as an upload, the same as a file picked in the browser; it has no install screen of its own and sends no file path |
| The restart parent's port reservation for `--port 0` (`app-host`) | **Builds on.** `start` picks the port; the window is told it, never guesses it |
| Epic FIX-3151 [D9](../../epics/FIX-3151/DECISIONS.md#d9) | **Superseded in part.** Kept: Electron, bundled Node, the DMG, signing. Replaced: the folder in `Application Support` and the first-run asks (D2), "Mac app" (D1), the `.teammates-kit` type (already retired by FIX-3173; D3 says what a pack is) |
| [#6288](https://github.com/fixpoint-labs/flow-state-dev/pull/6288) (closed) | **Reused in part**: the DMG build, the Node download and checksum, the CI job, the window and menu. Not reused: `login-path.ts`, `first-run.ts`, the setup pages, the `desktop` subpaths into Teammates' sources, and its separate copy of the coding agents' binaries (about 400 MB each): the app never bundles agent binaries; it ships the published package as npm installs it, and an agent that isn't ready says so on the harness pill |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| `apps/teammates-desktop` (private): the window, the menu, the OS events | `teammates start` opening a browser | A browser tab can't be the target of a double-clicked pack or a Dock drop, and needs Node first. The window composes `start`; it serves nothing |
| One small stop path in the app host: a launcher channel on `start` (it reports the port the serving child bound, and stops `start` when it closes), and a cooperative close from the restart parent to its serving child over their existing channel, with SIGTERM as the fallback after a timeout | The restart parent's SIGTERM stop, its sign-in hand-over channel and its ready point (`app-host`); `/healthz` on a pre-picked port | Extends them, with no second stop or ready path: the same drain and the same ready point, reached by a message on channels that exist or that the launcher opens. SIGTERM on Windows is a forced kill that skips the host's drain and store cleanup; a pre-picked port can be taken by another process. In the app host, so every app and FIX-3228 get it with no runtime change ([decided, not asked](DECISIONS.md#decided-not-asked)) |
| One table of per-OS decisions in the desktop app: tool `PATH` for the coding agents, menu shortcuts, installer settings | `process.platform` checks where needed; Electron's and Node's own per-OS APIs | One place FIX-3228 fills in, and the one place the Linux leg proves is reached. What Electron or Node already resolves per OS stays with them ([D1](DECISIONS.md#d1)) |

| The debt | |
|---|---|
| **Removes** | The `.fsd-plugin.tgz` extension, before any release carries it ([D3](DECISIONS.md#d3)) |
| **Adds** | An Electron app, the largest new surface in the repository's build, with its own CI job on a macOS runner. Permanent by design (epic D9). A second way to show the app (a window beside a browser tab) over one server; permanent by design |
| **Leaves** | A host's readiness check can outlive the host ([FIX-3236](https://linear.app/fixpoint-labs/issue/FIX-3236)). The desktop's Quit leg fails until it lands, so this issue is blocked by it |

**Net: up, by one app.** No second server, setup flow, folder or install path; the app is the
window, the menu and the OS events, and one extension goes.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a clean Mac, set up and
extended with no terminal, quit cleanly, and the same check green on Linux. If wrong: a Mac app
that works only for us, or a Windows port that starts from zero.

**[The debt](#whats-already-here-and-the-debt), net up by one app.** If wrong: a second setup
flow or folder that drifts from the command's.

1. **[D1](DECISIONS.md#d1) · One desktop app; every per-OS fact sits in one table, and the Linux
   leg of the check proves it.** If wrong: one more CI leg than a Mac-only app needs.
2. **[D2](DECISIONS.md#d2) · The app opens the command's own team, `~/Teammates`, and first run
   asks only for the folder and trust; keys and agents are set in Settings.** If wrong: a less
   guided first minute, and a visible folder in the home folder.
3. **[D3](DECISIONS.md#d3) · A plugin pack becomes `<name>-<version>.fsd-plugin`, so the OS can
   open it.** If wrong: one rename of a format no release has carried.

**Open: none.** D2 is the one to weigh. The forks, priced, are in [DECISIONS.md](DECISIONS.md).

Feature · new private app + `app` (one extension, one stop path) · large · epic FIX-3151 (done),
project Teammates and plugins · blocked by FIX-3227 and FIX-3236
