/**
 * The goal's host: the Workstation lab's own host (`packages/workstation/host.mts`) on its own
 * workers and the scripted coder, served on `GOAL_PORT`, with only the model scripted: a teammate
 * told `FILE <json>` calls `createTask` with exactly that, on its own turn, and then ends it.
 * `GOAL_LAND_ON` is the folder's `codingLandOn`.
 *
 * Run by `run.mts`, which applies the control's patch to this process.
 */
import { serve } from "@flow-state-dev/node";
import type { ModelResolver } from "@flow-state-dev/core/types";
import * as contractModule from "../../../labs/test-support/contract.ts";
import { openWorkstation } from "../../../packages/workstation/host.mts";

// `contract.ts` sits under no `type: module` package, so tsx loads it as CommonJS: its functions
// are then on the default export, not named ones.
const { scriptedModels } = ((contractModule as { default?: typeof contractModule }).default ?? contractModule) as typeof contractModule;

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`host: ${key} is unset`);
  return value;
};

type Message = { role: string; content: string | { text?: string }[] };
const textOf = ({ content }: Message) => (typeof content === "string" ? content : content.map((part) => part.text ?? "").join(""));

const model = scriptedModels(
  {
    "agent-answer": ({ said }) => {
      const last = (JSON.parse(said) as Message[]).at(-1);
      const asked = last?.role === "user" ? /FILE (\{.*\})/s.exec(textOf(last)) : null;
      return asked === null ? { text: "Noted." } : { call: { name: "createTask", args: JSON.parse(asked[1]!) } };
    },
    "memory/observe": () => ({ output: { items: [] } }),
  },
  () => ({ text: "ok" }),
) as ModelResolver;

const state = await openWorkstation({
  store: need("GOAL_STORE"),
  model: "test/scripted",
  userId: need("GOAL_USER"),
  workdir: need("GOAL_WORKDIR"),
  runsRoot: need("GOAL_RUNS"),
  codingLandOn: need("GOAL_LAND_ON") as "pull-request" | "local-branch",
  scriptedHarnessStepMs: 50,
  modelResolver: model,
});
const handle = await serve(await (state as unknown as { getRouter(): Promise<never> }).getRouter(), {
  port: Number(need("GOAL_PORT")),
  host: "127.0.0.1",
  handleSignals: true,
  shutdownGraceMs: 200,
});
console.log(`ready on ${handle.port}`);
