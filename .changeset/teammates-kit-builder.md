---
"@flow-state-dev/teammates": patch
---

The built-in team gains Kit Builder, a teammate that changes Teammates itself by building kits in your app folder (FIX-3161).

- **Ask for a teammate with code, a tool, a hook or a screen**, and the team's lead hands it to Kit Builder; you can also talk to Kit Builder directly. A change to your project is still a coding task, and a plain new teammate with no code is still a hire.
- **Kit Builder changes only kits.** It lists the kits and their files, makes a kit, and reads, writes and deletes files inside one kit in `kits/`. It reads the built-in starter team as an example and never changes it. It can't reach `teammates.json`, `.env.local`, `.teammates/`, Teammates' own files or your project: a path outside the kit, a hidden file, `node_modules`, `out` or `dist`, a link, a kit name that isn't one, or a file over 256 KB is refused, naming it. It has no shell, git or network, runs no coding task, and opens no pull request.
- **Applying checks the kit, then restarts Teammates, on your yes.** Kit Builder applies only when you ask in your own message, and asks you to approve first, naming the kits: none of a kit's code runs before that. The check is the next start's own steps run without restarting (each `kit.json`, the merged team and its code, the workers' files and the tools they name, the screens), and every problem names its file as `kits/<name>/…`. A failing check restarts nothing. Run without `teammates start`, it checks, then says to restart Teammates yourself. Share a kit with *Export* on the Kits screen.
- A teammate hired later that names Kit Builder's tools is refused: they are Kit Builder's alone.

Docs: packages/teammates/README.md gains Kit Builder in the built-in team: what it can and can't change, check and apply, and that the team's lead routes changes to Teammates itself to it.
