# Plan — Teammates and plugins

[Spec](SPEC.md) · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · **Plan**

The order the epics run in, what each hands the next, and what is deliberately not next. Status is
[the epics table](SPEC.md#the-epics--derived-live-2026-12-17)'s; this page does not repeat it.

## The arc

![The arc](figures/arc.svg)

Teammates 1.0's bar is closed: it ran Dec 8 to Dec 13. The app kit's and plugins' bars are closed
too: both ran Dec 10 to Dec 15. Plugin Builder's bar starts Dec 13, when its epic spec was
approved. The security epic's lane is empty: it was filed Dec 14 and has not started. So are the
three lanes filed Dec 16: the workstream kit and a smaller task API (their epic specs in review as
#6614 and #6618), and the workstation layout, whose first child shipped before the epic left Backlog.
Multi-session conversations is dashed because it is a backlog issue, not an epic.

| Lane | Consumes | Releases |
|---|---|---|
| **Teammates 1.0** · FIX-3151, *done* | Its own package, Settings and restart, the server install; the folder and the app host's sign-in from FIX-3165, plugin folders from FIX-3166, through FIX-3169, FIX-3188 and FIX-3207 | Released: Teammates installed without a clone, on a server behind a sign-in, running from a `.flow-state/` folder with that folder's own workers and plugins, and this repository's own install |
| **the app kit** · FIX-3165, *done* | Teammates' `server/` and kit screens, `fsdev dev --app`, the files that name `.fsdev` ([the read](SPEC.md#the-outcome)), `buildKitScreens` borrowed from #6285 | Released: `@flow-state-dev/app`, with the UI slot kind and build, `.flow-state/` with scopes, settings, keys per install and the trust record, plugin settings pages, the app CLI, one app host. Six known gaps carried ([below](#carried-from-the-app-kit)) |
| **plugins** · FIX-3166, *done* | `defineKit`'s slots and the hooks epic's kit fills, Workforce's loaders, `resolveScopes` and the trust record from FIX-3165, code borrowed from FIX-3153's draft (#6284) | Released: slots filled from files, required fills and the install report, the plugin folder with `plugin.json` and a bundled `kit/`, pack, add and share, and the start secret on every admin write. Gaps carried ([below](#carried-from-plugins)) |
| **Plugin Builder** · FIX-3167 | Both kits above, code borrowed from Kit Builder's draft (#6297) | A teammate that changes Teammates through a plugin, safely (FIX-3161); installing, exporting and managing plugins from inside Teammates (FIX-3227) |
| **one security model** · FIX-3249, *not started* | The security findings plugins deferred, plugin gate hardening (FIX-3225), the desktop window's guard (FIX-3253) | One security model for the app kit and Teammates |
| **the workstream kit** · FIX-3307, *spec in review* | Today's Workforce workstreams, which it removes | Workstreams as their own kit, with phases to a checked done |
| **a smaller task API** · FIX-3298, *spec in review* | Today's task tools and the three ways to ask a person | A task is work, an ask is a question; every task has a board |
| **the workstation layout** · FIX-3271, *not started* | Teammates' sidebar and plugin tabs | A rail and two panels, pins, Inbox and ⌘K. FIX-3272 merged |

#6284, #6285 and #6297 are closed drafts, kept only as code to borrow from; none is a dependency.

The app kit and plugins ran beside Teammates 1.0, and their seam is pinned in both merged specs:
the app kit's `./host` and `./kit` contract (scopes, settings, keys, trust, the bundler), which
plugins builds against. Teammates' move onto `.flow-state/` (FIX-3169) was where all three met, and
it is done. Plugin Builder is under way: FIX-3227 is done, FIX-3161 is next. Also in the owner's
queue: the desktop app (FIX-3156, then Windows and Linux in FIX-3228), and FIX-3234, Teammates'
environment-only settings moved into settings. Those three sit in no epic.

<a name="carried-from-the-app-kit"></a>
## Carried from the app kit

FIX-3165 wrapped on Dec 15 with these known gaps open. None is in an epic; each is tracked on its
own.

- **[FIX-3247](https://linear.app/fixpoint-labs/issue/FIX-3247)** (High). `scopeFolder` shares a user's workspace across tenants and
  orgs with the same user id. The owner deferred it on 2026-12-15; Backlog, outside the epic.
- **[FIX-3043](https://linear.app/fixpoint-labs/issue/FIX-3043)** (High). `fsdev serve` and `fsdev dev` with a constant resolver bind
  the network with no sign-in.
- **[FIX-3226](https://linear.app/fixpoint-labs/issue/FIX-3226)**. A token for scripts and agents calling a kit app on a network.
- **[FIX-3209](https://linear.app/fixpoint-labs/issue/FIX-3209)**. The folder-spelling check's cache replays a pass after the files it
  reads have changed.
- **[FIX-3229](https://linear.app/fixpoint-labs/issue/FIX-3229)**. The key-source hardening shelved from the key-source review.
- **[FIX-3231](https://linear.app/fixpoint-labs/issue/FIX-3231)**. Org-level BYOK, the eventual target for keys ([PD-7](DECISIONS.md#pd-7)).

<a name="carried-from-plugins"></a>
## Carried from plugins

FIX-3166 wrapped on Dec 15 with these open. Each has an owner.

- **On the security epic, [FIX-3249](https://linear.app/fixpoint-labs/issue/FIX-3249).** The two-principal gap (with FIX-3232); the
  restart stability window; grants undone while a failing child is still alive; FIX-3246; pages
  with no start secret cannot restart; the start secret visible in the browser opener's argv; a
  second principal on Teammates holding the secret. From [#6494](https://github.com/fixpoint-labs/flow-state-dev/pull/6494)'s review: the server-side
  `shapeOf` in `packages/workspace` still admits credential-bearing one-slash and scp-with-colon
  git spellings, and the listed request record exposes `input` through an unguarded GET. Plugin
  gate hardening (FIX-3225: an explicit verdict, hash-only and bounded reads, the kit loaded from
  the gated bytes) moved there too.
- **On [FIX-3227](https://linear.app/fixpoint-labs/issue/FIX-3227)**, recorded as a comment there. Dev only: under StrictMode the
  aborted first preview clears `busy` while the retry runs, so the row buttons are briefly
  enabled. The fix goes into the next change to `packages/app/src/react/plugin-manager.ts`.
- **With the desktop app, [FIX-3156](https://linear.app/fixpoint-labs/issue/FIX-3156).** Its D3 renames a plugin pack to
  `.fsd-plugin` in [#6499](https://github.com/fixpoint-labs/flow-state-dev/pull/6499) (a draft, stacked on #6496). The old `.fsd-plugin.tgz` name is
  abandoned, not refused by name, because it never shipped.

## What is deliberately not next

- **Multi-session conversations** (FIX-3168). A backlog issue, not an epic. After 1.0, with its
  three open questions for its own spec.
- **What the owner moved out of 1.0** on Dec 13: the harness readiness check that outlives its host
  (FIX-3236), the super app goal's cleanups (FIX-3224), and a `.flow-state/` setup that skips
  install scripts (FIX-3242).
- **A person's own plugins and workers on a shared server** (FIX-3232), and **org-level keys**
  (FIX-3231). Both wait on isolation between people ([PD-8](DECISIONS.md#pd-8), [PD-7](DECISIONS.md#pd-7)).
- **A second app on the app kit.** Shift Manager is on hold.
