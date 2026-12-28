---
title: Make it yours
type: start
description: Add a worker, rewrite its brief, then run one of the app's flows from the terminal and read the same run in the DevTool.
---

import Figure from "@site/src/components/Figure";
import OneChange from "./figures/one-change-three-places.svg";

# Make it yours

A Flow State app is a folder of files you own. You change it by editing a file and running it again, and you read what happened in a trail the run leaves behind.

The workers in the starter are the plainest case. A worker is an AI agent with a name and a brief, and the brief is a Markdown file. On this page you add a worker to the Teammates starter, rewrite its brief, then run a worker's flow from the terminal and open the same run in the DevTool, the browser inspector that comes with `fsdev`. About ten minutes, after [Run a starter](./run-a-starter.md).

<Figure svg={OneChange} caption="One change, three places to see it" description={"Three columns joined by two arrows labelled RUNS and SHOWS. On the left, the edited WORKER.md for proofreader, with its last line, Begin every answer with AHOY, highlighted as the line you changed. In the middle, a dashed box for the terminal: fsdev run agent respond prints one JSON object per line and ends with a flow_complete line whose output is AHOY, hello! The dashed outline marks that this output lasts one action run. On the right, a hatched box for the DevTool, opened on the session make-it-yours, listing the stream of items and the trace of blocks, including agent-answer, which wrote AHOY, hello!. The hatching marks what outlives the request. Two notes say that the file, the run and the trace are one change seen three ways, and that the DevTool reads the run back from the app's store."} />

## Add a worker

A folder with a `WORKER.md` in it is a worker. Its `WORKER.md` is the worker's brief: settings between `---` fences, and below the second fence the instructions the worker is given.

Your own workers go in `.flow-state/workforce/`, beside the starter's team. Make one at the root of your clone:

```md title=".flow-state/workforce/teams/teammates/workers/proofreader/WORKER.md"
---
name: Proofreader
description: Fixes spelling and grammar and says what it changed.
---

Return the corrected text, then one line saying what you changed.
```

`description` is the only setting the file needs. The [`WORKER.md` reference](../reference/worker-md.md) lists the rest. The app reads this folder only once you trust it, so if you skipped that in [Run a starter](./run-a-starter.md), run it first:

```bash
pnpm --filter @flow-state-dev/teammates fsdev init --trust
```

The worker's id is the team folder and its own folder joined by a dot, `teammates.proofreader`. A folder name the starter's team already uses is taken, so pick a new one. Restart the app and the team has a new worker.

## Rewrite its brief

Add a last line to the instructions:

```text
Begin every answer with AHOY.
```

Save it. A running app read the workforce folders once, when it started, so restart it before the worker follows the new brief. `fsdev run`, used below, is a new process every time, so its next run reads the saved file. Either way, the proofreader opens its next answer with AHOY.

The edit reaches every user of the app, except one who has edited that worker inside the app: that user keeps their own copy. [Workers](../concepts/workers.md) explains the copies.

## Look underneath: run one flow from the terminal

A flow is a self-contained part of the app's backend that a worker runs on, and an action is one thing you can ask it to do. `agent` is the built-in flow, and `respond` is its action for a message. From the root of your clone, pointing at the starter's config:

```bash
pnpm fsdev run agent respond \
  --config packages/teammates/fsdev.config.mts \
  --session make-it-yours \
  --seed-session '{"workerId":"teammates.proofreader"}' \
  -i '{"message":"helo!"}'
```

`fsdev run` runs the action inside the command, with no server and no browser, and a model call needs your provider key. A session is the record a flow keeps of a run of requests, and `--session` names it so you can find it again. `--seed-session` says which worker the session belongs to. A session of `agent` must name its worker when it is created, and the seed is read only then. Leave it off the first run and the run is refused with exit code 2, nothing stored. So is an id no worker has, such as `teammates.proofreeder`. To send a second message in the same conversation, pass `--session make-it-yours` again.

Stdout is one JSON object per line, and the last line is the result:

```text title="stdout"
{"type":"item_added", …}
…
{"type":"flow_complete","output":"AHOY, hello!", …}
```

## Watch the same run in the DevTool

The terminal output is gone once the command ends, but the run is not. `fsdev run` wrote its session and request to the app's own store, the one the DevTool reads. Start the app with `pnpm --filter @flow-state-dev/teammates dev` and open the address on the banner's `DevTool:` line. It reads `not served` until `pnpm build:assets` has run.

Work down the navigator: the flow `agent`, then the session `make-it-yours`, then the request. Or add `?session=make-it-yours` to the address. A run made while the page is open appears when you reload.

The Stream tab lists every item of the request, in order: each message, tool call and reply. The trace view lays them out as a timeline by block, the steps a flow is built from, with each block's input and output. `agent-answer` is the block that wrote the reply, and a generator's panel shows the system prompt the model saw.

The DevTool acts as one user, the one the app's config names as `devtool.userId`. A run made as a different user does not show. The [CLI reference](../reference/cli.md) has the details.

The DevTool's panels are covered in [Debug a run](../build/debug-a-run.md).

## Next

- [Workers](../concepts/workers.md): the file, each user's copy of a worker, and how to hire another.
- [Flows and actions](../concepts/flows-and-actions.md): what `agent` is made of, and how to write a flow of your own.
- [Debug a run](../build/debug-a-run.md): the DevTool's panels, and reading a trace to find what went wrong.
- [CLI reference](../reference/cli.md): every flag `fsdev run` and `fsdev dev` take.
