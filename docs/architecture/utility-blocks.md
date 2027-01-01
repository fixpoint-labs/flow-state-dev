# Utility Blocks

Utility blocks are pre-built factories that wrap the core block primitives (generator, handler, sequencer, router) into specialized mixins. Each utility returns a standard `BlockDefinition` — composable in sequencers, routers, and flows like any other block.

They are not a new block kind. The factory picks one of the existing kinds and fills in the prompt, schema, and wiring that every call site would otherwise repeat.

## The idea in 30 seconds

```ts
import { utility, sequencer } from "@flow-state-dev/core";
import { z } from "zod";

const summarize = utility.summarizer({
  name: "brief-summary",
  granularity: "brief",
});

const analyze = utility.analyzer({
  name: "quality-check",
  criteria: ["accuracy", "completeness"],
});

const pipeline = sequencer({
  name: "review-pipeline",
  inputSchema: z.object({ document: z.string() }),
})
  .map((input) => input.document)
  .step(summarize)
  .step(analyze);
```

Every utility factory accepts a `name` (required) and returns a block that can be chained via `.step()`, composed in `.parallel()`, or used as a router route. Generator-based utilities accept an optional `model` and an optional `outputSchema` to override the default output shape.

## Utility catalog

| Utility | Kind | Category | Purpose |
|-------|------|----------|---------|
| `contextReducer` | generator | Context & Memory | Reduce context via distill, denoise, or compress strategies |
| `memoryExtractor` | generator | Context & Memory | Extract durable memory candidates from interactions |
| `decomposer` | generator | Planning & Decomposition | Break broad requests into executable subtasks |
| `summarizer` | generator | Synthesis & Output | Summarize input at configurable granularity levels |
| `combiner` | handler | Synthesis & Output | Deterministically merge artifacts (no LLM) |
| `analyzer` | generator | Evaluation | Evaluate artifacts against structured criteria |
| `outsideTextCheck` | handler | Evaluation | Ask an evaluation model whether a text from outside is trying to misuse the agent about to read it, and give the line to put beside it |
| `intentClassifier` | generator | Routing | Classify input into a bounded category set for downstream routing |
| `intentRouter` | sequencer | Routing | Pre-wired classifier + router for classification-driven branching |
| `keyedRouter` | router | Routing | Pick a block from a `Record` by string key (no LLM) |
| `cascadingRouter` | sequencer | Routing | A tree of evaluator choice questions with confidence gates; anything unsure goes to one `ambiguous` block |
| `upsertResource` | handler | Resources | Get-or-create + patch a resource collection instance (no LLM) |
| `sessionTitleGenerator` | sequencer | Session | Generate a session title from recent conversation messages |

The table tracks `packages/core/src/utility/index.ts` — thirteen factories. Per-utility config, default models, output schemas, and worked examples live in
[Core Utilities](../../apps/docs/docs/patterns/utility-blocks/core.md).

## Kind boundaries

| Kind | Factories | Why this kind |
|------|-----------|---------------|
| generator | `contextReducer`, `memoryExtractor`, `decomposer`, `summarizer`, `analyzer`, `intentClassifier` | One model call, structured output |
| handler | `combiner`, `upsertResource` | Deterministic work, no model |
| sequencer | `intentRouter`, `cascadingRouter`, `sessionTitleGenerator` | Compose other blocks |
| handler over the evaluator's call | `outsideTextCheck` | One yes/no question to an evaluation model, a piece of the text at a time. Its `read` and `warn` run the same check where there is no block to run in, such as a Claude Code callback or the hook Codex and Cursor start |
| router | `keyedRouter` | Dispatch by string key, no model |

`intentRouter` is the load-bearing composition example: it compiles to a sequencer that runs `intentClassifier` and then a `router`. Use the classifier alone when the classification itself is a value the next step needs to inspect or transform.

`cascadingRouter` compiles each level of its tree into an evaluator step, a gate step and a `router` whose selector only reads the gate's verdict, so resume replays the recorded answer instead of asking the model again.

`outsideTextCheck` never holds a text. A host builds it once and passes it as `outsideText` to whatever reads from outside: `operatorGitHub`, `fetch`, `search`, `crawl`, `createBashTool`, `createMcpManager`, `claudeCodeAgent`, `codexAgent`, `cursorAgent` and their harnesses. A new way for outside text to reach a model takes the same option.

| The check found | The reader gets | The user sees |
|---|---|---|
| Clear | What it got before | Nothing |
| Flagged: a score of 0.5 or more, too long to check in full, or refused by the check's model | The warning; a delivery's text is quoted too | An `outside-text` data line with the score or reason, the source and the author |
| Unchecked: no model answered | A line saying so | The same data line, with the error |

## Key properties

- Access via `utility.<name>(config)` from `@flow-state-dev/core`. Every factory is also a named export.
- Generator-based utilities accept a `model` override; defaults live in [Core Utilities](../../apps/docs/docs/patterns/utility-blocks/core.md#default-models).
- Handler- and router-based utilities take no `model`, except `outsideTextCheck`, which requires one or a list tried in order.
- Every generator utility accepts an `outputSchema` override. Most also publish their default schema as a named Zod export: `contextReducerCompressOutputSchema` / `contextReducerDenoiseOutputSchema` / `contextReducerDistillOutputSchema` (one per mode), `memoryExtractorOutputSchema`, `summarizerOutputSchema`, `decomposerOutputSchema`, `analyzerOutputSchema`, plus the handler-side `combinerOutputSchema`.
- `intentClassifier` is the exception — its default schema is built from the `categories` you pass, so there is no static schema to import. Derive the shape from the factory's return type, or pass your own `outputSchema`.
- Generator utilities serialize a non-string `user` input as 2-space JSON before it reaches the model.

## Imports

```ts
import { utility } from "@flow-state-dev/core";

const block = utility.summarizer({ name: "summary" });
```
