# FIX-3481 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, and what each choice locks in. The epic already settled that the
item holds the status ([its Decision 2](../../epics/FIX-3435/DECISIONS.md#d2)), that rules are checked
inside each write ([4](../../epics/FIX-3435/DECISIONS.md#d4)), and that the type decides when an item closes
([6](../../epics/FIX-3435/DECISIONS.md#d6)).

## The tree

```mermaid
flowchart TD
  I["FIX-3481"] --> D1["D1 · the org reads the last facts"]
  D1 -.->|"rejected"| X1["check each reader's own access<br/>a call to the source for every badge"]
  I --> D2["D2 · anyone who sees an item can refresh it"]
  D2 -.->|"rejected"| X2["only the person it's for<br/>stuck when their access ends"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Anyone in the org can read an item's last facts

| | |
|---|---|
| **Instead of** | Checking, on every read, that this person can open the source themselves |
| **Because** | The epic makes the record readable across the org, but doesn't say what that means for a private repository. Checking each reader means a call to the source every time a badge draws, and no badge at all when the source is down. Workstation runs as one user today, so nobody would meet the check yet |
| **Locks in** | Whatever a type puts in its facts is readable by the whole org. So a type keeps only what a badge and a panel need. For a pull request that's the title, state, checks and who reviewed, never code, a description or a comment |

![Whether reading an item checks the reader's own access: no, chosen, beside checking each time. Decides it: what drawing a badge needs. Price: titles from a private repository are readable in the org](figures/d1-who-reads.svg)

It comes down to what drawing a badge needs: one read of our own record, or a call to GitHub per person.

**What would change my mind:** an org with people who mustn't learn that a repository, or a pull request in
it, exists. Then the check belongs on the view, and it's one place to add it.

<a name="d2"></a>
## D2 · Anyone who can see an item can refresh it, reading with their own access

| | |
|---|---|
| **Instead of** | Only the person the item is for |
| **Because** | An item listens with one person's access. When that access ends, nothing reaches it, and a merged pull request would read open until they came back. Someone else pressing *Refresh* fixes that |
| **Locks in** | Any org member's look can move the facts, and so the outcome. It can only save what the type's own code read from the source. The caller never sends facts |

![Who can press Refresh: anyone who sees the item, chosen, beside only the person it's for. Decides it: what happens when that person's access ends. Price: another person's read can close the item](figures/d2-who-refreshes.svg)

It comes down to what happens when that person's access ends: someone else can still bring the item up to
date.

**What would change my mind:** a type whose source shows different facts to different people.

## Who owns the record

| | |
|---|---|
| **Who owns the value** | The org. The item also names the person it's for |
| **Where it's kept** | One org record per item, id `<type>:<key>` with the key encoded, since keys hold `/` and `#`. In a collection private to the package |
| **Who can change it** | Only the package's functions: open makes it, and a look saves facts, outcome, time and reason |
| **Which apps read it** | Any flow, through the package's read function. Screens, through the view `item` |
| **Values that exist today** | None to move. The shipped app never turned the old workstream on |

| Field | What it holds |
|---|---|
| `type`, `key` | What it is, never changed |
| `status` | Always `inProgress` in phase 1. The view answers `done` when there's an outcome |
| `outcome` | One of the type's outcomes, or null |
| `cancelled` | Null. Nothing sets it in phase 1 |
| `forUser` | Whoever's task made it |
| `facts`, `lookedAt` | What the source last said, and when |
| `lookFailed` | Why the last look couldn't, and when, or null |
| `saves` | How many looks have saved, for the rule below |

## Decided, not asked

**Making an item**

- **One record when two callers race.** Both ask for the same id. The store lets one create it, and the
  other gets that one back. It's for whoever created it.
- **`openWorkItem` takes no user.** The person is whoever the calling block runs as, as the epic says. A
  caller can't open an item for someone else.
- **It makes the record, then sends the item's session a turn that looks.** So the caller never waits on the
  source, and needs only the record's collection. `openWorkstream` sends its first turn the same way.
- **It's safe to call again, and it throws when either part fails.** It makes what's missing and looks
  again. So a crash between the record and its session heals the next time a task records the same work.
- **A second person's task only finds the item.** No session is made and nothing is read, because the first
  person's session already listens. Taking an item over is phase 2.
- **Only server code makes items.** The view and `look` answer null for an item that doesn't exist, and
  for one in another org, alike.

**The listening session**

- **Its id is worked out from the user, the org and the item.** Not from the task's session, or each task
  would get its own. The user is part of it, so nobody can take the id before its owner does. The flow's
  create check works the id out again, and refuses a session that claims an item under any other.
- **It takes one turn at a time**, and holds nothing but which item it's for.
- **No Workstation list shows it.** Those lists ask for workers' sessions. The engine's own list of
  sessions does include it, so a developer tool can.
- **The package needs Workforce from the start.** Only Workforce knows how a message reaches a session, and
  the epic gives this kit that need anyway. So `workItems()` puts its flow in Workforce's `flows` slot, which
  builds it once Workforce is ready. The old kit had the app pass that in, and list the kits in one order.
  There's no cycle: Workforce needs the old package, not this one.

**Looking**

- **A type's `look` gets the key and the item's session.** The session is null when someone other than the
  person it's for is looking. A type that listens uses it to start or stop listening, from what the source
  just said. Such a type gives `look` as a function that builds the block from Workforce's installation.
  This package never subscribes to anything itself.
- **Facts and outcome have one way in.** One function saves a look. Three things lead to it: an event, `look`,
  and opening an item. It checks the facts against the type's schema and the outcome against its list.
- **An old answer never lands on a newer one.** A look notes `saves` before it reads. The save goes through
  only if that number hasn't moved, checked inside the write, and then adds one. If it moved, the look reads
  again, up to three times, then answers with what's saved. Comparing clocks was dropped: a clock set back
  would refuse every look, even a merge.
- **`accept` sets and clears the outcome.** "Not yet" after an outcome opens the item again. A type whose
  outcome is final, such as merged, keeps answering it.
- **A failed look keeps everything it can't replace**: facts, their time and the outcome. It's never read
  as "closed", so a type answers `failed` when the source says "not found".
- **Whose failure is kept.** The item keeps a reason only when the person it's for was looking. Anyone
  else is told theirs in the answer to `look`, and nothing is saved. It's dropped if a newer look has saved
  since, and a look that works clears it.
- **No raw error is saved.** A type gives a plain sentence for what it expects, such as a missing token or
  a rate limit. Anything thrown is logged and shown as "Couldn't read it just now."
- **Each press of *Refresh* runs in a one-off session**, as every single send from a screen does today.
  `lookAtWorkItem` in the package's `/browser` entry does that, waits for the answer, and doesn't count a
  look already running as a failure. `refreshPullRequests` is built the same way.

**Types**

- **A type is refused at startup** when its name isn't lower-case words joined by dashes, it has no
  outcomes, or it names `cancelled` as one. Two kits filling one name are refused by the slot.
- **A type that's gone, or whose facts changed shape**, leaves its items readable, with no facts. The next
  look fills them, or says that this app can't read that kind of work.
- **No empty places for phase 2.** Every later field can be added with a default, so none needs a rewrite of
  saved items.

**The package**

- **It's published**, because the GitHub and Workstation packages will need it. It isn't on the never-publish
  list, and gets a changeset.
- **`docs/mechanisms/mechanisms.yaml` gains `work-item`**, listed beside `workstream` and `task-board` as a
  different job. The two `tsconfig` files gain the package.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Turn `packages/workstreams` into this one now | Workforce still depends on it until FIX-3482 is built, and the two should build side by side |
| Let the browser read the record directly | Then its stored shape is a promise. The view can change what it answers |
| Run every look in the item's own session, one at a time | A second person can't reach that session, so *Refresh* would work for one person only |

## Analysis

A fresh-eyes review, once over all four phase 1 specs together: 2026-12-30, against main `359ee79d0a`.
It read the code and ran nothing. **Sound after two changes, both made here.**

| Objective | Verdict |
|---|---|
| Reuse | Compare-and-save, racing creates, keyed sessions and live views all exist, and hold on the three stores. The kit now uses Workforce's `flows` slot, where the draft had the app pass a function in |
| Prior art | Not searched on the web. The comparison is with what this repository already has: `openWorkstream`, `workstream-progress` and `refreshPullRequests` |
| Other shapes | Opening an item now sends its session a turn. The draft ran the first look in the caller, which doesn't own that session |
| New factors | The view must stay org-wide and never read a session, or its live updates stop |
| Necessity | Each part has a user in phase 1. The one status with one value is what phase 2 adds to |
| Ergonomics | One line in an app, and two arguments to open an item |
| Concerns | D1. And two packages for one idea if phase 2 slips |

## How it got here

- **Draft** from the epic's phase 1. Reading the code changed three things. The person an item is for comes
  from the running user, not from the call. A look answers with facts or a reason, so a missing token isn't
  an error. The old-answer rule counts saves, so it needs no clock and no extra write.
- **After the review:** opening an item sends its session a turn, and the kit needs Workforce, so an app
  passes it nothing.

**Open: none.**
