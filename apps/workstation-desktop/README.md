# Workstation for the desktop

Workstation as an app you open from the Dock: a window over the same `flow-state start` every other
way of running Workstation uses, on a Node that comes with the app. Nothing else needs installing.

macOS is the first platform it ships for. Windows and Linux installers come later, from this same
app.

## Install it

1. Download the DMG for your Mac: `Workstation-<version>-arm64.dmg` for Apple silicon,
   `Workstation-<version>-x64.dmg` for Intel.
2. Open it and drag **Workstation** to **Applications**.

### The first time you open it

This build isn't signed with an Apple Developer ID yet, so macOS stops it the first time:

1. Open **Workstation** from Applications. macOS says it can't check the app; click **Done**.
2. Open **System Settings**, then **Privacy & Security**. Near the bottom it names Workstation;
   click **Open Anyway**, and confirm with your password.
3. Open **Workstation** again and click **Open**.

After that it opens like any other app.

## The first run

The window asks which folder holds your team (`~/Workstation` unless you pick another) and whether
to trust it. Trust lets Workstation run the plugins and settings that folder holds. Then Workstation
opens, on **Settings** while no model key is set.

It's the same folder `flow-state start` uses: the app and the command are two ways into one team.

## Plugins

Double-click a plugin pack (`<name>-<version>.fsd-plugin`), drop it on the window or the Dock
icon, or pick one with **File → Install Plugin…**. Workstation shows what the plugin adds and that it
runs code, and installs it only when you approve. **File → Plugins** opens the list of what is
installed.

## The menu

- **Restart Workstation** restarts the server the window shows. If a change breaks the start, the
  last working settings come back.
- **Open Team Folder** and **Show Logs** open them in Finder.
- **Quit** stops the server and everything it started.

## Coding agents

The app doesn't carry Claude Code's or Codex's own programs. Settings shows each coding agent as
ready or not, and what to do about it.

## For contributors

```bash
pnpm turbo run build --filter=@flow-state-dev/workstation   # what the app carries
pnpm --filter @flow-state-dev/workstation-desktop dist       # on Node 24: release/ (a DMG on macOS)
pnpm --filter @flow-state-dev/workstation-desktop start      # the window over this checkout
```

The app's check is `goals/workstation-desktop/a-clean-machine-opens-the-app`, run on Linux and on
macOS (Apple silicon and Intel) by `.github/workflows/workstation-desktop.yml`.
