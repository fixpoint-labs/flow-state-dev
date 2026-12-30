# @flow-state-dev/workstation

A team of AI teammates you talk to, each in one long conversation. They hand each other work and run coding tasks in the background on Claude Code, Codex or Cursor.

## Run it

Needs Node 24 or later, git for coding, and a model key.

```bash
npm install -g @flow-state-dev/workstation
cd my-repo
flow-state init .              # answer y to trust the folder
export OPENAI_API_KEY=...     # or AI_GATEWAY_API_KEY
flow-state start               # http://localhost:4400
```

## Commands

| Command | What it does |
| --- | --- |
| `flow-state init [folder] [--trust]` | Makes a Workstation folder and asks to trust it |
| `flow-state start [folder]` | Opens the app. `--port`, `--host`, `--no-open`, `--dotenv` |
| `flow-state doctor [folder]` | Checks trust, settings, keys, coding, coding agents and GitHub |
| `flow-state serve [folder]` | Serves it behind a password. Needs `WORKSTATION_PASSWORD_HASH` |
| `flow-state hash-password` | Reads a password on stdin and prints its hash |
| `flow-state add` | Installs a plugin |
| `flow-state --version` | Prints the version |

With no folder named: the current one if it has `.flow-state/settings.json`, else `~/Workstation`. The package also installs `flow-state`, which runs `start` when given no arguments.

Settings live in `.flow-state/settings.json` under `workstation`, keys in `.flow-state/.env`, and data in `.flow-state/data/workstation/`.

## Exports

| Import | What it has |
| --- | --- |
| `@flow-state-dev/workstation/kit` | The `workstation`, `workstationSidebar` and `coder` kits, `BUILT_IN_SECTIONS`, and the props types for plugin components |
| `@flow-state-dev/workstation/app` | The app contract `fsdev dev --app` reads |

Docker and systemd files are in `deploy/`. Claude Code and Cursor coding runs are not sandboxed: they work as the same operating-system user as the server. Codex runs are contained: they write only their checkout and its git directories and reach only GitHub, but can read what that user can.

Docs: [Workstation](https://flow-state.dev/docs/catalog/starters/teammates), [deploying it](https://flow-state.dev/docs/build/deploy/teammates), [plugin slots](https://flow-state.dev/docs/catalog/starters/teammates-plugins).
