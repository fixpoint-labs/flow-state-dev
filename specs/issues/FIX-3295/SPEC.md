# FIX-3295 · A switch for whether a teammate can start coding tasks

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **wants Researcher to make code changes itself** | Can't, from the app. Only by editing worker files | Turns on **Can start coding tasks** in *Edit teammate*. From Researcher's next turn, a code change it is asked for starts a coding task, and its conversation shows **Code with** ([D1](DECISIONS.md#d1)) |
| **hires a teammate that should code** | The hire can't start coding tasks | Turns the switch on in *Hire a teammate*. Left alone, it is off ([D2](DECISIONS.md#d2)) |
| **wants Chief of Staff to stop starting coding tasks** | Can't | Turns the switch off. Chief of Staff files no coding task and **Code with** goes from its conversation |
| **changes nothing** | Chief of Staff codes, others don't | The same. Nobody's behaviour changes until the switch is flipped |

## The goal, and how we'll know it's met

**From the app, the user decides per teammate whether it starts coding tasks; the switch, the
teammate's next turn and *Code with* always agree.**

| Is it the right goal? | |
|---|---|
| **The real need** | "make it easy to configure a worker to delegate or not delegate to a coder when asked to do a coding task" (Jake, on [FIX-3295](https://linear.app/fixpoint-labs/issue/FIX-3295)) |
| **Smaller, and rejected** | A switch that only hides *Code with*. The teammate would still start, or still not start, coding tasks |
| **Bigger, and not this issue's** | Editing a teammate's whole delegate list, or which teammates it hands work to. Out of scope per the issue |
| **Not done if** | The switch shows on and the teammate's turn has no task tools, or the other way round · *Code with* reads a different source than the switch · a hired teammate's switch reads off after it was turned on · turning it off for Chief of Staff leaves *Code with* in its conversation |

| How we verify | |
|---|---|
| **Screen tests** | `packages/teammates/test/`: the switch's default for Chief of Staff (on), Researcher and a hired teammate (off); on and off write to the conversation's delegates and *Code with* follows; Hire with the switch on gives the new teammate's conversation the coder |
| **Real host** | `packages/teammates/test/contract/`: on the lab's real host, `addDelegate(Researcher's conversation, coder)` makes Researcher's delegates view list the coder as taking a task, and `removeDelegate` on Chief of Staff's takes it off; a restart keeps both. **Control:** without the add, Researcher's view has no delegate that takes a task |
| **Screenshots** | `pnpm --filter @flow-state-dev/teammates screenshots`, before and after: the switch in *Edit teammate* and *Hire a teammate*, and the composer with *Code with* shown and hidden |

## What changes

```diff
  Edit teammate — Researcher
    Name            [Researcher        ]
    Model           [gpt-6-luna      ▾]
+   [ ] Can start coding tasks
+       Starts coding tasks on the coder picked in Code with.
    Face / Color    …
```

- *Edit teammate* gets the switch. Its value is whether the teammate's conversation lists the
  coder among its delegates. Flipping it and saving calls workforce's `addDelegate` or
  `removeDelegate` on that conversation ([D1](DECISIONS.md#d1)).
- *Hire a teammate* gets the same switch, off by default. On, the hire carries
  `settings.delegates: [coder]`, the worker's default list, which its conversation copies on
  first read ([D2](DECISIONS.md#d2)).
- The page reads the open conversation's live delegate list (workforce's delegates view; the
  open *Edit teammate* reads its teammate's). *Code with* shows while that list holds the coder,
  the roster worker on `CODER_FLOW`, exactly as the switch reads it. "Takes a task" is not
  enough: other workers may take tasks too. This replaces FIX-3294's read of the built-in team's
  declared delegates. The empty conversation's "starts coding tasks on …" line reads the same
  list ([D3](DECISIONS.md#d3)).

**Docs:** the Teammates page on teammates and settings gains one line on the switch. Written at
release.

## What stays as it is

- Who a teammate *messages*. Messaging any teammate is not delegation (FIX-1989).
- *Code with* picks and how a pick reaches a task.
- The built-in team's files: Chief of Staff keeps `delegates: all`.
- The sidebar's Team / Contributors split keeps reading the declared delegates.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| A conversation's delegate list, server-written session state, copied from the worker's `delegates:` on first read (`packages/workforce/src/delegates/delegate-list.ts`) | **Is the switch.** A teammate files tasks only for delegates on that list that take one (`board.ts`: `available.size > 0`), so "coder on the list" is exactly "can start coding tasks" |
| `workforce.addDelegate` / `removeDelegate` and `delegatesViewRef` (FIX-2776) | **Used as built.** Teammates has never called them. Shift Manager's `DelegatesPanel.tsx` already pairs the view with the two calls: the pattern to follow |
| Hire's `settings`, where `delegates` is a normal setting (`hire-blocks.ts`) | **Used** for the new teammate's default |
| FIX-3294's gate: `delegatesOf(worker, workers, context).some(takesTasks)` on the lab context's declared delegates | **Replaced** by the live list, so the gate and the switch can't disagree |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The switch, in both forms | `TeammateForms.tsx` `Field` | Composed: one more field in each form |
| A per-conversation read of the delegate list | The lab context's `delegates` map | The map is the built-in team's files only, and never changes after start: wrong for hires and for a flipped switch |

No new setting, action or view.
