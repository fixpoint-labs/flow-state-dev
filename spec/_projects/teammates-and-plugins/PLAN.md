# Plan — Teammates and plugins

[Spec](SPEC.md) · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · **Plan**

The order the epics run in, what each hands the next, and what is deliberately not next. Status is
[the epics table](SPEC.md#the-epics--derived-live-2026-12-10)'s; this page does not repeat it.

## The arc

![The arc](figures/arc.svg)

One bar, two days old: Teammates 1.0 started on Dec 8. The app kit and plugins have sessions
writing their epic specs but no bar until Linear starts them, and the two lanes below wait.

| Lane | Consumes | Releases |
|---|---|---|
| **Teammates 1.0** · FIX-3151 | Its own package (#6282), Settings and restart from #6285, the server install (#6287); then the folder from FIX-3165 and plugin folders from FIX-3166 | Teammates installed without a clone, on a server behind a sign-in, running from a `.flow-state/` folder, and this repository's own install |
| **the app kit** · FIX-3165 | Teammates' `server/` and kit screens, `fsdev dev --app`, the 15 `.fsdev/` call sites | The UI slot kind and build, `.flow-state/` with scopes and settings, plugin settings pages, the app CLI, one app host |
| **plugins** · FIX-3166 | `defineKit`'s slots and the hooks epic's kit fills, Workforce's loaders, #6284's starter team and pack/add | Slots filled from files, required fills and the install report, the plugin folder, sharing, the `agents` and `claude` plugins |
| **Plugin Builder** · FIX-3167 | Both kits above, Kit Builder (#6297, FIX-3161) | A teammate that changes Teammates through a plugin, safely |
| **multi-session conversations** · FIX-3168 | Teammates 1.0 | Several sessions with one teammate |

The app kit and plugins run beside Teammates 1.0 and agree their seam early: the app kit defines
the folder and its scopes, plugins defines how plugin folders fill slots. Teammates' move onto
`.flow-state/` is the point where all three meet.

## What is deliberately not next

- **The macOS app** (FIX-3156, #6288). After 1.0 and bundled plugins.
- **Multi-session conversations** (FIX-3168). After 1.0, with its three open questions for its own
  spec.
- **A second app on the app kit.** Shift Manager is on hold.
- **Left nav and command palette slots.** After the first UI slots and session item renderers.
