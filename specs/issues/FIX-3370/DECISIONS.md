# FIX-3370 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart TD
  I["FIX-3370 · talk-only side conversations"] --> D1["D1 · same teammate, session marked"]
  I --> D2["D2 · the server refuses where work starts"]
  I --> D3["D3 · a talk brief replaces its own instructions"]
  D1 -.->|"every tool granted twice"| X1["a separate worker or flow"]
  D2 -.->|"a raw request still files"| X2["hide the tools"]
  D3 -.->|"two orders that disagree"| X3["add the brief to its instructions"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The same teammate, in a session marked talk-only

| | |
|---|---|
| **Instead of** | A separate worker or flow made for talking |
| **Because** | You are asking the teammate about its own reply. Its tools, memory, skills and your rules come with it, as the owner decided on 2026-12-22 |
| **Locks in** | `talkOnlyFrom` as a public name on a session, holding the conversation it came out of. Apps read it to draw these apart, and can list by it |

![What a side conversation is: the same teammate in a marked session, chosen, beside a separate worker or flow. Decides it: who answers. Price: each place that starts work checks the mark](figures/d1-same-teammate.svg)

It comes down to who answers: a stand-in needs every tool and rule granted a second time.

| Question | Answer |
|---|---|
| **Who owns the value?** | The user whose session it is |
| **Where is it persisted?** | On the session, as a field fixed at birth |
| **Who can change it?** | Nobody. Whoever opens the session sets it, and it only takes ability away |
| **Which apps read it?** | Any app that lists or shows the session |
| **What happens to values that exist today?** | None exist. A session without it behaves as today |

**What would change my mind:** you want side conversations to answer as someone other than the teammate.

<a name="d2"></a>
## D2 · The server refuses where work starts

| | |
|---|---|
| **Instead of** | Leaving the tools out of the model's list, and nothing more |
| **Because** | A browser can file a task on a second session with no model turn at all. We [ran it](#settled). The tools are left out too, so the model isn't tempted |
| **Locks in** | The rule: a side conversation hands out no work, and wakes nobody but the conversation it came from |

![What stops a side conversation from handing out work: the server refuses where work starts, chosen, beside hiding the tools. Decides it: a request past the model. Price: a plugin tool that starts work its own way checks the mark itself](figures/d2-server-refuses.svg)

It comes down to a request past the model: hidden tools don't stop it, and today it files the task.

`askSession` is withheld with the rest. It files no task, but it puts another teammate to work to answer.

The teammate's own tools stay, as the owner decided, including ones that change things: Plugin Builder can still
edit a plugin draft when you ask. That is the teammate working in front of you, not work handed out.

**What would change my mind:** you want a side conversation to put quick questions to other teammates.
Then `askSession` stays, and the rule becomes "files nothing".

<a name="d3"></a>
## D3 · A talk brief replaces the teammate's own instructions

| | |
|---|---|
| **Instead of** | Keeping its instructions and adding the brief after them |
| **Because** | Chief of Staff's say "Act, don't offer" and "Hand work to the teammate who fits". Workforce's own default text says the first too. Two orders that disagree leave the model to pick one |
| **Locks in** | One brief, the same for every teammate. Nothing to write per worker |

![Which instructions stay: a talk brief replaces the teammate's own, chosen, beside keeping them and adding the brief. Decides it: Chief of Staff's instructions tell it to act. Price: a specialist loses the know-how in its file](figures/d3-brief-replaces.svg)

It comes down to Chief of Staff's instructions, which tell it to do what a side conversation must not.

Stays: its name, team and role, the team's text, its packages' text, its skills, your rules. Goes: its own
file's instructions with anything you or a plugin added to them, and Workforce's default text about acting,
delegating and who to message.

**What would change my mind:** threads with a specialist matter as much as with Chief of Staff. Then a
worker file gets a place for the part that stays.

## Decided, not asked

- **Work goes back to the conversation it came from**, not always the teammate's main one. A teammate used
  `as-needed` has several, and you'd look for the task where you were. In Teammates today they are the same.
- **`tell` is the way back; no new tool.** In a talk-only session it reaches only the conversation it came from.
  There, the server words it as work you asked for in a side conversation, not as news from another worker. It
  is still not your own message, so hiring still waits for you.
- **The mark is checked on every send, not trusted.** It comes from the browser. The existing session check
  applies (yours, on the roster), plus: a plain conversation, the same teammate, not itself talk-only. If that
  conversation is gone, the send is refused by name.
- **The convergence point is one read of the mark, off the session's birth state.** Writers that pass it: every
  add or reassign on a conversation's board (guarded, batch and routed), the message send, the worker's `hire`
  and `fire`, its routine writes, and `publishEvent`. The tool lists read the same function.
- **It hides the task list too.** The list reads this conversation's own board, which is always empty here.
- **It stays in lists of a teammate's conversations.** The mark is not one of the fields that drop a session from them.
- **It is exported**, so a plugin tool that starts work its own way can read it. So does Teammates' prompt line
  about telling a teammate's main conversation, which drops out here.
- **A create carrying the mark at a derived id is refused.** Otherwise a teammate's main conversation could be
  born talk-only, for good.
- **Only a worker that runs the shared agent turn can be talk-only.** Others would never get the brief. A coder,
  a coordinator that only routes, and an app's own worker flow are refused at open. A coordinator with a turn of its
  own answers itself, with routing off.
- **The quote rides the first message.** A stored quote would be sent with every list of sessions. It ages into
  the history summary like anything else you said.
- <a name="plugins"></a>**How a plugin opens one is FIX-3371's.** Checked in the code: a page gives a plugin's screen
  `@flow-state-dev/react` and `@flow-state-dev/client`, and Teammates adds only its sidebar; Workforce is not
  there, and the hook for the page's own client is internal. Recommended there: Teammates also supplies
  Workforce's screen hooks, with one that opens a session through the page's client.
- **Settings stay.** Standing rules, the work project and GitHub reviewers start nothing.

## Considered and dropped

| Alternative | Why it lost |
|---|---|
| An app `sessionFields` entry plus a context preset, as the agent notes tried | Written after create, so not fixed at open. Adds text and takes no tool away |
| A mark on each tool, checked at one gate (FIX-2686's shape) | Not built. It can fail closed, but a raw filing request makes no tool call |
| A list of allowed tools | Fails closed, but drops every plugin's lookup tool, and the teammate must keep its tools |
| A new "pass this on" tool | A second way to send a message. `tell` already lands it |
| A stored quote field | Sent with every session list, up to 100 at a time. The first message already carries it |
| Copying the main conversation in | FIX-2313. Ruled out on 2026-12-22 |

<a name="settled"></a>
## Settled

Two claims the design rests on, run on `main` at `2cc7be3f0` in the real Teammates host with a scripted
model ([POC](poc/pass-back/README.md)):

- **CONFIRMED.** A `tell` from a second Chief of Staff session to `main:teammates.chief-of-staff` lands in the
  main conversation. The turn it wakes there has `createTask`, and the task is on main's board only.
- **CONFIRMED.** `createTask_tasks` posted to the second session files a task there, with no model turn.

A real model choosing to pass work on is not shown here. The goal check covers it.

## Analysis

2026-12-22, watermark 2026-12-22 (the issue's date). **Right approach, with changes, all folded.**

- **Reuse:** every Adds item extends an existing piece; no second mechanism.
- **Prior art:** [Mastra](https://mastra.ai/blog/dynamic-agents) and LangChain choose tools per request, the option D2 rejects. [OpenAI's Agents SDK](https://openai.github.io/openai-agents-python/ref/tool_guardrails/) refuses a call before it runs, which supports D2. [Side chats](https://flaviocopes.com/ai-glossary/side-chats/) in Cursor focus on reading and answering, and return a finding when you mention it.
- **Other shapes:** one gate on tool calls. Loses for now, above.
- **New factors:** FIX-3371 and PR 6751. FIX-2686 is older and was missing.
- **Necessity:** yes, at about this size.
- **Ergonomics:** one option. `fields` is the app's data; `talkOnlyFrom` is what the session is.
- **Major concerns:** the first two findings below.

| Finding | Disposition |
|---|---|
| "Act, don't offer" also lives in Workforce's default text, so D3 left it in | Folded into D3 |
| The receiving turn is told the message is news from another worker | Folded: worded as your work |
| The check asked for raw hire and routine requests, which don't exist on the session | Folded: raw filing only |
| A quote stored on the session ships in every list | Folded: it rides the first message |
| App-built worker flows never get the brief | Folded: refused at open |
| Kept skills and package text may still say "file a task" | Recorded. FIX-2708 is the general case |

## How it got here

- 2026-12-22: drafted, after the POC settled the way back and ruled out hiding tools alone.
- 2026-12-22: analysis and validation. Dropped the stored quote, widened what D3 removes, worded the way back.

## Notes from review

- D3, a lighter shape (Cursor): replace only Workforce's acting and delegating text, and Chief of Staff's acting lines,
  and keep a specialist's file. The file is one string, so nothing marks which lines act. It is the shape D3 flips to.
- `poc/pass-back`'s import resolves only once copied, as its README says.

## Notes for the implementer

- Board: `reachBoard` covers guarded, batch, edit and self-filed writes. `fileRouted` bypasses it.
- Messages: check the recipient inside `sendMessage`, which `tell`, a mid-turn question and a wait for a reply all
  go through. `defineTellMixin`'s `refuses` hook covers only the tools.
- Keep `checkTargetSession` on the way back. Test a second user and a second org: opening with their session id, or
  telling it, answers the same as an unused id. Test a parent that is not the main conversation too.
- Keep `talkOnlyFrom` out of `CRITERIA_STATE_KEYS`, or the session drops out of `workerConversations`.
- The refusal is its own error. `no_delegation_board` would mislead.
- Routine verbs are also public actions on the coordinator flow, so refuse inside the verb.
- `hire`, `fire` and the routine tools come from presets or a `tools:` line, so hiding them needs a filter in the
  turn's `tools` slot.
- A coordinator's routing is editable, so check it per turn too, not only at open.
- Adding or removing a delegate starts nothing. Leave it alone.
- The vocabulary guard retires "talk session", `talkFor` and `TALK_*` names. "Talk-only session" passes.
- A side conversation has no task list, so "how is that task going?" is answered from `consultSessionHistory`,
  for teammates that have it.
- The refusal text should name the way out: pass it to the conversation this came from.

**Open: none.**
