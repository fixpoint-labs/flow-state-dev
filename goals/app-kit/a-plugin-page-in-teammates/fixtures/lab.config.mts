/**
 * The goal's Teammates: the lab's own host (`packages/teammates/host.mts`) over the folder
 * `fsdev dev` runs in, on a scripted model, with one plugin, `contracts`: a page of contracts, the
 * sidebar that lists them and opens it, and a flow that keeps which ones are approved and counts
 * the rest for the tab. A second, `library`, only adds pages.
 */
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineFlow, defineKit, defineResource, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { openTeammates } from "../../../../packages/teammates/host.mts";
import { teammates } from "../../../../packages/teammates/kit.mts";
import { teammatesStore } from "../../../teammates-lab/lab.mts";
import { CONTRACTS } from "./ui/contracts.ts";

const ui = (name: string) => new URL(`./ui/${name}.tsx`, import.meta.url).href;

const approved = defineResource({ scope: "user", flowIsolation: false, stateSchema: z.object({ ids: z.array(z.string()) }), default: { ids: [] } });
const resources = { approved };

const approve = handler({
  name: "approve",
  inputSchema: z.object({ id: z.string() }),
  outputSchema: z.object({ id: z.string() }),
  resources,
  execute: async ({ id }, ctx) => {
    await ctx.resources.approved.updateState((state) => ({ ids: [...state.ids.filter((had) => had !== id), id] }));
    return { id };
  },
});
const list = defineView({
  scope: "user",
  description: "The approved contracts.",
  block: handler({ name: "list", inputSchema: z.object({}), outputSchema: z.array(z.string()), resources, execute: (_input, ctx) => [...ctx.resources.approved.state.ids] }),
});
const waiting = defineView({
  scope: "user",
  description: "How many contracts wait for approval.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources, // A contract dropped in the folder waits too: a count that depends on something outside the store.
    execute: (_input, ctx) => CONTRACTS.length + (existsSync(join(process.cwd(), "new-contract.pdf")) ? 1 : 0) - ctx.resources.approved.state.ids.length }),
});

const contracts = defineKit({
  name: "contracts",
  requires: [teammates],
  contributes: () => ({
    [teammates.slots.pages]: { contracts: { title: "Contracts", entry: ui("contracts-page") } },
    [teammates.slots.sidebars]: { contracts: { title: "Contracts", icon: "file-text" as const, opens: "contracts", waiting: "contracts/waiting", entry: ui("contracts-sidebar") } },
  }),
  install: () => ({ flows: [defineFlow({ kind: "contracts", actions: { approve: { inputSchema: approve.inputSchema, block: approve } }, views: { list, waiting } })({ id: "contracts" })] }),
});

/** Eight more plugins' pages, so that a short window can't fit every tab. */
const PAGES = [["policies", "Policies", "scale"], ["invoices", "Invoices", "receipt"], ["reviews", "Reviews", "clipboard-check"], ["research", "Research", "flask"], ["roadmap", "Roadmap", "route"], ["interviews", "Interviews", "quote"], ["incidents", "Incidents", "bell"], ["glossary", "Glossary", "book-open"]] as const;
const library = defineKit({
  name: "library",
  requires: [teammates],
  contributes: () => ({ [teammates.slots.pages]: Object.fromEntries(PAGES.map(([key, title, icon], at) => [key, { title, icon, order: 200 + at, entry: ui("contracts-page") }])) }),
  install: () => ({ flows: [] }),
});

const answer = (block: string | undefined) => ({ text: block === "memory/observe" ? JSON.stringify({ items: [] }) : block?.startsWith("agent-answer") ? "Done." : "{}", finishReason: "stop" });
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
  kits: [contracts(), library()],
});
