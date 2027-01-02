# FIX-3580 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart TD
  I["FIX-3580"] --> D1["D1 · a mentioned item goes along as a copy"]
  D1 -.->|"rejected"| X1["a live link the teammate looks up<br/>needs a tool, and can be skipped"]
  I --> D2["D2 · internal unless marked userVisible"]
  D2 -.->|"rejected"| X2["shown unless declared internal<br/>one forgotten line shows memory files"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A mentioned item goes along as a copy, not as a live link

| | |
|---|---|
| **Instead of** | Sending the item's address, and giving every teammate a tool that looks it up |
| **Because** | With a copy, the teammate has the text before it starts. With a link it must choose to look, and a coding agent, which runs outside Workstation, couldn't. The record also shows what the teammate really read |
| **Locks in** | The copy is made when you pick the item. A later edit to the note doesn't reach that message: mention it again. In a long conversation the text drops out once five newer files follow, as for any file, and mentioning it again brings it back. An item over the 200 KB limit for a file can't be mentioned |

![Does a mentioned item go as a copy or as a live link? A copy, chosen, beside a live link. Decides it: whether the teammate surely has the text. Price: a later edit doesn't reach it. Flips if items are mostly edited while a teammate works on them](figures/d1-copy.svg)

It comes down to the teammate surely having the text: a link works only when it remembers to look.

**What would change my mind:** you mostly mention things that change during the conversation.

<a name="d2"></a>
## D2 · A resource is internal unless it is marked `userVisible`

| | |
|---|---|
| **Instead of** | Showing every resource unless it is marked internal |
| **Because** | Most stored records are internal: indexes, logs, settings, memory. Forgetting the line should hide something useful, never show something private |
| **Locks in** | `userVisible` is a public name on `defineResource` and `defineResourceCollection`, on by choice. Every resource that exists today counts as internal until its author says otherwise |

![What does a resource with no declaration count as? Internal, chosen, beside visible to users. Decides it: what a forgotten line does. Price: each plugin adds one line. Flips if most resources were meant to be read](figures/d2-default.svg)

It comes down to a forgotten line: it hides a note, where the other default shows a memory file.

The name is one that Jake suggested. It follows the word the framework already uses, visibility, and says whose. `mentionable` and `searchable` name one use each, and Resource Explorer reads the mark too. `uxVisible` would suggest that a screen can't read the rest.

The mark says what may be offered. It doesn't offer anything by itself: the plugin also says how its items are found and read, because only it knows what one item is.

## Decided, not asked

- **Where the mark is enforced.** In one place: at start, once every plugin's flows are known. A `mentions` fill names two views. If the flow they are in holds a resource that isn't `userVisible`, the plugin is turned off, the reason names the flow and the resource, and Workstation still starts. The check covers the whole flow because a view can reach every resource in its flow, declared by its own blocks or not, and no other: `createExecutionContext` builds `ctx.resources` from the flow's `resources`. It adds no second check on reads. So the two views need a small flow of their own. @, ⌘K and the button all read the accepted fills, so none checks again.
- **It guards against mistakes, not against a hostile plugin.** A plugin's code can already read its own records and draw them on its page.
- **It grants nothing.** A screen, a model and the debug reads follow the rules they follow today. The check reads the definitions in the plugin's own flow, so another plugin's can't turn this one off. Where several flows declare one resource differently, Resource Explorer marks it internal.
- **Resource Explorer marks and filters, and hides nothing.** It is for debugging, so an internal record must be findable there. A record nothing declares has no mark.
- **A copy is a file, not words in the message.** A note may hold text from a web page or a teammate. The stored message keeps it apart from what the person typed, which some work treats as permission. The model reads it in the same message, under its title, as it reads any attached file today.
- **The source is a page key and an item id, and a click only ever calls `openPage`.** A client can write anything there, so it is never an address to follow, and no permission rests on it. If the plugin or the item is gone, the chip stays, and the page says it isn't there.
- **A title stays whole on the chip.** An upload keeps only what follows the last `/` in a file name, so the name the teammate reads has a dash there, and the chip's title travels with the source.
- **The teammate is told the title and not the source.** A plugin that wants more, such as who can change a note, puts it in the text that `read` answers.
- **The views run as the person.** They answer what that person could already open in the plugin.
- **A slow or failing plugin doesn't hold up the list.** Teammates show at once, each group when it arrives, and a group that fails is left out.
- **Too much for one message** is said in the box by the checks files have today, when the item is picked.
- **Text only.** A design or a mini app goes as its text, which is what Maker itself reads.
- **Not in group chats yet.** A file belongs to one conversation, and in a group chat each teammate answers in its own. It needs a copy for each, and Group Chat to send files at all. The list there keeps offering people only.
- **A new conversation is made first, then gets the item.** Switching conversations clears the box's files, so the item is added once the new box is open.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Workstation lists the records of every collection marked `userVisible`, and plugins write no views | The least to write, and it works for notes. It doesn't for artifacts, whose titles sit in one record and text in another, nor for anything kept in another service. It would also read whole collections to search titles |
| Declaring it with `client`, since those records reach a screen | A screen may need an internal record. Knowledge Hub's notes reach the screen through views and have no `client` |
| The declaration on the slot only, with no word on resources | It would be enough for @. It gives Resource Explorer nothing to mark, and nothing stops a fill from offering memory files |
| The fill lists the resources its items are stored in, and that list is checked | The first draft. The author writes the list, so it can miss one |
| The check reads only what the two views' blocks declare | The second draft. A view can also reach what other blocks of its flow declare, so a shared helper could read an internal record and pass |
| The check runs on each answer, on what the view really read | No second flow to write. But the mistake would show only once someone types, not at the start |
| `userVisible` as a label that only Resource Explorer reads | Simpler. "Never offered" would then rest on each author remembering |
| `userVisible` as an issue of its own | It is general, and it is built as the first pull request. Alone it would be a word nothing reads |
| A copy, and also a tool to read the newest text | What Claude Code does. It can be added later with nothing here undone, if copies turn out to be too old too often |
| Pasting the text into the message | The plugin's text would read as the person's own words, and a long note would bury the question |
| *Copy link* on each item | Smaller. See the goal |

## Analysis

2027-01-01 · watermark 2027-01-01 (issue filed) · **Right approach, with changes.**

1. **Reuse** — three *Adds* extend existing pieces; `userVisible` is new. See [Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — [VS Code's proposed context provider](https://cdn.jsdelivr.net/npm/@codingame/monaco-vscode-api@28.0.1/vscode-dts/vscode.proposed.chatContextProvider.d.ts) has the same parts: list items, read one when picked, open it on click. [Claude Code](https://code.claude.com/docs/en/mcp.md) attaches what you mention, and also gives the model a tool. MCP's [`audience`](https://modelcontextprotocol.io/specification/2025-11-25/server/resources.md) is an optional hint like `userVisible`, and no access control.
3. **Other shapes** — a copy plus a tool; recorded in *Considered and dropped*.
4. **New factors** — FIX-3515 and FIX-3447 are built on. PRs 7286 and 6992 are still open.
5. **Necessity** — asked for by the owner. `userVisible` needs the exception to the hold on new concepts, now stated.
6. **Ergonomics** — one line on the resource, one fill, a small flow with two views, one button.
7. **Concerns** — all folded: group chats can't carry a file, so they are out; the slot isn't a UI slot; the check at start runs after flows are known; the source must survive the send.

A blind check of the goal widened it from @ alone to all three places, and made the signals fail for a list that attaches everything or a plugin that never starts.

## How it got here

- **Draft** — framed as one description per plugin, used in three places, over the attachments that exist. Jake picked all three parts on 2027-01-01, then asked for resources to say whether users see them.
- **Analysis** — group chats left the scope, because a file belongs to one conversation.
- **Review** — the check at start reads everything in the views' flow, not a list the plugin writes nor only what the views declare, because both can leave something out. The mark was `forPeople` and is now `userVisible`, because Jake didn't like the name. File copies move to one function. ⌘K is said to open an item, never to send one.

**Open: none.**
