---
name: plugin-ui
description: Write a plugin's UI fills, the React components a page, panel tab, sidebar, section, item, sheet or conversation card draws, reading a flow's views and calling its actions with only the page's libraries.
---

# UI fills

A UI fill is one `.tsx` file under `ui/` that **default-exports one React component**. The kit
names it as a slot's `entry` (plugin-kit); Workstation builds it and draws it in the slot.

## What a component may import

Only these, which the page supplies, and the plugin's own `ui/` files (including a `.css` file):

- `@flow-state-dev/workstation/plugin-ui`: the parts every plugin's screen draws with, its reads and
  actions, and the types of what a slot hands it. Use these before writing your own (below)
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
| `replyButtons` | `{ workerId, sessionId, replyId, text, ReplyButton }` and the links below: the one reply it is on. `replyId` stays the same after a reload, so keep it to find the reply again; `text` is the reply's Markdown. Draw `<ReplyButton onClick disabled?>words</ReplyButton>`: it looks like Copy, the fill's `icon` with your words in a tip when pointed at, so keep them to a few. It is drawn once per reply: read one list of your records and find the reply's own in it, never one record per reply |
| `sheets` | `{ item? }` and the links below: the thing it was opened on, when it was |
| `sectionItems` | none |
| `workerSettings` | `{ mode, workerId?, settings, saved, setSetting(key, value) }`: `mode` is `"hire"` or `"edit"`, `settings` the teammate's settings with what the form has staged, `saved` the same without. `setSetting` stages a value the form's Save writes; `undefined` takes it back. Read the value from `settings`, never your own state |
| `item-renderers.renderers` (a card in the conversation) | `{ item }` and the links below: the data item the tool wrote; what it carries is `item.value`. Keep the card short, and give it a button that opens the rest in a page or a sheet |

Import their types from `@flow-state-dev/workstation/plugin-ui`: `WorkstationPageProps`,
`WorkstationSheetProps`, `WorkstationPanelTabProps`, `WorkstationContentTabProps`,
`WorkstationSidebarProps`, `WorkstationReplyButtonProps`, `WorkstationWorkerSettingsProps`,
`WorkstationCardProps`, and `WorkstationLinks` for the links alone.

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
import { useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";

export const useNotes = () => useLive<NotesView>("notes", "list");

export function useAddNote(onDone?: () => void) {
  const run = useRun("notes");
  return useCallback(async (text: string) => {
    const note = await run("add", { text });
    onDone?.();
    return note;
  }, [run, onDone]);
}
```

- `useLive(flow, view, input?, { enabled, every }?)` reads a view and keeps it current, so a change a
  teammate's tool makes mid-turn shows. `value` is `undefined` until the first read: draw `<Loading />`.
  `failed` says why the last read failed, in words, while `value` keeps the last answer. A screen
  opened again starts from the last answer it had and reads anew behind it, so the first `value` can
  be an old one. Show it, but wait for `answered` before the screen starts work by itself on it.
- `useRun(flow)` gives `run(action, input)`, which resolves with the action's answer and rejects with
  its reason: show it with `<Problem>{errorText(error)}</Problem>`. After it, call the view's
  `refresh`, so the change shows at once.
- `useAnswer(flow, action, input?, { staleAfter, when }?)` is for what no view has, such as a list another
  service holds. It runs the action, shows the last answer at once, and reads it again behind that
  once it is a minute old (`staleAfter`, in milliseconds) or when the string `when` changes. It gives
  `{ value, failed, busy, at, again }`: put `again` on a refresh button, and `at` beside it. It runs
  without a press, so name only an action that reads.
- `newId("note")` makes an id. `crypto.randomUUID` is missing when Workstation is opened from another
  machine over plain HTTP.

The team, its tasks and its conversations are Workforce's, and its own client reads them. Never type
out a `workforce-roster` view or work out a conversation's id. These go in `ui/api.ts` too:

```ts
import { useClient, useView } from "@flow-state-dev/react";
import { inboxViewRef } from "@flow-state-dev/workforce/browser";
import { messageTeammate } from "@flow-state-dev/workstation/plugin-ui";

export const useTasks = () => useView(inboxViewRef, { done: true }).value?.tasks ?? [];

export function useAnswerTeammate() {
  const client = useClient();
  return (worker: string, message: string) => messageTeammate(client, worker, message);
}
```

`useTeam()` is everyone on the team. `messageTeammate` writes in the conversation Workstation opens for
that teammate, or in the `{ sessionId }` you name. What it puts there reads as the user's own words:
send only what they typed, or showed they agree to. For more, `createWorkforceClient(client)`.

## A chat, and a page with one beside it

Never build a chat of your own. `<Chat worker sessionId />` is Workstation's conversation with a
teammate inside your screen: its lines, working dots, approvals, pictures and message box. Its props
say what yours adds:

```tsx
import { Chat, Split, SplitToggle, useSplit } from "@flow-state-dev/workstation/plugin-ui";

const split = useSplit("notes");
<Screen accent="teal">
  <Split split={split} label="Conversation" title="Writer" back="Note" side={
    <Chat
      worker="notes.writer"
      sessionId={note.session}
      draftId={note.id}
      onSend={(text) => startOrSend(note, text)}
      toolWords={{ saveNote: ["writing the note", "wrote the note"] }}
      placeholder="What should be different?"
    />
  }>
    <header>… <SplitToggle split={split}>Writer</SplitToggle></header>
    <NoteText note={note} />
  </Split>
</Screen>
```

- A conversation of its own for each note: leave `sessionId` out until the first message. `onSend` then
  makes it with `createWorkforceClient(client).startSession(worker)`, keeps its id in your data, and
  returns what `.send(id, text, { stream: true })` answers, so the reply shows as it is written.
- To keep a picture the user sends, take `onSend`'s third argument, `originals`: the files as picked. The
  message's own `files` are smaller copies, and can't be read until the message is sent. If your chat takes
  no files, say `files={false}`, so the box doesn't offer them.
- `cards` draws your own data items, by `dataType`. `readSent` takes off what you put before the
  user's words. Keep both outside the component, or in `useMemo`.
- Several teammates in one chat: give `people`. The box offers them after an `@`, and `<ChatSpeaker who
  text />` in your `cards` draws what each said under their face and name. For one answering now, in a
  conversation of their own, put a `<ChatSpeaker working lines />` in `children`, with `busy` and
  `onStop`. Who answers next is your plugin's to decide.
- Times show by themselves: where a minute or more passed since the line before, on a day's first line,
  and elsewhere once a line is pointed at. In a card that is a plain sentence, put `<ChatTime />` after the
  words. `ChatSpeaker` has its own.
- `Split` shows both sides from 900px wide, and one at a time below that. `split.showSide()` brings the
  chat up from a button on the page. Put it straight into the `Screen`, which it fills.
  An element of yours around that `Screen` needs `height: 100%`.

## Use an item in a conversation

On the page of one item the plugin offers to `mentions` (plugin-kit), put
`<UseInConversation mention="notes" item={note.id} title={note.title} />`, `mention` being the fill's key.
The user picks a recent conversation or a teammate, and it opens with the item attached in the message box.
Nothing is sent until they send it. Never build a picker of your own, or paste an item's text into a message.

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

Details always open in the sheet, never inside the list: the list keeps its place, and the details get
more space. The card is a button, so a button of its own, such as a star, goes beside it, not in it.

## Looks

Draw a page, a sheet or a tab inside `Screen`, with the parts all plugins share:

```tsx
import { Button, Icon, Loading, Problem, Screen, Welcome, type WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import "./notes.css";

export default function NotesPage({ item, openPage }: WorkstationPageProps) {
  const { value, failed, refresh } = useNotes();
  return (
    <Screen accent="teal" className="notes-page">
      {failed && <Problem onRetry={refresh}>{failed}</Problem>}
      {value === undefined ? <Loading /> : <List notes={value.notes} open={item} onOpen={(id) => openPage("notes", id)} />}
    </Screen>
  );
}
```

- `Screen` sets the text, the spacing (`var(--s1)` to `var(--s6)`) and the plugin's color
  (`var(--accent)`, `var(--accent-soft)`) for all inside it. `accent` is one of the team's colors.
- `Button` takes `look`: `primary` (once per screen), `quiet` or `danger`. `Welcome` is the empty first
  screen, `Problem` a failure with a way on, `SampleNote` marks sample data, `Icon` draws the plugin's
  own SVG text, `FullWindow` is a dialog over the whole window, and `Announce` tells a screen reader
  what changed by itself.
- A text box, a text area and a select take `className="wsp-field"`; words only a screen reader should
  get take `wsp-hidden`.
- Their classes start with `wsp-` and are the page's. To change one on your screen, write it under your
  own class (`.notes-page .wsp-btn`), never bare: bare would restyle every other plugin.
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
