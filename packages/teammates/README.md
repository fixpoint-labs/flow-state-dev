# @flow-state-dev/teammates

A team of AI teammates you talk to, each in one long conversation. They hand each other work and run coding tasks in the background on Claude Code, Codex or Cursor.

## Run it

Needs Node 24 or later, git for coding, and a model key.

```bash
npm install -g @flow-state-dev/teammates
cd my-repo
teammates init .              # answer y to trust the folder
export OPENAI_API_KEY=...     # or AI_GATEWAY_API_KEY
teammates start               # http://localhost:4400
```

## Commands

| Command | What it does |
| --- | --- |
| `teammates init [folder] [--trust]` | Makes a Teammates folder and asks to trust it |
| `teammates start [folder]` | Opens the app. `--port`, `--host`, `--no-open`, `--dotenv` |
| `teammates doctor [folder]` | Checks trust, settings, keys, coding, coding agents and GitHub |
| `teammates serve [folder]` | Serves it behind a password. Needs `TEAMMATES_PASSWORD_HASH` |
| `teammates hash-password` | Reads a password on stdin and prints its hash |
| `teammates add` | Installs a plugin |
| `teammates --version` | Prints the version |

With no folder named: the current one if it has `.flow-state/settings.json`, else `~/Teammates`. The package also installs `flow-state`, which runs `start` when given no arguments.

Settings live in `.flow-state/settings.json` under `teammates`, keys in `.flow-state/.env`, and data in `.flow-state/data/teammates/`.

## Exports

| Import | What it has |
| --- | --- |
| `@flow-state-dev/teammates/kit` | The `teammates`, `teammatesSidebar` and `coder` kits, `BUILT_IN_SECTIONS`, and the props types for plugin components |
| `@flow-state-dev/teammates/app` | The app contract `fsdev dev --app` reads |

Docker and systemd files are in `deploy/`. Claude Code and Cursor coding runs are not sandboxed: they work as the same operating-system user as the server. Codex runs are contained: they write only their checkout and its git directories and reach only GitHub, but can read what that user can.

Docs: [Teammates](https://flow-state.dev/docs/catalog/starters/teammates), [deploying it](https://flow-state.dev/docs/build/deploy/teammates), [plugin slots](https://flow-state.dev/docs/catalog/starters/teammates-plugins).
