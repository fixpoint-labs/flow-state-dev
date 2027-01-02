/**
 * The goal's Workstation: the lab's own host (`packages/workstation/host.mts`) over the folder
 * `fsdev dev` runs in, on a scripted model, with one plugin, `contracts`: a worker flow of its own,
 * `contracts-desk`, the teammate that runs on it (`workforce/`), and the screen that flow's teammates
 * open on.
 */
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { defineAgentWorkerFlow, workerFlow } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { workstation } from "../../../../packages/workstation/kit.mts";
import { openFolderWorkstation, scriptedModel } from "../../../workstation-lab/folder-config.mts";

const contracts = defineKit({
  name: "contracts",
  requires: [workstation, workforce],
  contributes: () => ({
    [workforce.slots.workerFlows]: { "contracts-desk": workerFlow((installation) => defineAgentWorkerFlow({ installation, workerFlow: "contracts-desk", model: "test/scripted" })) },
    [workstation.slots.contentTabs]: { contracts: { title: "Contracts", flow: "contracts-desk", first: true, entry: new URL("./ui/desk.tsx", import.meta.url).href } },
  }),
  install: () => ({ flows: [] }),
});

export default await openFolderWorkstation({
  modelResolver: scriptedModel(() => ({ text: "Acme needs sixty days.", finishReason: "stop" })),
  folders: { scopes: [{ path: fileURLToPath(new URL(".", import.meta.url)), scope: "folder" }], trusted: () => true },
  kits: [contracts()],
});
