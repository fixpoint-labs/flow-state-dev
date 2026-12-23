# FIX-3295 · Choose which coders a teammate can hand work to

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **wants Researcher to get code changed itself** | Can't, from the app. Only by editing worker files | Ticks **Coder** under **Can hand coding to** in *Edit teammate*. From Researcher's next turn, a code change it is asked for starts a coding task ([D1](DECISIONS.md#d1)) |
| **hires a teammate that should code** | The hire can't start coding tasks | Ticks a coder in *Hire a teammate*. Left alone, none is ticked |
| **wants Chief of Staff to stop using a coder** | Can't | Unticks it. The server refuses that coder in every conversation of Chief of Staff's, open ones too ([D3](DECISIONS.md#d3)) |
| **hires someone after unticking a coder** | n/a | Chief of Staff can give the new hire tasks, as before |
| **builds an app on Teammates without coding** | Nothing to leave out | Leaves the `coder` plugin out, and the forms have no coding section |

Nobody's behaviour changes until a tick does: Chief of Staff codes, the others don't. Today there is
one coder to tick. [FIX-3351](../FIX-3351/SPEC.md), built after this, makes it one per coding agent, and
the same list then shows each.

## The goal, and how we'll know it's met

**Which coders a teammate can hand work to is set on that teammate, in the app, and the ticks, its
next turn and what the server allows always agree.**

| Is it the right goal? | |
|---|---|
| **The real need** | "make it easy to configure a worker to delegate or not delegate to a coder when asked to do a coding task" (Jake, on [FIX-3295](https://linear.app/fixpoint-labs/issue/FIX-3295)); and, with a coder per agent, "if we don't want the worker to have access to a harness, we can remove it" (Jake, 2026-12-22) |
| **Smaller, and rejected** | One on/off switch for all coding. FIX-3351 would replace it with a list as soon as it shipped |
| **Bigger, and not this issue's** | One coder per agent, *Preferred coder*, removing *Code with*, and the header's list of coders: FIX-3351 |
| **Not done if** | A tick is on and the teammate's next turn can't file, or the other way round · a conversation whose model already read its delegates ignores a new tick · an open conversation with its own list still reaches a coder that was unticked · unticking one coder stops later hires getting tasks · the teammate still names an unticked coder as one it can use |

| How we verify | |
|---|---|
| **Workforce tests** | `packages/workforce/test/`: after a `listDelegates` read, a change to the worker's `delegates` reaches that conversation's next turn. With `delegates: all` and a coder in `delegatesExcept`, a filing to it is refused by name, a worker hired afterwards takes a task, and a conversation holding its own list is refused too. Removing the exception restores it. **Controls:** on today's `main` the first fails, the read having pinned the list; with the exception applied only while expanding `all`, the own-list case fails |
| **Real host** | `packages/teammates/test/contract/`: ticking the coder for Researcher lets its conversation file to it; unticking it for Chief of Staff refuses the filing, and what the teammate is told no longer names it. A restart keeps both. **Control:** without the edit, Researcher's filing is refused |
| **Screen tests** | `packages/teammates/test/`: each coder's default tick for Chief of Staff (on), Researcher and a hire (off); Save writes only what changed. **Without the plugin**: no coding section |
| **Screenshots** | `pnpm --filter @flow-state-dev/teammates screenshots`, before and after: *Edit teammate* and *Hire a teammate* |

No goal check: a model's choice doesn't decide any of this. FIX-3351's goal check covers a teammate using it.

## What changes

```diff
  Edit teammate — Researcher
    Name            [Researcher        ]
    Model           [gpt-6-luna      ▾]
+   Can hand coding to                         ← the coder plugin's fill
+     [ ] Coder                                  one tick per coder on the roster
    Face / Color    …
```

- **One UI slot on the `teammates` kit**, `workerSettings`, drawn in *Hire a teammate* and *Edit
  teammate*, keyed and ordered as `sections` and `panelTabs` are ([D1](DECISIONS.md#d1)). Its fills get
  the teammate and a way to stage a value; the form's one Save writes it ([D2](DECISIONS.md#d2)).
- **A thin `coder` plugin** in `packages/teammates`, installed by default and removable
  (`options.coder ?? coder()`, as `teammatesSidebar()` is). It fills that slot with a tick for every
  worker on the coder flow, a coder the person hired included.
- **`delegatesExcept`, a worker setting beside `delegates`**: workers this one can't hand tasks to,
  whatever its list says. Unticking adds to it. Ticking removes from it, and adds the coder to
  `delegates` when that is a written list ([D3](DECISIONS.md#d3)).
- **One read of a teammate's effective delegates**, used wherever the list is worked out today
  ([D3](DECISIONS.md#d3)).
- **A `listDelegates` read no longer pins the conversation's list.** Only a change, or a coordinator's
  routing, writes it.

**Docs:** the Teammates page gains a line on *Can hand coding to*, the plugin page one on the slot, and
the workforce and `WORKER.md` references `delegatesExcept`. Written at release.

## What stays as it is

- ***Code with*, where it is.** It stays in the composer until FIX-3351 removes it. It shows while the
  teammate can hand work to a coder, now read from the effective list.
- Who a teammate *messages*. Messaging any teammate is not delegation (FIX-1989).
- The built-in team's files: Chief of Staff keeps `delegates: all`. A tick writes the person's
  settings, never a file. The coder worker stays in the built-in team.
- With coding off (FIX-3258) there is no coder to tick, so the section isn't drawn.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Per-worker `settings.delegates`: hire stores it, and an edit of a standard worker makes a copy whose settings override its file's | **Builds on.** One value per teammate |
| A conversation's own delegate list (`delegate-list.ts`): `null` until written, read as the worker's defaults while `null` | **Kept.** A read stops writing it |
| `currentDelegates`, and at least five places that work the list out around it: the board, `listDelegates` and its view, coordinator routing, the line telling a teammate who it can use, the empty conversation | **Extends** into the one read |
| Workforce's delegates view, and Shift Manager's `DelegatesPanel` on it | **Builds on.** The page reads through the view, which writes nothing |
| UI slots with props (`panelTabs`, FIX-3319), and a default kit an app can replace (`teammatesSidebar()`) | **Followed** |
| [FIX-3351](../FIX-3351/DECISIONS.md#d1): the delegate list is the permission | **Serves.** This builds the exception and the one read that decision rests on |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `workerSettings` slot | `sections`, `panelTabs` | A different place on screen, so its own slot (FIX-3272 D2) |
| The `coder` plugin | `harness-manager` | `harness-manager` is app-neutral; the ticks are a Teammates screen |
| `delegatesExcept` | `delegates` as a written list | A written list drops every later hire, and a conversation holding its own list never sees the change |

| The debt | |
|---|---|
| **Removes** | Five separate workings-out of the delegate list; the page's own reading of the declared map for who can code; copy-on-read |
| **Adds** | A second way to shape a delegate list. Permanent by design: `all` can't say "but not this one" |
| **Leaves** | *Code with* and the server's choice of agent, which FIX-3351 removes. The coder worker in the built-in team, not the plugin |

**Net: flat.** One setting and one slot come in; five readings of one list become one.

## Sign off

**The goal, at that size:** ticks, the next turn and the server agree. If wrong: a tick that says one
thing while the teammate does another.

**The debt, net flat:** one more list setting, one read instead of five. If wrong: people meet two
settings where they expected one.

1. **[D3](DECISIONS.md#d3) · Unticking is an exception the server checks on every filing.** If wrong: a
   conversation changes under someone when they edit its teammate, which is the point of the tick.
2. **[D1](DECISIONS.md#d1) · A list of coders in a removable plugin, not one switch.** If wrong: a list
   of one until FIX-3351 lands.

**Open: none.** D3 is the one to weigh.

Feature · `teammates` + `workforce` · medium · epic FIX-3025 · built before FIX-3351
