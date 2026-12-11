---
"@flow-state-dev/teammates": minor
---

Teammates has a Settings screen, and restarts itself to apply what you change there (FIX-3154).

- **Settings** (sidebar foot) edits `teammates.json`: the team's name, model and model list, the working folder, coding agent, setup command, checks and run timeout, and the port. Each group saves on its own. A setting pinned by a variable where Teammates was started is shown read-only, naming the variable. **Keys** sets, replaces or removes each provider key in `.env.local`, and writes its value nowhere else; a key set where Teammates was started is shown as such and can't be changed here.
- Only the app's operator (its `user` setting) can read or change the settings and keys.
- **Restart from the page.** A saved change shows *Restart now*. `teammates start` runs the server under a supervisor that starts it again, and the page follows it to a new port. A change that stops Teammates from starting is undone (the last settings that started are restored, and it starts again), and the page and the terminal say what failed.
- `teammates start` reads `.env.local` without changing the environment it was started from.

Docs: packages/teammates/README.md gains the Settings screen, the keys it sets, and restarting from the page.
