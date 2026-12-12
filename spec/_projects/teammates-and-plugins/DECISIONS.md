# Decisions — Teammates and plugins

[Spec](SPEC.md) · **Decisions** · [Rules](BUSINESS-RULES.md) · [Plan](PLAN.md)

Calls that bind more than one epic under this project. A call one epic owns lives in that epic's
spec. Every card below is the product owner's, made on 2026-12-10: PD-1 to PD-5 when FIX-3151 was
re-scoped and FIX-3165 to FIX-3167 were filed, PD-6 as the answer A1 later that day. They are
recorded in FIX-3165's and FIX-3166's merged epic specs and in
[the working map](https://claude.ai/artifact/7Jd6vGDUVV4gDoGywjhPEV), and no epic reopens them.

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

**Costs** one confirmation per folder, and a trusted folder takes a later `git pull` without
asking, prompt text included. Whether commands should re-ask is [Open](#open).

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
- **Keys: the person's file outranks the folder's.** A folder `.env` is read only once trusted, only
  fills unset names, and never sets a proxy or provider base URL (FIX-3165 D7).
- **On a multi-principal host, user scope is per principal**, from the verified identity, with no
  fallback to `~/.flow-state/`; trust stays the host OS user's (FIX-3165 D8).
- **Plugin Builder waits** for the app kit and plugins to land their folder and slot pieces.
- **After 1.0**: multi-session conversations (FIX-3168) and the macOS app (FIX-3156).

The same day's one-epic calls (Teammates' first UI slots, a default folder such as `~/Teammates`
in place of the `workdir` setting, left nav and command palette later) live in
[FIX-3165's spec](https://github.com/fixpoint-labs/flow-state-dev/tree/main/specs/epics/FIX-3165), which builds them.

<a name="open"></a>
## Open

Settled since the last refresh: presence loading ([PD-6](#pd-6)); plugin roots through
`openKitFolder` and confined installs (FIX-3166 ER-3, ER-7); `data/<app>/` as a root only
(FIX-3165 ER-9); the run files (*decided once*).

### Should a trusted folder ask again when its commands change?

*Pending the product owner. Asked in FIX-3165's merged spec; the trust record is shared with
FIX-3166, so the answer binds both.*

- **Plain terms.** A folder is trusted once, by its path. After that, someone pushes a commit that
  changes the folder's setup or check command, you pull it, and the app runs the new command on
  your machine without asking.
- **The trade-off.** (a) Keep it as is: no prompt after the first, and a pulled commit can run a
  new command unasked. (b) The trust record also stores a hash of the folder's command settings
  (`setup`, `checks`); when they change, those commands wait for a fresh confirmation, and every
  other setting still loads without a prompt. (c) Hash all of `.flow-state/`: closes the most, but
  asks on every pulled settings edit, which trains people to click through.
- **My recommendation: (b).** One field in the trust record closes the sharpest case, and command
  settings change rarely, so the prompt is rare and means something.
- **What would change my mind.** Command settings turning out to change often, so (b) asks as
  much as (c).
- **What being wrong costs.** (b) wrongly: an occasional extra prompt. (a) wrongly: a pulled
  commit runs a new command on the person's machine, on a server install as the server's user.
  Answered before FIX-3176 and FIX-3171 are built, (b) is one field; after, a stored-record change.
