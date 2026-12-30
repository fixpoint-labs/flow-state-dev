/**
 * Saves a text entry with the code from before a resource could hold a file:
 * the framework is loaded from that commit's own tree (`OLD_ROOT`), over the
 * SQLite file the servers open next.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(join(process.env.OLD_ROOT!, "goals", "package.json"));
const load = (name: string) => import(pathToFileURL(require.resolve(name)).href) as Promise<Record<string, any>>;
const [{ defineFlow, defineResourceCollection, handler }, { createFlowState, createInProcessFetch }, { createClient }, { sqliteStores }, { z }] = await Promise.all(
  ["@flow-state-dev/core", "@flow-state-dev/engine", "@flow-state-dev/client", "@flow-state-dev/store-sqlite", "zod"].map(load),
);

const mine = defineResourceCollection({ pattern: "mine/**", scope: "user", stateSchema: z.object({ note: z.string().default("") }) });
const write = handler({
  name: "write",
  inputSchema: z.object({ key: z.string(), text: z.string() }),
  resources: { mine },
  execute: async ({ key, text }: { key: string; text: string }, ctx: any) => {
    const ref = await ctx.resources.mine.getOrCreate(key);
    if (typeof ref.writeFile === "function") throw new Error("OLD_ROOT is not a tree from before writeFile");
    await ref.writeContent(text);
    return { ok: true };
  },
});
const { userId, orgId, key, text } = JSON.parse(process.env.BEFORE!) as Record<string, string>;
const app = createFlowState({
  flows: [defineFlow({ kind: "before", resources: { mine }, actions: { write: { block: write } } })()],
  resolvePrincipal: () => ({ userId, orgId }),
  stores: { default: { primary: sqliteStores({ filename: process.env.GOAL_DB! }) } },
});
await app.ready();
const client = createClient({ userId, fetcher: createInProcessFetch(app) });
const sent = await client.flow("before").send("write", { key, text }, { sessionId: "before" });
const { status, error } = await sent.result();
await app.dispose();
if (status !== "completed") throw new Error(`the old code did not save the text: ${status} ${error?.message ?? ""}`);
process.exit(0);
