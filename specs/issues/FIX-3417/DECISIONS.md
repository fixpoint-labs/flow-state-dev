# FIX-3417 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart TD
  I["FIX-3417 · send text to a plugin"] --> D1["D1 · one tool, Teammates' own"]
  I --> D2["D2 · no approval first"]
  I --> D3["D3 · three teammates can send"]
  D1 -.->|"the plugin writes what the model reads and runs in its turn"| X1["each plugin adds its own tool"]
  D1 -.->|"a row and a model call for each plugin"| X2["each plugin ships a receiving teammate"]
  D2 -.->|"a press for every draft you just asked for"| X3["ask each time"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Teammates owns the tool; a plugin only says what it takes

| | One tool, Teammates' own | Each plugin adds a tool | Each plugin ships a teammate |
|---|---|---|---|
| **Works today** | No | Yes | Yes, tried |
| **What the plugin puts in the prompt** | Its name and one short line | A tool's whole description, and every answer it gives | Its teammate's name and description |
| **Where the plugin's code runs** | Its own session | The teammate's turn | Its own teammate's session |
| **Cost for each plugin** | One line in a list | One tool in every turn | A row in the team list, and a model call for each send |

On 2026-12-22 Jake raised a security concern about plugins that add tools to a session. This is the
answer for sending text. The tool, its input and its answer are Teammates'. Text goes in, and only
*sent* or *not sent* comes back.

What is left: the plugin's short line is still words the model reads. It is limited in length, shown
as a quoted description, and comes from a plugin you approved. Its code still runs on your computer, as
any plugin's does.

**Locks in** the two fields on a page, `takes` and `receive`, and the shape `{ title, text, by }`. A plugin
with no page can't take text: **Open** would have nowhere to go.

**What would change my mind:** the second and third plugins to use it need more fields.

![Who owns the tool that sends text to a plugin. Chosen: one tool, Teammates' own. Instead of: each plugin adds a tool, or ships a teammate. Decides it: what the plugin puts in front of the model. Price: it has to be built, and carries only a title and text](figures/d1-who-owns-the-tool.svg)

It comes down to what a plugin puts before the model: both others add more than one short line.

<a name="d2"></a>
## D2 · Sending doesn't wait for your approval

| | |
|---|---|
| **Instead of** | An approval card for each send |
| **Because** | You asked for it a moment ago. The text goes to a plugin on your own computer, the conversation shows a line, and the record can be deleted |
| **Locks in** | What an entry may do: keep the text and wait for you. It must not start work, call a model or send anything on |

Teammates can't enforce that last rule on a plugin's code, so it is a rule for authors, and Plugin
Builder's review checks it.

**What would change my mind:** a plugin that acts on text when it arrives. That one should ask first.

![Does a send wait for your approval. Chosen: send at once and show a line. Instead of: an approval card each time. Decides it: what you do after asking. Price: a hostile file could leave an unwanted draft](figures/d2-no-approval.svg)

It comes down to what you do after asking: a card asks again for what you just asked for.

<a name="d3"></a>
## D3 · Chief of Staff, Writer and Researcher can send

| | |
|---|---|
| **Instead of** | Chief of Staff alone, or every teammate |
| **Because** | They are the ones whose replies are text you'd take further. The list costs a few words each turn, so a teammate that never sends shouldn't carry it |
| **Locks in** | Nothing. A teammate gets it by one line in its own file, one you hired included |

![Which teammates can send. Chosen: Chief of Staff, Writer and Researcher. Instead of: Chief of Staff alone, or every teammate. Decides it: whose replies you take further. Price: a few words in three teammates' turns](figures/d3-who-can-send.svg)

It comes down to whose text you take further: Chief of Staff alone leaves out two of them.

## Decided, not asked

- **With no plugin that takes text, there is no tool.** The list of plugins is still there.
- **A text that a teammate wrote as a task's result is copied by the server**, never typed again by a model.
- **A send that fails says so**, on the line and to the teammate, in Teammates' words.
- **One send that is retried keeps one record.** The entry is handed a key for that. Asking again is a new
  send, and makes a new record.
- **A task's result is sent only from the conversation that holds the task.** Any other id is not found,
  another user's included.
- **The list names every plugin, not only those that take text**, because Jake asked that Chief of Staff be
  aware of all of them. It has a length limit.

## Settled by trying it

Tried on `main` at `2b39f9ab7`, in the real app with a scripted model:

- A tool in a teammate's turn started an internal entry of Draft Review's flow and waited for it. The
  draft was in Draft Review's list, and the model saw only `{ sent: true }`.
- A teammate shipped by the plugin received text by task, with no change to Teammates. A pasted text and a
  6,218-character result from Writer both arrived whole. Chief of Staff's own tools didn't change.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A slot of its own for what a plugin takes | It repeated the page's title and key, and a plugin with no page has nowhere for **Open** to go |
| The user's message copied by its id, from the start | A message holds the request as well as the text ("put this in Draft Review: …"), so the tool would also need to be told where the text begins and ends. Worth it only if the plain way fails |

<a name="open"></a>
## Open

- **Does a model copy a long pasted text without changing it?** Not tried: no real model has run. The goal
  check settles it before this ships. If a word changes, the tool also takes a message's id with where the
  text begins and ends, the server copies that, and this spec is amended to say so.

## Analysis

2026-12-23 · **The separate analysis and reuse passes have not run.** The author's own reading: the one tool
is composed from `dispatcher`, a page's fill and the task board, and the other shapes are in D1's table.

## How it got here

- **Draft**: a slot of its own, `teammates.takesText`.
- **Review**: the slot became two fields on a page, because it repeated what the page says. A task is read only
  from the running conversation, because the draft didn't say where the id was looked up.

## Notes from review

For the implementer to weigh:

- A plugin's address varies, so `dispatcher`'s own docs point to a router over declared dispatchers.
- Say how the plugin's session is keyed: one for each conversation and plugin, or one for each send.
