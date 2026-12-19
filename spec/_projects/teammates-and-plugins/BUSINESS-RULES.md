# Rules — Teammates and plugins

[Spec](SPEC.md) · [Decisions](DECISIONS.md) · **Rules** · [Plan](PLAN.md)

What every epic under this project obeys. Each rule has exactly one owner: the epic that
implements and proves it. Every other epic inherits it. *Checked where* names the epic check that
proves it. PR-6's owner has wrapped, with FIX-3169 and the clean-machine closure FIX-3162 merged.
PR-2, PR-4 and PR-5's owner, FIX-3165, has wrapped, with its closure FIX-3182
([#6478](https://github.com/fixpoint-labs/flow-state-dev/pull/6478)) merged. PR-1 and PR-3's owner,
FIX-3166, has wrapped, with its closure FIX-3175 ([#6422](https://github.com/fixpoint-labs/flow-state-dev/pull/6422)) merged.

| | Rule | Owner | Checked where |
|---|---|---|---|
| **PR-1** | When a plugin fills a slot the current app does not have, then the fill is skipped and listed in an install report; when the plugin marked that fill required, then the install fails | FIX-3166 | FIX-3166's closure, installing a plugin into an app that lacks one of its slots; UI slots in FIX-3165 report through the same list |
| **PR-2** | When a plugin is built, then its bundle leaves out the host-supplied shared libraries (React, zod, `@flow-state-dev/*`), and the app kit holds that list | FIX-3165 | FIX-3165's check that a plugin's component loads against the host's copies; FIX-3167's builder uses the same build |
| **PR-3** | When FSD reads a plugin, at user scope, from a folder's `.flow-state/`, or installed, then it reads one layout: `plugin.json`, convention folders, and an optional `kit/` | FIX-3166 | FIX-3166's spec review and closure; FIX-3162, Teammates' clean-machine closure |
| **PR-4** | When an app stores data, then it writes under `.flow-state/data/<app>/`; when it reads config, then from its own key in `.flow-state/settings.json` | FIX-3165 | FIX-3165's closure; FIX-3162 |
| **PR-5** | When FSD meets a `.fsdev/` folder, then it refuses it by name, and nothing writes `.fsdev/`: no dual-read and no migration (BP-034). `.flow-state/` is the one folder | FIX-3165 | FIX-3165's closure (FIX-3182), delivered by FIX-3177 |
| **PR-6** | When Teammates meets its old layout (`teammates.json`, `.teammates/`), then it refuses it by name: no dual-read and no migration (BP-034) | FIX-3151 | FIX-3169, Teammates on `.flow-state/`; FIX-3162, Teammates' clean-machine closure |

The old PR-5 covered both halves and was claimed by two epics. It is split along the owner: the
app kit owns the folder and refusing `.fsdev/`, Teammates 1.0 owns moving Teammates onto it.

**No epic may** drop a fill silently; write to `.fsdev/` once FIX-3165 lands; add a second way to
declare a slot beside `slot.*`; make a plugin an npm package for anything but native code; read
`.agents/` or `.claude/` in the foundation rather than through a plugin; add config shared across
apps before a second app exists; read anything from an untrusted folder but its `settings.json`, or
record trust as a side effect of anything but the person's confirmation ([PD-6](DECISIONS.md#pd-6));
read a model key from anywhere but, highest first, the launch environment, `--dotenv`, the install's
trusted `.flow-state/.env` and fsdev's trusted `.env.local` walk-up, or write one anywhere but the
install's `.flow-state/.env`; and never read or write one in a person's or principal's directory,
`~/.flow-state/` included ([PD-7](DECISIONS.md#pd-7)); accept a write to the `app-admin-guarded`
flow, restart or any plugin action, without the `x-fsd-start-secret` header; or put
an OS-specific step (`/proc`, a shell-only command, a macOS-only path) in code the desktop app runs.
