# FIX-3580 · Mention notes, artifacts and other plugin items in any conversation

**Spec** · [Decisions](DECISIONS.md)

## Who feels it, before and after

| Someone who… | Today | After |
|---|---|---|
| **wants a teammate to use a note they filed** | Describes it in words and hopes the teammate asks the Librarian, or copies the text over | Types `@pric`, picks *Pricing* under Notes, and the teammate has its text |
| **is reading a note or an artifact and wants to work on it with someone** | Finds no way to from there | Presses *Use in a conversation* and picks a recent conversation or a teammate. It opens with the item in the message box |
| **reads that conversation later** | Sees only what was typed | Sees the item above the message, and a click opens it |
| **looks for a note or an artifact by name** | Opens the plugin, then searches there. ⌘K finds neither | Finds it in ⌘K, beside teammates and pages |
| **keeps things that were never meant to be read**, such as a teammate's memory or a plugin's index | Nothing says which is which | Never meets them in @ or ⌘K. Resource Explorer marks them *Internal* |
| **writes a plugin** | Has no way to offer its items outside its own page | Describes its items once, and all three places have them |

## The goal, and how we'll know it's met

**Someone can hand a thing they keep in a plugin to any teammate, by typing @ and part of its name or from the thing itself, and the teammate has its full text. ⌘K finds the thing and opens it, and the way to hand it over is there. Only things marked as visible to users are offered.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake: "If I wanted to reference a note in the Knowledge Hub in another session, what is the ideal way of doing that? […] can we make that really seamless and easy for a user to figure out and do in the system in general?" And: "We should probably also declare if a resource or resource collection should be shown to users, or if it is meant for internal usage (like memory files)" |
| **Smaller, and rejected** | A *Copy link* button on notes. A link means nothing to a teammate, and nobody finds it from the message box |
| **Bigger, and not this issue's** | Teammates adding items to their own replies · every stored thing offered without its plugin doing anything · a mention that stays up to date · group chats, which need work of their own ([why](DECISIONS.md#decided-not-asked)) |
| **Not done if** | The name is in the message but the text didn't reach the teammate · it works for Knowledge Hub only because Workstation knows about it · something nobody marked as visible to users shows up · the chip is dead after a reload · a real note or a real artifact fails the same check |

```mermaid
flowchart LR
  I["two plugins with made-up items, one of them new to Workstation"] --> A["type @ and part of a name, pick, send, in a real browser"]
  A --> M["read what the teammate's model was sent"]
  M -->|"the item's whole text is there, and its chip opens it"| P["PASS · goal met"]
  C["control · picking adds only the name"] -.-> A
  M -.->|"under the control"| F["must FAIL · the text never arrived"]
```

The check reads what the model was sent, not what the page shows.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-item-goes-to-a-teammate/` · scripted model · headless browser · run by the implementer at completion, verdict in the implementation PR |
| **Signal** | `teammate-has-it`: typing narrows the list, and the model's request holds the picked item's full text under its title, and no text of an item that wasn't picked. Once for an ordinary teammate, once for a coding agent. `opens-again`: after a reload the chip opens a page showing that item's text. `from-the-item`: `teammate-has-it` through *Use in a conversation*, into another conversation and into a new one. `found-by-switcher`: ⌘K lists the item by name, and picking it opens its page, showing its text. It attaches nothing. `internal-stays-out`: a plugin whose mentions flow holds a resource that isn't `userVisible` is off after the start, with that reason on its row, also when neither view declares that resource. With the line added, it is on and offers its items |
| **Input** | A scratch plugin with titles and text made up per run, one title holding a `/`, and a second of another shape (title in one record, text in another, as Artifacts stores them). Knowledge Hub and Artifacts run the same check on a real note and a real artifact in their own pull requests, and the issue closes only then |
| **Anti-game** | Don't assert on the chip or the words in the box. Both can be right while the teammate gets nothing. Workstation's code may not name either plugin or its views |
| **Control that must fail** | `GOAL_CONTROL=name-only` must fail `teammate-has-it` and `from-the-item`. `GOAL_CONTROL=skip-declaration`, which turns the check at start off, must fail `internal-stays-out`. Today's `main` must fail the first four where each looks for the item, not because the plugin doesn't load |

## What changes

![A message box before and after. Before: typing at-sign and part of a name does nothing, and the note stays in its plugin. After: a list under Teammates, Notes and Artifacts, the picked note as a chip above the text, and the same items reached from a button on the note and from the quick switcher](figures/one-description-three-places.svg)

The plugin describes its items once, on the left. The three places on the right all read that. @ and the button end in the same chip; ⌘K opens the item.

What a plugin author writes:

```diff
  // the collection: say that users may see it
  defineResourceCollection({
    scope: "user", pattern: "knowledge-hub/notes/*", stateSchema: noteSchema,
+   userVisible: true,
  })

+ // a small flow for the two views, holding only what may be offered
+ defineFlow({ kind: "knowledge-hub-mentions", views: { find, read } })

  // the kit: say how its items are found, read and opened
  contributes: () => ({
    [workstation.slots.pages]: { "knowledge-hub": { title: "Knowledge Hub", icon: "book", entry } },
+   [workstation.slots.mentions]: {
+     notes: { title: "Notes", page: "knowledge-hub", find: "knowledge-hub-mentions/find", read: "knowledge-hub-mentions/read" },
+   },
  })

  // the note's own screen
+ <UseInConversation mention="notes" item={note.id} title={note.title} />
```

`find` and `read` are ordinary views of the plugin's. `find` takes the typed words and answers a few items, each with an id and a title, most recent first when nothing is typed. `read` takes an id and answers a title and text. They sit in a flow of their own, because a view can reach every resource in its flow. That flow may hold only resources that are `userVisible`.

**Docs:** extend `apps/docs/docs/catalog/starters/teammates-plugins.md` (the slots a plugin fills) and the resources reference (`userVisible`), at release. `docs/architecture/resources-and-client-data.md` and the glossary change with the code. No new page.

## How a picked item travels

```mermaid
flowchart LR
  F["typing after @, or in ⌘K"] -->|"words"| V["the plugin's find view"]
  V -->|"picked in ⌘K"| O["its page opens"]
  V -->|"picked after @"| R["the plugin's read view"]
  B["Use in a conversation, on that page"] -->|"its id"| R
  R -->|"title and text"| U["uploaded as a text file, with where it came from"]
  U --> M["the message"]
  M -->|"the file's text"| T["the teammate"]
  M -->|"where it came from"| C["the chip, which opens it"]
```

From the upload on, it is the attachment path that exists. Picking in ⌘K sends nothing: it opens the item, as picking a page does.

## What stays as it is

- Teammates get no new tool, and plugins no way to put text in front of every teammate.
- What a teammate may read. `userVisible` is about what users are offered, and changes no permission.
- The limits on files: 5 documents a message, 200 KB of text each. In a long conversation only the newest 5 are sent again; an older one is only named, and can be mentioned again. A file over the limit is refused, never cut.
- Naming a teammate with @. It is words, as today; only the list is new.
- Group chats. Their @ keeps offering people only, for now.
- Resource Explorer and the DevTool list everything. They mark internal ones and hide none.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `attachment` · a file on a message, its upload, limits and text for the model | **Builds on.** The item is one more file. **Extends** `FileContent` with an optional source, which every step that rebuilds a file must keep: the send, a task's copy, a task's files on screen and the schema for a stored reference. Each copies the fields by hand today, so they move to one function beside `FileContent` |
| Workstation's slots, `view` | **Builds on.** One more keyed slot. It names views as a tab's `waiting` does. It draws nothing, so it isn't a UI slot, and Workstation serves the list to its page itself |
| A plugin that breaks the start is turned off, with the reason on its row (FIX-3515) | **Builds on.** That is what happens to one that offers an internal resource |
| The @ list in PR 7286 (`useMentions`), people only, and its shared chat | **Extends.** The list gains groups and is offered in every conversation with a teammate. This is built after 7286 merges |
| ⌘K | **Extends**, with one group per filled `mentions` |
| `openPage` and `?page=&item=` | **Builds on.** The chip opens that, and nothing else |
| `resource` and `collection` definitions: `client` (may a screen read it), `secret` (fields that never leave the server), `llmReadable` / `llmWritable` and a flow's `resourceVisibility` (may a model) | **Leaves alone.** None says whether users should meet it: a memory page can read memory files that are still internal, and Knowledge Hub's notes have no `client` at all |
| The debug list of stored resources (FIX-3447) | **Extends.** Each entry carries the declaration, for Resource Explorer (PR 6992) |
| `askSession` to the Librarian or Maker | **Leaves alone.** It is how a teammate looks something up itself. This is how a person hands something over |

| Adds | Existing piece considered | Why it doesn't fit, or how it is composed |
|---|---|---|
| `userVisible` on a resource or a collection | `client`, `secret`, `llmReadable`, `resourceVisibility` | They answer who may read. Using `client` would offer any record a screen reads, and `resourceVisibility` is a flow's rule for the model on one turn. [D2](DECISIONS.md#d2) |
| The `mentions` slot | `pages`, and listing stored records directly | A page says how to open an item, not how to find or read one. Stored records aren't always items: an artifact's title is in one record and its text in another |
| A source on a message's file | `filename` | A name can't say which item to open. It is a plain field any app can use, and the framework doesn't read it |
| `UseInConversation`, one shared button | The `replyButtons` slot, `prefill` | `prefill` hands words to a conversation's box. This extends that hand-off to a file, and to another conversation |

| The debt | |
|---|---|
| **Removes** | The hand-written copies of a file's fields, for one function |
| **Adds** | A fourth thing a resource definition can say about who it is for, beside screens, models and secrets. Permanent by design, and it grants nothing |
| **Leaves** | Older files drop out of a long conversation (FIX-2681) · a coding task gets only the files on the message that files it · mentions in group chats · two open conversations about one note can hold different copies |

**Net: up, slightly.** One slot and two optional fields, all general. `docs/objectives.md` holds new framework concepts unless a product need asks for one; `userVisible` is that exception, asked for by its owner.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** people hand items to teammates; teammates don't mention items themselves, and group chats come later. If wrong: answers still name notes in plain words, with nothing to click.

**[The debt](#whats-already-here-and-the-debt), up slightly:** one more slot, one more word on a resource definition, and a source on a message's file. To offer its items, a plugin writes one fill, a small flow with two views, that word and the shared button. If wrong: plugin authors have that much more to learn.

1. **[D1](DECISIONS.md#d1) · A mentioned item goes along as a copy, not as a live link.** If wrong: a teammate works from a note you have since changed.
2. **[D2](DECISIONS.md#d2) · A resource is internal unless it is marked `userVisible`.** If wrong: something useful stays out of @ until its author adds one line.

**Open: none.** Number 1 is the one to weigh.

Feature · `core` + `contracts` + `engine` + `workstation`, then two plugins · medium · no epic
