# FIX-3295 · Decisions

[Spec](SPEC.md) · **Decisions**

Settled before this spec, relayed by the product lead and not Jake's own words: the switch covers
starting coding tasks on the coder only. It defaults to today's behaviour and can be turned off
for Chief of Staff. It lives in *Hire a teammate* and *Edit teammate*, and its label is **Can start
coding tasks**. The reshape (2026-12-20) puts the switch and *Code with* in a `coder` plugin
through two Teammates slots, with per-worker `settings.delegates` as the one source. Merging this
spec is the approval.

```mermaid
flowchart LR
  I["FIX-3295 · coding as a plugin"] --> D1["D1 · coder kit fills workerSettings and composerControls"]
  I --> D2["D2 · fills get props, a notice through setNotice"]
  I --> D3["D3 · settings.delegates is the switch; a read stops pinning"]
  D1 -.->|"Code with stays baked into core"| X1["switch in Teammates core"]
  D2 -.->|"a warning split from its picker"| X2["a third slot for notices"]
  D3 -.->|"a second store for one grant"| X3["the conversation's list"]
  D3 -.->|"a conversation already read ignores the switch"| X4["keep the pin on read"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A `coder` kit fills two new Teammates slots, `workerSettings` and `composerControls`

| | |
|---|---|
| **Instead of** | The switch and *Code with* drawn by Teammates core (this spec's first draft) |
| **Because** | Whether a teammate codes is the coding plugin's decision. An app on Teammates without coding then draws no picker and no warning, and `Composer.tsx` loses its `harness-manager` import. Both slots follow `panelTabs` (FIX-3319): keyed, `{ order?, entry }`, drawn in `inOrder` |
| **Locks in** | `workerSettings` drawn in *Hire* and *Edit teammate*; `composerControls` drawn after *Mention*. The kit lives in `packages/teammates`, requires `teammates` and `harnesses`, and is installed by default as `options.coder ?? coder()`. The coder worker itself stays in the built-in team (moving it is a follow-up) |
| **Would change my mind** | A second app wanting the same switch outside Teammates. Then the fills move to a shared package |

<a name="d2"></a>
## D2 · A fill gets its teammate and a way to stage, not context hooks

| | |
|---|---|
| **Instead of** | Fills reading Teammates' React context; a third slot for the "can't run here" warning |
| **Because** | FIX-3319 D2 set props on `UiFill` as the contract. A setting fill stages through `setSetting`, so *Edit* stays one Save and one write. The picker's pick rides the send's existing `fields` through `setField`. Its warning goes through `setNotice`, so a fill owns its picker and its warning together |
| **Locks in** | `TeammatesWorkerSettingsProps` `{ mode, workerId?, settings, setSetting }` and `TeammatesComposerControlProps` `{ workerId, sessionId, settings, replyModel?, setField, setNotice }`, exported from the kit. The composer's props carry `settings` too (the proposal left it out): *Code with* must read the same `delegates` as the switch |

<a name="d3"></a>
## D3 · The switch is the worker's `settings.delegates`; a `listDelegates` read stops pinning the conversation's list

| | |
|---|---|
| **Instead of** | The coder on the conversation's list through `addDelegate` / `removeDelegate` (first draft); keeping today's pin on read |
| **Because** | One value per teammate, which hire already stores and an edit of a standard worker overrides (`copy-settings.ts` locks only `mixins` and `tools`). A conversation reads it as its defaults while its list is `null`. **But the proposal's "null until mutated" is not main.** `readDelegates` copies the defaults in on the first `listDelegates` read, and every turn offers that tool. So once Researcher's model has read its delegates, its conversation keeps `[]`, and turning the switch on would change nothing. A read that never writes, as the delegates view already reads (FIX-2776), keeps the switch and the next turn agreeing |
| **Locks in** | Agent-flow conversations, in Shift Manager too, follow their worker's `delegates` until the conversation itself changes its list (an add, a remove, a fallback). The coordinator's routing read still seeds (`coordinator-flow.ts`), so its workstream records stay as today. A conversation that already holds a written list keeps it: the switch doesn't reach it until that list is cleared, a gap the PR names. Turning the switch off for Chief of Staff writes its `all` as the roster's ids without the coder, so a teammate hired later is not one Chief of Staff can file a task for until the switch or the list changes. Messaging is unaffected |
| **What it retires** | FIX-1791 BR-1's "the first read copies the defaults in", as `coordinator-delegates.test.ts` checks it through the `listDelegates` action. A coordinator still pins on its first routed post, so Shift Manager's coordinators keep today's behaviour from their first message; that test changes to say so |
| **Would change my mind** | Something else that relies on a model's read freezing its list. I found nothing beyond BR-1's test on main; the implementer confirms with the workforce suite |
| **If wrong** | A conversation's delegates change under it when its worker is edited. That is the switch working as intended, and nothing else edits a worker's `delegates` from the app |

## Notes for the implementer

- The coder is the roster worker on `CODER_FLOW` (`takesTasks`): look it up, don't hard-code
  `teammates.coder`. If coding is off for the lab (FIX-3258), or there is no coder, the fills draw
  nothing.
- `all` reads as on. Off from `all` writes the roster's worker ids minus the coder and the teammate
  itself; on from a list appends the coder. Send `delegates` only when it changed.
- A standard worker's first edit makes its copy: check that the copy's `settings.delegates` reaches
  the turn (the real-host test covers Chief of Staff off).
- The `readDelegates` change also touches its callers' comments and FIX-2081 D2 / FIX-2776's
  wording in `worker-delegates.ts` ("only a change, or the action's or the tool's read, does").
- Check what *Reset* of a teammate does to its copy's `settings.delegates`, and say in the PR
  whether the switch survives it.
- Screenshots are needed before and after. The PR also shows a composer with the plugin left out.
