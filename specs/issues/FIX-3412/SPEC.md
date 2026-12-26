# FIX-3412 · Plugin screens read the team through Workforce's own client

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a plugin that shows the team or its tasks** | Types out Workforce's flow and view names, and its answers' shapes | Imports the views, typed |
| **writes a plugin that asks a teammate something** | Works out the conversation's id by hand, as 7 of 16 plugins do | Calls `ensureWorkerSession` and `send` |
| **renames something in Workforce** | Breaks 13 plugins, with no build error | Gets a type error in the plugin |

## The goal, and how we'll know it's met

**A plugin's screen reads the team, its tasks and its conversations with the client Workforce publishes.**

| Is it the right goal? | |
|---|---|
| **The real need** | The client exists and is safe in a browser. A plugin's screen that imports it builds, then fails in the page, because the page doesn't supply it |
| **Smaller, and rejected** | A list of the names in the plugin guide. It is the copy that breaks |
| **Bigger, and not this issue's** | A client for a plugin's server code · Workforce's React components |
| **Not done if** | A plugin needs its own connection to use it · it writes to another conversation than Teammates opens |

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-screen-reads-the-team/` · model n/a (scripted) · headless Chromium |
| **Signal** | `a:team` · `a:tasks` · `a:message` |
| **Anti-game** | The host's own bundler builds the screen, and the message is read in the conversation Teammates opens |
| **Control that must fail** | `no-library` must fail all three |

## What changes

```mermaid
flowchart LR
  P["a plugin's screen"] -->|"imports"| W["@flow-state-dev/workforce/browser"]
  P -->|"useClient()"| C["the page's own client"]
  T["Teammates' page"] -->|"now supplies"| W
  W --> C
```

```ts
const client = useClient();
const workforce = useMemo(() => createWorkforceClient(client), [client]);
const team = useView(rosterView).value ?? [];
```

**Docs:** the changesets name the library and the hook. Plugin Builder's `plugin-ui` skill shows them.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `provideHostLibraries`, how a page adds a library for its screens | **Uses** it, for one more |
| `useClient`, on `@flow-state-dev/react/internal`, which a plugin can't import | **Moves** it to the package's root. No alias stays |
| `@flow-state-dev/workforce/browser` | **Unchanged** |

| The debt | |
|---|---|
| **Adds** | A plugin that uses it doesn't load on a Teammates from before this |
| **Removes** | The reason for the copies in 13 plugins; the copies go as each plugin moves over |

**Net: down.**

## Sign off

1. **[D1](DECISIONS.md#d1) · What Workforce publishes for a browser becomes what plugins are built on.**
   If wrong: a change to that entry breaks installed plugins.

Feature · `teammates`, `react` · small
