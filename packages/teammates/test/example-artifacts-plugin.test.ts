/** The `artifacts` plugin in the real Teammates host: what is packed, its data, Maker's tools, and what another plugin adds to it. Its screens: `example-artifacts-ui.test.tsx`; its rules: `example-artifacts-rules.test.ts`. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createClient, viewRef } from "@flow-state-dev/client";
import { defineKit } from "@flow-state-dev/core";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { Artifact, Listed } from "../../../plugins/artifacts/ui/rules";
import { openTeammates } from "../host.mts";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel, type OpenedPlugin } from "./example-plugin-host";

const SLUG = "artifacts";
/** As source: its own packages are found through this one's, which is what the packed plugin gets from its host. Named in a variable because the plugin has no packages for the typecheck to follow. */
const KIT = "../../../plugins/artifacts/kit/index.ts";
const STORE = "../../../plugins/artifacts/kit/store.ts";
const MAKER = "artifacts.maker";
const TOOLS = ["listArtifacts", "readArtifact", "saveArtifact"];
type Answer = { ok: boolean; said?: string; id?: string; version?: number };

afterEach(closePlugins);

function using(app: Pick<OpenedPlugin, "client">, user = "alice") {
  const client = app.client(user);
  const view = async <T>(name: string, input = {}) => (await client.view(viewRef(SLUG, name), input as never)).value as T;
  const act = async (action: string, input = {}) => {
    const sent = await client.flow(SLUG).send(action, input, { sessionId: `test-${Math.random()}` });
    const done = await sent.result({ pollMs: 50 });
    if (done.status !== "completed") throw new Error(done.error?.message);
    return done.output as Answer;
  };
  const one = async (id: string) => (await view<{ artifact: Artifact | null }>("one", { id })).artifact;
  return {
    act,
    one,
    list: async () => (await view<{ artifacts: Listed[] }>("list")).artifacts,
    content: async (id: string, n: number) => (await view<{ text: string | null }>("content", { key: (await one(id))!.versions.find((version) => version.n === n)!.key })).text,
    save: (content: string, more = {}) => act("save", { title: "Weekly update", kind: "document", content, note: "", by: "", ...more }),
  };
}
async function turn(app: OpenedPlugin, worker: string, message: string) {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  const { requestId } = await workforce.send(session.id, message);
  const done = await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
  expect(done.status).toBe("completed");
  return session.id;
}

describe("artifacts plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("keeps every version of what is saved, for one user, over a restart", async () => {
    let app = await openPlugin(SLUG);
    const { id } = await using(app).save("# One");
    expect(await using(app).save("# Two", { artifact: id, note: "Second week" })).toMatchObject({ ok: true, id, version: 2 });

    app = await app.restart();
    const alice = using(app);
    expect(await alice.list()).toMatchObject([{ id, title: "Weekly update", n: 2 }]);
    expect([await alice.content(id!, 1), await alice.content(id!, 2)]).toEqual(["# One", "# Two"]);

    // Going back adds a version, so nothing is lost by it.
    expect(await alice.act("restore", { id, version: 1 })).toMatchObject({ ok: true, version: 3 });
    expect([await alice.content(id!, 2), await alice.content(id!, 3)]).toEqual(["# Two", "# One"]);

    const bob = using(app, "bob");
    expect(await bob.list()).toEqual([]);
    expect(await bob.one(id!)).toBeNull();
    expect(await bob.act("remove", { id })).toMatchObject({ ok: false });
    expect(await alice.list()).toHaveLength(1);
  });

  it("keeps the new version when the content of the one it pushes out won't go", async () => {
    const { save } = (await import(/* @vite-ignore */ STORE)) as { save: (ctx: unknown, kinds: string[], one: object) => Promise<{ id: string }> };
    const texts = new Map<string, { text: string }>();
    const artifacts = { state: { artifacts: [] as Artifact[] }, updateState: async (next: (now: unknown) => unknown) => void (artifacts.state = (await next(artifacts.state)) as typeof artifacts.state) };
    const artifactContent = {
      getOptional: async (key: string) => (texts.has(key) ? { state: texts.get(key)! } : undefined),
      upsert: async (key: string, state: { text: string }) => void texts.set(key, state),
      delete: async (key: string) => {
        if (key === first) throw new Error("The disk is busy.");
        texts.delete(key);
      },
    };
    const keep = (n: number, artifact?: string) => save({ resources: { artifacts, artifactContent } }, ["document"], { artifact, title: "Report", kind: "document", content: `# ${n}`, note: "", by: "", session: "", reply: "" });
    const { id } = await keep(1);
    const first = artifacts.state.artifacts[0]!.versions[0]!.key;
    for (let n = 2; n <= 31; n++) await keep(n, id);
    const kept = artifacts.state.artifacts[0]!.versions;
    expect(kept.some((version) => version.key === first)).toBe(false);
    expect(kept.map((version) => texts.get(version.key)?.text)).toContain("# 31");
  });

  it("says no in words, and keeps what was there", async () => {
    const { save, act, list } = using(await openPlugin(SLUG));
    const { id } = await save("# One");
    expect((await save("# One", { artifact: id })).said).toContain("Nothing changed");
    expect((await save("<svg/>", { artifact: id, kind: "drawing" })).said).toContain("same kind");
    expect((await save("just words", { kind: "app" })).said).toContain("no HTML");
    expect((await save("x".repeat(200_001))).said).toContain("200,000");
    expect((await save("# One", { kind: "statue" })).said).toContain('"statue"');
    expect((await act("restore", { id, version: 1 })).said).toContain("newest version already");
    expect(await list()).toMatchObject([{ id, n: 1 }]);
  });

  it("joins two artifacts into one history, and deletes all of it", async () => {
    const { save, act, list, content, one } = using(await openPlugin(SLUG));
    const first = (await save("# Week 1")).id!;
    const second = (await save("# Week 2")).id!;
    expect(await act("moveInto", { id: second, into: first })).toMatchObject({ ok: true });
    expect(await list()).toMatchObject([{ id: first, n: 2 }]);
    expect(await content(first, 2)).toBe("# Week 2");
    await act("remove", { id: first });
    expect(await one(first)).toBeNull();
  });

  it("shows a sample that goes in one step, and by itself when something real is saved", async () => {
    const { save, act, list } = using(await openPlugin(SLUG));
    await act("loadSample");
    expect((await list()).map((one) => one.sample)).toEqual([true, true, true, true]);
    await act("clearSample");
    expect(await list()).toEqual([]);
    await act("loadSample");
    await save("# Real");
    expect(await list()).toMatchObject([{ title: "Weekly update", sample: false }]);
  });

  it("lets Maker save and change an artifact, and gives those tools to nobody else", async () => {
    const steps = [callTool("saveArtifact", { artifact: "", newest: 0, kind: "document", title: "Brief", note: "", content: "# Brief" }), say("Made it."), say("Hello.")];
    const { resolver, calls } = scriptedModel(steps);
    const app = await openPlugin(SLUG, { model: resolver });
    const session = await turn(app, MAKER, "Write a brief");
    const { list, content, one } = using(app);
    const [brief] = await list();
    expect(brief).toMatchObject({ title: "Brief", by: MAKER, sessions: [session], n: 1 });
    expect(calls[0]!.tools).toEqual(expect.arrayContaining(TOOLS));

    await turn(app, "teammates.writer", "Hi");
    expect(calls[2]!.tools.filter((tool) => TOOLS.includes(tool))).toEqual([]);

    steps.push(callTool("readArtifact", { artifact: brief!.id, version: 0 }), callTool("saveArtifact", { artifact: brief!.id, newest: 1, kind: "document", title: "", note: "Made it shorter", content: "# Short" }), say("Shorter now."));
    await turn(app, MAKER, "Shorter");
    // What it read reached the model, and the version it was read from is untouched.
    expect(calls[4]!.prompt).toContain("# Brief");
    expect([await content(brief!.id, 1), await content(brief!.id, 2)]).toEqual(["# Brief", "# Short"]);
    expect((await one(brief!.id))!.versions[1]!.note).toBe("Made it shorter");
  });

  it("sends Maker back to the newest version when someone saved while it worked, and finds words inside", async () => {
    const steps: ReturnType<typeof say>[] = [];
    const { resolver, calls } = scriptedModel(steps);
    const app = await openPlugin(SLUG, { model: resolver });
    const { save, content, one } = using(app);
    const { id } = await save("# Brief");
    await save("# Brief\r\n\r\nMy own line", { artifact: id });
    const late = { artifact: id!, kind: "document", title: "", note: "Shorter", content: "# B" };
    steps.push(callTool("saveArtifact", { ...late, newest: 1 }), callTool("saveArtifact", { ...late, newest: 2, content: "# B\n\nMy own line" }), say("Done."));
    await turn(app, MAKER, "Shorter");
    expect(calls[1]!.prompt).toContain("Not saved. Its newest version is 2, not 1");
    expect([(await one(id!))!.versions.length, await content(id!, 2), await content(id!, 3)]).toEqual([3, "# Brief\n\nMy own line", "# B\n\nMy own line"]);
    expect((await app.client().view(viewRef(SLUG, "search"), { words: "OWN line" } as never)).value).toEqual({ places: { [id!]: "# B My own line" } });
  });

  it("builds every screen it adds", async () => {
    const app = await openPlugin(SLUG);
    for (const [slot, key] of [["pages", "artifacts"], ["sidebars", "artifacts"], ["panelTabs", "artifacts"], ["replyButtons", "artifacts/keep"]] as const) {
      const fill = (await app.fills(slot)).find((one) => one.key === key);
      expect(fill?.url).toBeDefined();
      expect(fill!.error).toBeUndefined();
    }
  });

  it("lets another plugin add tables, say, and a panel, and save without undoing somebody's newer version", async () => {
    const root = mkdtempSync(join(tmpdir(), "artifacts-table-"));
    const entry = join(root, "table.tsx");
    writeFileSync(entry, "export default function Table({ content }) { return <table><tbody>{content.split('\\n').map((line) => <tr key={line}><td>{line}</td></tr>)}</tbody></table>; }");
    const { default: artifacts } = (await import(/* @vite-ignore */ KIT)) as { default: ReturnType<typeof defineKit> };
    const table = defineKit({
      name: "tables",
      requires: [{ kitName: "artifacts", slots: { kinds: "artifacts.kinds", beside: "artifacts.beside" } }],
      contributes: () => ({ "artifacts.kinds": { table: { title: "Table", extension: "csv", mime: "text/csv", about: "Comma-separated values, one record a line.", entry } }, "artifacts.beside": { sums: { title: "Sums", kind: "table", entry } } }),
      install: () => ({ flows: [] }),
    });
    const app = await openTeammates({ store: join(root, "teammates.sqlite"), model: "openai/gpt-6-luna", userId: "alice", workdir: root, runsRoot: join(root, "runs"), modelResolver: scriptedModel([]).resolver, kits: [artifacts({}), table({})] });
    try {
      const fetcher = createInProcessFetch(app as never) as unknown as typeof fetch;
      const client = createClient({ userId: "alice", baseUrl: "", fetcher });
      const { save, list } = using({ client: () => client });
      const { id } = await save("a,b", { kind: "table" });
      expect(await save("a,b,c", { kind: "table", artifact: id, newest: 1 })).toMatchObject({ ok: true, version: 2 });
      expect(await save("a,b,d", { kind: "table", artifact: id, newest: 1 })).toMatchObject({ ok: false });
      expect(await list()).toMatchObject([{ kind: "table" }]);
      const fills = (await client.view(viewRef("app-ui", "fills"), { slot: "artifacts.kinds" } as never)).value;
      expect(fills).toMatchObject([{ key: "table", title: "Table", url: expect.any(String), fields: { extension: "csv" } }]);
      expect((await client.view(viewRef("app-ui", "fills"), { slot: "artifacts.beside" } as never)).value).toMatchObject([{ key: "sums", title: "Sums", url: expect.any(String), fields: { kind: "table" } }]);
    } finally {
      await (app as unknown as { dispose?: () => Promise<void> }).dispose?.();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
