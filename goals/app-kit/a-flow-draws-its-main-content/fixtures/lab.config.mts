/**
 * The goal's Workstation: the lab's own host (`packages/workstation/host.mts`) over the folder
 * `fsdev dev` runs in, on a scripted model, with one plugin, `contracts`: a worker flow of its own,
 * `contracts-desk`, the teammate that runs on it (`workforce/`), and the screen that flow's teammates
 * open on.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { defineAgentWorkerFlow, workerFlow } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { openWorkstation } from "../../../../packages/workstation/host.mts";
import { workstation } from "../../../../packages/workstation/kit.mts";
import { workstationStore } from "../../../workstation-lab/lab.mts";

const contracts = defineKit({
  name: "contracts",
  requires: [workstation, workforce],
  contributes: () => ({
    [workforce.slots.workerFlows]: { "contracts-desk": workerFlow((installation) => defineAgentWorkerFlow({ installation, workerFlow: "contracts-desk", model: "test/scripted" })) },
    [workstation.slots.contentTabs]: { contracts: { title: "Contracts", flow: "contracts-desk", first: true, entry: new URL("./ui/desk.tsx", import.meta.url).href } },
  }),
  install: () => ({ flows: [] }),
});

const answer = (block: string | undefined) => ({ text: block === "memory/observe" ? JSON.stringify({ items: [] }) : block?.startsWith("agent-answer") ? "Acme needs sixty days." : "{}", finishReason: "stop" });
const model = (modelId: string, block?: string) => ({ modelId, generate: async () => answer(block), generateStep: async () => answer(block) });

const workdir = process.cwd();
const store = workstationStore(workdir);
mkdirSync(dirname(store), { recursive: true });

export default await openWorkstation({
  store,
  model: "test/scripted",
  userId: process.env.WORKSTATION_USER!,
  workdir,
  runsRoot: `${dirname(store)}/runs`,
  scriptedHarnessStepMs: 200,
  modelResolver: Object.assign(model, { resolveId: (id: string) => id }) as never,
  folders: { scopes: [{ path: fileURLToPath(new URL(".", import.meta.url)), scope: "folder" }], trusted: () => true },
  kits: [contracts()],
});
