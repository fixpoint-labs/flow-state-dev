/** Maker having a coding agent make an artifact, in the real Workstation host with a stand-in for the agent. */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { viewRef, type Client } from "@flow-state-dev/client";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { Artifact } from "../../../plugins/artifacts/ui/rules";
import { callTool, closePlugins, openPlugin, say } from "./example-plugin-host";

vi.setConfig({ testTimeout: 60_000 });
afterEach(closePlugins);

const MAKER = "artifacts.maker";
const CODER = "teammates.claude-code";
type Task = { title: string; goal: string; assignee: string; input: object };
type Step = (prompt: string) => GeneratorModelResult;

/** Plays `steps`, each made from the prompt it gets, so one can pass on what the tool before it answered. */
function playing(steps: Step[]) {
  const prompts: string[] = [];
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    if ((options.tools ?? []).length === 0) return say('{"items":[]}');
    prompts.push(options.messages.map((one: { content?: unknown }) => (typeof one.content === "string" ? one.content : JSON.stringify(one.content))).join("\n"));
    return (steps.shift() ?? (() => say("Done.")))(prompts.at(-1)!);
  };
  const model: GeneratorModel = { modelId: "scripted/maker", generate: step, generateStep: step };
  return { resolver: Object.assign(() => model, { resolveId: (id: string) => id }) as ModelResolver, prompts };
}
const file: Step = (prompt) => {
  const goal = [...prompt.matchAll(/Read [^"\\]+?brief\.md and do what it says\. \[artifacts:o-[\w-]+\]/g)].at(-1)![0];
  return callTool("createTask", { title: "Make it", goal, assignee: CODER, input: { workIn: "temp-folder" } } satisfies Task);
};
const hand = (more: object): Step => () => callTool("handToCoder", { coder: CODER, artifact: "", newest: 0, kind: "document", title: "Launch plan", template: "", request: "A launch plan for 14 April.", note: "", ...more });

async function open(steps: Step[]) {
  const { resolver, prompts } = playing(steps);
  const app = await openPlugin("artifacts", { model: resolver });
  const project = join(dirname(process.env.HOME!), "repo");
  execFileSync("git", ["-C", project, "-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "--allow-empty", "-m", "Start"]);
  // The stand-in always writes this file. Left out of git, its run changes nothing, as a real one here does.
  writeFileSync(join(project, ".git/info/exclude"), "SCRIPTED-RUN.md\n.flow-state/\n");
  return { app, client: app.client(), prompts };
}
const folders = () =>
  readdirSync(dirname(process.env.HOME!), { recursive: true, withFileTypes: true })
    .filter((each) => each.isDirectory() && basename(each.parentPath) === ".temp")
    .map((each) => join(each.parentPath, each.name));
/** What the user says to Maker, and the agent's part once Maker filed its task: `write` in the folder it was given. */
async function ask(client: Client, session: { id: string }, text: string, prompts: readonly string[], write: (path: string, brief: string) => void | Promise<void>) {
  const before = folders();
  await createWorkforceClient(client).send(session.id, text);
  const folder = await vi.waitFor(() => folders().find((each) => !before.includes(each)) ?? Promise.reject(new Error("no folder yet")), { timeout: 20_000, interval: 10 });
  const at = [...prompts.join("\n").matchAll(/Read ([^"\\]+?)\/brief\.md/g)].at(-1)![1]!;
  const brief = readFileSync(join(at, "brief.md"), "utf8");
  const out = join(folder, /in one file, `([^`]+)`/.exec(brief)![1]!);
  mkdirSync(dirname(out), { recursive: true });
  await write(out, brief);
  return { at, brief };
}
const list = async (client: Client) => (await client.view(viewRef("artifacts", "list"), {} as never)).value as { artifacts: { id: string; title: string; n: number; by: string; chat?: string }[]; making: unknown[] };
const one = async (client: Client, id: string) => ((await client.view(viewRef("artifacts", "one"), { id } as never)).value as { artifact: Artifact }).artifact;
const act = async (client: Client, action: string, input: object) => (await (await client.flow("artifacts").send(action, input as never, { sessionId: `test-${Math.random()}` })).result({ pollMs: 20 })).output as { ok: boolean; id?: string };
const told = (prompts: readonly string[], words: string) => vi.waitFor(() => expect(prompts.at(-1)).toContain(words), { timeout: 30_000, interval: 50 });

describe("Maker and the coding agents", () => {
  it("has one make something new, saves it when the task ends, and is told before it speaks", async () => {
    const { client, prompts } = await open([hand({}), file, () => say("Claude Code is making it."), () => say("It is ready.")]);
    const session = await createWorkforceClient(client).startSession(MAKER);
    await act(client, "addRules", { text: "Numbers as figures" });
    await act(client, "talk", { session: session.id, text: "A launch plan", kind: "document" });
    const { at, brief } = await ask(client, session, "Write a launch plan", prompts, (path) => writeFileSync(path, "# Launch plan\n\nWe launch on 14 April."));
    expect(brief).toContain("A launch plan for 14 April.");
    expect(brief).toContain("1. Numbers as figures");
    await told(prompts, "saved as version 1 of artifact");
    const { artifacts, making } = await list(client);
    expect(artifacts).toMatchObject([{ title: "Launch plan", n: 1, by: CODER, chat: session.id }]);
    expect(making).toEqual([]);
    expect(() => readdirSync(at)).toThrow();
    const { items } = await client.sessions.state(session.id, { includeItems: true });
    const drawn = (items as { type: string; dataType?: string; value?: unknown }[]).filter((item) => item.dataType?.startsWith("artifacts:") || item.dataType?.startsWith("workforce:"));
    expect(drawn.map((item) => item.dataType)).toEqual(["workforce:task", "artifacts:saved", "workforce:result"]);
  });

  it("has one change an artifact, and loses nothing the user saved meanwhile", async () => {
    const steps: Step[] = [];
    const { client, prompts } = await open(steps);
    const { id } = await act(client, "save", { title: "Launch plan", kind: "document", content: "# One", note: "", by: "" });
    const session = await createWorkforceClient(client).startSession(MAKER);
    steps.push(hand({ artifact: id, newest: 1, request: "Rewrite it", note: "Rewrote it" }), file);
    const { at } = await ask(client, session, "Rewrite all of it", prompts, async (path) => {
      await act(client, "save", { artifact: id, newest: 1, title: "", kind: "document", content: "# One, by me", note: "", by: "" });
      writeFileSync(path, "# Two");
    });
    expect(at).toContain("artifacts");
    await told(prompts, "Version 2 was saved while it worked");
    expect((await one(client, id!)).versions).toMatchObject([{ n: 1, by: "" }, { n: 2, by: "" }, { n: 3, by: CODER, note: "Rewrote it (made from version 1)" }]);
  });

  it("tells Maker when a task ended well and brought nothing, or something that isn't one", async () => {
    const { client, prompts } = await open([hand({ kind: "app" }), file, () => say("On its way."), () => say("Nothing came."), hand({ kind: "app" }), file]);
    const session = await createWorkforceClient(client).startSession(MAKER);
    await ask(client, session, "Make a timer", prompts, () => undefined);
    await told(prompts, "It ended without leaving the file it was asked for.");
    await ask(client, session, "Again", prompts, (path) => writeFileSync(path, "I could not do it."));
    await told(prompts, "no HTML");
    expect((await list(client)).artifacts).toEqual([]);
  });

  it("files nothing for a version that isn't the newest, and hands a template over whole", async () => {
    const steps: Step[] = [];
    const { client, prompts } = await open(steps);
    const { id } = await act(client, "save", { title: "Report", kind: "document", content: "# Tea report", note: "", by: "" });
    await act(client, "addRules", { text: "Numbers as figures" });
    const template = await act(client, "saveTemplate", { artifact: id, version: 1, name: "Report", use: "Any report", guide: "Short lines.", model: "" });
    const session = await createWorkforceClient(client).startSession(MAKER);
    steps.push(hand({ artifact: id, newest: 7 }), (prompt) => (expect(prompt).toContain("Nothing to file. Its newest version is 1, not 7"), hand({ template: template.id, kind: "app" })(prompt)), file);
    const { brief } = await ask(client, session, "Make one like it about coffee", prompts, (path, brief) => {
      expect(readFileSync(/example in `([^`]+)`/.exec(brief)![1]!, "utf8")).toBe("# Tea report");
      writeFileSync(path, "# Coffee report");
    });
    expect(brief).toContain("Short lines.");
    // What is made from a template follows the template.
    expect(brief).not.toContain("Numbers as figures");
    await told(prompts, "saved as version 1 of artifact");
    expect((await list(client)).artifacts[0]).toMatchObject({ title: "Launch plan", kind: "document", by: CODER });
  });
});
