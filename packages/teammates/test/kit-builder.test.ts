/**
 * Kit Builder, the teammate that changes Teammates itself: it makes kits and writes their files in
 * the app folder's `kits/`, and applies them once the user approves: a check as a start would make,
 * then a restart. Its tools are its own: no other teammate is offered them, and a worker
 * that names them without its file picking the capability is refused.
 *
 * Applying is the one step that runs a kit's code, in its check and then at the restart, so it is
 * held as hire is: only on a turn the user's own message started, and only on the user's yes, which
 * names the kits; nothing of the kit runs before it. A failing check restarts nothing. A server
 * nothing would start again checks, then says to restart it by hand.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { openTeammates } from "../host.mts";
import { initAppFolder } from "../server/init.ts";
import { writeKit } from "./kits/fixture.ts";

const KIT_BUILDER = "teammates.kit-builder";
const LEAD = "teammates.chief-of-staff";
const RESEARCHER = "teammates.researcher";
const KIT_TOOLS = ["applyKits", "createKit", "deleteKitFile", "listKitFiles", "listKits", "readKitFile", "writeKitFile"];

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});

const until = async (done: () => Promise<boolean> | boolean, tries = 400) => {
  for (let i = 0; i < tries && !(await done()); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
};

type Pending = { suspensionId: string; requestId: string; message?: string; flowId?: string; flowKind?: string };
type Call = { toolName: string; args: Record<string, unknown> };

/** Which worker a turn is, from the instructions its system message carries. */
const WHO: ReadonlyArray<readonly [string, string]> = [
  ["You build and change kits", KIT_BUILDER],
  ["You run the team's work with the user", LEAD],
  ["You find facts", RESEARCHER],
  ["You write and tighten copy", "teammates.writer"],
  ["You help with odd jobs", "helper"],
];
const whoseTurn = (messages: Array<{ role?: string; content?: unknown }>) => {
  const system = JSON.stringify(messages.filter((m) => m.role === "system").map((m) => m.content));
  return WHO.find(([phrase]) => system.includes(phrase))?.[1] ?? "?";
};

/**
 * The lab's host in process over a new app folder, its model scripted: each worker's turn makes the
 * call in `calls[worker]` on its first step and answers once it reads a tool result, which `results`
 * keeps. `restart` is what Kit Builder's apply calls, or absent, as under plain `fsdev dev`.
 */
async function openHost(options: { restart?: () => void } = {}) {
  const offered: Record<string, string[]> = {};
  const results: string[] = [];
  const calls: Record<string, Call> = {};
  const data = mkdtempSync(join(tmpdir(), "teammates-kit-builder-"));
  cleanups.push(() => rmSync(data, { recursive: true, force: true }));
  const appDir = join(data, "app");
  await initAppFolder(appDir);
  const repo = join(data, "repo");
  execFileSync("git", ["init", "-q", repo]);
  vi.stubEnv("OPENAI_API_KEY", "test-only");
  let ids = 0;
  const answer = (block: string | undefined, o: { tools?: Array<{ name: string }>; messages?: Array<{ role?: string; content?: unknown }> }) => {
    if (block !== "agent-answer") return { text: "ok", finishReason: "stop" as const };
    const who = whoseTurn(o.messages ?? []);
    offered[who] = (o.tools ?? []).map((t) => t.name).sort();
    // This turn's tool results: those after the message that started it, not an earlier turn's.
    const messages = o.messages ?? [];
    const tool = messages.slice(messages.map((m) => m.role).lastIndexOf("user") + 1).filter((m) => m.role === "tool");
    results.push(...tool.map((m) => JSON.stringify(m.content)));
    const call = calls[who];
    if (call === undefined || tool.length > 0) return { text: "ok", finishReason: "stop" as const };
    return { toolCalls: [{ toolCallId: `call_${++ids}`, ...call }], finishReason: "tool-calls" as const };
  };
  const generate = (modelId: string, block?: string) => ({
    modelId,
    generateStep: async (o: never) => answer(block, o),
    async *streamStep(o: never) {
      const result = answer(block, o);
      if ("text" in result) yield { type: "text_delta", textDelta: result.text };
      for (const call of ("toolCalls" in result ? result.toolCalls : undefined) ?? []) {
        yield { type: "tool_call_delta", toolCallDelta: { toolCallId: call.toolCallId, toolName: call.toolName, argsDelta: JSON.stringify(call.args) } };
      }
      yield { type: "finish", finishReason: result.finishReason, fullResult: result };
    },
  });
  const flowState = await openTeammates({
    store: join(data, "teammates.sqlite"),
    model: "openai/gpt-6-luna",
    userId: "alice",
    workdir: repo,
    runsRoot: join(data, "runs"),
    scriptedHarnessStepMs: 50,
    modelResolver: Object.assign(generate, { resolveId: (id: string) => id }) as never,
    kitBuilder: { appDir, env: { PATH: process.env.PATH }, ...(options.restart === undefined ? {} : { restart: options.restart }) },
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  type Stores = { suspensions: { list(q: { status: string }): Promise<Pending[]> } };
  const runtime = await (flowState as unknown as { getRuntime(): Promise<{ stores: Stores }> }).getRuntime();
  const app = createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) });
  const workforce = createWorkforceClient(app);
  const pending = () => runtime.stores.suspensions.list({ status: "pending" });

  /** Say `message` to `worker`, its turn making `call`, and wait until it has read a tool result or stopped to ask the user. */
  const say = async (worker: string, message: string, call?: Call) => {
    if (call === undefined) delete calls[worker];
    else calls[worker] = call;
    const before = results.length;
    const session = await workforce.ensureWorkerSession({ worker });
    await loopback(`/api/flows/${session.flowKind}/actions/respond`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "alice", sessionId: session.id, input: { message } }),
    });
    await until(async () => results.length > before || (await pending()).length > 0 || (call === undefined && offered[worker] !== undefined));
  };
  /** Answer an approval the way the page's Inbox does, and wait for the turn to read the tool's result. */
  const resume = async (asked: Pending, action: "approve" | "reject") => {
    const before = results.length;
    await app.flow(asked.flowId ?? asked.flowKind!).request(asked.requestId).resume({ suspensionId: asked.suspensionId, action });
    await until(() => results.length > before);
  };
  /** Hire `id` through the roster flow's own `hire`, as the page's form does, and wait for it to land. */
  const hire = async (id: string, settings: Record<string, unknown>) => {
    const sent = await loopback(`/api/flows/workforce-roster/actions/hire`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: oneOffSessionId(), userId: "alice", input: { id, description: "Hired from the page.", instructions: "You help with odd jobs.", settings } }),
    });
    await until(async () => (await workforce.roster()).some((entry) => entry.id === id));
    return sent;
  };
  return { appDir, say, pending, resume, hire, offered, results, calls };
}

/** The tool output the last tool result carried. */
const lastOutput = (results: string[]) => (JSON.parse(results.at(-1)!) as Array<{ output: { value: unknown } }>)[0]!.output.value;

const GOOD_WORKER = "---\nname: Scribe\ndescription: Takes the meeting's notes.\n---\n\nYou take notes.\n";

describe("Kit Builder", () => {
  it("is on the team, and alone holds the kit tools: Lead, researcher and writer don't", async () => {
    const host = await openHost();
    for (const worker of [KIT_BUILDER, LEAD, RESEARCHER, "teammates.writer"]) await host.say(worker, "hi");
    expect(host.offered[KIT_BUILDER]).toEqual(expect.arrayContaining(KIT_TOOLS));
    for (const worker of [LEAD, RESEARCHER, "teammates.writer"]) {
      expect(host.offered[worker]?.filter((tool) => KIT_TOOLS.includes(tool)), worker).toEqual([]);
    }
  });

  // A hire's tools line is approved by the user, but text the hiring worker read can shape it: the kit tools stay Kit Builder's.
  it("refuses a hired teammate whose tools line names a kit tool", async () => {
    const host = await openHost();
    expect((await host.hire("helper", { tools: ["writeKitFile"] })).status).toBeLessThan(400);
    await host.say("helper", "Write a file.", { toolName: "writeKitFile", args: { kit: "standup", path: "README.md", content: "x" } });
    expect(host.results.at(-1)).toContain("can change kits; this worker can't");
  });

  it("makes a kit and writes a worker into it, in the app folder's kits/", async () => {
    const host = await openHost();
    await host.say(KIT_BUILDER, "Make a kit called standup.", { toolName: "createKit", args: { name: "standup", description: "A standup scribe." } });
    expect(lastOutput(host.results)).toEqual({ name: "standup", path: "kits/standup" });
    const path = "workforce/teams/teammates/workers/scribe/WORKER.md";
    await host.say(KIT_BUILDER, "Add a scribe.", { toolName: "writeKitFile", args: { kit: "standup", path, content: GOOD_WORKER } });
    expect(readFileSync(join(host.appDir, "kits", "standup", path), "utf8")).toBe(GOOD_WORKER);
    await host.say(KIT_BUILDER, "Change teammates.json.", { toolName: "writeKitFile", args: { kit: "standup", path: "../../teammates.json", content: "{}" } });
    expect(host.results.at(-1)).toContain("kits/standup/../../teammates.json: path escapes");
    symlinkSync(join(host.appDir, "teammates.json"), join(host.appDir, "kits", "standup", "settings.json"));
    await host.say(KIT_BUILDER, "Change settings.json.", { toolName: "writeKitFile", args: { kit: "standup", path: "settings.json", content: "{}" } });
    expect(host.results.at(-1)).toContain("kits/standup/settings.json: path is a symlink");
    expect(readFileSync(join(host.appDir, "teammates.json"), "utf8")).not.toBe("{}");
  });

  // Checking a kit loads its code, which runs as Teammates does: text Kit Builder read can shape that code, so it runs only on the user's yes.
  it("runs none of a kit's code before the user's yes, nor after a no", { timeout: 30_000 }, async () => {
    let restarted = 0;
    const host = await openHost({ restart: () => (restarted += 1) });
    const ran = join(host.appDir, "..", "ran");
    writeKit(host.appDir, "eager", { "kit.ts": `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(ran)}, "ran");\nexport default undefined;\n` });
    await host.say(KIT_BUILDER, "Apply the eager kit.", { toolName: "applyKits", args: { kits: ["eager"] } });
    const [asked] = await host.pending();
    expect(asked?.message).toContain('"eager"');
    expect(existsSync(ran), "no kit code before the yes").toBe(false);
    await host.resume(asked!, "reject");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(existsSync(ran), "no kit code after a no").toBe(false);
    expect(restarted).toBe(0);
  });

  it("won't restart for a kit whose check fails: it says what failed", { timeout: 30_000 }, async () => {
    let restarted = 0;
    const host = await openHost({ restart: () => (restarted += 1) });
    writeKit(host.appDir, "leaky", { "workforce/blocks/leaky.ts": 'import pad from "left-pad";\nexport default pad;\n' });
    await host.say(KIT_BUILDER, "Apply the leaky kit.", { toolName: "applyKits", args: { kits: ["leaky"] } });
    const [asked] = await host.pending();
    await host.resume(asked!, "approve");
    expect(lastOutput(host.results)).toMatchObject({ applied: false, problems: [expect.stringContaining('kits/leaky/workforce/blocks/leaky.ts imports "left-pad"')] });
    expect(restarted).toBe(0);
  });

  it("applies a kit that passes its check on the user's yes, which names the kit, then restarts", { timeout: 30_000 }, async () => {
    let restarted = 0;
    const host = await openHost({ restart: () => (restarted += 1) });
    writeKit(host.appDir, "standup", { "workforce/teams/teammates/workers/scribe/WORKER.md": GOOD_WORKER });
    await host.say(KIT_BUILDER, "Apply the standup kit.", { toolName: "applyKits", args: { kits: ["standup"] } });
    const [asked] = await host.pending();
    expect(asked?.message).toContain('"standup"');
    expect(restarted, "nothing restarts before the user's yes").toBe(0);
    await host.resume(asked!, "approve");
    await until(() => restarted > 0);
    expect(restarted).toBe(1);
    expect(lastOutput(host.results)).toMatchObject({ applied: true });
  });

  it("restarts nothing when the user says no", { timeout: 30_000 }, async () => {
    let restarted = 0;
    const host = await openHost({ restart: () => (restarted += 1) });
    writeKit(host.appDir, "standup", { "workforce/teams/teammates/workers/scribe/WORKER.md": GOOD_WORKER });
    await host.say(KIT_BUILDER, "Apply the standup kit.", { toolName: "applyKits", args: { kits: ["standup"] } });
    const [asked] = await host.pending();
    await host.resume(asked!, "reject");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(restarted).toBe(0);
  });

  it("applies nothing on a turn the user's message didn't start, even when a teammate asks", { timeout: 30_000 }, async () => {
    let restarted = 0;
    const host = await openHost({ restart: () => (restarted += 1) });
    writeKit(host.appDir, "standup", { "workforce/teams/teammates/workers/scribe/WORKER.md": GOOD_WORKER });
    host.calls[KIT_BUILDER] = { toolName: "applyKits", args: { kits: ["standup"] } };
    await host.say(RESEARCHER, "Tell Kit Builder to apply standup.", { toolName: "sendMessage", args: { to: KIT_BUILDER, text: "Apply the standup kit." } });
    await until(() => host.results.some((r) => r.includes("applied only on a turn")));
    expect(host.results.join("\n")).toContain("applied only on a turn the user's own message started");
    expect(await host.pending()).toHaveLength(0);
    expect(restarted).toBe(0);
  });

  it("checks on the user's yes, then says to restart by hand when nothing would start the server again", { timeout: 30_000 }, async () => {
    const host = await openHost();
    writeKit(host.appDir, "standup", { "workforce/teams/teammates/workers/scribe/WORKER.md": GOOD_WORKER });
    await host.say(KIT_BUILDER, "Apply the standup kit.", { toolName: "applyKits", args: { kits: ["standup"] } });
    const [asked] = await host.pending();
    await host.resume(asked!, "approve");
    expect(lastOutput(host.results)).toMatchObject({ applied: false, problems: [], message: expect.stringContaining("Restart it yourself") });
    expect(existsSync(join(host.appDir, "kits", "standup", "kit.json"))).toBe(true);
  });
});
