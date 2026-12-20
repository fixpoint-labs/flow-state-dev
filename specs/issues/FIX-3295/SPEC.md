# FIX-3295 · Coding in Teammates as a plugin: a switch, and *Code with*

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **wants Researcher to make code changes itself** | Can't, from the app. Only by editing worker files | Turns on **Can start coding tasks** in *Edit teammate*. From Researcher's next turn, a code change it is asked for starts a coding task, and its composer shows **Code with** ([D3](DECISIONS.md#d3)) |
| **hires a teammate that should code** | The hire can't start coding tasks | Turns the switch on in *Hire a teammate*. Left alone, it is off |
| **wants Chief of Staff to stop starting coding tasks** | Can't | Turns the switch off. Chief of Staff files no coding task and **Code with** goes from its composer |
| **builds an app on Teammates without coding** | *Code with* and its warning are drawn by Teammates itself | Leaves the `coder` plugin out: no switch, no *Code with*, and Teammates' composer no longer imports `harness-manager` ([D1](DECISIONS.md#d1)) |

Nobody's behaviour changes until the switch is flipped: Chief of Staff codes, the others don't.

## The goal, and how we'll know it's met

**Whether a teammate starts coding tasks is one per-worker setting, owned by a removable `coder`
plugin; the switch, the teammate's next turn and *Code with* always agree.**

| Is it the right goal? | |
|---|---|
| **The real need** | "make it easy to configure a worker to delegate or not delegate to a coder when asked to do a coding task" (Jake, on [FIX-3295](https://linear.app/fixpoint-labs/issue/FIX-3295)), reshaped so coding is a plugin's decision, not Teammates core UI (product lead's mail, 2026-12-20, relayed as Jake's and the Architect's) |
| **Smaller, and rejected** | The switch in Teammates core, writing the conversation's list (this spec's first draft). It works, but leaves *Code with* baked into core |
| **Bigger, and not this issue's** | Moving the coder worker itself into the plugin; Settings-section slots; editing a teammate's whole delegate list |
| **Not done if** | The switch shows on and the teammate's next turn files no coding task, or the other way round · *Code with* reads a different value than the switch · a conversation whose model already read its delegates ignores a flipped switch · without the `coder` plugin, Teammates still draws *Code with* or a harness warning |

| How we verify | |
|---|---|
| **Screen tests** | `packages/teammates/test/`: with the plugin, the switch's default for Chief of Staff (on), Researcher and a hired teammate (off); a flip and Save writes `settings.delegates` and *Code with* follows; Hire with it on gives the new teammate the coder. **Without the plugin**: no switch, no *Code with*, no warning, and a send carries no harness field |
| **Workforce test** | `packages/workforce/test/`: after a `listDelegates` read in a conversation, changing the worker's `settings.delegates` changes that conversation's task delegates on its next turn ([D3](DECISIONS.md#d3)). **Control:** on today's main the same test fails, the read having pinned the old list |
| **Real host** | `packages/teammates/test/contract/`: on the lab's real host, an edit setting Researcher's `settings.delegates: [coder]` makes its delegates view list the coder as taking a task, and Chief of Staff's explicit list without the coder takes it off; a restart keeps both. **Control:** without the edit, Researcher's view has no delegate that takes a task |
| **Screenshots** | `pnpm --filter @flow-state-dev/teammates screenshots`, before and after: the switch in *Edit teammate* and *Hire a teammate*, the composer with *Code with* shown and hidden |

## What changes

```diff
  Edit teammate — Researcher
    Name            [Researcher        ]
    Model           [gpt-6-luna      ▾]
+   [ ] Can start coding tasks                 ← the coder plugin's workerSettings fill
+       Starts coding tasks on the coder picked in Code with.
    Face / Color    …

  Composer
-   [Attach] [Mention] [Code with • Cursor ▾]  ← drawn by Teammates
+   [Attach] [Mention] {composerControls}       ← the coder plugin fills Code with here
```

- **Two keyed UI slots on the `teammates` kit** (`kit.mts`), both `uiSlotValueWith({ order:
  z.number().optional() })` and drawn with `inOrder`, as `sections` and `panelTabs` are
  ([D1](DECISIONS.md#d1)):
  - `workerSettings`, drawn in *Hire a teammate* and *Edit teammate* (`TeammateForms.tsx`).
  - `composerControls`, drawn in `Composer.tsx`'s toolbar right after *Mention*, in place of the
    hard-coded `HarnessPicker`.
- **Fill props** in `src/components/fill-props.ts`, exported from the kit beside
  `TeammatesPanelTabProps` ([D2](DECISIONS.md#d2)):
  - `TeammatesWorkerSettingsProps`: `{ mode: "hire" | "edit"; workerId?: string; settings:
    Readonly<Record<string, unknown>>; setSetting: (key: string, value: unknown) => void }`. A
    fill stages a value; the form's one Save writes it with the rest.
  - `TeammatesComposerControlProps`: `{ workerId: string; sessionId: string; settings:
    Readonly<Record<string, unknown>>; replyModel?: string; setField: (name: string, value:
    unknown) => void; setNotice: (node: ReactNode | null) => void }`. `setField` adds to the
    fields `onSend(text, files, fields)` already carries; `setNotice` puts the fill's notice (its
    "can't run here" warning) in the strip under the composer, one per fill key.
- **A thin `coder` kit** in `packages/teammates` (not in `harness-manager`): it requires
  `teammates` and `harnesses`, and the host installs it by default the way it installs
  `teammatesSidebar()` (`options.coder ?? coder()`, so an app can leave it out). It fills both
  slots:
  - `workerSettings` → **Can start coding tasks**: on while the worker's `settings.delegates`
    holds the coder, the roster worker on `CODER_FLOW`, or is `all`. On adds the coder; off
    removes it, and turns `all` into the roster's ids without the coder, once.
  - `composerControls` → *Code with*: the picker and its warning, moved out of `Composer.tsx` with
    `lib/code-with.ts` and `lib/harness.ts`'s picker parts. Drawn only while the same reading of
    `settings.delegates` is on.
- **The roster shows `delegates`** (`host.mts` → `showSettings` gains `"delegates"`), so both fills
  read one value for built-in and hired teammates alike. FIX-3294's read of the lab context's
  declared map goes.
- **A `listDelegates` read no longer pins the conversation's list** (`delegate-list.ts`
  `readDelegates`, called by the action and the tool). Only a change, or the coordinator's
  routing seed, writes it. So a conversation follows its worker's `settings.delegates` until the
  conversation itself changes its list ([D3](DECISIONS.md#d3)).

**Docs:** the Teammates page on teammates and settings gains a line on the switch, and the plugin
page a line on the two slots. Written at release.

## What stays as it is

- Who a teammate *messages*. Messaging any teammate is not delegation (FIX-1989).
- *Code with* picks and how a pick reaches a task: the same fields on the send.
- The built-in team's files: Chief of Staff keeps `delegates: all`. `built-in-team.ts`'s refusal of
  `delegates` in a folder worker stays: the switch writes the user's settings, never a file.
- The coder worker stays in the built-in team. The sidebar's Team / Experts split keeps reading
  the declared map.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Per-worker `settings.delegates`: hire stores it (`hire-blocks.ts`); an edit of a standard worker makes a copy whose settings override its file's, `delegates` included (`copy-settings.ts`: only `mixins`, `tools` are locked) | **Is the switch.** One value per teammate, which every conversation of it reads as its defaults |
| A conversation's delegate list (`delegate-list.ts`): `null` until written, read as the worker's defaults while `null`. The board files tasks from it (`worker-delegates.ts` `taskDelegates`) | **Kept**, with one change: a read stops writing it ([D3](DECISIONS.md#d3)) |
| UI slots and props for fills: `panelTabs` and `TeammatesPanelTabProps` (FIX-3319), `inOrder` (`lib/plugin-fills.ts`), `UiSlot` / `UiFill` (`packages/app/src/react/ui-slot.ts`) | **Followed** for both new slots |
| A default kit an app can replace: `options.sidebar ?? teammatesSidebar()` (`host.mts`) | **Followed** for `coder` |
| *Code with* in `Composer.tsx` (`HarnessPicker`, the warning strip), gated by FIX-3294 on the declared map | **Moved** into the plugin; the gate reads `settings.delegates` |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `workerSettings`, `composerControls` | `sections`, `panelTabs` | Different places on screen, so their own slots (FIX-3272 D2: one slot per place) |
| The `coder` kit | `harnesses` / `harness-manager` | `harness-manager` is app-neutral; the switch and the picker are Teammates screens |
| A notice per fill (`setNotice`) | A third slot for warnings | One fill owns its picker and its warning; a second slot would split them |

`kit.mts` is held to 50 lines: the two slots go on the `slots` map and the `coder` kit in its own
file, so the kit file grows by two lines.
