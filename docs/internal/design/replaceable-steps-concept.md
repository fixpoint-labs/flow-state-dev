# Replaceable Steps: How It Should Work

## Why this doc

We want flows to leave room for steps someone else supplies, such as an optional judge that grades an answer before it goes out. Nothing does that cleanly today. A hook can't, because a hook's fills watch a value and never change what happens next. A factory option that takes a block can, but only for whoever builds the flow, so a kit can't put a judge into a flow Workforce builds.

This doc describes the target model first, as if it had always existed. It settles how replaceable steps sit beside hooks, factory options, adapters, capabilities and kit slots. Where a decision is still open, the body describes the recommended answer, and the Decisions section marks it open. The last section lists where today's code differs.

## Base terms

The framework's own words, as this doc uses them:

- A **block** is one unit of work. There are five kinds: a **handler** runs code and never runs other blocks; a **generator** calls a model; an **evaluator** asks a model fixed questions and returns structured answers; a **sequencer** runs other blocks in order; a **router** picks one block to run.
- A **flow** is what the server runs. It is built once, when the app starts, and every block it can reach is known then.
- A request's **trace** is the record of what each block in it did, with its input and output. The devtool shows it as a tree.
- A **capability** bundles tools, context, resources and fills for a block. A block lists the capabilities it uses in its `uses`. A capability's **presets** are named parts of it that a block can switch off: `.with({ judge: false })`.
- A **kit** is what an app installs (Workforce is one). A kit declares **slots**, typed places that other kits, and the app, fill at install. A kit can fill another kit's slot only if it requires that kit. The app fills slots through its own `fill` entry.

On top of those, four terms everything below rests on:

**A step is a block a sequencer runs in its chain, and its output flows on.** The next step receives it.

**The declarer is the sequencer that places a point in its chain.** It is written by a package (Workforce, a pattern) or by an app.

**A fill is a block someone supplies for a point. Whoever supplies it is the filler.** Fills are settled when the flow is built. Nothing adds or swaps one while requests run.

**A door is a way a fill reaches a point.** There are three: the declarer's own config, a capability, and a kit slot.

## The parts, in the order you meet them

Each part uses only the ones above it.

1. **Steps.** Blocks a sequencer runs one after another. Each output feeds the next.
2. **Adapters.** Whoever places a block can reshape what goes into it and what comes out, for that one placement.
3. **Hooks.** Named points where any number of fills watch a value. A fill never changes the value or what runs next.
4. **Replaceable steps.** Named steps a declarer places, with an input, an expected output and a default. One filler may swap in its own block, and that block's output flows on.
5. **Doors.** The declarer's config, a capability, a kit slot: the three ways a fill reaches a hook or a replaceable step.
6. **Factory options.** A factory that builds a sequencer and takes a block from its caller is offering a hook or a replaceable step. The option is that point's config door, never a mechanism of its own.

| Part | For | Owned by | Stored |
|--|--|--|--|
| Step | Doing one piece of the chain's work | The sequencer's author | In the sequencer's definition (code) |
| Adapter | Fitting a placed block to the chain | Whoever places the block | On that placement, in code |
| Hook | Letting others watch a value | The declarer; each fill by its filler | Declared in code; fills resolved onto the flow as it's built |
| Replaceable step | Letting one other party decide or change something | The declarer; the fill by its filler | Declared in code; the fill resolved onto the flow as it's built |
| Door | Carrying a fill to its point | Config: whoever constructs the declarer. Capability: its author. Kit slot: the kit that offers it | Nothing of its own; it is how a fill is written |
| Factory option | Spelling the config door in a factory | The factory's package | Nothing of its own |

None of these keeps data while requests run. What a run did is in its trace.

## The cast

One set of examples runs through the whole doc.

- **Workforce's answer run (declarer).** The sequencer that runs one worker turn. It answers, then has a replaceable **judge** step, then a router that keeps or revises the answer on the judge's verdict.
- **The review kit (filler, kit).** A kit someone installs to grade answers. It fills the judge step with **rubric-judge**, an evaluator block.
- **The support desk (app).** An app that installs Workforce and the review kit, then swaps in its own **refund-policy-judge**.
- **Memory's capture (hook fill).** Memory's capability saves what the answer said, as a fill on the *answer completed* hook. It never changes the answer.

## Steps and adapters

A sequencer's author owns its chain: which steps run, in what order, and what each receives. A step's output is the next step's input, so every step can change what happens next.

An **adapter** is how the author fits a block it didn't write into that chain. It reshapes the input going in, the output coming out, or what a model is told about a tool's result. An adapter belongs to the placement, not the block: the same block placed twice can be adapted two ways. Only whoever places the block can adapt it.

Adapters are the framework's way to transform a value. Every other part below leans on them instead of adding a second one.

## Hooks

A hook is a named point a block declares. When the chain reaches it (the point is *raised*), the fills put on it run there, each seeing the value. Their output is dropped, so a hook can never change the value or stop the chain. A block run that way, output dropped, is a **tap**.

Memory's capture is the standard example. The answer run declares *answer completed*, and memory's capability fills it. Memory sees every answer and saves what it needs. The answer goes out unchanged whether memory is installed or not.

| | A hook |
|--|--|
| Who places it | The declaring block, with one line in its chain (or a raise in a handler that declares it) |
| How many fills | Any number |
| Who sets the order | The fillers: the declarer's config, then capabilities in `uses` order, then kits in install order, the app's last |
| What a fill's output does | Nothing. It's dropped |
| With no fills | The point runs nothing |
| A fill's failure | What the declaration says: fail the step, report and go on, or rescue |

Hooks stay taps. Because many fillers add to one list, and the list's order comes from the fillers, a fill that could change the value would make the answer depend on which kits are installed and in what order. That fence is what lets two kits fill one point without fighting.

## Replaceable steps

A replaceable step is for when a block someone else supplies should **decide or change** something in the chain. The judge is the standard example: the support desk wants the verdict to send the answer back for revision.

### What the declarer states

The declarer places the step in its chain, like any step, and states four things:

- **A name**, which fillers use to reach it: `judge`.
- **An input**: what the step receives. For the judge, the question and the answer.
- **An expected output**: the shape every block in that position must return. For the judge, a verdict, `keep` or `revise`, and an optional note.
- **A default**: what the step does when nobody fills it. One of:
  - **a block**, which runs as the step;
  - **a value**, which is the step's output, and no block runs;
  - **nothing**, which makes it a **required step**: a flow that doesn't fill it is refused when it's built.

The answer run's judge defaults to the value `{ verdict: "keep" }`. With no judge installed, the router always keeps the answer, and no model call is spent.

A sketch, with working names:

```ts
const judge = defineStep({
  name: "judge",
  inputSchema: z.object({ question: z.string(), answer: z.string() }),
  outputSchema: z.object({ verdict: z.enum(["keep", "revise"]), note: z.string().optional() }),
});

sequencer({ name: "answer-run" })
  .step(answer)
  .replaceable(judge, { default: { verdict: "keep" } })   // or a block, or omitted: required
  .step(keepOrRevise);                                      // a router on the verdict
```

### One filler, and its output flows on

A replaceable step has **at most one fill** in a flow. The fill runs in the step's place, and its output is checked against the expected output and passed on, exactly as the default's would be. An output that doesn't match (a judge returning `maybe`) fails the step, the same as a throw. A second fill for the same step is refused when the flow is built, naming both fillers.

The declarer fixes everything about how the step runs. Its position, what it receives, what must come back, and what a failure does are all the declarer's. A filler supplies a block and nothing else. A fill's failure fails the step, as any step's does: the declarer's chain stops, and the turn fails, unless the declarer wrapped the step in its own rescue.

The filler can still adapt its own block before handing it over, as anyone placing a block can. Rubric-judge returns a score from 1 to 5, so the review kit adapts its output to a verdict (`revise` below 3) and fills the step with the adapted block.

### Gates and transforms, without touching hooks

Since the declarer fixes the position, it decides what kind of step it is offering:

- **A gate.** The judge, followed by a router on its verdict. The router belongs to the declarer, so the paths the verdict can take are visible in the declarer's chain.
- **A transform.** A *polish* step whose input and output are both the answer, defaulting to a block that passes the answer on unchanged. A filler that rewrites the answer changes what the next step sees, at the one place the declarer chose.

Neither needs a hook to return a value, so hooks stay taps.

### What it looks like in the trace

A replaceable step shows in the devtool trace like any other step: one node under the declarer, with its input and output. It also names where its block came from: `default`, the declarer's config, a capability by name, or a kit (or the app) by name. A default value still shows as a step, with the value as its output, so a reader can see the judge was skipped rather than missing.

```mermaid
flowchart LR
  A["answer"] --> J["judge<br/>(replaceable step)"]
  K["rubric-judge<br/>(the one fill)"] ==>|"runs in its place"| J
  J -->|"verdict"| R{"keep or revise"}
  R -->|"the answer"| H(("answer completed<br/>hook"))
  H -.->|"sees the answer"| M["memory's capture"]
  H -.->|"sees the answer"| O["another fill"]
```

*A replaceable step's fill sits in the chain; a hook's fills hang off it.* Follow the solid arrows: rubric-judge's verdict is what the router reads. Memory and the other fill see the answer and send nothing on.

### Ownership, storage and counts

A replaceable step stores no data of its own at run time. What exists, and who owns it:

| Part | Owned by | Lives in | How many |
|--|--|--|--|
| The step's definition (name, input, expected output) | The package that defines it, usually the declarer's | Code, exported so fillers can name it | One per step |
| The declaration (position, default) | The declarer | The declaring sequencer's definition | One per place the declarer puts it |
| The fill | The filler that supplied it | Resolved by the flow as it's built, kept on the flow beside its resolved hook fills | At most one per declaration per flow |
| A run of the step | The request | The trace, like any step | One per time the chain reaches it |

Everyone who can open a request's trace can see which block filled each step and where it came from.

### Hook or replaceable step: which one

| You want to | Use |
|--|--|
| Watch a value: save it, report it, count it | A hook |
| Let someone else decide or change something at one place in your chain | A replaceable step |
| Reshape a block you are placing yourself | An adapter |
| Change a step in a chain only you build, with no outside filler | A plain step |

### Why not a hook that returns a value?

A hook that let fills change the value would make every fill a possible rewrite, applied in the order kits were installed. Two kits that each polish an answer would produce a different answer depending on install order, and the trace would show only the final value. A replaceable step gets the same power by allowing one filler and letting the declarer place it.

### Why not a handler that raises a hook and acts on the result?

The other shape considered was a handler that raises a hook, reads what the fills returned, and branches on it. It is rejected for three reasons:

- **Handlers don't run blocks.** A handler's only way to run blocks is to raise a point it declares, and it never holds or calls the fills. Branching on their results would make the handler a hidden sequencer.
- **It hides control flow.** The trace would show one handler, not a judge followed by a router. A reader couldn't see that a verdict sent the answer back.
- **It needs hooks to return values,** which brings back the ordering problem above, now inside a branch.

A replaceable step followed by a router does the same job in the open.

## The three doors

Hooks and replaceable steps are reached the same three ways. All three resolve when the flow is built.

| Door | Who uses it | Reaches | The judge, filled through it |
|--|--|--|--|
| **The declarer's config** | Whoever constructs the declarer, directly or through a factory option that passes it on | Only that declarer | The support desk passes `steps: { judge: refundPolicyJudge }` in Workforce's agent options. Workforce builds the answer run from those options, so they are the declarer's config |
| **A capability preset** | A capability listed in the declarer's own `uses` | Only a declarer whose own `uses` lists it, and that declares the step | A refund-policy capability with a `judge` preset, listed in the agent's `uses`; `.with({ judge: false })` turns it off |
| **A kit slot** | A kit that requires the declaring kit, or the app through its `fill` entry (the same door: the app's `fill` writes to the kit's slot) | Every flow the declaring kit installs that declares the step; narrowed to one declarer by name | The review kit fills Workforce's `steps.judge` slot with rubric-judge |

A kit offers only the steps it chooses to: Workforce lists the judge in its steps slot, as it lists the points other kits may fill in its hooks slot. A step a kit doesn't list is reachable only by config and capability.

### Overriding a kit's fill

Because a step takes one fill, an app can't quietly put its own judge on top of the review kit's. Filling both is refused at build, naming the review kit and the app. To override, the support desk drops the kit's contribution and fills its own:

```ts
createFlowState({
  kits: [workforce({ agent: { model } }), reviewKit().without(workforce.slots.steps.judge)],
  fill: { [workforce.slots.steps.judge]: refundPolicyJudge },
});
```

The same holds for any two doors that collide: a capability and a kit, or config and a kit. The fill to keep stays; the other is dropped at its own door (`without` for a kit, `.with({ judge: false })` for a capability, leaving the option out for config).

Dropping a contribution with `without`, and refusing a key given twice, is how keyed kit slots already work. The override is explicit at the app's own call, and a reader sees it there.

```mermaid
flowchart LR
  C["config · the support desk's agent options"] --> RS["the flow, as it's built"]
  P["a capability preset"] --> RS
  K["review kit's slot fill"] --> RS
  RS -->|"two fills"| X["refused, naming both"]
  RS -->|"none, and no default"| Y["refused: required step"]
  RS -->|"one fill, or the default"| S["judge, as one step"]
```

*Every door ends in one place, and only one block comes out.* Look at the two refusals: both happen before the app serves a request.

## Factory options

A factory is a function that builds a sequencer for its caller: a pattern like plan-and-execute, goal seek, Workforce's answer run. Many already take blocks: a planner, a synthesizer, a judge, a block to run after each drain. Today each is its own option, typed loosely, reaching only the caller who constructs the factory.

Every such option is one of two things, by what happens to its block's output:

| The block's output | What the option is | Examples |
|--|--|--|
| Dropped: it runs as a tap | A hook's config door | Goal seek's after-drain block; Workforce's after-plan block; the fit check's evaluation-failed block; the conversation board's routed-ending block |
| Flows on, or decides the result | A replaceable step's config door | Every pattern's planner, executor, judge, referee, moderator, reviewer and synthesizer; goal seek's seed, judge, replanner and finalizer; memory recall's filter and format blocks |

The names, for a reader new to them: **goal seek** is an orchestration loop that works a board of tasks (one pass over the board is a *drain*) until a judge says the goal is met. **Plan-and-execute** and the other **patterns** are ready-made multi-step sequencers. Workforce's **plan** works the steps a worker filed for itself; its **fit check** picks which worker suits a piece of work; its **conversation board** tracks the tasks a conversation filed.

**The rule: a factory takes a block for a place in its chain only as the fill of a hook or a replaceable step it declares.** The option is that point's config door, so there is one mechanism per job and each option is only its spelling.

What each option gains: a declared input and expected output, checked; a trace label naming who filled it; and, if the factory's package chooses, a capability or kit door, with no new option.

What this rules out: a factory option that takes a block and does anything else with it.

### What this replaces, and what it costs

Today a factory option is a loose `BlockDefinition` with a `??` default, documented in a comment. Under this model:

- **A pattern's "turn it off" becomes a default.** A few patterns take `false` to skip a synthesizer and return a different shape. A replaceable step's output always has the expected shape, so skipping is a default value of that shape, or the expected output says both shapes.
- **Goal seek's judge accepts a plain function today.** A fill is a block, so a function becomes a handler block. The trace then shows it.
- **A tap option either becomes a declared hook or goes away.** Goal seek's after-drain block has no users and is deleted. The other three each have one filler inside their own package; each is either a declared hook or, if the package always passes the same block, placed directly with no option.
- **Pattern options change spelling, or not.** Whether `planner:` stays as a named option or moves under a `steps` map, like `hooks`, is open (below).

## Neighbours: where replaceable steps stop

| Neighbour | Its job | How it relates |
|--|--|--|
| **Adapters** | Reshape a block's input or output, for one placement, by whoever places it | Used on both sides: the declarer adapts around the step, a filler adapts its own block. No transform hook is needed |
| **Capabilities** | Bundle tools, context, resources and fills for a block that lists them | A door. A capability can fill a step; it can't place one |
| **Kit slots** | Typed places a kit declares and other kits fill at install | A door. Workforce's steps slot is to steps what its hooks slot is to hooks. The one-fill refusal and `without` come from keyed slots |
| **Hook fills with a condition** | Let a watching fill say when it runs | Hooks only. A replaceable step needs no condition on its fill: "off" is its default, and the declarer puts any condition around the step |
| **Request-end verdicts** (worker spend, the task claim check) | Decide a request's recorded status after its work ends | Not replaceable steps (see below) |

### Request-end verdicts are something else

Two checks run when a request ends and can turn a completed request into a failed one. Workforce records a worker's spend and fails the request if the record can't be written. A request working a task checks the task and fails the request if the result can't be recorded.

Neither is a replaceable step:

- **No chain holds them.** They run after the action's block has returned, outside any sequencer, and decide the request's status, not a value in a chain.
- **The task check is added at run time,** by the request that claimed the task. A replaceable step's fill is known when the flow is built.
- **Spend has one owner, and it's the framework.** No app or kit fills it.

They stay request-end verdicts. If one ever needs fillers from outside, the shape for that is a verdict declared on the request, a separate decision from this one. Tool-call approval is likewise a gate inside a generator's tool loop, not a place in a chain, and stays out.

## How it flows

The support desk installs Workforce and the review kit, then overrides the judge. A customer asks for a refund.

1. **Start-up.** The app lists Workforce and the review kit, drops the kit's judge fill with `without`, and fills the judge with refund-policy-judge.
2. **Build.** Workforce's answer run declares the judge step. As the flow is built, every door is read for it: the app's slot fill is the only one. The judge resolves to refund-policy-judge, and the flow keeps that. Had the app left the kit's fill in, start-up would stop here, naming both.
3. **The customer's question** reaches the worker. The answer run answers: "Yes, you can have a refund."
4. **The judge step** runs refund-policy-judge with the question and the answer. Its output, `{ verdict: "revise", note: "order is past 30 days" }`, is checked against the expected output.
5. **The router** reads the verdict and takes the revise path. The worker answers again with the note.
6. **The answer completed hook** runs with the final answer. Memory's capture saves it. Its output is dropped.
7. **The trace** shows the answer, then `judge` filled by the app with its verdict, then the revision, then the hook's fills.

```mermaid
flowchart LR
  Q["customer's question"] --> A["answer"]
  A --> J["judge · filled by the app<br/>refund-policy-judge"]
  J -->|"revise, past 30 days"| R{"keep or revise"}
  R -->|"revise"| A2["answer again"]
  R -.->|"keep"| H
  A2 --> H(("answer completed"))
  H -.-> M["memory's capture"]
```

*The app's judge sends the answer back; memory only watches.* Follow the solid path: the judge's verdict is the only thing that changes which way the router goes.

## Naming debates

### What to call the thing

| Name | What it says | Fits | Familiar from | Risks |
|--|--|--|--|--|
| **Replaceable step** | A step, and someone can replace it | A step with a default; reads oddly for a required step | Plain English | Long. "Replaceable" undersells a required step |
| Slot, or step slot | A typed place someone fills | The idea, exactly | The glossary's own wording for kit slots and a block's slots (tools, uses, context); goal seek's `JudgeSlot` | "Slot" already names kit slots, and the kit door *is* a slot. "Fill the judge slot through Workforce's steps slot" uses one word for two things |
| Extension point | Somewhere you extend | Anything: a hook is one too | Eclipse, IDE plugin systems | Doesn't separate it from a hook |
| Socket | Something you plug into | One plug, which is right | Hardware | Collides with web sockets in the client package |
| Open step | A step left open | Required steps well; defaults less | Nothing in particular | Unfamiliar; "open" is a common word elsewhere |

**Recommend replaceable step** in prose, and `defineStep` / `steps` in code beside `defineHook` / `hooks`. It reuses the one word, step, that already means "a block in the chain whose output flows on". If required steps turn out to be most of them, "open step" fits better.

### The config door's spelling

| Spelling | Example | Fits | Risks |
|--|--|--|--|
| **A `steps` map** | `planAndExecute({ steps: { planner, synthesizer } })` | Mirrors `hooks: { ... }`; one spelling everywhere; the kit slot key matches | Churns every pattern's options |
| Named options, as today | `planAndExecute({ planner, synthesizer })` | No churn | A reader can't tell an option that fills a step from one that sets a number |

**Recommend the `steps` map** (open decision 2 below).

## The rules

A behavior none of these rules explains is a bug in the model.

1. Only a sequencer declares a replaceable step. The declaration fixes its position, its input, its expected output, its default, and what a failure does.
2. A replaceable step has at most one fill per declaration in a flow. A second is refused when the flow is built, naming both fillers.
3. A fill reaches a step through one of three doors: the declarer's config, a capability in the declarer's own `uses`, or a kit slot the declaring package offers.
4. Fills resolve when the flow is built. Nothing adds or swaps a fill while requests run. A block can choose some capabilities per request; one of those that carries a step fill is refused, since its fill would arrive too late.
5. A step with no default must be filled, or the flow is refused when it's built.
6. A fill's output is checked against the expected output and flows on to the next step. A default value is checked when the flow is built.
7. A filler supplies a block and nothing else. It may adapt its own block; it never chooses position, input or failure.
8. A replaceable step shows in the trace like any step, naming where its block came from.
9. A hook's fills never change the value or what runs next. Anything whose result must matter is a replaceable step.
10. A factory takes a block for a place in its chain only as the fill of a hook or a replaceable step it declares.

## Vocabulary

One term, one thing. Retired: block slot and judge slot (say replaceable step), a block option named `after…` or `on…` that runs as a tap (say a hook fill), pipe and waterfall hook (not built; say replaceable step).

| Term | Means |
|--|--|
| Block | One unit of work: a handler, generator, evaluator, sequencer or router |
| Flow | What the server runs, built once when the app starts |
| Step | A block a sequencer runs in its chain; its output flows on |
| Sequencer | The block kind that runs other blocks in order |
| Declarer | The sequencer that places a hook or a replaceable step in its chain |
| Fill | A block supplied for a point. A hook has any number; a replaceable step at most one |
| Filler | Whoever supplies a fill: the declarer's config, a capability, a kit, or the app |
| Door | A way a fill reaches a point: config, capability preset, kit slot |
| Capability preset | A named part of a capability a block can switch off; can carry hook and step fills |
| Kit slot | A typed place a kit declares for other kits and the app to fill at install |
| Adapter | A reshaping of one placed block's input or output, by whoever placed it |
| Hook | A named point where fills watch a value and never change it |
| Replaceable step | A named step a declarer places, with an input, an expected output and a default, that one filler may fill |
| Expected output | The shape every block in a replaceable step's position must return |
| Default | What a replaceable step does when unfilled: run a block, or output a value |
| Required step | A replaceable step with no default; the flow must fill it |
| Factory option | An option through which a factory's caller fills a hook or replaceable step the factory declares |
| Request-end verdict | A check after a request's work that can turn its status to failed. Not a replaceable step |

### Retired terms the model removes

Counts are files that mention the term on `main` at d3c23f73: package source, then contributor docs and specs, then apps, labs and goals.

| Retired term | Say instead | Where it lives today | Files |
|--|--|--|--|
| `JudgeSlot` | The judge, a required replaceable step | Goal seek's config (`orchestration/src/task-board/goal-seek-loop.ts:66`) | 2 / 1 / 0 |
| `afterDrain` | Deleted: no users | Goal seek (`goal-seek-loop.ts:94, 494`) | 1 / 4 / 0 |
| `afterPlan` | A hook the plan declares, or the block placed directly | Workforce's planning (`workforce/src/conversation-board/plan.ts:271, 499`) | 2 / 0 / 0 |
| `onEvaluationFailed` | A hook the fit check declares, or the block placed directly | `workforce/src/fit-check.ts:83, 125` | 2 / 0 / 0 |
| `onRouted` | A hook the settled-task entry declares | `workforce/src/conversation-board/task-settled.ts:154, 474` | 2 / 0 / 0 |
| `filterBlock`, `formatBlock` | Recall's `filter` and `format` replaceable steps | `memory/src/tools/types.ts:159, 167`, `recall-tool.ts` | 5 / 4 / 0 |
| A pattern's block options (`planner`, `stepExecutor`, `evaluator`, `replanner`, `synthesizer`, `reviewer`, `judge`, `referee`, `moderator`, `controller`, `worker`, `block`) | The same names under `steps`, if decision 2 lands that way | 20 options across 7 pattern factories in `packages/patterns/src/*/index.ts` | 7 declaring files; callers not counted, since names like `synthesizer:` match unrelated code (36 files) |

## Decisions

- [ ] **One rule for block-taking factory options.** Open; decision 1.
- [ ] **The config door's spelling: a `steps` map or named options.** Open; decision 2.
- [ ] **A second fill: refuse, or the app's wins.** Open; decision 3.
- [ ] **Build it all now, or each door with the job that needs it.** Open; decision 4.
- [ ] **The name.** Recommend replaceable step, `defineStep`, `steps`. Open until the owner reads the naming debate.
- [X] **A replaceable step is not a hook.** Decided (owner, Dec 9): hooks stay taps.
- [X] **A handler raising a hook and branching on the result.** Rejected: breaks the rule that handlers don't run blocks, and hides control flow.
- [X] **A default is a block, a value, or nothing (required).** Decided with the owner's framing; "nothing" covers goal seek's mandatory judge.
- [X] **The same three doors as hooks, resolved at build.** Decided (owner, Dec 9).
- [X] **Shown in the trace like any step.** Decided (owner, Dec 9).
- [ ] **Request-end verdicts stay what they are.** Recommend yes: no chain position, one is added at run time, and the other has no outside filler. What would change it: an app or kit that needs to fail a request at its end.
- [X] **Hook fills with a condition stay hooks-only.** A replaceable step's "off" is its default.
- [ ] **A transform hook.** Punted indefinitely: adapters and replaceable steps cover the cases found.

### Need your sign-off

#### 1. Factory options: make them doors of the new step, or leave them as they are?

**Plain terms.** About thirty places in our packages already let a caller swap in a block: a pattern's planner, goal seek's judge, a block to run after each pass. Each is its own option, with its own rules, and only the person building the flow can use it. Replaceable steps do the same job and also let kits and capabilities reach it. If both stay, there are two ways to swap a step, and authors have to guess which one a package used.

**The trade-off.** Making every such option the config door of a replaceable step or a hook gives one way to do the job, a checked output shape and a trace label for all of them. It costs a pass over every pattern and four Workforce and orchestration factories. Leaving them alone costs nothing now and leaves two ways forever.

**My recommendation.** Adopt the rule: a factory takes a block only as a fill of a hook or replaceable step it declares. Convert each factory when it's next touched, and the patterns in one change, since they're one package.

**What would change my mind.** If patterns are on their way out (goal seek's after-drain option was kept "until patterns go"), convert only what survives.

**What being wrong costs.** Medium. The rule is cheap to state and hard to retrofit once more options pile up.

#### 2. The config door's spelling: a `steps` map, or keep named options?

**Plain terms.** A caller fills a pattern's planner today with `planner: myPlanner`. Under the model that's the config door of a replaceable step. It could stay spelled that way, or move under `steps: { planner: myPlanner }`, the way hook fills sit under `hooks`.

**The trade-off.** A `steps` map reads the same in every factory and matches the kit slot's key, so a reader knows at a glance what's a swappable step. It breaks every caller that names a pattern option. Named options break nothing and keep the difference invisible.

**My recommendation.** The `steps` map, with each old name refused by name. We're before 1.0, and the callers are mostly ours.

**What would change my mind.** Outside users who depend on the pattern options by name.

**What being wrong costs.** Low. Either spelling can move later, at the cost of one more rename.

#### 3. Two fills for one step: refuse at build, or let the app's win?

**Plain terms.** The review kit fills the judge, and the support desk wants its own. Either the app must first switch off the kit's judge, or the app's quietly wins.

**The trade-off.** Refusing makes every override visible at the app's own call, the way kit slots already work, and costs one extra word there. Letting the app win is shorter, but a kit's judge can then vanish with nothing in the app's code saying so, and two kits that both fill the step still need a rule.

**My recommendation.** Refuse, naming both fillers. The app drops the kit's fill with `without`.

**What would change my mind.** Apps routinely overriding many steps at once, where a single "the app's fill wins" line would be clearer than a list of drops.

**What being wrong costs.** Low to medium. Loosening a refusal later is easy; tightening a silent override later breaks apps.

#### 4. Build all three doors now, or each with the job that needs it?

**Plain terms.** Today nobody outside a flow's builder wants to fill one of its steps. The judge is the first case we expect. We can build config, capability and kit doors together, or build the step with the config door first and add the others when a real judge arrives.

**The trade-off.** All at once is one design pass and matches hooks' three doors from day one. A door with no user is surface we maintain without a test from real use.

**My recommendation.** The model and the rule now, the step and its config door first, proved by converting goal seek's required judge. The kit door ships with the first kit judge in Workforce's answer run, and the capability door with the first capability that needs it. The hooks work did it the same way: each door shipped with the job that needed it.

**What would change my mind.** A judge kit already planned for the next release.

**What being wrong costs.** Low. The doors are additive.

## Where today's code differs

Read on `main` at d3c23f73.

| Target | Today |
|--|--|
| A replaceable step is declared, with an input, an expected output and a default | No such declaration. The nearest shape is a factory option typed `BlockDefinition<any, any>` with a `??` default (`patterns/src/plan-and-execute/index.ts:110-137, 625-662`) |
| The expected output is declared and checked | Options are untyped; the contract lives in comments (`memory/src/tools/types.ts:156-167`). No pattern checks a supplied block's output |
| The default is a block, a value, or nothing (required) | Defaults are blocks built inline (`plan-and-execute/index.ts:625-662`). `synthesizer: false` skips synthesis and returns a different shape (`plan-and-execute/index.ts:133-137, 655-656`; also `debate`, `round-robin`, `routedSpecialists`, `supervisor`'s `reviewer`). Goal seek's judge is mandatory and accepts a plain function (`orchestration/src/task-board/goal-seek-loop.ts:66-69, 96`) |
| One fill, through config, a capability or a kit slot | Only the caller who constructs the factory can supply a block. Hooks have all three doors (`core/src/hooks/resolve.ts`, `docs/architecture/hooks.md`) |
| A second fill is refused at build | Nothing to refuse. Keyed kit slots refuse a key given twice and drop one with `without` (`core/src/kit/define-kit.ts:284, 371`, `docs/architecture/kits.md`) |
| The trace names who filled a step | A step shows under its block's name; nothing records where the block came from |
| A block option that runs as a tap is a hook fill | Four are plain options run with `.tap` or `.tapIf`: `afterDrain` (`goal-seek-loop.ts:94, 494`, no users), `afterPlan` (`workforce/src/conversation-board/plan.ts:271, 499`), `onEvaluationFailed` (`workforce/src/fit-check.ts:83, 125`), `onRouted` (`workforce/src/conversation-board/task-settled.ts:154, 474`) |
| Workforce's answer run has a judge step followed by a keep-or-revise router | It answers, then raises *answer completed* (`workforce/src/agent-worker-flow.ts:1373-1407`). A judge today would be a hook fill, which can't send the answer back, or a new option |
| A kit offers the steps others may fill | Workforce's kit has keyed, list and hooks slots only (`workforce/src/kit/workforce-kit.ts:199-203`) |
| Hooks stay taps | They are (`docs/architecture/hooks.md`, "How a point runs") |
| Transforms go through adapters | They do: input adapters in 17 places, output adapters in 4, model-output adapters in 7, across packages, Kitchen Sink and labs |
| Request-end verdicts stay apart | They are: spend through the session config's request-end slot (`core/src/types/request-end.ts:180`, `workforce/src/workers/installation.ts:1142`, `engine/src/execution/runAction.ts:2405`); the task check returns `{ fail }` from a hook the claiming request adds (`orchestration/src/task-board/task-request.ts:329-341`) |
