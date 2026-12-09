---
"@flow-state-dev/teammates": minor
---

Teammates has a Mac app, and the command gains what an app needs to run it (FIX-3156).

- **Teammates for Mac** (`apps/teammates-mac`): a DMG for Apple silicon and Intel. Drag it into Applications and open it; it brings its own Node, Teammates and the coding agents. First run asks for a model key and a working folder, checks the coding agents and picks the default one. The app folder is `~/Library/Application Support/Teammates`, a plain app folder `teammates start` also runs. The menu has Settings (⌘,), Install Kit… (⌘O), Kits, Open App Folder, Show Logs and Restart Teammates; `.teammates-kit` files open in it from Finder.
- `teammates start`, run by a program with an IPC channel, reports over it: `ready` with the page's URL, `restarting`, and `recovered` with what failed. It stops when that program goes away.
- `teammates doctor --json` prints the checks as JSON.
- The page takes kit files and screen requests from a desktop shell through a `teammatesDesktop` global, when one is there: a kit file goes to the Kits screen and asks before installing, as a dropped one does.

Docs: the Teammates docs gain a "Teammates for Mac" install path beside `npx` and the server install: download, drag into Applications, first-open steps for a build that isn't notarized, first run, and where the app folder is. packages/teammates/README.md gains `doctor --json`.
