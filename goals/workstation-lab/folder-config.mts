/**
 * What the goals' own `lab.config.mts` files share: the lab's host
 * (`packages/workstation/host.mts`) over the folder `fsdev dev` runs in, its
 * store where `flow-state start` keeps one, and a scripted model. Apart from
 * `lab.mts`, which the runners import, since this loads the whole host.
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { openWorkstation, type WorkstationOptions } from "../../packages/workstation/host.mts";
import { workstationStore } from "./lab.mts";

/** The lab's host for `WORKSTATION_USER` over this process's folder, with the goal's own options. */
export function openFolderWorkstation(own: Partial<WorkstationOptions>) {
  const userId = process.env.WORKSTATION_USER;
  if (userId === undefined || userId === "") throw new Error("lab config: WORKSTATION_USER is unset");
  const workdir = process.cwd();
  const store = workstationStore(workdir);
  mkdirSync(dirname(store), { recursive: true });
  return openWorkstation({ store, model: "test/scripted", userId, workdir, runsRoot: join(dirname(store), "runs"), scriptedHarnessStepMs: 200, ...own });
}

type Asked = { messages?: { role: string }[] };

/** A model that answers a teammate's turn with `reply`'s step, given the turn's messages, and every other call with nothing to add. */
export function scriptedModel(reply: (messages: { role: string }[]) => object) {
  const answer = async (block: string | undefined, o: Asked) => {
    if (block?.startsWith("agent-answer") === true) return reply(o.messages ?? []);
    return { text: block === "memory/observe" ? JSON.stringify({ items: [] }) : "{}", finishReason: "stop" };
  };
  const model = (modelId: string, block?: string) => ({ modelId, generate: (o: Asked) => answer(block, o), generateStep: (o: Asked) => answer(block, o) });
  return Object.assign(model, { resolveId: (id: string) => id }) as never;
}
