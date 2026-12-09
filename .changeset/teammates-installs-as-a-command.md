---
"@flow-state-dev/teammates": minor
---

Teammates installs from npm as the `teammates` command, and runs from a folder of your own (FIX-3152).

- **`npx @flow-state-dev/teammates init my-team`** makes an app folder: `teammates.json` (the settings), `.env.local` (model keys, readable by you only), `kits/`, and a `.gitignore` that keeps keys and data out of git. At a terminal, it asks for a model key and a working folder; `--yes` takes the defaults. A folder that already holds an app, or other files, is refused.
- **`teammates start`** serves the team at `http://localhost:4400` and opens the browser. Data lives in the folder's `.teammates/`. With no working folder set, the team works in a git workspace of its own there. Ctrl+C stops it.
- **`teammates doctor`** lists what the folder needs and has: Node 24, git, the settings, each model and how this machine reaches it, the working folder, each coding agent's sign-in, and a GitHub token. Each line that isn't ready says what to do.
- **Settings**: `name`, `model`, `models`, `harness`, `workdir`, `setup`, `checks`, `runTimeoutMs`, `user` and `port`. A `TEAMMATES_<SETTING>` variable overrides each one (`TEAMMATES_CHECKS` splits on `;`, `TEAMMATES_MODELS` on `,`). An unknown key, or a bad value, is refused at start, naming the key or the variable.
- The package ships the Claude Code and Codex SDKs and the OpenAI and Anthropic model providers, so every coding agent and both providers work from one install. Node 24 or later.
