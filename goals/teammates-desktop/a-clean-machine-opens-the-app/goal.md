# teammates-desktop › it opens on a clean machine

**Issue:** FIX-3156. This is slice 1: the window, the first run and the stop. Later slices add legs **c** (a turn on a scripted model) and **d** (a pack opened by the OS), the bundled-Node half of **a**, and the packaged app with its `system-node` control. Each is the spec's signal of that letter, and none is graded here yet.

**Outcome:** A person opens Teammates' desktop app for the first time. It asks which folder holds the team (`~/Teammates` unless they pick another) and whether to trust it, then shows Teammates. The page shown is the one served by the server the app started. When they quit, nothing the app started keeps running, and its port is closed.

**Input:** a fresh home folder per launch (`HOME`, and so the app-data folder under it), and this checkout's app built by its own `scripts/build.mjs`. **Held out:** the default folder and a picked folder (`<home>/work/our-team`) must both pass. The ports are whatever the OS hands out.

**Signal** (Playwright's Electron driver clicks the app's own pages as a person would; the OS folder picker is answered in the main process, as the person would answer it):

- *a* the window ends on a loopback page whose title is Teammates' (`a:page`). With a process already listening on a loopback port, and a stand-in that takes the port `start`'s restart parent picked before its serving child binds it, the window never loads either one's page (`a:never-the-stand-in`). The stand-in must have held the port for that leg to count (`a:stand-in-ran`).
- *b* the window put trust's question (`b:asked`); after the first run the folder holds `.flow-state/settings.json` (`b:folder`) and is trusted in that home's trust record (`b:trusted`); a picked folder is the only one made (`picked b:only-the-pick`).
- *e* after Quit, every process below the app (`ps`, the same on macOS and Linux) and the app itself have exited (`e:no-process`), and the page's port refuses connections (`e:port-closed`), within 10 seconds.

**Anti-game:** graded on the window's own URL and page, the folder and trust record on disk, and the process table and port after Quit. Never the app's log or a report it makes. The stand-in is a separate process serving `/healthz` 200 and a page with its own mark. It is planted by `stand-in-hook.mjs` (loaded into the command through `NODE_OPTIONS`), which only writes the port `start`'s first listener reserved and waits until the stand-in holds it, so the window's code is what decides whether that page is loaded. A trust check reads the record in the launch's own home, not the runner's.

**Model:** n/a. No turn is taken in slice 1, so no model credential is needed.

**Run:** `pnpm tsx goals/teammates-desktop/a-clean-machine-opens-the-app/run.mts`, on Linux under a display: `xvfb-run -a pnpm tsx …`. Needs `@flow-state-dev/teammates` built (`pnpm turbo run build --filter=@flow-state-dev/teammates`). The run builds the desktop app and downloads Electron's binary. CI: `.github/workflows/teammates-desktop.yml`, on Linux and macOS.

**Controls:** `GOAL_CONTROL=trust-healthz` builds the app with the window picking the port itself and loading it once `/healthz` answers 200, instead of waiting for `start`'s report. It must FAIL `a:never-the-stand-in` (the window shows the stand-in's page), and nothing else. The control is fixed in that build (`scripts/build.mjs --control`), never read from the environment, so no variable can turn it on in the app people run.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-14 | a22dd9d33f + uncommitted slice 1, before Quit left the page | n/a | FAIL | Linux container, Xvfb. `default e:no-process` and `picked e:no-process`: Electron, `start` and its serving child were all still running 10 s after Quit. The page's open connections held the server's drain while the window still showed it. Fixed: Quit loads the app's status page before it closes the launcher channel |
| 2026-12-14 | same, Quit leaves the page first | n/a | PASS | default: page from the reported port; 9 processes gone and the port closed 1733 ms after Quit. picked: the same, 1973 ms. stand-in: held the picked port; the window showed its own status page ("Teammates stopped"). read: launches graded: 3 |
| 2026-12-14 | same, `GOAL_CONTROL=trust-healthz` | n/a | FAIL (expected) | only `a:never-the-stand-in`: the window loaded http://127.0.0.1:42821/, the stand-in's page |
| 2026-12-14 | 13f0e86cc1 (on #6476 at 4884612373, with #6482 merged in) | n/a | PASS | Linux container, Xvfb, Node 22. default: 9 processes gone and the port closed 2422 ms after Quit; picked: 2558 ms; stand-in held the picked port and the window showed "Teammates stopped". read: launches graded: 3 |
| 2026-12-14 | same, `GOAL_CONTROL=trust-healthz` | n/a | FAIL (expected) | only `a:never-the-stand-in`: the window loaded the stand-in's page at http://127.0.0.1:45379/ |
