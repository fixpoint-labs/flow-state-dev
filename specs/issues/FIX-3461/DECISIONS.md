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
  D3 -.->|"rejected"| X3["words and files, the rest on GitHub<br/>GitHub never has the screenshots"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · While a pull request is open, the empty-box button is *View PR #N*, not *Accept*

| | |
|---|---|
| **Instead of** | *Accept* on every finished task, as the epic's ER-2 says |
| **Because** | By default a finished task opens its pull request and waits for GitHub. Nothing on our side is waiting for a yes, so *Accept* would only leave a note, and the task would still say *PR open*. Holding the task for a yes as well would stop GitHub comments reaching the coder |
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
| **Instead of** | Words and changed files, with the rest on GitHub, as today |
| **Because** | A run's checks and screenshots are drawn only while it waits for a review, and the default path never does. The screenshots are deleted and exist nowhere else |
| **Locks in** | A run's evidence lasts as long as its task is open. When the task ends, its words, checks and file names stay; screenshots and diffs go, as today |

![What a finished task shows when its work is a pull request: the same result, chosen, beside words and files with the rest on GitHub. Decides it: what you can judge here. Price: screenshots kept until the task ends](figures/d3-same-result.svg)

It comes down to what you can judge here: GitHub never has the screenshots.

**What would change my mind:** runs putting their screenshots on the pull request themselves.

## Decided, not asked

- **A failed run's typed words go with *Try again*.** ER-2 has no case for words on a dead run. The
  board already keeps words for a task's next run.
- **Every button goes through one function**, given the task and the typed words. It's tested without
  the screen, and no other component on the sheet offers a way to finish.
- **A verdict still needs the newest result on screen.** Today's refusal when a newer round has
  arrived stays.
- **The two pull request shortcuts stay as text that fills the box**, like the suggestions on a
  failed check. *It's merged* and *Address review comments* aren't extra buttons.
- **The badge claims no status.** It opens GitHub until FIX-3435's record is there. That record's
  panel is built into the place line, not into the plugin slot.
- **The slot is `taskSections`**, between the result and the steps, each in its own error fence.
  A section gets the task's id and session, and the same links as other fills. With several plugins,
  lowest `order` goes first. It gets no way to press the button.
- **Trying again on another coder stays**, as a quiet link on a failed task.
- **Research and other teammate work has no button.** It ends when it's written, so there's nothing
  to accept. *Ask ‹teammate› to follow up* is there.
- **The wait for your yes** on a teammate's wider place is built by #6993's follow-up. This screen
  draws the wait and its answer.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A new screen beside the sheet | Two places to read a task. The epic says rework the one there is |
| Stop every pull request task for a review too | Brings back the wait Jake removed by choosing the place at filing, and blocks GitHub's comments |
| *Accept* merges the pull request | ER-2 says it never merges |
| Let a plugin add a button | ER-5: a plugin never replaces the button |

## How it got here

- **Draft** — one screen and one button from ER-2. Reading #6993 showed its default path never stops
  for a review, which gave D1 and D3.

**Open: none.**
