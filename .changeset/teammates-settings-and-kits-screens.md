---
"@flow-state-dev/teammates": minor
---

Teammates is customized from inside the app: a Settings screen, a Kits screen, and kits that add screens of their own (FIX-3154).

- **Settings** (sidebar footer) edits `teammates.json`: the team's name, model and model list, the working folder, coding agent, setup command, checks and run timeout, and the port. Each group saves on its own. A setting pinned by a variable where Teammates was started is shown read-only, naming the variable. **Keys** sets, replaces or removes each provider key in `.env.local`, and writes its value nowhere else; a key set where Teammates was started is shown as such and can't be changed here.
- **Restart from the page.** A saved change shows *Restart now*. `teammates start` runs the server under a supervisor that starts it again, and the page follows it to a new port. A change that stops Teammates from starting is undone (the last settings that started are restored, and it starts again), and the page and the terminal say what failed.
- **Kits** lists every kit with its version, author, and what it adds. A switch turns a kit off without removing it (`disabledKits` in `teammates.json`, where the built-in team is `starter`; also `teammates kit enable|disable <name>`). *Export* downloads the kit's `.teammates-kit`. *Remove* removes it. *New kit* makes one, as `teammates kit create` does.
- **Install a kit from the page**: *Install a kit…*, or drop a `.teammates-kit` file anywhere on the page. Before anything is written it shows what the kit adds, whether it upgrades, downgrades or replaces an installed kit (and a warning when the author differs), that its code runs with your permissions, and the file's sha256.
- `teammates kit pack` holds `components.tsx` to what screens may import, and the kit's other files to what its code may import, so a `kit.ts` that imports React is refused when it is packed.
- **Kit screens.** A kit's `components.tsx` default-exports `defineScreens({ panelTabs, pages })` from `@flow-state-dev/teammates/ui`: a tab in each teammate's panel, and a page under *Pages* in the sidebar. Screens use React and the `/ui` exports: `useKitAction` and `useKitView` (a flow the kit's `kit.ts` serves), `Button`, `Card`, `Field`, `Input`, `Textarea`, `Notice`, `Markdown` and `Spinner`, and Tailwind classes in Teammates' tokens. Teammates builds them at start. A screen that throws shows what failed in its place, with *Try again*; a screen that can't build is named on the Kits screen. Any other package import is refused, naming the file and the import.
- `@flow-state-dev/teammates` also exports `defineFlow` and `defineView`, for the flows a kit's screens call.
- `teammates start` reads `.env.local` without changing the environment it was started from.
- `teammates kit list` and `teammates doctor` show kits that are off.
- The example kit `release-notes` gains a *Release notes* page.

Docs: packages/teammates/README.md gains the Settings and Kits screens, restarting from the page, `disabledKits` and `kit enable|disable`, installing by drop, and a Kit screens section: `components.tsx`, `defineScreens`, every `/ui` export, Tailwind in kit screens, and what a screen may import.
