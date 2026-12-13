# Plan — Teammates and plugins

[Spec](SPEC.md) · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · **Plan**

The order the epics run in, what each hands the next, and what is deliberately not next. Status is
[the epics table](SPEC.md#the-epics--derived-live-2026-12-13)'s; this page does not repeat it.

## The arc

![The arc](figures/arc.svg)

Teammates 1.0's bar is closed: it ran Dec 8 to Dec 13. The app kit's and plugins' bars run from
Dec 10 to the now line, each at its closure. Plugin Builder has no bar yet: its first issues are
next in the owner's queue. Multi-session conversations is dashed because it is a backlog issue, not
an epic.

| Lane | Consumes | Releases |
|---|---|---|
| **Teammates 1.0** · FIX-3151, *done* | Its own package, Settings and restart, the server install; the folder and the app host's sign-in from FIX-3165, plugin folders from FIX-3166, through FIX-3169, FIX-3188 and FIX-3207 | Released: Teammates installed without a clone, on a server behind a sign-in, running from a `.flow-state/` folder with that folder's own workers and plugins, and this repository's own install |
| **the app kit** · FIX-3165 | Teammates' `server/` and kit screens, `fsdev dev --app`, the files that name `.fsdev` ([the read](SPEC.md#the-outcome)), `buildKitScreens` borrowed from #6285 | `@flow-state-dev/app`: the UI slot kind and build, `.flow-state/` with scopes, settings, keys and the trust record, plugin settings pages, the app CLI, one app host |
| **plugins** · FIX-3166 | `defineKit`'s slots and the hooks epic's kit fills, Workforce's loaders, `resolveScopes` and the trust record from FIX-3165, code borrowed from FIX-3153's draft (#6284) | Slots filled from files, required fills and the install report, the plugin folder, sharing |
| **Plugin Builder** · FIX-3167 | Both kits above, code borrowed from Kit Builder's draft (#6297) | A teammate that changes Teammates through a plugin, safely (FIX-3161); installing, exporting and managing plugins from inside Teammates (FIX-3227) |

#6284, #6285 and #6297 are closed drafts, kept only as code to borrow from; none is a dependency.

The app kit and plugins ran beside Teammates 1.0, and their seam is pinned in both merged specs:
the app kit's `./host` and `./kit` contract (scopes, settings, keys, trust, the bundler), which
plugins builds against. Teammates' move onto `.flow-state/` (FIX-3169) was where all three met, and
it is done. Next in the owner's queue: FIX-3227 and FIX-3161 (Plugin Builder), the desktop app
(FIX-3156, then Windows and Linux in FIX-3228), and FIX-3234, Teammates' environment-only settings
moved into settings. The last three sit in no epic.

## What is deliberately not next

- **Multi-session conversations** (FIX-3168). A backlog issue, not an epic. After 1.0, with its
  three open questions for its own spec.
- **What the owner moved out of 1.0** on Dec 13: the harness readiness check that outlives its host
  (FIX-3236), the super app goal's cleanups (FIX-3224), and a `.flow-state/` setup that skips
  install scripts (FIX-3242).
- **A person's own plugins and workers on a shared server** (FIX-3232), and **org-level keys**
  (FIX-3231). Both wait on isolation between people ([PD-8](DECISIONS.md#pd-8), [PD-7](DECISIONS.md#pd-7)).
- **A second app on the app kit.** Shift Manager is on hold.
