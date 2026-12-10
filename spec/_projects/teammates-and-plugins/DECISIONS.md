# Decisions — Teammates and plugins

[Spec](SPEC.md) · **Decisions** · [Rules](BUSINESS-RULES.md) · [Plan](PLAN.md)

Calls that bind more than one epic under this project. A call one epic owns lives in that epic's
spec. Every card below is the product owner's, made on 2026-12-10 when FIX-3151 was re-scoped and
FIX-3165 to FIX-3167 were filed. They are recorded in FIX-3165's and FIX-3166's *Decided already*
and in [the working map](https://claude.ai/artifact/7Jd6vGDUVV4gDoGywjhPEV), and no epic reopens
them.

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

**Costs** a committed config folder holding gitignored data. harness-manager's in-checkout files
need a home that is never committed (FIX-3165's to settle; its proposal is under [Open](#open)).

<a name="pd-5"></a>
### PD-5 · The app kit is extracted from Teammates, not designed ahead of it

**Binds** FIX-3165, FIX-3151.

A second base kit, independent of Workforce. Teammates' `server/` (init, start, doctor, supervise,
open) and its kit screens are the source; Teammates is its first consumer and configures it. It
absorbs `fsdev dev --app`, so there is one app host. Rejected: designing it for apps that do not
exist yet, and a second host beside `fsdev dev --app`.

**Costs** a kit shaped by one app. Accepted until a second app tells us otherwise.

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
- **Plugin Builder waits** for the app kit and plugins to land their folder and slot pieces.
- **After 1.0**: multi-session conversations (FIX-3168) and the macOS app (FIX-3156).

The same day's one-epic calls (Teammates' first UI slots, a default folder such as `~/Teammates`
in place of the `workdir` setting, left nav and command palette later) live in
[FIX-3165's spec](https://github.com/fixpoint-labs/flow-state-dev/pull/6320), which builds them.

<a name="open"></a>
## Open

Each item is pending, with its owner. Nothing below is decided at this altitude.

### Is a plugin folder that is merely present loaded, or only one someone enabled?

*Security review on [#6318](https://github.com/fixpoint-labs/flow-state-dev/pull/6318), high.
Pending the product owner. Enforcement: FIX-3166's walk. The trust record: user scope, FIX-3165.*

- **Plain terms.** As written, dropping a folder into a project's `.flow-state/` is enough for an
  app to load it: its prompt text, its bundled code, its `kit/` and its UI. Anyone who can put a
  folder in a repository (a pull request, a cloned repo, a shared archive) can then put text in a
  teammate's prompt and code in the app.
- **The trade-off.** Requiring an explicit enable, as VS Code's workspace trust does, adds one step
  to "drop a plugin into the folder", which the outcome promises is all it takes. Loading on
  presence keeps that step free and makes every folder an app opens a code-execution path.
- **My recommendation.** Presence is not install. A plugin at folder scope loads only once the
  person running the app has enabled or trusted it, and that record lives in user scope, where a
  repository cannot write it. User-scope plugins, which the person put there, load as today.
- **What would change my mind.** If Teammates is only ever run in folders its one user wrote, the
  step buys little. The server install behind a sign-in says otherwise.
- **What being wrong costs.** Loading on presence and adding trust later breaks every folder that
  relied on it, and a malicious folder executes in the meantime. Adding trust now costs one prompt.

### The walk opens each plugin root through `openKitFolder`

*Security review, high. Owner FIX-3166.* A plugin root is opened the way a kit folder is today
(`packages/engine/src/folder/claim.ts`): symlinks and `..` refused, so a plugin cannot read
outside its folder.

### Install from a git URL or archive is fetched and extracted under confinement

*Security review, medium. Owner FIX-3166.* The download goes through `fetchValidated`
(`packages/tools/src/_internal/fetch-validated.ts`), and extraction is confined to the target
folder.

### `.flow-state/data/<app>/` is a root, not the whole path

*Security review, medium. Owner FIX-3165, whose closure checks it with two principals.* The
tenant, org and user segments that `scopeFolder` (`packages/workspace/src/segments.ts`) and
`checkoutPathFor` (`packages/harness-manager/src/workspace.ts`) add today survive under it, so two
users' data never share a folder.

### Where harness-manager's run files live

*Owner FIX-3165, pending its gate.* [#6320](https://github.com/fixpoint-labs/flow-state-dev/pull/6320)'s
D3 proposes `<checkout>/.flow-state/data/harness-manager/`, ignored by a `.gitignore` of its own,
so a target repository needs no `.gitignore` line. It settles [PD-4](#pd-4)'s cost and binds every
epic whose coding runs work in a checkout.
