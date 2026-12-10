# FIX-3180 · App kit: a settings page for each plugin, drawn from `plugin.json` `config`

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a plugin with settings** | Asks the app's authors to edit their Settings screen | Declares a zod `config` on the plugin's kit; FIX-3173 writes its JSON Schema into `plugin.json`, and the page draws itself from it |
| **runs the app and changes a team plugin's setting** | Edits `settings.json` by hand | Edits it on the plugin's page under Settings → *Plugins*; the value lands in the folder's `settings.json` → `plugins.<name>`, shared through git |
| **opens Settings on a folder they haven't trusted** | n/a | Sees the folder's plugins listed as untrusted, with no fields: nothing in an untrusted folder's `plugins/` is read (FIX-3166 ER-3) |
| **signs in to the same host but isn't its operator** | n/a | Is refused by every view and action of the admin flow; nothing is written |
| **ships a plugin whose config has a field the page can't draw** | n/a | Sees it shown read-only, with its `settings.json` key to edit by hand |

## The goal, and how we'll know it's met

**A plugin gets a working settings page in any app on the kit from its `plugin.json` alone, a value
the operator saves there is the value the plugin reads, and nobody else can save one.**

| Is it the right goal? | |
|---|---|
| **The real need** | "So a plugin adds settings without editing the app's Settings screen" (the Linear issue; the epic's people table) |
| **Smaller, and rejected** | "A read-only list of a plugin's settings." Shows the fields and still sends every edit to a text editor |
| **Bigger, and not this issue's** | A generic settings frame (the epic's *not built*); Teammates' own Settings screen (FIX-3154, which mounts this page and reuses the flow) |
| **Not done if** | The page saves but `kitSettings(kit, { key: "plugins.<name>" }).read` returns the old value · the page imports the plugin's code · a nested field silently drops on save · a signed-in principal who is not the operator can read or save · a view returns a key's value |

```mermaid
flowchart LR
  J["a hand-written plugin.json · nested config"] --> G["the page in a real browser · as the operator"]
  G -->|"edit and save · the admin flow's action"| F["settings.json on disk"]
  F --> R["kitSettings read · plugins.name"]
  R -->|"equals what was typed"| P["PASS"]
  S["a second principal"] -->|"view and action refused · file unchanged"| P
  C["control · operator check off"] -.->|"must FAIL · second principal writes"| F
```

The check reads the file on disk and the reader's return, not the form's state.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-settings-page/` · no model · a real browser, by the implementer at completion · verdict in the implementation PR |
| **Signal** | As the operator: after saving, the folder `settings.json` → `plugins.<name>` holds the typed values, nested ones included, and `kitSettings(...).read` returns them. As a second principal: the view and the save action are refused and the file is unchanged. A key's view shows only whether it is set and where from. On an untrusted folder the plugins are listed as untrusted with no fields |
| **Input** | A hand-written `plugin.json` (FIX-3173 not yet landed) with a string, an enum, a number, a nested object, an array of strings and a field marked `"x-fsd-trustedOnly": true`. A user-scope plugin must save to the user file |
| **Anti-game** | Assert on disk and on `read`, never on the form's state or the action's return |
| **Control that must fail** | `GOAL_CONTROL=no-operator-check` must FAIL on "as a second principal, the file is unchanged" |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    S["suspension form · flat objects only"]
    A["teammates-admin · operator only · FIX-3151 D7"]
  end
  subgraph after["After"]
    F["schema fields · flat, nested, arrays · shared"]
    P["PluginSettingsPage · browser"]
    AF["app kit admin flow · view and actions · operator only"]
    W["kitSettings.write · plugins.name"]
  end
  S --> F
  A --> AF
  F --> P
  P -->|"view, then action"| AF
  AF --> W
```

The suspension form's field code is pulled out and widened for the page, and Teammates' admin flow
becomes the app kit's, carrying the reads and saves.

**What an app's Settings screen writes:**

```diff
+ import { PluginSettingsPage } from "@flow-state-dev/app/react";
  <Section title="Plugins">
-   {/* each plugin's settings, written by hand */}
+   {plugins.map((p) => <PluginSettingsPage key={p.name} plugin={p.name} />)}
  </Section>
```

**Docs:** extend the epic's story page with *A plugin's settings page* (the `config` field, where
values land, who may save, the untrusted case). Written at release.

## What stays as it is

- The suspension form: same schemas, same routing, same look. It uses the shared field code only where it already drew.
- `plugin.json` and its `config` field (FIX-3166 / FIX-3173); FIX-3173's generator marks `trustedOnly` fields.
- Teammates' own settings fields; FIX-3154's screen mounts this page in *Plugins* (today *Kits*).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| FIX-3151 D7's `teammates-admin` flow (operator only, restart by exit 75) | **Extends** into the app kit's admin flow; FIX-3169 later deletes `teammates-admin` |
| `analyzeResumeSchema` (`contracts/src/types/suspension.ts`): flat objects, `null` for anything else | **Extends** with a per-field classifier for nested objects and arrays of scalars; the suspension path keeps its whole-form rule |
| `SchemaFormRenderer` (`react/src/components/SchemaFormRenderer.ts`) | **Extends**: its field rendering moves into a shared component |
| `@cfworker/json-schema`'s `Validator` (engine's resume route) | **Reuses** to validate a value against `plugin.json` → `config` |
| `createKeyedAsyncGate` (`engine/src/utils/keyed-async-gate.ts`); `guardSecretRoute` (#6321) | **Reuses**: saves serialized per folder; key writes keep the route guard |
| `kitSettings`, `writeKey` (FIX-3176), `settings.json` → `plugins.<name>` (epic ER-10) | **Builds on** |
| Whatever else draws a form from a JSON Schema | **Two**: `SchemaFormRenderer` and the devtool's `SchemaForm`. This adds none |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| The app kit's admin flow | `teammates-admin` (FIX-3151 D7) | Extended, not a second flow; FIX-3154 reuses it |
| `PluginSettingsPage` | `SchemaFormRenderer` | Composed from the shared field renderer; reads and saves through the flow |
| Nested and array field kinds | `analyzeResumeSchema` | Extended in place ([D1](DECISIONS.md#d1)) |

| The debt | |
|---|---|
| **Removes** | The suspension form's private field code, now shared; through FIX-3169, `teammates-admin` |
| **Adds** | None beyond the page |
| **Leaves** | The devtool's `SchemaForm`, a third form renderer (the epic's *Leaves*) |

**Net: flat.** One page is added on a renderer and an admin flow that were already there.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a page from `plugin.json`
whose saved value is the one the plugin reads, writable by the operator alone. If wrong: plugins
ship settings people edit in JSON, or a signed-in user changes the operator's folder.

**[The debt](#whats-already-here-and-the-debt), net flat.** If wrong: a second admin flow or form renderer.

1. **[D1](DECISIONS.md#d1) · The suspension form's fields, extended, draw the page.** If wrong: plugins with union-typed config see read-only fields.
2. **[D2](DECISIONS.md#d2) · A value saves to the scope the plugin is installed in.** If wrong: a team plugin's setting is shared when someone wanted it personal.

**Open: none.** D2 is the one to weigh.

Feature · `app` + `react` + `contracts` · medium · epic FIX-3165
