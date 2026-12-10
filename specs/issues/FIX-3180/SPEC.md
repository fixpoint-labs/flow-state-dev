# FIX-3180 · App kit: a settings page for each plugin, drawn from `plugin.json` `config`

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a plugin with settings** | Asks the app's authors to edit their Settings screen | Declares a zod `config` on the plugin's kit; FIX-3173 writes its JSON Schema into `plugin.json`, and the page draws itself from it |
| **changes a team plugin's setting** | Edits `settings.json` by hand | Edits it on the plugin's page under Settings → *Plugins*; the value lands in the folder's `settings.json` → `plugins.<name>`, shared through git |
| **opens Settings on a folder they haven't trusted** | n/a | Sees a folder plugin's values, read-only, with why: the folder isn't trusted |
| **ships a plugin whose config has a field the page can't draw** | n/a | Sees it shown read-only, with its `settings.json` key to edit by hand |

## The goal, and how we'll know it's met

**A plugin gets a working settings page in any app on the kit from its `plugin.json` alone, and a
value saved there is the value the plugin reads.**

| Is it the right goal? | |
|---|---|
| **The real need** | "So a plugin adds settings without editing the app's Settings screen" (the Linear issue; the epic's people table) |
| **Smaller, and rejected** | "A read-only list of a plugin's settings." Shows the fields and still sends every edit to a text editor |
| **Bigger, and not this issue's** | A generic settings frame for every app (the epic's *not built*); Teammates' own Settings screen (FIX-3154, which mounts this page) |
| **Not done if** | The page saves but `kitSettings(kit, { key: "plugins.<name>" }).read` returns the old value · the page imports the plugin's code to draw · a nested field silently drops on save |

```mermaid
flowchart LR
  J["a hand-written plugin.json · nested config"] --> G["the page in a real browser"]
  G -->|"edit and save"| F["settings.json on disk"]
  F --> R["kitSettings read · plugins.name"]
  R -->|"equals what was typed"| P["PASS"]
  U["the same, untrusted folder"] -->|"inputs read-only · nothing written"| P
  C["control · page writes the user file"] -.->|"must FAIL · folder file unchanged"| F
```

The check reads the file on disk and the reader's return, not the form's state.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-settings-page/` · no model · a real browser, by the implementer at completion · verdict in the implementation PR |
| **Signal** | After saving, the folder `settings.json` → `plugins.<name>` holds the typed values, nested ones included, and `kitSettings(...).read` returns them; on an untrusted folder the inputs are read-only and the file is unchanged |
| **Input** | A hand-written `plugin.json` (FIX-3173 not yet landed) with a string, an enum, a number, a nested object and an array of strings. A user-scope plugin must save to the user file |
| **Anti-game** | Assert on disk and on `read`, never on the form's state |
| **Control that must fail** | `GOAL_CONTROL=user-scope-only` must FAIL on "the folder `settings.json` holds the typed values" |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    S["suspension form · flat objects only"]
    T["Teammates Settings · hand-written fields"]
  end
  subgraph after["After"]
    F["schema fields · flat, nested, arrays · one renderer"]
    S2["suspension form"]
    P["PluginSettingsPage · plugin.json → config"]
    W["kitSettings · plugins.name · install scope"]
  end
  S --> F
  F --> S2
  F --> P
  P --> W
```

The suspension form's field renderer is pulled out and widened, and the plugin page is its second user.

**What an app's Settings screen writes:**

```diff
+ import { PluginSettingsPage } from "@flow-state-dev/app/react";
  <Section title="Plugins">
-   {/* each plugin's settings, written by hand */}
+   {plugins.map((p) => <PluginSettingsPage key={p.name} plugin={p} />)}
  </Section>
```

**Docs:** extend the epic's story page with *A plugin's settings page* (the `config` field, where
values land, the untrusted case). Written at release.

## What stays as it is

- The suspension form's behaviour on today's schemas, field for field.
- `plugin.json` and its `config` field (FIX-3166 / FIX-3173): this only reads them.
- Teammates' own settings fields; FIX-3154's screen mounts this page in *Plugins* (today *Kits*).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `analyzeResumeSchema` (`contracts/src/types/suspension.ts`): flat objects, `null` for anything else | **Extends** to nested objects and arrays of scalars, per field; an unsupported field is marked, not the whole form |
| `SchemaFormRenderer` (`react/src/components/SchemaFormRenderer.ts`) | **Extends**: its field rendering moves into a shared component both forms use |
| `@cfworker/json-schema`'s `Validator` (engine's resume route) | **Reuses** to validate a page's value against `plugin.json` → `config` |
| `kitSettings` (FIX-3176), `settings.json` → `plugins.<name>` (epic ER-10, the FIX-3166 seam) | **Builds on** |
| The devtool's own `SchemaForm` | **Leaves alone** (the epic's *Leaves*) |
| Whatever else draws a form from a JSON Schema | **Two**: `SchemaFormRenderer` and the devtool's. This adds none |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| `PluginSettingsPage` | `SchemaFormRenderer` | Composed from the shared field renderer; the page adds scope, trust and save |
| Nested and array field kinds | `analyzeResumeSchema` | Extended in place ([D1](DECISIONS.md#d1)) |

| The debt | |
|---|---|
| **Removes** | The suspension form's private field code, now shared |
| **Adds** | None beyond the page |
| **Leaves** | The devtool's `SchemaForm`, a third form renderer (the epic's *Leaves*) |

**Net: flat.** One page is added on a renderer that was already there.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a page from `plugin.json`
whose saved value is the one the plugin reads. If wrong: plugins ship settings people edit in JSON.

**[The debt](#whats-already-here-and-the-debt), net flat.** If wrong: a second form renderer.

1. **[D1](DECISIONS.md#d1) · The suspension form's fields, extended, draw the page.** If wrong: plugins with union-typed config see read-only fields.
2. **[D2](DECISIONS.md#d2) · A value saves to the scope the plugin is installed in.** If wrong: a team plugin's setting is shared when someone wanted it personal.

**Open: none.** D2 is the one to weigh.

Feature · `app` + `react` + `contracts` · medium · epic FIX-3165
