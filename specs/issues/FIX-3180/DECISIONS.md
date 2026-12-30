# FIX-3180 · Decisions

[Spec](SPEC.md) · **Decisions**

Epic ER-10 decides the page reads only `plugin.json` → `config`, its fields come from
`analyzeResumeSchema`, and values sit under `plugins.<name>`. Two calls are this issue's.

## The tree

```mermaid
flowchart TD
  I["FIX-3180"] --> D1["D1 · the suspension form's fields, extended"]
  D1 -.->|"rejected · a second form renderer"| X1["a JSON Schema form library"]
  I --> D2["D2 · save to the plugin's install scope"]
  D2 -.->|"rejected · a team setting stays on one machine"| X2["always the user file"]
```

<a name="d1"></a>
## D1 · The page's fields are the suspension form's, extended to nested objects and arrays

| | |
|---|---|
| **Instead of** | A JSON Schema form library (react-jsonschema-form or similar) |
| **Because** | ER-10 names `analyzeResumeSchema`; one field renderer means a plugin's settings and a suspension's question look and behave the same. A library is a second renderer kept in step |
| **Locks in** | A per-field classifier beside `analyzeResumeSchema` gains `object` (a fieldset) and `array` of scalars; a field it can't classify (a union, an array of objects) is shown read-only with its `settings.json` key. The suspension form is unchanged: it keeps its whole-form rule and gains no nested fields |

![D1, what draws a plugin's settings fields: the suspension form's fields extended, chosen, beside a JSON Schema form library. Decides it: no second form renderer. Price: a field type it can't draw is read-only](figures/d1-fields.svg)

It comes down to a second form renderer: a library is one more to keep in step.

**What would change my mind:** plugins' config routinely needing unions or arrays of objects.

<a name="d2"></a>
## D2 · A value saves to the scope the plugin is installed in

| | |
|---|---|
| **Instead of** | Always the user's own file, `~/.flow-state/settings.json` |
| **Because** | A plugin in the folder's `plugins/` is the team's, so its settings belong in the folder's committed `settings.json`. A user plugin's values stay the user's. The merge is user then folder (epic D5), so a value set in the user file for a folder plugin is still read |
| **Locks in** | The page edits one scope at a time. A personal override of a folder plugin waits for a scope switch, which this issue doesn't add. A folder plugin is listed on every folder, trusted or not. On an untrusted folder it shows as untrusted, with no fields (FIX-3166 ER-3) |

![D2, where a value changed on a plugin's page goes: the plugin's install scope, chosen, beside always the user file. Decides it: a team plugin's setting is shared through git. Price: on an untrusted folder the plugin is listed with no fields](figures/d2-write-scope.svg)

It comes down to a team plugin's setting: in the folder file, the whole team gets it.

**What would change my mind:** people asking for personal values on team plugins; then the page gets a scope switch.

## Decided, not asked

- **The read and save path is the app kit's admin flow**, extended from FIX-3151 D7's
  `teammates-admin`. FIX-3180 owns it; FIX-3181's host mounts it; FIX-3154 reuses it; FIX-3169
  later deletes `teammates-admin` (the epic seam, accepted by FIX-3151). Its view lists each
  enabled plugin's `plugin.json` → `config`, from FIX-3166's walk; its action calls
  `kitSettings(...).write`. The page runs in the browser and never touches a file.
- **FIX-3151's conditions, each a requirement and in the goal check:**
  - (a) The view and every action are refused unless the principal is the folder's operator
    (`ctx.user.identity.userId === operator`). A verified identity alone is not enough. A test
    shows a second principal refused, with nothing written.
  - (b) Key writes keep `guardSecretRoute` (cross-site and JSON checks, the principal from
    `resolvePrincipal`; #6321), the key allowlist, values of at most 4096 bytes (UTF-8) that
    `parseEnv` reads back as written, and the file at 0600. A view shows only whether a key is set
    and where it comes from, never its value.
  - (c) The restart (exit 75) is the host's, FIX-3181's: the flow's restart action calls the
    host's `restart`. The last failed start (`last-failure.json` in the app's data folder, which
    `start` records, the view reads and an action clears) and the `changed` (restart needed) flag
    are this issue's. On 2026-12-12, for FIX-3169's condition (c), FIX-3151 accepts FIX-3180 (#6358, `host/server/last-failure.ts`) as owner of `last-failure.json` and the `changed` flag, replacing FIX-3181, which keeps only the restart (exit 75).
  - (d) Saves are serialized per folder with `createKeyedAsyncGate`, as #6321 does, around
    FIX-3176's file lock.
- **Validation is the engine's `@cfworker/json-schema` `Validator`**, wrapped as a zod schema
  (`z.unknown().superRefine(...)`) so the action writes through `kitSettings(...).write` with
  `key: "plugins.<name>"`. No zod is generated from JSON Schema.
- **A save never grants trust: `init` is `grantTrust`'s only caller** (the product owner's
  decision; #6358). A folder-scope save that sets a `trustedOnly` field writes it and answers
  `needsInit: true`; the value applies only once `init`, or `init --trust`, confirms it there
  (epic [A1 (b)](../../epics/FIX-3165/DECISIONS.md#decided-trust)). Nothing in the admin flow
  calls `grantTrust` (`admin/flow.ts`, `saveAnswer` in `admin/contract.ts`).
- **A field marked `"x-fsd-trustedOnly": true`** in `plugin.json` → `config` (FIX-3173's
  generator marks it, FIX-3166 confirmed) is drawn with a "runs on this machine" note.
- **The page never imports the plugin's code** (ER-10).

## Considered and dropped

| Alternative | Why not |
|---|---|
| Draw from the plugin's zod `config` | Needs the plugin's code (ER-10) |
| A generic settings frame | Not built (epic) |
| A new route for saves beside `teammates-admin` | A second admin flow; the review's A4 |

## Analysis

2026-12-10 · watermark 2026-12-10 · the set's independent review on #6328. **Right approach, with
changes:** the page had no read or save path (folded as the admin flow), its untrusted case
couldn't occur (folded), and the suspension form's change contradicted itself (kept unchanged).
Prior art: Backstage builds a plugin's config UI from its manifest schema without loading its code.

## How it got here

- **Draft** — framed as one page per plugin on the suspension form's widened field renderer,
  saving to the plugin's install scope.
- **Round 1** — reads and saves go through the app kit's admin flow, with FIX-3151's four
  conditions; untrusted plugins are listed with no fields; the suspension form is left unchanged.
- **Amendment, 2026-12-12** — recorded what #6358 shipped: a save answers `needsInit` and never
  grants trust; the key cap is 4096 bytes; the last failed start and `changed` are this issue's.
