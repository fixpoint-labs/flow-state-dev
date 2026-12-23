# FIX-3295 · Decisions

[Spec](SPEC.md) · **Decisions**

Amended 2026-12-22 to match [FIX-3351](../FIX-3351/SPEC.md), which gives each coding agent its own coder
and removes *Code with*. This is built first. Merging this spec is the approval.

```mermaid
flowchart LR
  I["FIX-3295 · which coders a teammate can use"] --> D1["D1 · a coder plugin fills workerSettings with a list"]
  I --> D2["D2 · a fill gets its teammate and stages a value"]
  I --> D3["D3 · unticking is an exception, checked on every filing"]
  D1 -.->|"replaced as soon as FIX-3351 lands"| X1["one switch for all coding"]
  D2 -.->|"two writes for one Save"| X2["fills read the page's context"]
  D3 -.->|"later hires get no tasks"| X3["turn all into a written list"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A `coder` plugin fills one new slot, `workerSettings`, with a tick for each coder

| | |
|---|---|
| **Instead of** | One switch, **Can start coding tasks**, and a second slot, `composerControls`, holding *Code with* (this spec before 2026-12-22) |
| **Because** | FIX-3351 makes a coder per agent and removes *Code with*, so the switch and the second slot would be built and then deleted. A list works with one coder and with several. Whether a teammate codes is still the coding plugin's to draw, so an app without coding leaves it out |
| **Locks in** | The slot's name, drawn in *Hire* and *Edit teammate*, and the heading **Can hand coding to**. The plugin lives in `packages/teammates`, requires `teammates` and `harnesses`, and is on by default. FIX-3351 adds *Preferred coder* to the same fill |

**What would change my mind:** a second app wanting the same list outside Teammates. Then the fill moves
to a shared package.

<a name="d2"></a>
## D2 · A fill gets its teammate and a way to stage a value

| | |
|---|---|
| **Instead of** | Fills reading Teammates' React context |
| **Because** | FIX-3319 D2 set props on `UiFill` as the contract. Staging keeps *Edit* to one Save and one write |
| **Locks in** | `TeammatesWorkerSettingsProps` `{ mode, workerId?, settings, setSetting }`, exported from the kit. `TeammatesComposerControlProps`, `setField` and `setNotice` are not built |

<a name="d3"></a>
## D3 · Unticking a coder is an exception on the teammate, checked on every filing

| | |
|---|---|
| **Instead of** | Writing Chief of Staff's `all` out as the roster's ids without the coder; the coder on the conversation's list through `addDelegate` and `removeDelegate` |
| **Because** | A written list would drop everyone hired later, though Chief of Staff's instructions say it can give a new hire tasks. It would also miss a conversation that already holds its own list. [FIX-3351 D1](../FIX-3351/DECISIONS.md#d1) makes this list the only permission to use a coder, so unticking has to hold everywhere |
| **Locks in** | `delegatesExcept`, a list of worker ids beside `delegates`, on any worker. It wins over both the worker's list and a conversation's own. Adding an excepted worker to one conversation is refused, naming the setting. It takes off a worker, not an agent |
| **What it retires** | FIX-1791 BR-1's "the first read copies the defaults in". Every turn offers `listDelegates`, so once Researcher's model had read its empty list, a new tick would change nothing. A coordinator still writes its list on its first routed message, and `coordinator-delegates.test.ts` changes to say so |

**What would change my mind:** something else that relies on a model's read freezing its list. Only
BR-1's test does on `main`; the implementer confirms with the workforce suite.

## Decided, not asked

- **One read of the effective delegates is the convergence point**: the conversation's own list, or the
  worker's, less `delegatesExcept`. The board's filing and hand-over, `listDelegates` and its view,
  coordinator routing, the line telling a teammate who it can use, the empty conversation's suggestions,
  the ticks and *Code with*'s gate all read it. The result is never written back, so re-ticking restores
  a coder.
- **A conversation that wrote its own list** doesn't gain a coder from a new tick; it only loses one.
  That includes lists a read pinned before this change. The PR names the gap.
- **A coder is a worker on the coder flow.** Look it up; never hard-code `teammates.coder`, whose id
  FIX-3351 replaces.
- **FIX-3351 builds on this**: `delegatesExcept` and the one read are built here, not there.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Fold this issue into FIX-3351 | One very large change. The ticks are useful on their own, and the server half is easier to review alone |
| Move *Code with* into the plugin meanwhile | Work that FIX-3351 deletes |

## How it got here

- **Draft** — a switch in Teammates core, writing the conversation's list.
- **Reshape, 2026-12-20** — a removable plugin over two slots, with the worker's `delegates` as the one source.
- **Amended, 2026-12-22** — a list of coders instead of a switch, *Code with* left where it is until
  FIX-3351 removes it, and unticking stored as an exception.

## Notes for the implementer

- A standard worker's first edit makes its copy: check that the copy's `delegates` and
  `delegatesExcept` reach the turn.
- Check what *Reset* of a teammate does to both settings, and say in the PR whether the ticks survive it.
- Watch the delegates view only for the open conversation and the open *Edit teammate*.
- PR 6711 lets a folder's workers declare `delegates`, in `built-in-team.ts`. Decide there whether they
  may declare `delegatesExcept` too.

**Open: none.**
