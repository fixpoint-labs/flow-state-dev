# Plan — Teammates and plugins

[Spec](SPEC.md) · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · **Plan**

The order the epics run in, what each hands the next, and what is deliberately not next. Status is
[the epics table](SPEC.md#the-epics--derived-live-2026-12-10)'s; this page does not repeat it.

## The arc

![The arc](figures/arc.svg)

Three bars, one per 1.0 epic: Teammates 1.0 started on Dec 8, the app kit and plugins on Dec 10
with their epic specs in review. Plugin Builder is dashed because it is optional, and
multi-session conversations because it is a backlog issue, not an epic.

| Lane | Consumes | Releases |
|---|---|---|
| **Teammates 1.0** · FIX-3151 | Its own package (#6282), Settings and restart (#6285), the server install (#6287); then the folder from FIX-3165 and plugin folders from FIX-3166, through FIX-3169 | Teammates installed without a clone, on a server behind a sign-in, running from a `.flow-state/` folder, and this repository's own install |
| **the app kit** · FIX-3165 | Teammates' `server/` and kit screens, `fsdev dev --app`, the 22 files that name `.fsdev` ([the read](SPEC.md#the-outcome)) | The UI slot kind and build, `.flow-state/` with scopes and settings, plugin settings pages, the app CLI, one app host |
| **plugins** · FIX-3166 | `defineKit`'s slots and the hooks epic's kit fills, Workforce's loaders, code borrowed from FIX-3153's draft (#6284) | Slots filled from files, required fills and the install report, the plugin folder, sharing, the `agents` and `claude` plugins |
| **Plugin Builder** · FIX-3167, *optional* | Both kits above, code borrowed from Kit Builder's draft (FIX-3161, #6297) | A teammate that changes Teammates through a plugin, safely |

FIX-3153 and FIX-3161 are Backlog; their drafts stay open only to borrow code from.

The app kit and plugins run beside Teammates 1.0 and agree their seam early: the app kit defines
the folder and its scopes, plugins defines how plugin folders fill slots. Teammates' move onto
`.flow-state/` (FIX-3169) is the point where all three meet.

## What is deliberately not next

- **The macOS app** (FIX-3156, #6288). After 1.0 and bundled plugins.
- **Multi-session conversations** (FIX-3168). A backlog issue, not an epic. After 1.0, with its
  three open questions for its own spec.
- **Plugin Builder** (FIX-3167), unless hand-written plugins prove not enough (the kill line).
- **A second app on the app kit.** Shift Manager is on hold.
