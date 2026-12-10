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
| **Because** | ER-10 names `analyzeResumeSchema`; one field renderer for both forms means a plugin's settings and a suspension's question look and behave the same. A library is a second renderer kept in step |
| **Locks in** | `analyzeResumeSchema` classifies per field and gains `object` (a fieldset of its own fields) and `array` of scalars; a field it can't classify (a union, an array of objects) is shown read-only with its `settings.json` key. The suspension form gets nested fields too, and both change together |

![D1, what draws a plugin's settings fields: the suspension form's fields extended, chosen, beside a JSON Schema form library. Decides it: no second form renderer. Price: a field type it can't draw is read-only](figures/d1-fields.svg)

It comes down to a second form renderer: a library is one more to keep in step.

**What would change my mind:** plugins' config routinely needing unions or arrays of objects.

<a name="d2"></a>
## D2 · A value saves to the scope the plugin is installed in

| | |
|---|---|
| **Instead of** | Always the user's own file, `~/.flow-state/settings.json` |
| **Because** | A plugin in the folder's `plugins/` is the team's, so its settings belong in the folder's committed `settings.json`. A user plugin's values stay the user's. The merge is user then folder (epic D5), so a value set in the user file for a folder plugin is still read |
| **Locks in** | The page edits one scope at a time. On an untrusted folder, a folder plugin's page is read-only and says why, since a folder-scope write throws there (A1). A personal override of a folder plugin waits for a scope switch, which this issue doesn't add |

![D2, where a value changed on a plugin's page goes: the plugin's install scope, chosen, beside always the user file. Decides it: a team plugin's setting is shared through git. Price: on an untrusted folder the page is read-only](figures/d2-write-scope.svg)

It comes down to a team plugin's setting: in the folder file, the whole team gets it.

**What would change my mind:** people asking for personal values on team plugins; then the page gets a scope switch.

## Decided, not asked

- **Validation is the engine's `@cfworker/json-schema` `Validator`**, wrapped as a zod schema
  (`z.unknown().superRefine(...)`) so the page writes through `kitSettings(...).write` with
  `key: "plugins.<name>"` and the contract's atomic write. No zod is generated from JSON Schema.
- **The page never imports the plugin's code** (ER-10): it reads `plugin.json` through the install
  report FIX-3166 serves, over a view.
- **Hidden fields:** a `hostCommand` field is drawn with a "runs on this machine" note when the
  JSON Schema marks it; FIX-3173 decides whether its generator emits that mark (a seam note, not
  a dependency).
- **The suspension form's out-of-bounds rule changes shape, not result**: a schema it routed to a
  custom renderer still routes there; only the plugin page uses the per-field read-only path.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Draw from the plugin's zod `config` | Needs the plugin's code (ER-10) |
| A generic settings frame | Not built (epic) |

## Analysis

2026-12-10 · watermark 2026-12-10 · run over the spec set. **Right approach.** Reuse: every row
extends `analyzeResumeSchema`, `SchemaFormRenderer` or the engine's validator. Recorded: the
devtool's `SchemaForm` stays a third renderer (the epic's *Leaves*).

## How it got here

- **Draft** — framed as one page per plugin on the suspension form's widened field renderer,
  saving to the plugin's install scope.
