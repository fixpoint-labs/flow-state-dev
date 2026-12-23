/**
 * The goal's Teammates: the lab's own host (`packages/teammates/host.mts`) over the folder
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
import { openTeammates } from "../../../../packages/teammates/host.mts";
import { teammates } from "../../../../packages/teammates/kit.mts";
import { teammatesStore } from "../../../teammates-lab/lab.mts";

const contracts = defineKit({
  name: "contracts",
  requires: [teammates, workforce],
  contributes: () => ({
    [workforce.slots.workerFlows]: { "contracts-desk": workerFlow((installation) => defineAgentWorkerFlow({ installation, workerFlow: "contracts-desk", model: "test/scripted" })) },
    [teammates.slots.contentTabs]: { contracts: { title: "Contracts", flow: "contracts-desk", first: true, entry: new URL("./ui/desk.tsx", import.meta.url).href } },
  }),
  install: () => ({ flows: [] }),
});

const answer = (block: string | undefined) => ({ text: block === "memory/observe" ? JSON.stringify({ items: [] }) : block?.startsWith("agent-answer") ? "Acme needs sixty days." : "{}", finishReason: "stop" });
const model = (modelId: string, block?: string) => ({ modelId, generate: async () => answer(block), generateStep: async () => answer(block) });

const workdir = process.cwd();
const store = teammatesStore(workdir);
mkdirSync(dirname(store), { recursive: true });

export default await openTeammates({
  store,
  model: "test/scripted",
  userId: process.env.TEAMMATES_USER!,
  workdir,
  runsRoot: `${dirname(store)}/runs`,
  scriptedHarnessStepMs: 200,
  modelResolver: Object.assign(model, { resolveId: (id: string) => id }) as never,
  folders: { scopes: [{ path: fileURLToPath(new URL(".", import.meta.url)), scope: "folder" }], trusted: () => true },
  kits: [contracts()],
});
