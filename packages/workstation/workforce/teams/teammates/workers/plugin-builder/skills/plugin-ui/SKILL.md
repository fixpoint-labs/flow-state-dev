---
name: plugin-ui
description: Write a plugin's UI fills, the React components a page, panel tab, sidebar, section, item, sheet or conversation card draws, reading a flow's views and calling its actions with only the page's libraries.
---

# UI fills

A UI fill is one `.tsx` file under `ui/` that **default-exports one React component**. The kit
names it as a slot's `entry` (plugin-kit); Workstation builds it and draws it in the slot.

## What a component may import

Only these, which the page supplies, and the plugin's own `ui/` files (including a `.css` file):

- `react`, `react-dom`
- `@flow-state-dev/react` (`useView`, `useAction`, `useClient`), `@flow-state-dev/client` (`viewRef`)
- `@flow-state-dev/workforce/browser` (`createWorkforceClient`, `rosterView`, `inboxViewRef`)
- `zod`

**Not** `@flow-state-dev/core`, nothing from `kit/`, and no other package: the page doesn't have
them, and the fill doesn't load. Types a component shares with the kit are written again in
`ui/api.ts`.

## What it is drawn with

| Slot | Props |
|---|---|
| `pages` | `{ item? }` and the links below: the record it was opened on. It has the main area under its title to itself, edge to edge: give it its own padding (`20px 24px`). Read `item` as the one thing that is open, and change it with `openPage`, never with state of your own: the address, Back and a reload then all work |
| `contentTabs` | `{ workerId, sessionId, item?, Conversation }` and the links below: the teammate, its conversation, and the record it was opened on. Change `item` with `openTeammate(workerId, { tab: "<your key>", item })`. `<Conversation />` is the whole conversation with its composer: to keep it beside your screen, draw it once in a box with a height and at least 360px of width |
| `sidebars`, `sections` | `{ page?, openPage, openTeammate }`: `page` is `{ key, item? }`, the page open now, for marking its row with `aria-current="page"` |
| `panelTabs` | `{ workerId, sessionId, SheetItem }` and the links below: the open teammate, its conversation |
| `resultSections` | `{ sessionId, taskId }` and the links below: the task whose result it is under, and the conversation that filed it. Workstation draws its title and border |
| `replyButtons` | `{ workerId, sessionId, replyId, text, ReplyButton }` and the links below: the one reply it is under. `replyId` stays the same after a reload, so keep it to find the reply again; `text` is the reply's Markdown. Draw `<ReplyButton onClick disabled?>words</ReplyButton>`, which looks like Copy. It is drawn once per reply: read one list of your records and find the reply's own in it, never one record per reply |
| `sheets` | `{ item? }` and the links below: the thing it was opened on, when it was |
| `sectionItems` | none |
| `workerSettings` | `{ mode, workerId?, settings, setSetting(key, value) }`: `mode` is `"hire"` or `"edit"`, `settings` the teammate's settings with what the form has staged. `setSetting` stages a value the form's Save writes; `undefined` takes it back. Read the value from `settings`, never your own state |
| `item-renderers.renderers` (a card in the conversation) | `{ item }` and the links below: the data item the tool wrote; what it carries is `item.value`. Keep the card short, and give it a button that opens the rest in a page or a sheet |

Write the props you use as a local type: the component can't import Workstation's own.

### Links

A page, a content tab, a panel tab, a reply's button, a sheet and a card in a conversation each get four calls that open something. Whatever your
screen names, a teammate, a task or an item, make it a button that opens it:

- `openTeammate(workerId, { tab, item }?)` opens that teammate and closes the sheet; `tab` is a
  `contentTabs` key, or `"conversation"`. An id that isn't
  on the team any more opens nothing.
- `openTask({ sessionId, taskId })` opens a task over the conversation. `sessionId` is the
  conversation that filed it: `ownerSessionId` in the `workforce-roster` `inbox` view.
- `openSheet(key, item?)` opens a sheet. From a sheet, it takes that sheet's place.
- `openPage(key, item?)` opens a page in the main area, on one record or none, and closes the sheet.
  A page opened on another record stays mounted and gets the new `item`; opening anything else
  unmounts it, so keep a half-written draft in a record. `item` is one short id, shown in the address.
  A record that takes the list's place opens at its top, and the list comes back where it was left;
  one shown beside its list leaves the page where it is.

A page and a sheet get the same props, so one component can be both.

## Reading and changing data (ui/api.ts)

Put every hook in `ui/api.ts`, and keep components free of flow names:

```ts
import { useCallback } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useAction, useView } from "@flow-state-dev/react";

const LIST = viewRef("notes", "list");

export function useNotes() {
  const result = useView(LIST, {} as never, { pollIntervalMs: 2_000 });
  return { ...result, value: result.value as NotesView | undefined };
}

export function useAddNote(onDone?: () => void) {
  const add = useAction({ flowKind: "notes", action: "add", result: true });
  return useCallback(async (text: string) => {
    const res = await add.execute({ text }, `notes-${crypto.randomUUID()}`);
    if (res.status !== "completed") throw new Error(res.error?.message ?? "Could not add the note.");
    onDone?.();
    return res.output;
  }, [add, onDone]);
}
```

The team, its tasks and its conversations are Workforce's, and its own client reads them. Never type
out a `workforce-roster` view or work out a conversation's id. These go in `ui/api.ts` too:

```ts
import { useMemo } from "react";
import { useClient, useView } from "@flow-state-dev/react";
import { createWorkforceClient, inboxViewRef, rosterView } from "@flow-state-dev/workforce/browser";

export const useTeam = () => useView(rosterView).value ?? [];
export const useTasks = () => useView(inboxViewRef, { done: true }).value?.tasks ?? [];

export function useAskTeammate() {
  const client = useClient();
  const workforce = useMemo(() => createWorkforceClient(client), [client]);
  return async (worker: string, message: string) => {
    const session = await workforce.ensureWorkerSession({ worker });
    return workforce.send(session.id, message);
  };
}
```

`ensureWorkerSession({ worker })` is the conversation Workstation opens for that teammate. What `send`
puts there reads as the user's own words: send only what they typed, or showed they agree to.

- `pollIntervalMs` keeps the view current when a teammate's tool changes the data mid-turn.
- After an action, call the view's `refresh` (`onDone`), so the change shows at once.
- `value` is `undefined` until the first read: draw nothing, or a quiet line, not an error.

## Lists in a panel tab

A panel tab lists things the way *Tasks* lists tasks. Draw each one as Workstation's card:

```tsx
<SheetItem sheet="notes/note" item={note.id} label={note.title}>
  <span>{note.title}</span>
</SheetItem>
```

A click opens the `notes/note` sheet beside the panel, on that note, and marks the card; a second
click closes it. The sheet gets `{ item: note.id }` and reads that one note from the view.
`openSheet("notes/all")` opens a sheet from a button that isn't a card.

## Looks

- Import the plugin's own CSS (`import "./notes.css"`), and prefix every class with the plugin's
  name (`.notes-card`), so nothing clashes with the page.
- Colour from Workstation's variables, so light and dark both work: `--ink` (text), `--ink2`–`--ink4`
  (quieter text), `--card` (surface), `--wash`, `--wash2` (fills), `--line`, `--line2` (borders),
  `--blue`/`--bluebg`, `--red`/`--redbg`, `--done`/`--donebg`, `--hl` (needs you). Radii
  `--radius-sm`/`-md`/`-lg`; fonts `--font-sans`, `--font-mono`. Never a fixed colour.
- Every list has an empty state that says what to do ("No notes yet. Ask Scribe to add one.").
- Buttons are `<button type="button">` with a visible label or an `aria-label`; a section that
  folds has `aria-expanded`.
- Text from the data is drawn as text, never as HTML.
