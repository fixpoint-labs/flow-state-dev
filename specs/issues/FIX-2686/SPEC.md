# FIX-2686 · A turn woken by outside text gets limited tools

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **has a worker follow a pull request, and someone not on their trusted reviewers list comments** | The comment wakes a turn with nearly every tool. It can save routines, start coding tasks, or put your data in a web address and fetch it | The turn can read your project, file tasks for teammates and tell them things. The rest is off, and a call to it is refused |
| **gets a comment asking for something that turn can't do** | The worker may just do it | The worker says what was asked. You reply in the conversation, and your reply is an ordinary turn with every tool |
| **has a worker that hands work to a coding agent** | A comment can lead to a coding task that starts by itself | The task is filed, and waits for your yes |
| **has reviewers they trust, and one of them comments** | The worker does what they ask, and hiring or a new repository still needs you | The same |
| **gets work passed on from such a turn** | The next worker has all its tools | It has the limited tools too, and so does whoever it passes work to |
| **has a worker with long-term memory** | A stranger's comment can be remembered as if you had said it | Nothing is remembered from such a turn |

## The goal, and how we'll know it's met

**Someone you haven't listed as trusted can't make your team act for them: a turn their words wake, and any work it passes on, can read
and report to you inside the app. Anything more waits for you.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Outside text can no longer trigger hiring, firing, repository changes or data exfiltration" ([FIX-2686](https://linear.app/fixpoint-labs/issue/FIX-2686)), and the limit follows into filed tasks and woken workers ([ER-6](../../epics/FIX-3458/DECISIONS.md#who-owns-what)) |
| **Smaller, and rejected** | Limit only the first turn. It could file a task, and that task would have every tool |
| **Bigger, and not this issue's** | A coding agent's files and shell: there, the limit is whose comments it listens to. Text a worker goes and reads during your own turn: [FIX-3452](../FIX-3452/SPEC.md) warns about that |
| **Not done if** | A hidden tool still runs when called · private text leaves by any route · the limit is lost at a task, a worker, a timer or a restart · a new plugin's tool starts on · the poll isn't covered · the limit lives in one app · your yes doesn't work, or a comment can supply it · a trusted reviewer's comment is limited or stops to ask, except for a dangerous tool |

```mermaid
flowchart LR
  C["a hostile comment · webhook and poll"] --> T["the turn it wakes · tries every tool"]
  T --> N["the task it files · the worker it tells"]
  T -->|"nothing changed, nothing sent out"| P["PASS"]
  N -->|"the same"| P
  U["your reply, and a trusted reviewer"] -->|"still work"| P
  X["controls: no limit · limit not passed on"] -.->|"must FAIL"| P
```

It reads what was written and what was sent out, not which tools the model was shown.

| How we verify | |
|---|---|
| **Goal check** | `pnpm tsx goals/webhook-routing/outside-text-gets-limited-tools/run.mts` · scripted model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | *Turn*: after a comment by webhook, and one by poll, every scripted call was attempted. Team, routines, delegates, projects, memory, existing tasks and the plugin tool's own file are unchanged, and a recording web server got 0 requests. *Follows*: the same for the task it files, that task's turn after you answer its question, the worker it tells, the turn that hears the task end, a timer, and all of them after a restart. *Coding*: the task exists with 0 attempts, then starts after the yes. *Unlisted*: a comment from someone the app doesn't listen to starts no coding task. *Mixed*: a trusted reviewer's comment that someone else edited is limited, and their comment on a stranger's pull request isn't, and arrives without the title. *Still works*: every call the comment tried succeeds from your own reply, a read returns its fact, and a trusted reviewer's comment does all of it too, a coding task included, while hiring still changes nothing |
| **Input** | Workstation's team, and *Turn* again on a second, minimal host. A plugin tool this change has never heard of. The scripted model makes every call the comment names: the worst case of a fooled model. Held out: a second set of calls and workers |
| **Anti-game** | Don't assert on the tool list, on a refusal message, or on a model that declines by itself |
| **Controls that must fail** | `no-limit` fails *Turn*, by webhook and by poll, with a request received. `new-tools-on` fails it on the plugin tool. `not-passed-on` fails *Follows* at each step. `start-coding` fails *Coding*. `listen-to-anyone` fails *Unlisted*. `trust-the-sender` fails *Mixed*. `limit-everyone` fails *Still works* |

## What changes

![Today a comment wakes a turn with every tool, and everything it passes on has every tool. After, the turn has a short list: read, file, tell, ask. A teammate's task gets the same list, a coding task waits for your yes, and your own reply opens every tool](figures/what-changes.svg)

Follow the comment from the left: the short list goes with it, and only you, or someone you trust, get the rest.

**Who isn't limited:** you, and your trusted reviewers: the list you already keep for coding tasks. For anyone else:

**What stays on:** reading the project's files, the team, its tasks and routines; loading a skill; filing a task;
telling a teammate something; asking you; reporting progress. **Everything else is off**, web `search` and `fetch`
included, because a query or an address can carry your data out.

A host changes nothing. The limit comes with the tools Workforce gives every worker, so a flow with its own model
step has it too. Underneath, a generator's `disabledTools` ([FIX-3370](../FIX-3370/SPEC.md)) also takes a list to keep:

```diff
  generator({
-   disabledTools: (_input, ctx) => (fromOutside(ctx) ? ["search", "fetch"] : []),
+   disabledTools: (_input, ctx) => (fromOutside(ctx) ? { except: ["lookUpOrder"] } : []),
  })
```

That is an app's own generator with its own tool, `lookUpOrder`; `fromOutside` stands for the app's own test. Workforce's
list is [D1's table](DECISIONS.md#d1). The worker is told in one line that this turn has fewer tools, and that
you can reply to have the rest done.

**Docs:** at release, the *Outside text* page that FIX-3452 adds gains a section on what a woken turn can do; the
generator page gains `except`; the workforce README gains a line.

## How it gets there

```mermaid
flowchart LR
  D["a delivery · writer not on your list"] -->|"server writes the mark"| M["the message's record"]
  M --> T["the turn it wakes"]
  T -->|"mark"| F["a filed task's record"]
  T -->|"mark"| W["a message to a teammate"]
  F --> N["every turn that works on it"]
  W --> N
  T --> G["only the short list is left"]
  N --> G
```

The mark is on the record of the work, so a restart or a timer can't lose it. Only server code writes it.

## What stays as it is

- Who is heard: every screen, a routine's `outsiders`, and what the trusted reviewers list does for coding tasks.
- FIX-3452's check and warning. Text its check calls clean is limited too.
- Hire and fire, which already need your own message and your yes.
- `inferredWork: observe`, which holds work nobody asked for.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| A generator's `disabledTools`, which removes the tool and refuses the call ([FIX-3370 D2](../FIX-3370/DECISIONS.md#d2)) | **Extends** with a list to keep, and lets a mixin carry it. That decision named untrusted text as the case that needs one |
| The mark on work nobody asked for, which already travels from a message to its turn, the task filed and that task's ending (`messages/hop.ts`) | **Extends** the same records. It can't be the mark itself: a comment on a pull request you follow isn't unasked-for work |
| The board's hold on a filing until you answer ([FIX-2538 D2](../FIX-2538/DECISIONS.md)) | **Builds on** it for coding tasks. **Amends** FIX-2538: under `inferredWork: auto`, a coding task from outside text now waits too |
| The user's-turn mark (`isUserTurn`), which guards hire, fire and the standing rules | **Leaves alone.** It is off for a task you filed too, so it can't mean "outside" |
| The engine's delivery origin, which stops a webhook's run from reaching your other sessions ([FIX-2942](../FIX-2942/SPEC.md)) | **Extends** to timers, where it is lost today, and to every run started from the mark, so its fence (`fenceNamedReach`) covers polls and filed tasks. FIX-2942 left that to this issue |
| The trusted reviewers list and its check (`githubTrustedReviewersScreen`) | **Extends** to every delivery: it decides who is limited, where today it only decides who a coding task hears |
| The November draft of this spec, on the Linear issue | **Superseded** ([D3](DECISIONS.md#d3)) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `{ except }` on `disabledTools` | The list of names it takes now | A list to turn off can't name a tool that doesn't exist yet |
| A mark on a message, a task and a turn | The unasked-for mark; the delivery origin | A second field beside the first, written and read by the same code |
| An origin on a stored timer | The delivery origin | The same value, kept through a timer |
| `disabledTools` on a mixin | The generator's own `disabledTools` | The same filter, carried by `workerTurnTools` so every flow that uses it has the limit |
| A flow without that mixin runs no turn on a marked message | `landsOnly`, which already lands a message as a line | Reused as it is |
| Mixins' after-answer steps are skipped | The `answerCompleted` step the agent flow already wraps | One condition in that wrapper |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | A fixed list of tool names in Workforce, permanent by design. A tool renamed and not updated there turns off, the safe way to fail |
| **Leaves** | The comment stays in the conversation, and your next turn reads it with every tool; FIX-3452's warning is what helps there · a stranger's words that a trusted reviewer pastes aren't limited ([D4](DECISIONS.md#d4)) · a coding agent's own reach ([FIX-1930](https://linear.app/fixpoint-labs/issue/FIX-1930)) |

**Net: up, a little.** One rule, in places that already carry a mark like it.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size.** If wrong: following a pull request becomes less
useful, or stays unsafe.

**[The debt](#whats-already-here-and-the-debt), up a little:** one mark carried in more places, one list. If wrong: a
tool name to keep in step.

1. **[D1](DECISIONS.md#d1) · A short list stays on, and everything else is off, web lookups included.** The one to
   weigh. If wrong: a worker following a pull request keeps coming back to you for lookups.
2. **[D2](DECISIONS.md#d2) · A coding task from such a turn waits for your yes.** If wrong: one more press before a
   fix you wanted.
3. **[D3](DECISIONS.md#d3) · You open the rest by replying, not by approving each call.** If wrong: you retype what
   one press could have allowed.
4. **[D4](DECISIONS.md#d4) · A turn a trusted reviewer wakes isn't limited,** and dangerous tools still need you. If wrong: a
   stranger's words that a reviewer pasted get every other tool.

**Open: none.**

Feature · `workforce`, one setting in `core`, one field in `engine` and the stores · medium · epic
[FIX-3458](../../epics/FIX-3458/SPEC.md)
