# Plan — Teammates and plugins

[Spec](SPEC.md) · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · **Plan**

The order the epics run in, what each hands the next, and what is deliberately not next. Status is
[the epics table](SPEC.md#the-epics--derived-live-2026-12-29)'s; this page does not repeat it.

## The arc

![The arc](figures/arc.svg)

Five bars are closed. Teammates 1.0 ran Dec 8 to Dec 13, the app kit and plugins Dec 10 to Dec 15,
a smaller task API Dec 17 to Dec 19, and the workstream kit Dec 20 to Dec 29, each from its approved
epic spec to its wrap. Two bars run to now: Plugin Builder's since Dec 13, and the example plugins'
since Dec 23. Four lanes are empty: the security epic (filed Dec 14), the workstation layout (three
children shipped while the epic reads Backlog), a coordinator that only routes (filed Dec 18), and
Work Items (filed Dec 27), dashed because its spec is a draft. Multi-session conversations is
dashed because it is a backlog issue, not an epic.

| Lane | Consumes | Releases |
|---|---|---|
| **Teammates 1.0** · FIX-3151, *done* | Its own package, Settings and restart, the server install; the folder and the app host's sign-in from FIX-3165, plugin folders from FIX-3166, through FIX-3169, FIX-3188 and FIX-3207 | Released: Teammates installed without a clone, on a server behind a sign-in, running from a `.flow-state/` folder with that folder's own workers and plugins, and this repository's own install |
| **the app kit** · FIX-3165, *done* | Teammates' `server/` and kit screens, `fsdev dev --app`, the files that name `.fsdev` ([the read](SPEC.md#the-outcome)), `buildKitScreens` borrowed from #6285 | Released: `@flow-state-dev/app`, with the UI slot kind and build, `.flow-state/` with scopes, settings, keys per install and the trust record, plugin settings pages, the app CLI, one app host. Six known gaps carried ([below](#carried-from-the-app-kit)) |
| **plugins** · FIX-3166, *done* | `defineKit`'s slots and the hooks epic's kit fills, Workforce's loaders, `resolveScopes` and the trust record from FIX-3165, code borrowed from FIX-3153's draft (#6284) | Released: slots filled from files, required fills and the install report, the plugin folder with `plugin.json` and a bundled `kit/`, pack, add and share, and the start secret on every admin write. Gaps carried ([below](#carried-from-plugins)) |
| **Plugin Builder** · FIX-3167 | Both kits above, code borrowed from Kit Builder's draft (#6297) | A teammate that changes Teammates through a plugin, safely (FIX-3161), with skills (FIX-3320) and builds in background tasks (FIX-3321); installing, exporting and managing plugins from inside Teammates (FIX-3227) |
| **one security model** · FIX-3249, *not started* | The security findings plugins deferred, plugin gate hardening (FIX-3225), the desktop window's guard (FIX-3253) | One security model for the app kit and Teammates |
| **the workstream kit** · FIX-3307, *done* | Today's Workforce workstreams, which it removed; `askUser`'s no-task question and message boards from FIX-3298 | Released: `@flow-state-dev/workstreams`, with milestones to a checked done and the rollup; the Pull Request workstream; workgroups as N-member message boards; Projects in `@flow-state-dev/projects`. What is left is carried ([below](#carried-from-the-workstream-kit)) |
| **a smaller task API** · FIX-3298, *done* | Today's task tools and the three ways to ask a person | Released: four verbs (`tell`, a task, `askUser`, `askSession`), message boards, one `parent` field, the `waiting` status, open tasks on a board. Closure miss F8 carried to FIX-3327 |
| **the workstation layout** · FIX-3271, *not started* | Teammates' sidebar and plugin tabs | A rail and two panels, pins, Inbox and ⌘K. FIX-3272 merged, FIX-3319 done |
| **a coordinator that only routes** · FIX-3327, *not started* | FIX-3298's four verbs, Workforce's coordinator flow | The Teammates chief of staff on that flow: its routing step can only file, so work goes out as a task |
| **example plugins** · FIX-3381 | The plugin folder, Teammates' slots | Plugins to install from `examples/plugins/`. None merged yet |
| **Work Items** · FIX-3435, *draft, not approved* | The workstream kit, which it proposes to replace; FIX-3353 and the rest of FIX-3316's check | *Proposed:* one shared record per piece of work; the reviews that turn on in an installed Teammates |

#6284, #6285 and #6297 are closed drafts, kept only as code to borrow from; none is a dependency.

The app kit and plugins ran beside Teammates 1.0, and their seam is pinned in both merged specs:
the app kit's `./host` and `./kit` contract (scopes, settings, keys, trust, the bundler), which
plugins builds against. Teammates' move onto `.flow-state/` (FIX-3169) was where all three met, and
it is done. Plugin Builder is under way: FIX-3161, FIX-3227 and FIX-3320 are done, and the PRs of
FIX-3321 are merged. A smaller task API wrapped on Dec 19; the workstream kit was built
on it and wrapped on Dec 29, and the coordinator that only routes builds on it next. The desktop app
shipped for macOS on Dec 15 (FIX-3156). Its Windows and Linux builds (FIX-3228) and FIX-3234, Teammates'
environment-only settings moved into settings, are Backlog and sit in no epic.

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
- **Closed with the desktop app, [FIX-3156](https://linear.app/fixpoint-labs/issue/FIX-3156).** Its D3 renamed a plugin pack to
  `.fsd-plugin` in [#6499](https://github.com/fixpoint-labs/flow-state-dev/pull/6499), merged Dec 15. The old `.fsd-plugin.tgz` name is
  abandoned, not refused by name, because it never shipped.

<a name="carried-from-the-workstream-kit"></a>
## Carried from the workstream kit

FIX-3307 wrapped on Dec 29 with these open.

- **On Work Items, [FIX-3435](https://linear.app/fixpoint-labs/issue/FIX-3435)** (the owner, 2026-12-29). The reviewer
  plugin, [FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353): spec [#6797](https://github.com/fixpoint-labs/flow-state-dev/pull/6797) and build [#6914](https://github.com/fixpoint-labs/flow-state-dev/pull/6914)
  are drafts on hold, and the plugin has not passed on real GitHub. Until FIX-3435's Pull Request
  piece ships, the Pull Request workstream stays off in an installed Teammates. What is left of
  FIX-3316's check folds into FIX-3435's closing check; the check and its log are on branch
  `fix-3316-closure`, not merged. FIX-3435 is a draft, so none of this has a date.
- **In no epic.** [FIX-3344](https://linear.app/fixpoint-labs/issue/FIX-3344), screenshots out of the coding kit into a
  plugin. [FIX-3362](https://linear.app/fixpoint-labs/issue/FIX-3362), a task that still asks for an Accept when its pull
  request merges while the run is finishing.

## What is deliberately not next

- **Multi-session conversations** (FIX-3168). A backlog issue, not an epic. After 1.0, with its
  three open questions for its own spec.
- **What the owner moved out of 1.0** on Dec 13: the harness readiness check that outlives its host
  (FIX-3236), the super app goal's cleanups (FIX-3224), and a `.flow-state/` setup that skips
  install scripts (FIX-3242).
- **A person's own plugins and workers on a shared server** (FIX-3232), and **org-level keys**
  (FIX-3231). Both wait on isolation between people ([PD-8](DECISIONS.md#pd-8), [PD-7](DECISIONS.md#pd-7)).
- **A second app on the app kit.** Shift Manager is on hold.
