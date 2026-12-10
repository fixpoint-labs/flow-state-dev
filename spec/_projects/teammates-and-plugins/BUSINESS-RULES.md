# Rules — Teammates and plugins

[Spec](SPEC.md) · [Decisions](DECISIONS.md) · **Rules** · [Plan](PLAN.md)

What every epic under this project obeys. Each rule has exactly one owner: the epic that
implements and proves it. Every other epic inherits it. None is built yet, so *checked where* names
the epic check that must prove it.

| | Rule | Owner | Checked where |
|---|---|---|---|
| **PR-1** | When a plugin fills a slot the current app does not have, then the fill is skipped and listed in an install report; when the plugin marked that fill required, then the install fails | FIX-3166 | FIX-3166's closure, installing a plugin into an app that lacks one of its slots; UI slots in FIX-3165 report through the same list |
| **PR-2** | When a plugin is built, then its bundle leaves out the host-supplied shared libraries (React, zod, `@flow-state-dev/*`), and the app kit holds that list | FIX-3165 | FIX-3165's check that a plugin's component loads against the host's copies; FIX-3167's builder uses the same build |
| **PR-3** | When FSD reads a plugin, at user scope, from a folder's `.flow-state/`, or installed, then it reads one layout: `plugin.json`, convention folders, and an optional `kit/` | FIX-3166 | FIX-3166's spec review and closure; FIX-3162, Teammates' clean-machine closure |
| **PR-4** | When an app stores data, then it writes under `.flow-state/data/<app>/`; when it reads config, then from its own key in `.flow-state/settings.json` | FIX-3165 | FIX-3165's closure; FIX-3162 |
| **PR-5** | When FSD meets an old layout (`.fsdev/`, `teammates.json`, `.teammates/`, `kits/`), then it refuses it by name: no dual-read and no migration (BP-034) | FIX-3165 | FIX-3165's closure; Teammates' refusal is inherited by FIX-3151 |

PR-5's Teammates half is claimed by two epic descriptions; FIX-3165's and FIX-3151's specs settle
which one carries the move ([the epics](SPEC.md#the-epics--derived-live-2026-12-10)).

**No epic may** drop a fill silently; write to `.fsdev/` once FIX-3165 lands; add a second way to
declare a slot beside `slot.*`; make a plugin an npm package for anything but native code; read
`.agents/` or `.claude/` in the foundation rather than through a plugin; or add config shared across
apps before a second app exists.
