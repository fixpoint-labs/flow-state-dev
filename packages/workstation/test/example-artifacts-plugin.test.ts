/** The `artifacts` plugin in the real Workstation host: what is packed, its data, Maker's tools, and what another plugin adds to it. Its screens: `example-artifacts-ui.test.tsx`; its rules: `example-artifacts-rules.test.ts`. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient, viewRef } from "@flow-state-dev/client";
import { defineFlow, defineKit, dispatcher } from "@flow-state-dev/core";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { z } from "zod";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { Artifact, Listed } from "../../../plugins/artifacts/ui/rules";
import { modelBehind, type Template } from "../../../plugins/artifacts/ui/templates";
import { openWorkstation } from "../host.mts";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel, type OpenedPlugin } from "./example-plugin-host";

const SLUG = "artifacts";
/** As source: its own packages are found through this one's, which is what the packed plugin gets from its host. Named in a variable because the plugin has no packages for the typecheck to follow. */
const KIT = "../../../plugins/artifacts/kit/index.ts";
const STORE = "../../../plugins/artifacts/kit/store.ts";
const MAKER = "artifacts.maker";
const TOOLS = ["answerComments", "editArtifact", "listArtifacts", "makeFromTemplate", "readArtifact", "readTemplate", "saveArtifact", "searchArtifact"];
type Answer = { ok: boolean; said?: string; id?: string; version?: number };

afterEach(async () => {
  vi.unstubAllEnvs();
  await closePlugins();
});

/** Models that answer by name, and say who they are: `play` gets the model's id, the tools and the prompt of each call. */
function modelsBy(play: (id: string, tools: readonly string[], prompt: string) => GeneratorModelResult): ModelResolver {
  const of = (id: string): GeneratorModel => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => ({
      ...play(id, (options.tools ?? []).map((tool) => tool.name), options.messages.map((one: { content?: unknown }) => (typeof one.content === "string" ? one.content : JSON.stringify(one.content))).join("\n")),
      // As a provider answers: under a name of its own.
      resolvedIdentity: { actual: id.split("/").at(-1)!, requested: id },
    });
    return { modelId: id, generate: step, generateStep: step } as GeneratorModel;
  };
  return Object.assign((id: string) => of(id), { resolveId: (id: string) => id }) as ModelResolver;
}
const HELIUM = "google/gemini-helium";
const WORDS = { name: "Interactive diagram", use: "Showing how parts fit together", guide: "Boxes in lanes, with an inspector on the right." };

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
    view,
    one,
    list: async () => (await view<{ artifacts: Listed[] }>("list")).artifacts,
    content: async (id: string, n: number) => (await view<{ text: string | null }>("content", { key: (await one(id))!.versions.find((version) => version.n === n)!.key })).text,
    save: (content: string, more = {}) => act("save", { title: "Weekly update", kind: "document", content, note: "", by: "", ...more }),
  };
}
async function turn(app: OpenedPlugin, worker: string, message: string, before?: (session: string) => Promise<void>) {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  await before?.(session.id);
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

    const comment = { id: "c-1", on: (await alice.one(id!))!.versions.at(-1)!.key, quote: "One", place: { nth: 1, line: "x".repeat(5_000), under: "" }, text: "Say more" };
    expect(await alice.act("comment", { artifact: id, comment })).toMatchObject({ ok: true });
    const said = await alice.view<{ comments: { id: string; place: { line: string } }[] }>("comments", { id });
    expect(said.comments).toMatchObject([{ id: "c-1", text: "Say more" }]);
    expect(said.comments[0]!.place.line.length).toBeLessThanOrEqual(200);
    expect(await bob.view("comments", { id })).toMatchObject({ comments: [], rounds: [] });
    expect(await bob.act("comment", { artifact: id, comment: { ...comment, id: "c-2" } })).toMatchObject({ ok: false });
    expect(await bob.act("dropComment", { artifact: id, id: "c-1" })).toMatchObject({ ok: false });
    expect(await bob.act("sendComments", { artifact: id, ids: ["c-1"] })).toMatchObject({ ok: false });
    expect(await bob.act("undoChanges", { artifact: id, newest: 3, marks: [0] })).toMatchObject({ ok: false });
    expect(await alice.view("comments", { id })).toEqual(said);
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

    steps.push(callTool("readArtifact", { artifact: brief!.id, version: 0, from: 0 }), callTool("saveArtifact", { artifact: brief!.id, newest: 1, kind: "document", title: "", note: "Made it shorter", content: "# Short" }), say("Shorter now."));
    await turn(app, MAKER, "Shorter");
    // What it read reached the model, and the version it was read from is untouched.
    expect(calls[4]!.prompt).toContain("# Brief");
    expect([await content(brief!.id, 1), await content(brief!.id, 2)]).toEqual(["# Brief", "# Short"]);
    expect((await one(brief!.id))!.versions[1]!.note).toBe("Made it shorter");
  });

  it("makes a new artifact in the conversation the page opened for it, and goes on about it there", async () => {
    const steps = [callTool("saveArtifact", { artifact: "", newest: 0, kind: "document", title: "Brief", note: "", content: "# Brief" }), say("Made it."), say("Hello.")];
    const { resolver, calls } = scriptedModel(steps);
    const app = await openPlugin(SLUG, { model: resolver });
    const { act, view, one, list } = using(app);
    const session = await turn(app, MAKER, "Write a brief", async (id) => void (await act("talk", { session: id, text: "A brief", kind: "document" })));
    expect(calls[0]!.prompt).toContain("The user chose its kind: document.");
    const [brief] = await list();
    expect([(await one(brief!.id))!.chat, (await view<{ making: unknown[] }>("list")).making]).toEqual([session, []]);
    await turn(app, MAKER, "Shorter");
    expect(calls[2]!.prompt).toContain(`${brief!.id}, a document titled "Brief". Its newest version is 1.`);
    // Another window that opened a conversation too is sent to the first one, and nobody else has any.
    expect(await act("talk", { session: "s-late", artifact: brief!.id })).toMatchObject({ ok: true, session });
    expect(await using(app, "bob").act("talk", { session: "s-bob", artifact: brief!.id })).toMatchObject({ ok: false });
  });

  it("lets Maker fix one place in an app of any length it can hold, and refuses what doesn't fit", async () => {
    const steps: ReturnType<typeof say>[] = [];
    const { resolver, calls } = scriptedModel(steps);
    const app = await openPlugin(SLUG, { model: resolver });
    const { save, content, one, act } = using(app);
    // As long as the one that failed for real, with the mistake past the first part.
    const long = (size: number) => {
      const end = "\nconst total = ;\n</script>";
      let text = "<h1>Explainer</h1>\n<script>";
      for (let n = 1; text.length < size; n += 1) text += `\nconst part${n} = ${n};`;
      return text.slice(0, size - end.length) + end;
    };
    const broken = long(66_257);
    const { id } = await save(broken, { kind: "app" });
    const change = { artifact: id!, newest: 1, note: "Fixed the total", changes: [{ find: "const total = ;", replace: "const total = '$&';" }] };
    steps.push(
      callTool("readArtifact", { artifact: id!, version: 0, from: 0 }),
      callTool("searchArtifact", { artifact: id!, version: 0, words: "", line: broken.split("\n").length - 1 }),
      callTool("searchArtifact", { artifact: id!, version: 0, words: "const total", line: 0 }),
      callTool("editArtifact", { ...change, changes: [{ find: "const part", replace: "let part" }] }),
      callTool("editArtifact", { ...change, changes: [...change.changes, { find: "nowhere", replace: "" }] }),
      callTool("editArtifact", change),
      callTool("editArtifact", { ...change, changes: [{ find: "Explainer", replace: "Late" }] }),
      say("Fixed."),
    );
    await turn(app, MAKER, "Fix this problem");
    const next = Number(/of 66257\. To read on, pass (\d+) as/.exec(calls[1]!.prompt)?.[1]);
    expect(next).toBeGreaterThan(30_000);
    expect(calls[2]!.prompt).toMatch(/One place: line \d+, character \d+\./);
    expect(calls[3]!.prompt).toContain("const total = ;");
    expect(calls[4]!.prompt).toContain("Not saved. The text to find is in it more than once");
    expect(calls[5]!.prompt).toContain("Not saved. The text to find in change 2 isn't in it");
    expect(calls[6]!.prompt).toContain(`Saved as version 2 of artifact ${id}`);
    // Written for a version that isn't the newest any more, so nobody's work is undone.
    expect(calls[7]!.prompt).toContain("Not saved. Its newest version is 2, not 1");
    expect((await one(id!))!.versions).toMatchObject([{ n: 1 }, { n: 2, by: MAKER, note: "Fixed the total" }]);
    expect(await content(id!, 2)).toBe(broken.replace("const total = ;", () => "const total = '$&';"));

    // The longest one there can be is read to its end, changed and kept as a template too.
    const full = long(200_000);
    const { id: largest } = await save(full, { kind: "app" });
    steps.push(callTool("readArtifact", { artifact: largest!, version: 0, from: 199_000 }), callTool("editArtifact", { ...change, artifact: largest!, changes: [{ find: "const total = ;", replace: "const all = 1;" }] }), callTool("editArtifact", { ...change, artifact: largest!, newest: 2, changes: [{ find: "Explainer", replace: "Explainer, longer" }] }), say("Done."));
    await turn(app, MAKER, "Fix the other one");
    expect(calls[9]!.prompt).toContain("to 200000 of 200000. It is the last part.");
    expect(calls[11]!.prompt).toContain("a version holds 200,000 at most");
    expect(await content(largest!, 2)).toBe(full.replace("const total = ;", "const all = 1;"));
    expect(await act("saveTemplate", { artifact: largest!, version: 2, ...WORDS, model: "" })).toMatchObject({ ok: true });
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

  it("makes a new artifact from a template on the model that made the original, and tells the lead teammate which there are", async () => {
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "made-up");
    vi.stubEnv("OPENAI_API_KEY", "made-up");
    const calls: { id: string; tools: readonly string[]; prompt: string }[] = [];
    let next: GeneratorModelResult[] = [];
    let drawing = "```html\n<p>Payments</p>\n```";
    const written = () => calls.filter((call) => call.tools.length === 0 && call.prompt.includes("You make a new app"));
    const app = await openPlugin(SLUG, {
      model: modelsBy((id, tools, prompt) => {
        calls.push({ id, tools, prompt });
        if (tools.length > 0) return next.shift() ?? say("Done.");
        return prompt.includes("You make a new app") ? say(drawing) : say('{"items":[]}');
      }),
    });
    const { act, list, one, save, view } = using(app);
    const templates = async () => (await view<{ templates: Template[] }>("templates")).templates;

    // What Maker saves carries the model Maker ran on.
    next = [callTool("saveArtifact", { artifact: "", newest: 0, kind: "app", title: "Orders", note: "", content: "<p>Orders</p>" }), say("Made it.")];
    const drawnIn = await turn(app, MAKER, "Draw the orders");
    const [orders] = await list();
    const madeOn = (await one(orders!.id))!.versions[0]!.model;
    expect(madeOn).toBe(calls.find((call) => call.tools.includes("saveArtifact"))!.id);

    // For a version from before that was kept, the conversation it was saved in still tells.
    const { items } = await app.client().sessions.state(drawnIn, { includeItems: true, itemTypes: ["message", "tool_output"] });
    expect(modelBehind(items as never, { id: orders!.id, n: 1, reply: "" })).toBe(madeOn);
    expect(modelBehind(items as never, { id: orders!.id, n: 2, reply: "" })).toBe("");

    // Before there is a template, the lead hears of none.
    await turn(app, "teammates.chief-of-staff", "Hi");
    expect(calls.some((call) => call.prompt.includes("Use template <id>"))).toBe(false);

    const { id } = await act("saveTemplate", { artifact: orders!.id, version: 1, ...WORDS, model: HELIUM });
    expect(await templates()).toMatchObject([{ id, kind: "app", model: HELIUM, name: "Interactive diagram" }]);
    calls.length = 0;
    await turn(app, "teammates.chief-of-staff", "Explain payments");
    const lead = calls.find((call) => call.tools.includes("createTask"))!;
    expect(lead.prompt).toContain(id!);
    expect(lead.prompt).toContain("Showing how parts fit together");
    expect(lead.tools.filter((tool) => TOOLS.includes(tool))).toEqual([]);
    calls.length = 0;
    await turn(app, "teammates.writer", "Hi");
    expect(calls.some((call) => call.prompt.includes("Interactive diagram"))).toBe(false);

    // It outlives the artifact it was taken from.
    await act("remove", { id: orders!.id });
    const make = { template: id, title: "Payments", brief: "How a payment moves.", ownModel: false };
    calls.length = 0;
    next = [callTool("readTemplate", { template: id }), callTool("makeFromTemplate", make), say("Made it.")];
    const session = await turn(app, MAKER, `Use template ${id}. Explain payments.`);
    expect(written()).toMatchObject([{ id: HELIUM }]);
    for (const part of ["<p>Orders</p>", "How a payment moves.", "inspector on the right"]) expect(written()[0]!.prompt).toContain(part);
    const [payments] = await list();
    expect(payments).toMatchObject({ title: "Payments", kind: "app", by: MAKER, sessions: [session] });
    expect((await one(payments!.id))!.versions[0]!.model).toBe(HELIUM);
    expect((await view<{ text: string }>("content", { key: (await one(payments!.id))!.versions[0]!.key })).text).toBe("<p>Payments</p>");

    // On Maker's own model, when the user says so.
    calls.length = 0;
    next = [callTool("makeFromTemplate", { ...make, ownModel: true }), say("Made it.")];
    await turn(app, MAKER, "On your own model");
    expect(written().map((call) => call.id)).toEqual([madeOn]);

    // An app that stops in the middle doesn't work, so it isn't kept.
    drawing = "<!doctype html><p>Payments</p><script>const steps = [1, 2";
    next = [callTool("makeFromTemplate", make), say("It was cut off.")];
    await turn(app, MAKER, "A big one");
    expect(calls.some((call) => call.prompt.includes("gemini-helium stopped after 57 characters, before the end"))).toBe(true);
    expect(await list()).toHaveLength(2);

    // Without a key for its model nothing is made, and Maker is told to leave the choice to the user.
    for (const key of ["GOOGLE_GENERATIVE_AI_API_KEY", "AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY"]) vi.stubEnv(key, "");
    calls.length = 0;
    next = [callTool("makeFromTemplate", make), say("It can't.")];
    await turn(app, MAKER, "Again");
    expect(written()).toEqual([]);
    expect(calls.some((call) => call.prompt.includes("Not made. This template is made with google/gemini-helium, which can't be used now"))).toBe(true);
    expect(await list()).toHaveLength(2);

    expect((await act("saveTemplate", { artifact: payments!.id, version: 1, ...WORDS, model: "" })).said).toContain("already");
    expect(await act("changeTemplate", { id, ...WORDS, name: "Diagram", model: "" })).toMatchObject({ ok: true });
    expect(await templates()).toMatchObject([{ name: "Diagram", model: "" }]);
    await act("removeTemplate", { id });
    expect(await templates()).toEqual([]);
    expect((await save("# One")).ok).toBe(true);
  });

  it("builds every screen it adds", async () => {
    const app = await openPlugin(SLUG);
    for (const [slot, key] of [["pages", "artifacts"], ["sidebars", "artifacts"], ["panelTabs", "artifacts"], ["replyButtons", "artifacts/keep"], ["replyButtons", "artifacts/next"]] as const) {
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
    // A server that saves with no page open, as one on a schedule does.
    const report = z.object({ title: z.string(), content: z.string(), artifact: z.string().optional() });
    const keep = dispatcher({ name: "keep", flowKind: "artifacts", action: "save", inputSchema: report, session: { key: () => "report" }, payload: (input) => ({ kind: "app", note: "", by: "", ...input }), wait: true });
    const reports = defineFlow({ kind: "reports", actions: { keep: { inputSchema: report, block: keep, durable: true } } })({ id: "reports" });
    const table = defineKit({
      name: "tables",
      requires: [{ kitName: "artifacts", slots: { kinds: "artifacts.kinds", beside: "artifacts.beside" } }],
      contributes: () => ({ "artifacts.kinds": { table: { title: "Table", extension: "csv", mime: "text/csv", about: "Comma-separated values, one record a line.", entry } }, "artifacts.beside": { sums: { title: "Sums", kind: "table", entry } } }),
      install: () => ({ flows: [reports as never] }),
    });
    const app = await openWorkstation({ store: join(root, "workstation.sqlite"), model: "openai/gpt-6-luna", userId: "alice", workdir: root, runsRoot: join(root, "runs"), modelResolver: scriptedModel([]).resolver, kits: [artifacts({}), table({})] });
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

      const written = async (input: z.infer<typeof report>) => {
        const sent = await client.flow("reports").send("keep", input, { sessionId: `test-${Math.random()}` });
        const done = await sent.result({ pollMs: 50 });
        return (done.output as { status: string; output: Answer } | undefined) ?? done;
      };
      const first = (await written({ title: "Week 52", content: "<p>12 merged</p>" })) as { output: Answer };
      expect(first).toMatchObject({ status: "completed", output: { ok: true, version: 1 } });
      const report2 = { title: "", content: "<p>13 merged</p>", artifact: first.output.id! };
      expect(await written(report2)).toMatchObject({ output: { ok: true, version: 2 } });
      await using({ client: () => client }).act("remove", { id: first.output.id });
      expect(await written(report2)).toMatchObject({ output: { ok: false, code: "gone" } });
    } finally {
      await (app as unknown as { dispose?: () => Promise<void> }).dispose?.();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/** What an app keeps: one record per artifact, for one user, kept across versions and a restart. */
describe("artifacts plugin: what an app keeps", () => {
  const set = (key: string, value: string) => ({ op: "set", key, value }) as const;
  const kept = async (app: ReturnType<typeof using>, artifact: string) => (await app.view<{ data: Record<string, string> }>("data", { artifact })).data;
  const tracker = (app: ReturnType<typeof using>) => app.save("<!doctype html><button>Log update</button><script>1</script>", { kind: "app", title: "Release tracker" });

  it("keeps what an app saved over a restart, and a removed key and a clear with it", async () => {
    let app = await openPlugin(SLUG);
    const alice = using(app);
    const { id } = await tracker(alice);
    expect(await kept(alice, id!)).toEqual({});
    expect(await alice.act("changeData", { artifact: id, changes: [set("log", '["one"]'), set("theme", "night")] })).toMatchObject({ ok: true });
    expect(await alice.act("changeData", { artifact: id, changes: [set("log", '["one","two"]'), { op: "remove", key: "theme" }] })).toMatchObject({ ok: true });

    app = await app.restart();
    expect(await kept(using(app), id!)).toEqual({ log: '["one","two"]' });
    expect(await using(app).act("clearData", { artifact: id })).toMatchObject({ ok: true });
    expect(await kept(using(app), id!)).toEqual({});
  });

  it("merges two windows by key, so the later one doesn't undo the earlier", async () => {
    const alice = using(await openPlugin(SLUG));
    const { id } = await tracker(alice);
    await Promise.all([alice.act("changeData", { artifact: id, changes: [set("a", "1")] }), alice.act("changeData", { artifact: id, changes: [set("b", "2")] }), alice.act("changeData", { artifact: id, changes: [set("c", "3")] })]);
    expect(await kept(alice, id!)).toEqual({ a: "1", b: "2", c: "3" });
  });

  it("keeps it when Maker's next version, or a restore, is saved, so the entries are there in the new one", async () => {
    const alice = using(await openPlugin(SLUG));
    const { id } = await tracker(alice);
    await alice.act("changeData", { artifact: id, changes: [set("log", "entry")] });
    expect(await alice.save("<!doctype html><button>Log</button><p>new</p><script>2</script>", { artifact: id, kind: "app", note: "A column" })).toMatchObject({ ok: true, version: 2 });
    expect(await alice.act("restore", { id, version: 1 })).toMatchObject({ ok: true, version: 3 });
    expect(await kept(alice, id!)).toEqual({ log: "entry" });
  });

  it("keeps each artifact's data apart, even under the same key, and each user's", async () => {
    const app = await openPlugin(SLUG);
    const alice = using(app);
    const [one, two] = [(await tracker(alice)).id!, (await alice.save("<!doctype html><p>Other</p><script>3</script>", { kind: "app", title: "Other" })).id!];
    await alice.act("changeData", { artifact: one, changes: [set("log", "mine")] });
    expect(await kept(alice, two)).toEqual({});
    await alice.act("changeData", { artifact: two, changes: [set("log", "other")] });
    expect(await kept(alice, one)).toEqual({ log: "mine" });
    // Another user has no such artifact: nothing is written for it, and nothing of Alice's is read.
    const bob = using(app, "bob");
    expect(await bob.act("changeData", { artifact: one, changes: [set("log", "bob's")] })).toMatchObject({ ok: false, code: "gone" });
    expect(await kept(bob, one)).toEqual({});
    expect(await kept(alice, one)).toEqual({ log: "mine" });
  });

  it("refuses a change past the limit in words, and keeps what was saved", async () => {
    const alice = using(await openPlugin(SLUG));
    const { id } = await tracker(alice);
    await alice.act("changeData", { artifact: id, changes: [set("log", "x".repeat(150_000))] });
    const over = await alice.act("changeData", { artifact: id, changes: [set("more", "y".repeat(60_000))] });
    expect(over).toMatchObject({ ok: false });
    expect(over.said).toContain("200,000");
    // Whole: one change that doesn't fit leaves the ones before it in the same message undone too.
    expect(await alice.act("changeData", { artifact: id, changes: [set("small", "1"), set("big", "z".repeat(200_000))] })).toMatchObject({ ok: false });
    expect(Object.keys(await kept(alice, id!))).toEqual(["log"]);
    // Up to the limit exactly is fine, and 200,001 is not: keys and values count (3 + 199,996 + 1).
    expect(await alice.act("changeData", { artifact: id, changes: [set("log", "x".repeat(199_996)), set("k", "")] })).toMatchObject({ ok: true });
    // An oversized message never reaches the record at all.
    await expect(alice.act("changeData", { artifact: id, changes: [set("big", "z".repeat(200_001))] })).rejects.toThrow();
  });

  it("gives an artifact that is gone no record, and deletes it with the artifact however it leaves", async () => {
    const alice = using(await openPlugin(SLUG));
    const { id } = await tracker(alice);
    await alice.act("changeData", { artifact: id, changes: [set("log", "entry")] });
    await alice.act("remove", { id });
    expect(await kept(alice, id!)).toEqual({});
    // A late write from a window that still shows it is refused, and brings nothing back.
    expect(await alice.act("changeData", { artifact: id, changes: [set("log", "late")] })).toMatchObject({ ok: false, code: "gone" });
    expect(await kept(alice, id!)).toEqual({});

    // Joined into another: the target keeps its own, and the joined-in one's goes.
    const first = (await tracker(alice)).id!;
    const second = (await alice.save("<!doctype html><p>Two</p><script>4</script>", { kind: "app", title: "Two" })).id!;
    await alice.act("changeData", { artifact: first, changes: [set("log", "target")] });
    await alice.act("changeData", { artifact: second, changes: [set("log", "joined")] });
    await alice.act("moveInto", { id: second, into: first });
    expect(await kept(alice, first)).toEqual({ log: "target" });
    expect(await kept(alice, second)).toEqual({});
  });

  it("deletes the data of the sample with the sample, whether it is cleared or replaced by a first real artifact", async () => {
    const alice = using(await openPlugin(SLUG));
    await alice.act("loadSample");
    const apps = (await alice.list()).filter((one) => one.sample && one.kind === "app");
    expect(apps.length).toBeGreaterThan(0);
    const [sample] = apps;
    await alice.act("changeData", { artifact: sample!.id, changes: [set("k", "v")] });
    expect(await kept(alice, sample!.id)).toEqual({ k: "v" });
    await alice.act("clearSample");
    expect(await kept(alice, sample!.id)).toEqual({});

    await alice.act("loadSample");
    await alice.act("changeData", { artifact: sample!.id, changes: [set("k", "v")] });
    await tracker(alice);
    expect((await alice.list()).some((one) => one.sample)).toBe(false);
    expect(await kept(alice, sample!.id)).toEqual({});
  });
});
