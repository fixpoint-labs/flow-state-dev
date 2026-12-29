# Decisions — Teammates and plugins

[Spec](SPEC.md) · **Decisions** · [Rules](BUSINESS-RULES.md) · [Plan](PLAN.md)

Calls that bind more than one epic under this project. A call one epic owns lives in that epic's
spec. Every card below is the product owner's. PD-1 to PD-5 were made on 2026-12-10, when FIX-3151
was re-scoped and FIX-3165 to FIX-3167 were filed, and PD-6 as the answer A1 later that day; they
are recorded in FIX-3165's and FIX-3166's merged epic specs and in
[the working map](https://claude.ai/artifact/7Jd6vGDUVV4gDoGywjhPEV). PD-7 and PD-8 are his calls
of 2026-12-12 and 2026-12-13, recorded in FIX-3212, FIX-3230 and FIX-3232; PD-7 was amended on
2026-12-15 to match his 2026-12-13 decisions on keys. No epic reopens them.

<a name="pd-1"></a>
### PD-1 · Two nouns: a kit declares extension points, a plugin is a folder that fills them

**Binds** every epic here.

A kit is an SDK: it declares slots, hooks and file conventions. A plugin is always a folder and
fills what the current app and its kits offer. Something that declares no points of its own is a
plugin. A plugin that needs a point nobody offers carries a kit in `kit/`, so a plugin never hits a
wall. Rejected: one noun. FIX-2837, which would have renamed kits to plugins, was canceled, and the
glossary keeps *kit* and adds *plugin* (FIX-3166).

**Costs** two nouns a newcomer has to tell apart. Accepted: each names a different job.

<a name="pd-2"></a>
### PD-2 · File conventions become slots filled from files, on `slot.*`

**Binds** FIX-3166, FIX-3165, FIX-3167.

`WORKER.md`, `TEAM.md`, `SKILL.md`, resources and schedules move fully into `defineKit` as slots
with a files option: a path pattern plus the slot's own reader, replacing `directory: { read }`.
The foundation walks every plugin folder in scope order and feeds the slot. The UI slot kind is a
slot like any other. Rejected: a separate `defineSlot`, a second way to declare one thing, which
earns its place only when something outside a kit must name a slot first. Nothing does.

**Costs** a change to `defineKit` that every kit sees. Accepted: Teammates' copy-and-merge at each
start is deleted in exchange.

<a name="pd-3"></a>
### PD-3 · Plugin code is bundled when it is built; the host supplies shared libraries

**Binds** FIX-3165, FIX-3166, FIX-3167.

A plugin with only Markdown builds nothing; one with blocks or components is bundled into its
folder, as Obsidian and VS Code plugins are. The host supplies React, zod and `@flow-state-dev/*`,
and bundles leave them out, so schema and component checks work across copies. A plugin needs a
package only for native code. Rejected: a folder that installs its own npm dependencies.

**Costs** a shared-library list someone owns: the app kit ([PR-2](BUSINESS-RULES.md)).

<a name="pd-4"></a>
### PD-4 · `.flow-state/` configures the folder it sits in, and replaces `.fsdev/`

**Binds** FIX-3165, FIX-3166, FIX-3151, FIX-3167.

Wherever `.flow-state/` sits, the folder around it is the working root: a repo's code, or a plain
folder of a team's work. User scope is `~/.flow-state/`. Data lives in the folder, at
`.flow-state/data/<app>/`, gitignored by a `.gitignore` the app writes there. Everything under
`.fsdev/` moves inside, and nothing writes `.fsdev/` afterwards. Rejected: the name `.fsd`; data in
user scope keyed by path, as Claude Code does; keeping `.fsdev/` beside it.

**Costs** a committed config folder holding gitignored data. Settled by FIX-3165 for the hardest
case, harness-manager's in-checkout run files: see *decided once*.

<a name="pd-5"></a>
### PD-5 · The app kit is extracted from Teammates, not designed ahead of it

**Binds** FIX-3165, FIX-3151.

A second base kit, independent of Workforce. Teammates' `server/` (init, start, doctor, supervise,
open) and its kit screens are the source; Teammates is its first consumer and configures it. It
absorbs `fsdev dev --app`, so there is one app host. Rejected: designing it for apps that do not
exist yet, and a second host beside `fsdev dev --app`.

**Costs** a kit shaped by one app. Accepted until a second app tells us otherwise.

<a name="pd-6"></a>
### PD-6 · Presence is not install: a folder is trusted once, a plugin is enabled when added

**Binds** FIX-3165, FIX-3166, FIX-3151, FIX-3167.

A folder's own `.flow-state/` is trusted once, by its path, by the person running the app. Until
then one reader runs on it: its `settings.json`, through `kitSettings`. Its conventions,
`plugins/*`, `kit/`, its `.env` and every command it would have the host spawn (`setup`, `checks`)
are skipped and reported. The trust record lives in the host OS user's `~/.flow-state/`, never a
principal's, because the folder's code runs as that user; principals cannot grant or revoke it.
Only an explicit confirmation grants it: `init` asks, or takes `--trust` when run without a
terminal. A plugin under `plugins/` is enabled by the hash of the tree `add` showed, so one dropped
in by hand stays off. FIX-3165 owns the record and its grant (FIX-3176); FIX-3166's walk enforces
it (FIX-3171). Rejected: loading a folder on presence; re-asking whenever its content changes.

A command setting the host acts on (`setup`, `checks`, and the other `trustedOnly` values) is
also fingerprinted when trust is granted. If a pulled commit changes it, the folder's value is
ignored until the person confirms again (the owner's answer (b), 2026-12-10; FIX-3165 A1).

**Costs** one confirmation per folder, and a trusted folder takes a later `git pull` without
asking for anything but a changed command setting.

<a name="pd-7"></a>
### PD-7 · Model keys belong to the install, not to a person

**Binds** FIX-3165, FIX-3151, FIX-3167.

*Amended 2026-12-15, as FIX-3165 wrapped: `~/.flow-state/.env` is no longer a key location.*

`~/.flow-state/` is the personal layer: settings, plugins, workers and trust. It never holds keys.
The install's key file is its `.flow-state/.env`, shared by every app run from that install. Keys
are read in this order, highest first: the launch environment, `--dotenv`, the install's trusted
`.flow-state/.env`, then fsdev's trusted `.env.local` walk-up. The first two are for servers and
CI. Outside a project
an app opens its own default folder (`~/Teammates` for Teammates), and that folder is the install.
A key left in `~/.flow-state/.env` is not read and not migrated; start-up and `doctor` name the
file and where keys go now.

The owner's decisions of 2026-12-13, recorded in
[FIX-3165's decisions, "keys per install"](https://github.com/fixpoint-labs/flow-state-dev/blob/main/specs/epics/FIX-3165/DECISIONS.md#keys-per-install): one key file per install; org-level BYOK is the
eventual target ([FIX-3231](https://linear.app/fixpoint-labs/issue/FIX-3231)); for now,
single-user setups, with room kept for multiple orgs later. Nothing built now closes off an org's
keys: a key source above the install slots in after `--dotenv`. Delivered by FIX-3230,
[#6451](https://github.com/fixpoint-labs/flow-state-dev/pull/6451), merged 2026-12-14. Rejected:
keys per person or principal, which FIX-3181 shipped and FIX-3212 removed; and `~/.flow-state/.env`
as the key file for runs outside a project, which this card named until this amendment.

**Costs** everyone on a shared server spends one key, with no per-person attribution. Accepted
until an org brings its own.

<a name="pd-8"></a>
### PD-8 · The folder is the shared base, and each person adds their own plugins and workers on top

**Binds** FIX-3165, FIX-3166, FIX-3167.

A project's `.flow-state/` is what everyone gets. Each person layers their own plugins and workers
on it from their own user scope. On a single-user host that is already true. On a server that
serves many people it is not built: a person's own folder fills nothing there, and
`add --scope user` refuses with "not yet on shared servers" (FIX-3216). The design is FIX-3232,
which waits on keeping one person's workers and plugin code out of another's run. Rejected: the
base only, for everyone, which closing FIX-3215 left as the interim.

**Costs** isolation between people inside one server process, which no epic here builds yet.

## Who owns what

![Who owns what: six rules against four epics](figures/rules-matrix.svg)

Every rule has one owner. The app kit owns the folder and the build; plugins owns the plugin and
its report; Teammates 1.0 owns refusing its own old layout.

## Decided once

- **App config is namespaced per app** (`teammates: { group }` on a worker; a `teammates` key in
  `.flow-state/settings.json`). Config shared across apps waits for a second app.
- **A fill with no slot in this app is skipped and reported**, and a fill its plugin marks required
  fails the install ([PR-1](BUSINESS-RULES.md)).
- **`.agents/` and `.claude/` come in through optional `agents` and `claude` plugins**, never built
  into the foundation. They add no points, so they are plugins.
- **Scopes mirror Claude Code**: `~/.flow-state/` is user scope, a folder's `.flow-state/` is
  project scope, and shared plugins install into either.
- **The app kit is `@flow-state-dev/app`**: `./kit` (build time), `./host` (the folder's readers
  and the trust record), `./react`. fsdev depends on it, never the reverse (FIX-3165 D2).
- **Coding-run files live in `<checkout>/.flow-state/data/harness-manager/`**, kept out of commits
  by a rule the host writes to the common git dir's `info/exclude` (FIX-3165 D3, D6).
- **Keys: one file per install** ([PD-7](#pd-7)). A folder `.env` is read only once trusted, only
  fills unset names, and never sets a name that steers what a child loads or runs, a proxy or a
  provider base URL (FIX-3165 D7, FIX-3200).
- **On a multi-principal host, user scope is per principal for settings only**, from the verified
  identity, with no fallback to `~/.flow-state/`; keys are never a principal's, and trust stays the
  host OS user's (FIX-3165 D8). Whether per-principal settings stay at all is FIX-3165's to ask.
- **Sign-in is the app host's.** `teammates serve` and `fsdev serve` are thin commands over one
  sign-in (FIX-3198, FIX-3188), settled as Teammates 1.0 wrapped.
- **The start secret guards every admin write** (decision b′, settled as plugins wrapped). Every
  write to the `app-admin-guarded` flow, restart and every plugin action, needs the
  `x-fsd-start-secret` header, and a host on the default body-`userId` resolver refuses them all.
  `app-admin` keeps views and saves. It binds the app kit's host, plugins' actions and Plugin
  Builder's restart.
- **An app fills its own built-in workers in code**, as Teammates does under the root
  `teammates:built-in`, rather than shipping them as a plugin. FIX-3219, which asked for the plugin
  route, was canceled as not a framework gap.
- **Security findings go to the security epic, FIX-3249**, unless the fix is simple. What plugins
  carried there is in [the plan](PLAN.md#carried-from-plugins).
- **Code the desktop app runs stays platform-neutral** (the owner, 2026-12-13): no `/proc`, no
  shell-specific step and nothing macOS-only in the host, the app kit or plugins, because the
  desktop app ships for Windows and Linux too (FIX-3228).
- **Plugin Builder starts on what the app kit and plugins landed.** Its first issue, FIX-3227, is
  done, and so is FIX-3161 (2026-12-20): teammates install, export and manage plugins from inside the app, and
  `?screen=settings&plugins=preview` is the entry point the desktop app (FIX-3156) opens after
  staging a dropped pack.
- **A worker has four verbs, one meaning each** (settled as FIX-3298 wrapped, 2026-12-19, in
  [its D2 and D3](https://github.com/fixpoint-labs/flow-state-dev/blob/main/specs/epics/FIX-3298/DECISIONS.md#d2)).
  `tell` wants no reply. A task (`createTask`) is work, and nobody blocks on it. `askUser` asks a
  person, through the Inbox, as `questions: [...]` of kind `question`, `approval` or `review`.
  `askSession` asks a worker's session: it blocks, has a deadline, and always goes on the pair's
  message board. Binds every epic whose workers file work or ask anything: FIX-3307, FIX-3327,
  Plugin Builder and Teammates.
- **"Board" is never said alone**: it is a `taskBoard` or a `messageBoard`. A pair board is a
  `messageBoard` with two members, its id the sorted pair. A workgroup is a `messageBoard` with N
  members: FIX-3311, in the workstream kit, owns it, on FIX-3318's mechanism.
- **The sender of a message is stamped by the server**, never taken from the caller (BP-031).
- **A `tell` goes to a worker id, `{ task }` or `{ session: string }`.** An app resolves a session
  name through the workforce slot `messages.resolveSession(ctx, session)`, identity by default,
  and the result is still checked. Teammates maps `main:<workerId>` to that worker's conversation.
  A `tell` to a session never opened is refused with `no_session`; the owner chose to keep that
  refusal.
- **A worker's own steps are tasks for the assignee `"self"`**, and a worker flow's entry points are
  `onMessageReceived`, `onTaskReceived` and `onTaskSettled`.
- **The workstream kit asks a person only through `askUser`**, in its no-task `question` kind
  (FIX-3300). It adds no ask API of its own (FIX-3307, [#6614](https://github.com/fixpoint-labs/flow-state-dev/pull/6614)).
- **The Teammates chief of staff moves onto Workforce's coordinator flow**, in the follow-up epic
  FIX-3327. FIX-3298's closure found it writing work itself in one request of sixteen (F8), and
  prompt fixes only moved the miss.
- **A project is long-lived and managed by its user; a workstream is bounded work** (the owner,
  2026-12-21, as the workstream kit built). A project holds what lasts: its brief, repositories,
  members and files. A workstream runs through milestones to a checked done, and is not an area of a
  project. Binds every epic that tracks work: FIX-3307, and FIX-3435 if it is approved.
- **Projects keeps files and per-project MCP servers, and has no coordinator** (the owner,
  2026-12-21, [FIX-3312's amendment](https://github.com/fixpoint-labs/flow-state-dev/blob/main/specs/issues/FIX-3312/DECISIONS.md#amendment-2026-12-21)).
  Projects live in `@flow-state-dev/projects`, which never imports Workforce. A worker in any
  conversation works in a project through `setWorkProject`; `projectCoordinator` is refused by name.
- **Screenshots are a plugin's detail, not the core's** (the owner, 2026-12-21). A project's
  `screenshots` field is gone. The coding kit still has its own option until [FIX-3344](https://linear.app/fixpoint-labs/issue/FIX-3344)
  (Backlog, no epic) moves it to a plugin on a hook. No epic builds on that option.
- **Once a coding task's pull request is open, the task does not ask for Accept** (the owner,
  2026-12-22, [FIX-3360](https://linear.app/fixpoint-labs/issue/FIX-3360), [#6740](https://github.com/fixpoint-labs/flow-state-dev/pull/6740)). It waits on the pull request, where the review happens. This holds
  when the task opened the pull request itself and it carries the branch's last commit; in any other
  case Accept is still asked. Binds Teammates, FIX-3307 and FIX-3435.
- **The reviewer plugin and what is left of the workstream kit's closing check belong to Work Items**
  (the owner, 2026-12-29). FIX-3353 moved to FIX-3435 and neither of its pull requests merges as it
  is. Until FIX-3435 ships its Pull Request piece, the Pull Request workstream stays off in an
  installed Teammates.
- **After 1.0**: multi-session conversations (FIX-3168). The owner moved FIX-3236, FIX-3224 and
  FIX-3242 out of Teammates 1.0 on 2026-12-13.

The 2026-12-10 one-epic calls (Teammates' first UI slots, a default folder such as `~/Teammates`
in place of the `workdir` setting, left nav and command palette later) live in
[FIX-3165's spec](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3165), which builds them.

<a name="open"></a>
## Open

None at this altitude. Whether Work Items replaces the workstream kit is FIX-3435's own gate
([#6974](https://github.com/fixpoint-labs/flow-state-dev/pull/6974), a draft). Settled earlier: whether a trusted folder asks again when its commands change,
answered (b) by the owner on 2026-12-10 ([PD-6](#pd-6)); model keys ([PD-7](#pd-7)); a person's own
plugins and workers on a shared base ([PD-8](#pd-8)). The gaps plugins carried at its wrap each
have an owner, so they are in [the plan](PLAN.md#carried-from-plugins), not here.
