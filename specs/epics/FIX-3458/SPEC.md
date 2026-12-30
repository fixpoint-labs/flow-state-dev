# FIX-3458 · Workstation's first release: ask for something to be built, and it comes back done in the right place

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After this epic |
|---|---|---|
| **asks for a code change** | Only an open pull request can be named. Everything else ends on a branch of its own and waits for a press, so work nobody comes back to never arrives. A run that dies can leave the task with nothing to press | Says where the work goes when they file it: an open pull request, a new one, or a local branch. The work arrives there. *Stop* and *Try again* are there whenever they're needed |
| **reads what came back** | The finished task asks how to deliver the work, beside *Done*, *Request changes* and *Close task now*. It shows no checks or reviews | Sees the ask, the result, and the pull request with its checks and reviews. One button says *Accept*, or *View PR* while a pull request is open, and becomes *Ask for changes* when they type |
| **works with several teammates** | Every worker gets one long conversation. The app guesses who is an *expert* and lists them apart | *Direct Reports* are the people they talk to all the time. *Sessions* holds the rest, and they can start, name, find and close each one |
| **keeps what a teammate makes** | A good brief scrolls away up the conversation | Keeps it as an artifact, with every version |
| **tries it for the first time** | Needs a model key for the first answer, and a signed-in coding agent for the first change. The app isn't on npm | Runs a demo with no keys, then installs the app and follows one path in the docs |

**Why now.** The app has far more in it than it had a month ago, and a week of daily use found the
middle of it isn't dependable. Asking for work to be built is the reason to have the app at all.
Sixteen plugins were started before that worked every time. This epic stops adding breadth, makes
the core hold, and releases it.

## The goal, and how we'll know it's met

**Ask a teammate for something to be built, written or looked into, and it comes back done, in the
place you chose, without a terminal and without a rescue.**

| Is it the right goal? | |
|---|---|
| **The real need** | The owner's bar: asking for something to be built has to work, and the work has to be good. It serves Goal 1, validate through real usage |
| **Smaller, and rejected** | "Coding tasks land where they were sent." [#6993](https://github.com/fixpoint-labs/flow-state-dev/pull/6993) alone meets that. You still couldn't read the result easily, find the conversation again, or hand the app to someone else |
| **Bigger, and not this epic's** | Work that reviews and finishes itself ([FIX-3435](https://linear.app/fixpoint-labs/issue/FIX-3435), phases 2 and 3). A team of people on one server. A plugin catalogue |
| **Not done if** | Work lands somewhere other than the place chosen · a task can only be finished from a terminal · a task is stuck with nothing to press · work whose place refused it lands somewhere else, or says nothing · a merged pull request still reads open · a finished task asks where its work should go · a teammate's earlier session can't be found · a choice about the sidebar is lost when the app restarts · a comment on a pull request can make a worker hire, file, message or publish something its owner didn't ask for, in that turn or in work it starts · a teammate works in your current branch, or makes work public past the repository's default, without your yes · someone new gets stuck in the public docs · a finding from the closure is open |

```mermaid
flowchart LR
  A["the packed app · one real repository"] --> T["ten real asks in a row"]
  N["someone new · Node and a model key"] --> D["the public docs, and nothing else"]
  T --> P["PASS · ten accepted, each in its chosen place"]
  D --> Q["PASS · a teammate answers them"]
  C["control · the app before #6993"] -.->|"a new pull request, nobody pressing"| X["must FAIL · the work never arrives"]
```

The ten asks prove the app does the job. The new person proves someone else can get to it.

| How we verify | |
|---|---|
| **Goal check** | The closure issue, in two parts. A scripted check in `goals/workstation-lab/` files one task for each place and reads where the work landed. It also files the wider places as a teammate, and expects each to wait for a yes. Then the owner runs the ten asks on the packed app |
| **Signal** | Four new changes, split between Claude and Codex · two fixes to pull requests that are already open · two pieces of research or writing, one kept as an artifact · one task stopped partway and tried again · one result sent back with changes. One of the two fixes meets a branch that moved in the meantime. Each ask ends accepted, in the place chosen when it was filed. A pull request is accepted by merging it, and research or writing once its task has ended and you can open what it wrote |
| **Input** | Asks from the real backlog. The list is written down before the first one is filed. For the new person: a machine with Node and nothing of ours, a model key, and the public docs |
| **Anti-game** | An ask can't be swapped once the list is written. One rescue, or one trip to a terminal, starts the count again at zero. Where work landed is read from GitHub and from the repository, never from the teammate's own summary |
| **Control that must fail** | The scripted check on `a31c74e71f`, before #6993: a task for a new pull request, with nobody pressing anything, opens none. A task can't name a local branch at all |

## What's in the box

![In the box: coding tasks that land, one task screen, a sidebar that sorts itself, sessions with a teammate, a Plugins page, two plugins, a fence for outside text, and what a stranger needs. Consumed: phase 1 of Work Items. Not built: the rest of Work Items, many people on one server, teams inside teams, the other plugins](figures/end-state.svg)

The box is the shortest path from an ask to an accepted result, plus the way in for someone new.

**Docs:** the story readers get is "ask, choose where it goes, accept it or ask for changes". The
release issue publishes it once the task screen and the sidebar are in.

## The set · as of 2026-12-30

A snapshot; Linear holds the live state. *New* means no issue is filed yet.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| [FIX-3110](https://linear.app/fixpoint-labs/issue/FIX-3110), with FIX-3109, FIX-3340, FIX-3428 and FIX-2297 | **Coding tasks land.** Each task says where it works and where its work goes, and can always be stopped or tried again | The goal's first half | In review · [#6993](https://github.com/fixpoint-labs/flow-state-dev/pull/6993) |
| [FIX-3461](../../issues/FIX-3461/SPEC.md) · task screen | **One task screen:** the ask, the result with its steps folded away, one button. It leaves a place for phase 1's pull request panel. A task on a local branch has no pull request, so that place shows the branch's name and no badge. The screen opens in a sheet ([FIX-3275](https://linear.app/fixpoint-labs/issue/FIX-3275)'s part for tasks) | You can't accept what you can't read | Spec merged 2026-12-30 |
| FIX-XXX · **new** · sidebar | **Direct Reports and Sessions**, sorted by each worker's own setting. The list is open only while its rail item is selected. You can drag the rail into your own order. *Hire* and *Edit* let you choose which list a teammate is in. *Experts* goes | The guess is why the sidebar feels messy | Not filed |
| [FIX-3286](https://linear.app/fixpoint-labs/issue/FIX-3286) | The desktop app keeps your pins, order and theme after a restart | An order that resets each morning isn't yours | Backlog |
| [FIX-3168](https://linear.app/fixpoint-labs/issue/FIX-3168) | **Several sessions with one teammate:** start, name, find and close them | Artifacts' own teammate, and every worker outside Direct Reports, needs it | Todo |
| [FIX-3265](https://linear.app/fixpoint-labs/issue/FIX-3265) | **A Plugins page:** each plugin's version, where it's installed and its settings, with several changes for one restart | Two plugins ship, and today they're managed at the foot of Settings | Backlog · blocked by [FIX-3297](https://linear.app/fixpoint-labs/issue/FIX-3297) in Linear |
| [FIX-3411](https://linear.app/fixpoint-labs/issue/FIX-3411) | **Artifacts** | One of the ten asks ends in one | In review · [#6876](https://github.com/fixpoint-labs/flow-state-dev/pull/6876) |
| [FIX-3410](https://linear.app/fixpoint-labs/issue/FIX-3410) | **Security Review** | The owner chose it as the second plugin to ship. None of the ten asks needs it, so it doesn't hold the release | In review · [#6882](https://github.com/fixpoint-labs/flow-state-dev/pull/6882) |
| [FIX-2686](https://linear.app/fixpoint-labs/issue/FIX-2686) | **A fence for outside text:** a turn woken by a comment gets a limited set of tools | Anyone the app listens to can steer a worker today by writing a comment, with every tool it has | Todo |
| [FIX-3259](https://linear.app/fixpoint-labs/issue/FIX-3259) | **A demo with no keys** | The first five minutes, for someone who hasn't decided yet | In spec review · [#6556](https://github.com/fixpoint-labs/flow-state-dev/pull/6556) |
| FIX-XXX · **new** · release | **What a stranger needs:** one way to start, the public docs, a clean install on macOS and Linux, npm packages with the right versions, and the two plugins inside the installed app (part of [FIX-3399](https://linear.app/fixpoint-labs/issue/FIX-3399)) | The goal's second half | Not filed |
| FIX-XXX · closure · **required** | The ten asks, the new person, each issue's own goal check, and the seams | The only issue that proves the whole | Not filed · blocked by all of them except Security Review, and by phase 1 of FIX-3435 |

11 issues with work and 1 closure. Four of the twelve aren't filed. Security Review is planned for
the release but doesn't hold it: if everything else is ready first, it ships right after
([D1](DECISIONS.md#d1)).

## How the issues flow into each other

```mermaid
flowchart LR
  L["FIX-3110 · coding tasks land"] -->|"the place, chosen when filed"| S["FIX-3461 · task screen"]
  S -->|"the screen its panel sits on"| W["FIX-3435 phase 1 · consumed"]
  W -.->|"the npm packages it frees"| T
  B["FIX-XXX · sidebar"] -->|"where many-session workers show"| M["FIX-3168 · sessions"]
  R["FIX-3286 · choices kept"] -->|"an order that lasts"| B
  M -->|"a session list for its teammate"| A["FIX-3411 · Artifacts"]
  B -->|"a rail item for the page"| P["FIX-3265 · Plugins page"]
  S -->|"the screen the docs show"| T["FIX-XXX · release, with FIX-3259"]
  P -->|"the page the docs show"| T
  A --> T
  T --> Z["FIX-XXX · closure · required"]
```

An edge is what one issue hands the next. A dashed edge is consumed, not owned. The landing work and
the sidebar run side by side. The task screen doesn't wait for phase 1; the release does.
The fence (FIX-2686) waits on nothing here and goes straight to the closure. So does Security Review
(FIX-3410), if it's in by then.

## What stays as it is

- **One person, on their own computer.** Server mode stays, and the docs call it early.
- **Coding tasks still answer reviews** on their own pull requests. Nothing reviews one automatically.
- **Other plugins** stay in the repository. The app doesn't offer them or switch them on.
- **The Pull Request Manager plugin** ([#7010](https://github.com/fixpoint-labs/flow-state-dev/pull/7010),
  FIX-3454) is one of those. It works out each pull request's status its own way and joins several
  models' findings, which phases 1 and 2 of FIX-3435 also cover. Whether it waits or folds into
  FIX-3435 is the owner's call, and nothing here builds on it.
- **The Workstream Kit** stays off. Work Items replaces it.
- **The words Project and Space.** No screen in this set introduces either. The name for a
  repository's home is still the owner's to choose, and nothing here needs it.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| [FIX-3025](https://linear.app/fixpoint-labs/issue/FIX-3025), the Teammates alpha: clone the repository, run it, take a task to a merged pull request | **Follows it.** That epic proves a clone works for a developer. This one proves an installed app works for a user. **Proposed:** its open issues that aren't named here wait until after the release |
| [FIX-3151](https://linear.app/fixpoint-labs/issue/FIX-3151) and its check, `goals/workstation-install/installs-and-runs-on-a-clean-machine` | **Reuses** the check, which covers Linux from packed files. It needs a fresh pass after the rename. The release issue adds macOS and a run from npm itself |
| `userSession` on a worker, with three values, on `main` | **Builds on.** Today the app only acts on `none`. The sidebar uses all three ([D4](DECISIONS.md#d4)) |
| The rail, its pins and the right panel ([FIX-3272](https://linear.app/fixpoint-labs/issue/FIX-3272)), and editing a teammate from the sidebar ([#6983](https://github.com/fixpoint-labs/flow-state-dev/pull/6983)) | **Extends** |
| `TaskReview.tsx`, 733 lines: *Done*, *Request changes*, *Close task now* and two ways to deliver | **Reworked** by the task screen, in the sheet it already opens in. No second screen beside it. The question of where the work goes leaves it once #6993 is in |
| `PluginSettingsPage`, built and never shown in this app | **Uses** it on the Plugins page, which stays thin: what's installed, its settings and one restart. No catalogue and no store. Its check runs on a plugin the release ships, not on an example |
| Images as a resource's content ([#6996](https://github.com/fixpoint-labs/flow-state-dev/pull/6996), FIX-367) | **Uses** it. Hosted storage ([FIX-3446](https://linear.app/fixpoint-labs/issue/FIX-3446)) waits |
| The start secret on settings and keys ([#6802](https://github.com/fixpoint-labs/flow-state-dev/pull/6802)) and the signed-in page's user ([#6842](https://github.com/fixpoint-labs/flow-state-dev/pull/6842)) | **Done.** Two of the release's security fixes are on `main` |

| Adds | Existing piece considered | Verdict, and how composed |
|---|---|---|
| One slot on the task screen, for plugins | The panel slots and the sidebar sections a plugin already fills | **Extends** the same way of filling a slot. Neither shipped plugin fills it. It's in because the owner asked for the area to be open to plugins |
| A session list | `workerSessionsViewRef()`, a live view of your conversations with a worker, which the app already reads; the conversation popups | **Extends** that view. No new record and no second list |
| A limit on tools for outside turns | A session with some of its tools turned off ([FIX-3370](https://linear.app/fixpoint-labs/issue/FIX-3370)), which already stops the call and not only the listing | **Extends** it from a whole session to one turn, inside Workforce, so every app gets it. No second kind of limit. It doesn't reach a coding agent's own tools ([ER-6](DECISIONS.md#who-owns-what)) |
| The two plugins inside the installed app | `flow-state add`, which installs a packed plugin | **Reuses** it. Today a plugin has to be brought in by hand from the repository |

| The debt | |
|---|---|
| **Removes** | The *Experts* section and its guess. The delivery question on a finished task. The rule that sorts a worker by what it can do |
| **Adds** | A session list, a plugin slot, a page, two plugins, and a tool limit |
| **Leaves** | A trusted reviewer's comment can still steer a coding agent that has files and a shell. The other plugins' code. Server mode's gaps, such as [FIX-3247](https://linear.app/fixpoint-labs/issue/FIX-3247) |

**Net: up in code, down in what a person has to choose.** The two plugins are most of the added code.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** ten real asks in a row, and one
new person who gets in from the docs. If wrong: we hold a useful app back for a bar nobody asked
for, or release one that loses people's work.

**[The set's debt](#whats-already-here-and-the-debt), net up:** two plugins in, one guess and one
question out. If wrong: the release is late because of a plugin.

1. **[D1](DECISIONS.md#d1) · The release is ready when ten asks in a row work, not when the features
   are merged.** If wrong: the date moves again and again.
2. **[D2](DECISIONS.md#d2) · The release waits for the first phase of Work Items, and for none of the
   rest.** If wrong: another epic decides when we ship.
3. **[D3](DECISIONS.md#d3) · A coding task learns where its work goes when you file it.** If wrong:
   pull requests open that you'd have stopped.
4. **[D4](DECISIONS.md#d4) · A worker's own setting decides where it shows, and there's no role
   field.** If wrong: every worker's file changes a second time.

**Open: none that blocks the set.** Merging this approves what's marked **Proposed** in the
decisions: no role field, how the ten asks split, what *Accept* does, when a teammate needs your
yes for where work goes, where the limit on outside text stops, Security Review not holding the release, and what happens to the alpha
epic's open issues. The owner has settled the rest.

Epic · 12 issues · Teammates and plugins · Goal 1, validate through real usage
