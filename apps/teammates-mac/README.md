# Teammates for Mac

Teammates as a Mac app. Drag it into Applications, open it, and it runs everything itself: its own
Node, Teammates, and the coding agents (Claude Code, Codex and Cursor's). Nothing else needs
installing.

## Install

1. Open `Teammates-<version>-arm64.dmg` (Apple silicon) or `Teammates-<version>-x64.dmg` (Intel).
2. Drag **Teammates** onto **Applications**.
3. Open it from Applications.

### Opening a build that isn't notarized

A notarized build opens like any other app. A build without a Developer ID (a CI artifact, or one you
built yourself) is ad-hoc signed, and macOS asks once before opening it:

1. Open Teammates. macOS says it can't check it; choose **Done**.
2. Open **System Settings → Privacy & Security**, scroll to Security, and choose **Open Anyway** beside
   Teammates.
3. Open Teammates again and confirm.

From then on it opens normally.

## First run

The first time, Teammates asks for two things:

- **A model key**: the provider and the key the team answers with. It is written to the app folder's
  `.env.local` and never leaves this Mac except in calls to that provider.
- **A working folder** (optional): the git checkout your teammates write code in. You can set it
  later in Settings.

Then it checks the coding agents and lets you pick the default one. An agent that isn't signed in
says what it needs: sign in with `claude` or `codex` in Terminal, or set its key in Settings. Then
**Open Teammates**.

## Using it

The window is Teammates itself. The menu adds what a Mac app has:

| Menu | |
| --- | --- |
| **Teammates → Settings…** (⌘,) | Models, keys, the working folder, the coding agent |
| **File → Install Kit…** (⌘O) | Pick a `.teammates-kit` file a friend sent; it shows what's in it and asks first |
| **File → Kits** (⇧⌘K) | Your kits: make one, turn it off, export it to send |
| **File → Open App Folder** | The app folder in Finder: `teammates.json`, `kits/`, `.env.local` |
| **File → Show Logs** | The server's log in Console |
| **File → Restart Teammates** (⇧⌘R) | Restart the server (Settings and Kits restart it for you when they need to) |

Double-clicking a `.teammates-kit` file in Finder, or dropping one on the Dock icon, does the same as
Install Kit.

If the server stops, Teammates restarts it. If it can't start, the window says why, shows the end of
the log, and offers to try again.

## Where things live

| What | Where |
| --- | --- |
| The app folder (your team) | `~/Library/Application Support/Teammates` |
| The window's own data | `~/Library/Application Support/com.fixpointlabs.teammates` |
| The server's log | `~/Library/Logs/Teammates/teammates.log` |

The app folder is a plain Teammates app folder: the same one `teammates init` makes. You can run
`npx teammates start` on it, back it up, or keep it in git. Kits you make live in its `kits/` folder.

## Building it

From this folder in a checkout, on a Mac:

```bash
pnpm dist
```

It builds a DMG for this Mac's architecture in `release/`. It installs Teammates from the checkout's
packed packages, downloads the matching Node from nodejs.org (checked against its SHASUMS256),
and packages them with electron-builder. The app is large because it carries the coding agents:
Claude Code and Codex are native binaries of about 400 MB each.

To sign and notarize it, set these before `pnpm dist`:

| Variable | |
| --- | --- |
| `CSC_LINK`, `CSC_KEY_PASSWORD` | A Developer ID Application certificate (`.p12`, path or base64) and its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarize with an Apple ID |
| `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | Or notarize with an App Store Connect API key |

Without `CSC_LINK` the build is ad-hoc signed. The **Teammates for Mac** workflow builds both
architectures on every change, opens each built app and runs its self-check, and keeps the DMGs as
artifacts. Add the variables above as repository secrets to have it sign and notarize them.

### Developing

```bash
pnpm start          # run the app from this checkout, on the checkout's teammates
pnpm self-check     # run the self-check against a scratch app folder (see below)
pnpm test
```

`pnpm start` uses your real app folder; set `TEAMMATES_APP_FOLDER` to use another one. The
self-check needs `TEAMMATES_APP_FOLDER` set to a folder that doesn't exist yet, and never touches
yours. It fills in first run,
waits for the page, opens Settings from the menu, and, with `TEAMMATES_SELF_CHECK_KIT` set to a
`.teammates-kit` file, installs it the way opening it from Finder would. It prints `self-check: ok`
and exits 0, or prints what failed and the server's log and exits 1.
