# FIX-3156 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3156 · teammates-desktop"] --> D1["D1 · one app, per-OS facts in one table<br/>Linux leg in CI"]
  D1 -.->|"rejected"| X1["a Mac app, ported later<br/>FIX-3228 becomes a rewrite"]
  I --> D2["D2 · the command's own team, ~/Teammates<br/>first run: folder and trust, then Settings"]
  D2 -.->|"rejected"| X2["own folder and own setup wizard<br/>two teams, two setup forms to keep in step"]
  I --> D3["D3 · pack is name-version.fsd-plugin"]
  D3 -.->|"rejected"| X3["keep .fsd-plugin.tgz<br/>the OS can't open it; claiming .tgz takes every tarball"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · One desktop app, `teammates-desktop`; every per-OS fact sits in one table, and the check runs on Linux too

This is the product owner's standing call (FIX-3228 is packaging, not a rewrite), made explicit
here so it has a check behind it.

| | |
|---|---|
| **Instead of** | A Mac app now and a port later: #6288's `apps/teammates-mac`, with a login-shell `PATH` read, `~/Library` paths and macOS events spread through the main process |
| **Because** | A rule nobody checks drifts on the first macOS-only convenience. With every per-OS decision in one table (where the person's tools are for the coding agents' `PATH`, the menu's shortcuts, installer settings), and the packaged self-check run on Linux in CI, a macOS-only path fails a build before FIX-3228 starts. The code stops the server by closing a channel, not by a POSIX signal, for the same reason |
| **Locks in** | The name `teammates-desktop` (the app folder, the CI job, the product's own word), a Linux leg on every desktop build from now on, and a table FIX-3228 fills in for Windows. The table holds decisions only: what Electron and Node already resolve per OS (the app-data folder, how an opened file arrives) stays in their own APIs and one handler, not in the table. A macOS nicety that can't be put in the table is refused, or waits for a reason to change this |

![D1, how the desktop app treats other operating systems. Chosen: one app with per-OS facts in one table and a Linux leg in CI. Instead of: a Mac app now and a port later. It comes down to what FIX-3228 costs: packaging, against a rewrite of the main process. The price: a Linux CI leg on every build, and macOS conveniences that don't fit the table are refused. Tie: what a Mac user sees. Locks in the name and the Linux leg. Flips if Windows and Linux are dropped from the roadmap](figures/d1-platform-neutral.svg)

It comes down to what FIX-3228 costs: with the table, installers; without it, a second main process.

<a name="d2"></a>
## D2 · The app opens the command's own team, `~/Teammates`; first run asks only for the folder and trust, and keys and agents are set in Settings

| | |
|---|---|
| **Instead of** | Epic D9 and #6288: an app folder in `~/Library/Application Support/Teammates/`, and a desktop setup wizard that asks for the model key, the folder and each coding agent's sign-in |
| **Because** | One person, one team: someone who uses both the app and `teammates start` sees the same conversations and plugins, and `~/Teammates` is the same path on every OS (D1). A desktop wizard is a second setup form that must follow every change to Settings; keys are moving per install right now (FIX-3230), and #6288's wizard would already be wrong. Trust's question is the one thing the server can't ask itself before it starts, so it is the one thing the window asks |
| **Locks in** | The desktop's default folder is the command's default, and changes with it. The first minute is a folder picker, one trust question, then Teammates on its Settings screen while no key is set, not a guided wizard. The team folder is visible in the home folder. The window's own browser data stays in the OS's app-data folder, never in the team folder, so a backup or a plugin never carries it |

![D2, where the desktop's team lives and what first run asks. Chosen: the command's own folder, with folder and trust in the window and the rest in Settings. Instead of: an app folder in Application Support and a desktop setup wizard. It comes down to one team behind two doors, against two teams and two setup forms. The price: a less guided first minute and a visible folder in the home folder. Tie: what is asked in total. Locks in the shared default folder. Flips if people who install the app should never meet the folder](figures/d2-one-team.svg)

It comes down to one team: the wizard's folder is a second team the command never sees.

**What would change my mind:** the people we show the app to should never see a folder at all.
Then the app-data folder wins, and the command learns to open it as well, so there is still one
team.

<a name="d3"></a>
## D3 · A plugin pack becomes `<name>-<version>.fsd-plugin`, so the OS can open it

| | |
|---|---|
| **Instead of** | Keeping `.fsd-plugin.tgz` (FIX-3173), and opening packs only from an *Install plugin…* menu item and drops on the open window |
| **Because** | macOS, Windows and Linux file managers pick the app for a file by its last extension. For `.fsd-plugin.tgz` that is `.tgz`, so the app could open packs only by claiming every tarball on the machine. A single-part extension lets a double-click and a Dock drop find Teammates on all three. The format inside is unchanged (a gzip tar), and no release has carried the old name yet: its changeset is still pending |
| **Locks in** | The public file name people send each other, in the app kit, so every app on the kit gets it, not only Teammates. The rename changes `PLUGIN_ARCHIVE_EXTENSION` and the existing fixture names, and adds nothing for the old name: it never shipped, so there is nothing to migrate or refuse by name (BP-034: abandoned). Nothing reads both. Call sites that the rename moves in the same PR, or builds from `PLUGIN_ARCHIVE_EXTENSION`: the FIX-3175 closure goal ([#6422](https://github.com/fixpoint-labs/flow-state-dev/pull/6422)), which packs `*.fsd-plugin.tgz` and calls `add` on it, and the FIX-3238 test fixtures ([#6463](https://github.com/fixpoint-labs/flow-state-dev/pull/6463)), which write the literal name |

![D3, what a plugin pack's file is called. Chosen: name-version.fsd-plugin. Instead of: keeping .fsd-plugin.tgz. It comes down to double-clicking a pack: the OS finds Teammates for the single extension, and for .tgz finds an archive tool unless the app claims every tarball. The price: a rename in the app kit, its pending changeset and its fixture names. Tie: what is inside the file. Locks in the public file name. Flips if a release has already sent .fsd-plugin.tgz to people](figures/d3-pack-extension.svg)

It comes down to the double-click: the OS only reads `.tgz`, so the old name opens in an archive tool.

**What would change my mind:** a release that already sent `.fsd-plugin.tgz` files to people.
Then the old name stays, and the desktop opens packs from the menu and from drops only.

## Decided, not asked

- **The desktop composes `start`, never `runAppHost` in Electron's own Node.** Native modules
  (SQLite) are built for the bundled Node 24, and every route runs the command (epic ER-1). The
  window passes `--no-open`, `--port 0`, and a launch environment with Electron's own variables
  removed. The window picks no port.
- **The window loads only the port that `start` reports over the launcher channel.** `start`
  sends the port the serving child actually bound, read after the child's listen succeeds, on the
  first start and after each restart. Never the number the restart parent picked for `--port 0`
  and released, since another process can take it in between; and the window navigates only on a report. The channel is the proof that the server
  is the one the window started, so no launch token is needed. If `start` exits before it reports
  a port, the window shows the error and the log, and never probes or loads a port. This closes
  the gap where another local process takes a pre-picked port, answers `/healthz` and receives
  the bridge (Gitar, [#6466](https://github.com/fixpoint-labs/flow-state-dev/pull/6466#discussion_r4906490714)).
- **Quit closes the channel the window launched `start` with; `start` drains and exits when it
  closes.** That is the convergence point for "nothing outlives Quit", and it reaches the server
  in two hops, both by channel. Window to `start`: the launcher channel. `start` to its serving
  child: the restart parent asks the child to close over the channel it already uses to hand over
  the sign-in, the child runs the host's drain and store cleanup and exits, and today's repeated
  SIGTERM is only the fallback after a timeout. A signal on Windows is a forced kill that skips the
  drain, so neither hop relies on one. This lives in the app host, not the desktop app, so
  FIX-3228 is packaging only (Codex, [#6466](https://github.com/fixpoint-labs/flow-state-dev/pull/6466#discussion_r4906500004)).
  The launcher's channel is not the restart parent's own child channel. A crash of the window
  closes it too.
- **FIX-3236 blocks this issue.** `start` logs harness readiness, and that check can outlive the
  host; the Quit leg (signal **e**) fails until it is fixed. Linear carries the relation.
- **FIX-3227 owns the Plugins screen, its upload route and the install; this issue owns
  delivering an opened or dropped pack's bytes to it, as an upload.** No file path crosses to the
  page or the server ([#6472](https://github.com/fixpoint-labs/flow-state-dev/pull/6472)). FIX-3227 lands first; its desktop half ("opening a pack installs it") is
  met here. The window has no install question of its own, so ER-4 (code shown before install)
  has one place.
- **Trust is asked through `confirmTrust`**, the window putting its question and passing back the
  answer. Nothing else grants trust.
- **The page gets one receive-only bridge** (an opened pack's bytes, which the page sends to FIX-3227's upload route). The window loads only the
  host's loopback origin; any other link opens in the browser.
- **The menu's *Restart* is the app's own restart (exit 75)**, so FIX-3191's rollback applies.
  *Plugins* and *Install plugin…* go to FIX-3227's screen; *Open team folder* and *Logs* open the
  file manager.
- **Signing is configuration.** The CI job signs and notarizes when the Apple secrets are set, and
  ad-hoc signs otherwise, with the first-open steps in the app's README (epic D9, kept).
- **The window's own browser data** lives where Electron's `app.getPath('userData')` puts it,
  already per OS; it is not a table row.
- **An opened pack arrives one way per OS** (`open-file` on macOS, `argv` and `second-instance`
  elsewhere) and is handled once, in the one handler that reads the file and hands its bytes to
  the page.
- **The window leaves the page whenever its server can stop answering**: on `start`'s restart
  report, on `start`'s exit, and when the channel closes. It shows a local status screen and
  loads the page again only on the next port report, so a process that takes the free port during
  a restart never receives what the page sends (Cursor, [#6466](https://github.com/fixpoint-labs/flow-state-dev/pull/6466#discussion_r4906547508)).

## Considered and dropped

| Alternative | Why not |
|---|---|
| Build on #6288's branch as it stands | Built before the app host, `.flow-state/`, plugins and keys per install. It reaches into Teammates' sources through two checkout-only subpaths. Its build, CI job and window are reused; its setup and folder are not |
| Run the host inside Electron's Node | One process fewer, and native modules built twice (for Electron's ABI and for Node). Every other route runs `start` on Node 24 |
| A native Swift shell | Epic D9: nobody here maintains Swift, and it fails D1 outright |
| No desktop app: a signed `.pkg` that installs Node and the command, and opens a browser tab | Smallest. A browser tab can't receive a double-clicked pack or a Dock drop, and quitting a tab doesn't stop the server |
| Register `.tgz` as a document type | Teammates would offer to open every tarball on the machine |
| The window picks a free port and waits for `/healthz` on it | Between the pick and `start`'s bind, another process can take the port, answer `/healthz` and get the bridge. The port report over the launcher channel replaces it |
| A per-launch token echoed by `/healthz` | The launcher channel already proves the server is ours; a token adds a second proof and a public field |

## Analysis

2026-12-13 · watermark 2026-12-11 (Jake's comment closing #6288) · **Right approach, one fold.**
Run inline by the spec author: this dispatch had no sub-agent to hand it to, so it is not an
independent read. The reviewer should weigh it as the author's.

1. **Reuse** — every Adds row composes the app kit (`app-cli`, `app-host`, `confirmTrust`, the
   pack path) or FIX-3227's screen; nothing duplicates a mechanism. See
   [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — desktop shells over a local server (VS Code's server mode, Docker Desktop,
   Ollama's app) keep the server a separate process and talk to it over loopback, as here.
3. **Other shapes** — a `.pkg` with a browser tab; recorded in *Considered and dropped*.
4. **New factors** — since the watermark: FIX-3227 and FIX-3228 filed (D1, the FIX-3227 split),
   FIX-3230 keys per install (why D2 sends keys to Settings), FIX-3236 (a blocker).
5. **Necessity** — asked for, and the one route a person with no terminal can take.
6. **Ergonomics** — nothing new to learn: the app's screens are the web app's.
7. **Concerns** — the stop path on Windows (a signal skips the drain). **Folded**: Quit closes a
   channel, and `start` stops on it.

## How it got here

- **Draft** — framed as a window over the command for a person with no terminal, platform-neutral
  by a table and a Linux CI leg; rebuilt on the app host from #6288's build, CI job and window,
  with its setup wizard, folder and macOS-only paths left behind.
- **Review** — the window no longer picks a port: `start` binds port 0 and reports the port
  over the launcher channel, because a pre-picked port can be taken by another process that then
  gets the bridge (Gitar). D3 adds nothing for the old pack name, and D1's table keeps decisions
  only, because both were weight with nothing to carry (the owner's two cuts).
- **Review** — the stop path reaches the serving child by a channel too, with SIGTERM as the
  fallback, because the restart parent's SIGTERM is a forced kill on Windows (Codex). The
  reported port is the child's bound port, not the parent's pre-pick.
- **Review** — the window leaves the page while its server can be down (a restart, an exit, a
  closed channel), and a control runs a stand-in that serves the picked port first (Cursor). The
  desktop hands FIX-3227 a pack's bytes, not its path, to match FIX-3227's spec.

## Notes from review

- "consider one sentence in implementation that the **job is path-scoped** (e.g. `apps/teammates-desktop/**`) and caches bundled Node/toolchain, while still requiring both runners before merge for desktop-touched PRs." — Cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6466#discussion_r4906502472)). Adopted as the implementer's line: path-scoped, Node cached, both runners required on any PR that touches the desktop app.
- "a single alternate-folder leg in required CI may be enough; second plugin could be optional unless you've seen real regressions there." — Cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6466#discussion_r4906502475)). Noted for the implementer: one required alternate-folder leg; a second plugin is the implementer's call. The goal is unchanged.
- "wire port-report + channel-close into the existing restart-parent drain / ready point, not add a second shutdown path. Same for env scrub: prefer `launchEnv()` over ad-hoc `ELECTRON_*` deletes." — Cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6466#discussion_r4906502479)). The first half is now in the Adds row. On the second half: `launchEnv()` is a snapshot of the environment the app kit was loaded with, and it removes nothing, so the implementer chooses how Electron's variables are kept out of `start`.
- "explicitly **do not** reintroduce agent binary bundling (~400MB each)" — Cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6466#discussion_r4906502484)). Now a line in the #6288 row.

These are inputs, not instructions. Adopt, adapt, or discard; you owe no justification for
discarding one.

**Open: none.**
