---
"@flow-state-dev/teammates": minor
---

A plugin can add its own card to a teammate's conversation (FIX-3333).

- **Teammates installs the app kit's `itemRenderers` kit.** A plugin `requires` `{ kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } }` and fills `item-renderers.renderers` keyed `data:<dataType>` with `{ entry }`, a component under its `ui/`. Its tool writes the item with `ctx.emit.data("<plugin>:<card>", value)`; the component gets `{ item }`, the value at `item.value`, and draws where the turn wrote it: in the conversation and in a message's popup.
- **Teammates keeps its own lines.** A fill on a key Teammates draws (`message`, an approval, a task card) has no effect; a plugin adds cards only for its own data types. Two plugins filling one key are refused at start, naming both.
- **No page build:** the card draws after the restart that adds the plugin. Until its fill loads, the item is not a line; a fill that fails to load draws nothing and logs its error.
- Plugin Builder's skills know the card slot.

Docs: the plugins guide gains a card in the conversation (the slot, its key, `{ item }`, and how a tool writes the item).
