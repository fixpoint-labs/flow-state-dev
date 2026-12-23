# FIX-3351 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are the
sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3351"] --> D1["D1 · the delegate list is the only permission"]
  D1 -.->|"rejected"| X1["ask before using an agent nobody picked<br/>Code with stays an order"]
  I --> D2["D2 · one coder per agent · a task never changes coder"]
  D2 -.->|"rejected"| X2["one coder, the server picks the agent<br/>five sources to rank"]
  I --> D3["D3 · Preferred coder on the teammate · Code with goes"]
  D3 -.->|"rejected"| X3["keep the menu as Prefer coding with<br/>sits by the message, looks like an order"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A teammate can use any coder on its delegate list, and no other; nothing asks first

| | |
|---|---|
| **Instead of** | FIX-3258 D3 and FIX-2879 D1: a coder runs only if the person picked it on the screen, so a coder named in words is not used |
| **Because** | Those decisions guard against one thing: a page or file a teammate reads could tell it to start work on an agent the person never chose. With one coder per agent, the list already answers *which agents may this teammate use*, and the board enforces it on every filing, whatever the model was told. Taking a coder off is stored as an exception (`delegatesExcept`), so it also binds conversations with a list of their own, and leaves later hires alone |
| **Locks in** | Chief of Staff has `delegates: all`, so a new install lets it use every coder signed in on the machine, with no question. Text it reads can steer it between coders on its list, or to a costly model one of them lists. The list covers one step: a teammate without Cursor can still ask one that has it. What is taken off is a coder, not an agent: a coder the person hired on Cursor stays until it is unticked too. These limits are accepted for now and go to the security epic ([FIX-3358](https://linear.app/fixpoint-labs/issue/FIX-3358)). A hire's approval names the agent and the delegates it would get |

![D1, what lets a teammate use a coding agent. Chosen: its delegate list. Instead of: only an agent the person picked on screen. Decides it: naming a coder in words works. Price: text a teammate reads can steer it between coders on its list](figures/d1-list-is-permission.svg)

It comes down to asking in words: if only a click counts, "have Codex do this" can never work.

**What would change my mind:** wanting a coder on the list but approved each time, for cost or
access. Then approval belongs on that coder, not on a picker.

<a name="d2"></a>
## D2 · Each agent is its own coder, and a task stays on its coder

| | |
|---|---|
| **Instead of** | FIX-2876 D2: one coder, with the agent decided by the server for each task |
| **Because** | That choice made switching easy, on the next request to the same worker. The price was ranking the pick, the install's setting, the worker's line, the lock and what earlier tasks carried, and three fixes in early December each added a rule (FIX-3123, FIX-3138, FIX-3142). Its own *what would change my mind* was people choosing a coder by its row, which is what is asked for now |
| **Locks in** | The ids `teammates.claude-code`, `teammates.codex`, `teammates.cursor`. Every coder names its `harness:`; one that names none is refused at start, unless the app fills exactly one. No cap on a costly model is left: a worker's `lock:` could hold one, and it goes. A follow-up can change model and effort, never the coder; another coder is a new task with a fresh session |

![D2, how an agent is tied to a task. Chosen: one coder per agent. Instead of: one coder, and the server picks. Decides it: what settles the agent, one assignment or five ranked sources. Price: a new agent needs its own worker file](figures/d2-one-per-agent.svg)

It comes down to what settles the agent: one assignment, or five sources in order.

<a name="d3"></a>
## D3 · *Code with* goes; each teammate has a *Preferred coder*, and its header shows the coders it can use

| | |
|---|---|
| **Instead of** | Keeping the menu, reworded to "Prefer coding with" |
| **Because** | Beside the message box, a menu reads as an order for that message, so "Code with Cursor" and a Claude Code run look like a bug. A setting on the teammate reads as a default. It is one value on the worker, with nothing to carry to a task |
| **Locks in** | A public setting, `preferredCoder`, holding a coder's worker id. The install's `harness` setting and `TEAMMATES_HARNESS` go: `start` refuses them, naming the new setting. The preference names a coder, not a model: that is asked for in words or set on the task. The header is where people learn who can hand out coding work |

![D3, where the default coder is said. Chosen: a setting on the teammate. Instead of: a menu by the message box. Decides it: what a person thinks when another coder runs. Price: no one-click switch for one conversation](figures/d3-preferred-coder.svg)

It comes down to what a person thinks when another coder runs: by the message box, it looks broken.

**Who owns the preference:**

| Question | Answer |
|---|---|
| **Who owns the value?** | The teammate it is set on, on one person's roster |
| **Where is it persisted?** | That worker's settings, as its model is |
| **Who can change it?** | The person, in *Edit teammate* or *Hire* |
| **Which apps read it?** | Teammates |
| **What happens to values that exist today?** | *Code with* picks are abandoned. An install's `harness` setting is refused by name |

## Decided, not asked

- **The order a teammate follows**: the coder the person names; the preferred one; the only one
  ready; else ask. It is told to the teammate, not enforced. A preferred coder that is off the list
  counts as none.
- **One read of a teammate's effective delegates is the convergence point**: the conversation's own
  list, or the worker's, less `delegatesExcept`. The board's filing and hand-over, `listDelegates` and
  its view, the coordinator's routing, the line telling a teammate who it can use, and the empty
  conversation's suggestions all read it. The subtracted list is never written back, so re-ticking
  restores a coder. Adding an excepted worker to one conversation is refused, naming the setting.
- **Every filing passes the delegate check**: a
  model's tool call, a board action, a routine, a routed task, *Re-run on*. The exported raw ledger
  handle checks only the roster at filing; such a task is refused when it is handed over, as today.
- **`model` on a task**: checked when filed against the coder's own list, and refused with the
  names it does list. If the list can't be read the task is filed, and the claim's visible fall
  back to the default stands, as today.
- **A follow-up that names no model** keeps the one its session last ran on. Freezing a new model
  must not clear the session. A follow-up in another mode still opens its own run, as today.
- **`plan` leaves the task.** A plan run is a coder on a read-only agent.
- **Read-only as a task's choice waits for modes** ([FIX-3357](https://linear.app/fixpoint-labs/issue/FIX-3357)): each worker says which it
  supports, and a task picks one. `mode` already travels on the task, so nothing here blocks it.
- **Old records**: a stored `lock` naming only the agent is dropped on read, since the coder's own
  `harness:` says the same. One that caps a model or mode is refused by name, never loosened. A coding task filed under the old shape is refused by name, never run in the
  default mode. A saved list naming `teammates.coder` is told the new ids.
- **The header reads that same list**, through the view Workforce already serves, so it can't
  disagree with the board. For a teammate with no coders, its opened list still shows which agents
  are signed in, as asked; closed, it shows nothing.
- **With coding off** no agent is checked, so the header says coding is off and lists none.
- **Shift Manager keeps its workers**; its launch setting writes `harness:` on both that run on the
  coder flow, the coder and the reviewer.
- **Glossary**: the implementation PR rewrites *Run settings*, and retires *Lock* and *Code with*.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Only let the filer set `model`, and leave the rest | The smallest useful change, and recommended before the request was restated. It leaves the picker overruling what the person says |
| Coders start off, and each is turned on once for the install | Keeps a yes per account. A second permission beside the list, for the same question |
| Keep a pick for one conversation, as advice only | A second place to say a preference. Saying it in the message does the same |
| Turn `all` into a written list when a coder is taken off (FIX-3295's rule) | Teammates hired later couldn't be given tasks, which Chief of Staff's own instructions promise |
| Reuse `delegates` order as the preference | Nothing on screen shows that order matters, and `all` has none |

## Analysis

2026-12-22 · watermark 2026-12-15 (FIX-2876 wrapped) · **Right approach, with changes.**

1. **Reuse** — every *Adds* row extends an existing piece; no second way to pick an agent. See
   [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — [Claude Code](https://code.claude.com/docs/en/sub-agents.md) limits an agent to
   named subagents, has a deny list, and takes a model per call.
   [Mastra](https://mastra.ai/docs/capabilities/subagents.md) lists subagents on the parent. Both back D1 and D2.
3. **Other shapes** — "everyone except these", folded as `delegatesExcept`.
4. **New factors** — FIX-3295 is best amended before it is built. FIX-3347 and FIX-3328 speak of one
   coder and need rewording.
5. **Necessity** — earns its place at this size.
6. **Ergonomics** — fewer things to learn: one way to choose an agent instead of five.
7. **Concerns** — the list covers one step, and the model cap goes. Folded into D1 and D2.

## How it got here

- **Draft** — framed as "the assignment is the choice"; one coder per agent, permission by delegate
  list, *Code with* replaced by a teammate setting; reverses FIX-2876 D2 and FIX-2879 D1.
- **Analysis and validation** — taking a coder off became an exception checked on every filing,
  because a written list froze out later hires and missed open conversations. The hire approval
  gained the delegates. Codex's model list, Shift Manager's reviewer and old records came into scope.

- **Review** — one shared read of the effective list; FIX-3295 amended first; a stored
  model cap is refused, not dropped; three checks moved from the goal to package tests.
- **Jake, 2026-12-22** — keep this change simple. Modes become FIX-3357, and the security review's
  points on consent, asking through a teammate, read-only work handed on and model cost become
  FIX-3358 in the security epic. The rule holding work below a read-only run to read-only goes.

## Notes from review

- PR 6581 reads `task.input.harness` and adds `preferredHarnesses`; PR 6711 lets a folder's workers
  declare `delegates`. Both meet this change in `harness-manager` and `built-in-team.ts`.
- About fifteen goals set `TEAMMATES_HARNESS`, `codeWith` or `defaultHarness` and need editing.
- The delegates view returns no agent, so the header joins it to the roster and the readiness rows.
- "when the person names no coder, **apply `preferredCoder` (and "only one ready") on the server before
  `createTask`**, so the board sees the same assignee the goal expects; keep the LLM for parsing explicit
  names and for the true ambiguous multi-ready case." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6715#discussion_r5011729376))
- "the reuse win is treating this as **roster expansion** (`all` ∖ except at delegate-resolution time), not
  a second filing gate or parallel permission system" — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6715#discussion_r5011729382)). The exception
  must also bind a conversation's own written list ([D1](#d1)), not only `all`.

**Open: none.**
