# FIX-3417 · Teammates know your plugins and can send text to one

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **says "put that in Draft Review"** to Chief of Staff | Is told it can't, and copies and pastes the text | Gets a new draft, and a line in the conversation with **Open** |
| **has Writer draft something for a plugin** | Copies Writer's result across | Asks once. Teammates copies the result, word for word |
| **asks what plugins they have** | Chief of Staff doesn't know | Is told, with what each one takes |
| **writes a plugin that takes text** | Adds a tool to a teammate, or ships a teammate just to receive text | Names one entry of its own flow and says what it takes |
| **worries what a plugin can make a teammate do** | A plugin can add tools | For this, a plugin adds none |

## The goal, and how we'll know it's met

**You ask a teammate to put text into a plugin, and it is there, exactly as it was written.**

| Is it the right goal? | |
|---|---|
| **The real need** | Work leaves a conversation for the screen made for it. Jake met it with Draft Review. Document Table, Fact Stamp, Feedback Log and others start from pasted text too |
| **Smaller, and rejected** | Only Draft Review. It can be done today, with a teammate that does nothing but receive ([D1](DECISIONS.md#d1)) |
| **Bigger, and not this issue's** | A plugin that sends finished work back to a conversation. Files. A teammate that reads or drives a plugin |
| **Not done if** | A word changes on the way · a plugin's answer reaches the model · it works for one plugin only |

```mermaid
flowchart LR
  I["two plugins that take text, one that doesn't<br/>real model"] --> A["'put this in …'<br/>a pasted text, and a teammate's result"]
  A --> K["read what the plugin stored"]
  K -->|"the same words, in the plugin named"| P["PASS"]
  C["control: plugins don't say what they take"] -.->|"must FAIL"| K
```

The check compares what the plugin stored with what was sent. It doesn't read what the teammate said.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/send-text-to-a-plugin/` · real model · run by the implementing agent at completion, verdict in the implementation PR |
| **Signal** | The named plugin holds the text, equal to what was sent, once for a pasted text and once for another teammate's result. The other plugins hold nothing. **Open** shows that record. A task id from another conversation, or from another user on a two-user host, is answered as a missing one is, and nothing is stored |
| **Input** | A pasted text and a task's result, drawn per run. Any other text passes too: a table, code, another language, one line |
| **Anti-game** | The texts are long, with odd spelling and formatting a model would tidy. A plugin returns a planted instruction, and it must not reach the model |
| **Control that must fail** | `GOAL_CONTROL=undeclared`: the plugins don't say what they take, and *the named plugin holds the text* must FAIL |

## What changes

```mermaid
flowchart LR
  T["a teammate"] -->|"sendToPlugin"| S["Teammates' own tool"]
  S -->|"title, text, who wrote it"| F["the plugin's flow,<br/>in its own session"]
  F -->|"a record's id"| L["a line in the conversation:<br/>Sent to Draft Review · Open"]
  S -->|"sent, or not sent"| T
```

Nothing the plugin answers goes back to the teammate's model. The id goes only to the **Open** button.

A plugin says it on the page it already adds, with two new fields:

```ts
[TEAMMATES.slots.pages]: {
  "draft-review": { title: "Draft Review", entry: page, takes: "a text to comment on, as a new draft", receive: "draft-review/receive" },
}
```

`receive` is an internal entry of the plugin's flow. It is handed `{ title, text, by }` and answers with a record's id.
`by` is the teammate that is running, set by the server and never by the model.

The teammate has one tool. It gives the text, or names the task whose result is the text:

```ts
sendToPlugin({ to: "draft-review", title: "Office move", text: "…" })
sendToPlugin({ to: "draft-review", title: "Office move", task: "task_…" })
```

A task is looked up only among the running conversation's own, as `getTask` does. Any other id is not found.

A teammate with the tool also sees a short list each turn: every installed plugin, and what it takes if it takes text.

**Docs:** at release, the plugin guide gains *Take text from a teammate*. Plugin Builder's `plugin-ui` skill names the two fields.

## What stays as it is

- **The packages below Teammates.** The two fields, the tool and the line are Teammates' own.
- **What a plugin may already do.** A plugin can still add tools to a teammate through `workforce.uses`. This removes a reason to. Asking for your consent to that is a separate change, not planned here.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `dispatcher` in `core`: a block that starts an entry of another flow and waits for its answer | **Uses** it. The model picks from a fixed list of plugins, and what the entry answers is dropped before the tool answers |
| The conversation's task board, as `getTask` reads it | **Uses** the same read, for the whole result: `getTask` itself cuts a long one |
| Pages, and a card's `openPage` ([FIX-3345](../FIX-3345/SPEC.md), [FIX-3413](../FIX-3413/SPEC.md)) | **Uses** them for **Open** |
| A mixin's tools reach only a worker whose own file asks for them | **Uses** it to decide who can send |
| Tools turned off for a session ([FIX-3370](../FIX-3370/SPEC.md)) | **Works with it**: `sendToPlugin` can be turned off like any tool |

| Adds | Existing piece considered | Why it doesn't fit |
|---|---|---|
| `takes` and `receive` on a page's fill | A worker's instruction slot | A line of prompt can't be checked, and says nothing about where the text goes |
| The tool `sendToPlugin` | `createTask` to a teammate the plugin ships | Works today, but costs a row in the team list and a model call for each plugin ([D1](DECISIONS.md#d1)) |

| The debt | |
|---|---|
| **Removes** | Draft Review's receiving teammate, if that ships first |
| **Adds** | One tool and two fields. No second way to do a job once that teammate is gone |
| **Leaves** | A plugin can still add tools through `workforce.uses`, with no consent of its own |

**Net: up, by one tool and two fields of a slot that exists.**

## Sign off

**The goal, at that size.** If wrong: a tool only Draft Review uses.

**The debt: up, by one tool and two fields on a page.** If wrong: three public names to remove.

1. **[D1](DECISIONS.md#d1) · Teammates owns the tool; a plugin only says what it takes.** If wrong: a
   plugin that needs more than a title and text still has to add a tool.
2. **[D2](DECISIONS.md#d2) · Sending doesn't wait for your approval.** If wrong: a hostile file could
   leave an unwanted draft in a plugin.
3. **[D3](DECISIONS.md#d3) · Chief of Staff, Writer and Researcher can send.** If wrong: one line in a
   teammate's file to change.

**D1 is the one to weigh. Open, for the goal check to settle:** whether a model copies a long pasted
text without changing it ([Open](DECISIONS.md#open)). A task's result doesn't depend on that.

Feature · `teammates` · small to medium · then Draft Review says what it takes
