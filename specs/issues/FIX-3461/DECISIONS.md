# FIX-3461 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, and what each choice locks in.

## The tree

```mermaid
flowchart TD
  I["FIX-3461"] --> D1["D1 · an open pull request gets View PR"]
  D1 -.->|"rejected"| X1["Accept, noted in Workstation<br/>pressing it changes nothing"]
  I --> D2["D2 · Accept never merges a local branch"]
  D2 -.->|"rejected"| X2["keep Merge locally<br/>one press writes to the branch you have open"]
  I --> D3["D3 · the same result for every place"]
  D3 -.->|"rejected"| X3["changed files, the rest on GitHub<br/>GitHub never has the screenshots"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · While a pull request is open, the empty-box button is *View PR #N*, not *Accept*

| | |
|---|---|
| **Instead of** | *Accept* on every finished task, as the epic's ER-2 says |
| **Because** | Once its pull request is open, a task waits for GitHub and for nothing here. *Accept* would only leave a note, and the task would still say *PR open*. A task that does wait for you, because the place refused it, gets its own button instead. Holding the task for a yes as well would stop GitHub comments reaching the coder |
| **Locks in** | For a pull request, accepting is merging it. The release's ten asks are counted that way. ER-2's line in the epic changes to match, in the epic's own PR |

![What the button says on an open pull request: View PR, chosen, beside an Accept noted only in Workstation. Decides it: what pressing it changes. Price: you finish on GitHub](figures/d1-accept.svg)

It comes down to what pressing it changes: *Accept* would change nothing you can see.

**What would change my mind:** Workstation being able to merge a pull request. Then the button
could do what the word promises.

<a name="d2"></a>
## D2 · *Accept* ends a local-branch task and never merges it

| | |
|---|---|
| **Instead of** | Keeping today's *Merge locally* beside *Accept* |
| **Because** | ER-2 left this to us. Merging writes to the branch you have open, and can conflict or refuse over unsaved work. Someone who wants the work there picks *current branch* when filing |
| **Locks in** | *Accept* touches no branch. *Merge locally* leaves this screen; other apps keep it |

![Whether a local branch can be merged from the task screen: no, chosen, beside keeping Merge locally. Decides it: what one press can touch. Price: you merge it yourself](figures/d2-local-branch.svg)

It comes down to what one press can touch: merging reaches the branch you're working on.

**What would change my mind:** people filing to a local branch and merging it by hand straight after.

<a name="d3"></a>
## D3 · A task shows the same result whether its work is a pull request or a branch

| | |
|---|---|
| **Instead of** | Changed files, with the rest on GitHub, as today |
| **Because** | The words, checks and screenshots are drawn only for a waiting review or an ended task. The default path is neither for as long as its pull request is open. The screenshots are deleted and exist nowhere else |
| **Locks in** | The latest run's evidence is kept with its task, not with a review. Screenshots go when the task ends, however it ends: merged, closed, accepted or stopped. Words and checks stay. Files stay readable while the run's checkout is there, as today |

![What a finished task shows when its work is a pull request: the same result, chosen, beside changed files with the rest on GitHub. Decides it: what you can judge here. Price: screenshots kept until the task ends](figures/d3-same-result.svg)

It comes down to what you can judge here: GitHub never has the screenshots.

**What would change my mind:** runs putting their screenshots on the pull request themselves. If the
work grows, words, checks and files ship first and screenshots follow; the goal isn't met until they do.

## Decided, not asked

- **A dead run's typed words go with *Try again*.** ER-2 has no case for them. The board takes words
  for a task stopped partway before the retry, and for a failed or cancelled one only after it. If the
  second step fails, the words stay in the box and the screen says so.
- ***Try again* does what can work.** After a failed push it pushes again. When the pull request's
  branch moved, pushing the same work can't succeed, so it asks the coder to bring in the new commits.
- ***Accept* on a branch and *Keep it on its branch* always end the task.** A plain accept can leave it
  waiting on a pull request it was filed to, so both close it.
- **A review whose pull request takes no push still gets an answer here.** The pull request may already
  hold the commits, or be open from another branch. *Accept* answers the review and pushes nothing. The
  task then waits for the merge, and D1 applies.
- **A pull request closed without merging** cancels the task, as today. The screen says so and offers
  *Try again*.
- **A question this screen can't answer** says where to answer it, as today, and has no button.
- **Every button goes through one function**, given the task and the typed words. It's tested without
  the screen, and no other component on the sheet offers a way to finish.
- **A verdict still needs the newest result on screen.** Today's refusal when a newer round has
  arrived stays.
- **The two pull request shortcuts stay as text that fills the box**, like the suggestions on a
  failed check. *It's merged* and *Address review comments* aren't extra buttons.
- **Evidence belongs to one task.** A follow-up shares its first task's run record, so each task keeps
  its own copy, and ending one never deletes another's.
- **A newer run's screenshots replace the older run's.** So after *Ask for changes*, one run's set is
  kept, never two.
- **The board's regular read stays small.** Words and checks can come with the opened task; screenshots
  are read when they're drawn. How is the implementer's.
- **The badge claims no status.** It opens GitHub until FIX-3435's record is there. That record's
  panel is built into the place line, not into the plugin slot.
- **The slot is `resultSections`**, between the result and the steps, each in its own error fence.
  A section gets the task's id and session, and the same links as other fills. With several plugins,
  lowest `order` goes first. It gets no way to press the button.
- **Trying again on another coder stays**, as a quiet link on a failed task.
- **Research and other teammate work has no button.** It ends when it's written, so there's nothing
  to accept. *Ask ‹teammate› to follow up* is there.
- **The wait for your yes** on a teammate's wider place is built in FIX-3462. This screen
  draws the wait and its answer.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A new screen beside the sheet | Two places to read a task. The epic says rework the one there is |
| Stop every pull request task for a review too | Brings back the wait Jake removed by choosing the place at filing, and blocks GitHub's comments |
| *Accept* merges the pull request | ER-2 says it never merges |
| Let a plugin add a button | ER-5: a plugin never replaces the button |

## Analysis

2026-12-30 · watermark 2026-12-30 (epic drafted) · **Right approach, with changes, all folded.**

1. **Reuse** — every *Adds* row extends an existing piece. The ask turned out to be on the board
   already, so that row went; keeping the evidence and deleting it were missing, and are now listed.
2. **Prior art** — GitHub's [Copilot sessions](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/track-copilot-sessions)
   use one box for follow-ups and a stop, with no accept step. Supports D1.
3. **Other shapes** — none better than the ones dropped above.
4. **New factors** — FIX-3462 builds the wait for your yes. Named above.
5. **Necessity** — earns its place at this size.
6. **Ergonomics** — one slot, the same shape as its siblings.
7. **Concerns** — four, folded: D3 needed its data path and its clean-up; tasks that refuse a place do
   wait for you; words on a failed task need the retry first.

## How it got here

- **Draft** — one screen and one button from ER-2. Reading #6993 showed its default path never stops
  for a review, which gave D1 and D3.
- **Analysis and validation** — the button now goes by what the task waits on before its pull request.
  D3 gained where its evidence is kept, and the debt went from down to flat.
- **Review** — evidence is kept per task, not on the shared run record. A review whose pull request
  takes no push got its own row. The slot is `resultSections`; the first name was already a storage key.

## Notes from review

- "Which symbols move out of `TaskReview.tsx` is a build plan against real imports." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/7032#discussion_r5094408836)). Kept: the epic asked for the move.

**Open: none.**
