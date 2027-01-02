---
name: plugin-kit
description: Write a plugin's kit/index.ts, one defineKit filling Workstation's slots with a tool, a hook, a sidebar, a sidebar section, a panel tab or a card in the conversation, importing only what the host resolves.
---

# kit/index.ts

`kit/index.ts` default-exports one kit, `defineKit` from `@flow-state-dev/core`. It names the kits
whose slots it fills in `requires`, by name and slot keys, and fills them in `contributes`:

```ts
import { defineKit, defineMixin, handler } from "@flow-state-dev/core";
import { z } from "zod";

const WORKFORCE_KIT = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

const sayTime = handler({
  name: "sayTime",
  description: "Say the time now, in the server's time zone.",
  inputSchema: z.object({}),
  outputSchema: z.object({ time: z.string() }),
  execute: async () => ({ time: new Date().toLocaleTimeString() }),
});

export default defineKit({
  name: "time-teller",
  requires: [WORKFORCE_KIT],
  contributes: () => ({
    [WORKFORCE_KIT.slots.uses]: [defineMixin({ name: "timeTeller", presets: { tools: { tools: [sayTime] } } })],
  }),
  install: () => ({ flows: [] }),
});
```

A worker picks the tool by naming it in its `WORKER.md`'s `tools:` line, or picks the mixin in
`mixins:` (`timeTeller: [tools]`).

## Block rules

- One block per tool, a `handler` with a `name`, a one-line `description`, an `inputSchema` whose
  fields each `.describe()` what they take, and an `outputSchema`.
- A tool's answer is recorded: keep it small, never a whole file or an unbounded list.
- A handler never calls another block; compose in a sequencer.
- A `config` the kit takes is a zod `configSchema` (`config:` in `defineKit`), written into
  `package.json` → `flowState.config` by hand to match (plugin-manifest).

## Workstation's slots

What a plugin can fill, by the key it writes in `contributes`. The table holds Workstation's usual
slots; `listPluginSlots` lists every slot on this server, another plugin's among them, and
`readPluginSlot` gives the shape one fill takes. To fill another plugin's slot, name its kit in
`requires` the same way: `{ kitName: "<kit>", slots: { <slot>: "<kit>.<slot>" } }`.

| Slot | Fills |
|---|---|
| `workstation.pages` | A screen of its own in the main area, where a conversation is, with a tab on the left rail: `{ "<key>": { title, order?, icon?, waiting?, rail?, entry } }`, `entry` the absolute path of its component under `ui/`. `icon` is one of the names `readPluginSlot` lists (`table`, `file-text`, `clipboard-check`); without one the tab is the title's first letter. `waiting` is a count drawn on the tab: `"<flow>/<view>"`, a view of the plugin's own that takes no input and answers how many things wait on the user. `rail: false` gives it no tab, for a page only opened from another screen. Its component gets `{ item }`, one record's id, which the page's address keeps |
| `workstation.contentTabs` | A tab beside a teammate's conversation, in the main area: `{ "<key>": { title, order?, flow?, worker?, first?, entry } }`. `flow` shows it for every teammate on that worker flow, `worker` for one worker's id. With one of the two, `first: true` makes it what the teammate opens on. Its component gets `{ workerId, sessionId, item?, Conversation }` (plugin-ui) |
| `workstation.sidebars` | A list panel of its own, with a tab on the left rail: `{ "<key>": { title, order?, icon?, waiting?, opens?, entry } }`. `opens` is the page picking the tab also opens; the two then share this one tab |
| `workstation.sections` | A section of the default sidebar, under the team: `{ "<key>": { title, order?, entry } }` |
| `workstation.sectionItems` | An item inside a section, keyed `<section>/<item>`: `{ page?, opens?, entry }`: `page` is the page it opens, or `opens` the sheet |
| `workstation.sheets` | A sheet an item, a panel tab or a reply's button opens, keyed `<plugin>/<sheet>`: `{ title, entry }`. Opened on one thing, its component gets it as `{ item }`, and can open a teammate, a task, a page or another sheet (plugin-ui) |
| `workstation.replyButtons` | Buttons in the toolbar over every teammate's reply, beside Copy: `{ "<key>": { title, icon?, entry } }`. The toolbar shows the icon alone, with the button's words in a tip, so always name one, from the same list as a page's. Its component is drawn once on each finished reply and told which one: draw words that say what is true of that reply, or nothing |
| `workstation.panelTabs` | A tab of every teammate's right panel, after Tasks, Pull requests and Routines: `{ "<key>": { title, order?, icon?, worker?, entry } }`. The panel shows the icon alone, so always name one, from the same list as a page's. `worker` is a worker's id to show it on that teammate's panel only. Its component gets `{ workerId, sessionId, openSheet(key, item?), openTeammate(workerId), openTask({ sessionId, taskId }), openPage(key, item?), SheetItem }`: draw each thing it lists as `<SheetItem sheet item label>`, the card a task gets, which opens that thing's sheet beside the panel |
| `workstation.mentions` | Items of the plugin's the user can name after an `@` in any conversation, and find in ⌘K: `{ "<key>": { title, page, find, read } }`, with no component. `title` heads them in the list, and `page` is the plugin's page that opens one, by its `item`. `find` and `read` are user views, `"<flow>/<view>"`: `find` takes `{ words }` and answers a few `{ id, title }`, the most recent for no words; `read` takes `{ id }` and answers `{ title, text }`, which goes to the teammate as a file. See below for the flow they are in |
| `workstation.resultSections` | A section under a task's result, in the task's sheet: `{ "<key>": { title, order?, entry } }`. Its component is drawn once per open task that has run, and gets `{ sessionId, taskId, openSheet(key, item?), openTeammate(workerId), openTask({ sessionId, taskId }), openPage(key, item?) }`: read what it shows about that task from the plugin's own view, and say so in a line when it has nothing on the task, since its title shows either way. It can't press the task's button. One that throws shows an error in its own place only |
| `workstation.workerSettings` | A part of the *Hire a teammate* and *Edit teammate* forms, for a teammate's setting: `{ "<key>": { title, order?, entry } }`. Its component draws its own label, and the form's one Save writes what it stages |
| `item-renderers.renderers` | A card in the conversation, keyed `data:<plugin>:<card>`: `{ entry }`. A tool writes the card's data with `ctx.emit.data("<plugin>:<card>", value)`; the component draws it where the turn wrote it. Needs `{ kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } }` in `requires` |
| `workforce.uses` | Mixins every teammate may pick: tools and context |
| `workforce.hooks.requestStarted` · `workforce.hooks.requestFinished` · `workforce.hooks.taskSettled` | Blocks run on each turn's start, its finish, or a task's end |

Pick `pages` for something worked in: a table, a document, a board. Add a `sidebars` fill that
`opens` it when finding one record among many needs a list beside it. When the work is one teammate's, use `contentTabs` instead, so opening
the teammate shows it. A sidebar finds and opens
things; the content is on the page, never in the sidebar. Pick `sections` for a short list that sits
beside the team, `sheets` for a quick look at one thing, `panelTabs` for something to see beside a conversation, `replyButtons` for something to do
with one reply, `resultSections` for what a task's work should be judged by, `workerSettings` for a choice made when a teammate is hired or edited, `item-renderers.renderers` for a card in the conversation itself. A card can only be added for the plugin's own data type: Workstation
keeps its own lines. An `entry` is found from the kit's own file:
`join(dirname(fileURLToPath(import.meta.url)), "..", "ui", "<file>.tsx")`. Declare the slot keys
inline, as above, so the kit imports nothing but the host libraries.

When the plugin keeps things the user would want to talk about, such as notes, documents or contacts, fill
`mentions`, and put `UseInConversation` on each one's page (plugin-ui). Give the two views a flow of their
own, such as `notes-mentions`, that holds only what they read, each marked `userVisible: true`. A view can
read all its flow holds, so Workstation turns the plugin off at its start when that flow holds anything not
marked. Mark only what is meant for the user: memory, an index or a log stays unmarked, in another flow.

A tool that keeps data, a flow with views and actions, or a hook is `plugin-flow`. A UI fill's
component is `plugin-ui`.

## What the kit may import

Only its own files (by relative path, inside the plugin), Node's built-ins (`node:path`, `node:url`
and the like) and the host libraries: `@flow-state-dev/*`, `zod`, `react`, `react-dom`. Any other
package, or a file outside the plugin, does not build. A UI component may import less
(plugin-ui): never `@flow-state-dev/core`, and nothing from `kit/`.

Code Workstation can't read is refused when the operator shows the change, with the line named:
`eval`, `new Function`, an `import()` or `require` of a computed name, a global reached by a
computed name (`globalThis[name]`), `String.fromCharCode`, long encoded strings, and `node:vm` or
`node:module`. Write every import and every name out in full. A network call, a program started, a
file read or an environment variable is allowed, and listed on the card for the operator to tick.

Never write `kit/bundle.mjs`. If your task says the card found the kit doesn't build, read the
error it names and fix that line.
