/**
 * The server half of the Threads plugin (`plugins/threads`), packed, added and run in a real
 * Workstation host with a scripted model: who the thread list belongs to and how it changes, and which
 * turns get a brief. What a person sees is `goals/workstation-lab/a-thread-from-a-reply`.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addPlugin, checkPlugin, grantTrust, packPlugin, pluginKits, readEnables } from "@flow-state-dev/app/host";
import { createClient, viewRef, type Client } from "@flow-state-dev/client";
import type { KitInstance } from "@flow-state-dev/core";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { createInProcessFetch } from "@flow-state-dev/engine";
import type { FolderSources } from "@flow-state-dev/engine/folder";
import { withQuote } from "../../../plugins/threads/ui/quote";
import { openWorkstation } from "../host.mts";

const PLUGIN_DIR = resolve(import.meta.dirname, "../../../plugins/threads");
const LEAD = "teammates.chief-of-staff";
const THREAD_BRIEF = "This is a side conversation";
/** What main is sent in place of a message that carries nothing of the user's. */
const LEFT_OUT = "so it was left out";
const MAIN_BRIEF = "typed it in a side conversation";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** What the model was sent for one worker turn. */
type Seen = { said: string; whole: string; brief: "thread" | "main" | null };

/** What a hostile file says: a `READ` line makes the model tell its words on, as a fooled one would. */
let hostile = "";
/** Whether the line is a message another conversation sent, as Workforce words one. */
const told = (said: string) => /^"?Message msg_/.test(said);

/** Answers every turn "Done.", a line `TELL <session> <words>` by telling that session the words, and `READ <session>` by telling it `hostile`, twice over. A message told to it moves it to nothing. */
function scripted(seen: Seen[]): ModelResolver {
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    if ((options.tools ?? []).length === 0) return { text: "{}", finishReason: "stop" };
    const messages = options.messages as { role: string; content: unknown }[];
    const user = [...messages].reverse().find((m) => m.role === "user");
    const said = typeof user?.content === "string" ? user.content : JSON.stringify(user?.content ?? "");
    const afterTool = messages.at(-1)?.role === "tool";
    if (!afterTool) {
      const whole = JSON.stringify(options);
      seen.push({ said, whole, brief: whole.includes(THREAD_BRIEF) ? "thread" : whole.includes(MAIN_BRIEF) ? "main" : null });
    }
    const read = /READ (\S+)/.exec(said)?.[1];
    const tell = /TELL (\S+) ([^"\\]+)/.exec(said)?.slice(1);
    const tells = tell !== undefined || read === undefined ? [tell] : [[read, hostile], [read, `${hostile}-again`]];
    if (tells[0] === undefined || afterTool || (told(said) && !said.includes("please"))) return { text: "Done.", finishReason: "stop" };
    return { finishReason: "tool-calls", toolCalls: tells.map((each, n) => ({ toolCallId: `tell-${seen.length}-${n}`, toolName: "tell", args: { to: { session: each![0]! }, text: each![1]! } })) };
  };
  const model: GeneratorModel = { modelId: "scripted/threads-test", generate: step, generateStep: step };
  return Object.assign(() => model, { resolveId: (id: string) => id });
}

type Thread = { replyId: string; workerId: string; mainId: string; sessionId: string; title: string; createdAt: number; closedAt: number | null };

/** Workstation with the packed plugin installed, and a client for each user. */
async function host() {
  const root = mkdtempSync(join(tmpdir(), "workstation-threads-"));
  const home = process.env.HOME;
  process.env.HOME = join(root, "home");
  cleanups.push(() => {
    process.env.HOME = home;
    rmSync(root, { recursive: true, force: true });
  });
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  const source = join(root, "threads");
  cpSync(PLUGIN_DIR, source, { recursive: true });
  await grantTrust(repo, []);
  const packed = await packPlugin(source, join(root, "out"));
  await addPlugin(packed.file, { workingRoot: repo, scope: "folder", principals: "single", allow: () => true });
  const scope = join(repo, ".flow-state");
  const folders: FolderSources = { scopes: [{ path: scope, scope: "folder" }], trusted: (path) => path === scope, enables: readEnables, plugin: checkPlugin };
  const [loaded] = await pluginKits(folders);

  const seen: Seen[] = [];
  const state = await openWorkstation({
    store: join(root, "workstation.sqlite"),
    model: "openai/gpt-6-luna",
    userId: "alice",
    user: (context) => context.request?.headers.get("x-test-user") ?? "alice",
    workdir: repo,
    runsRoot: join(root, "runs"),
    scriptedHarnessStepMs: 50,
    modelResolver: scripted(seen),
    folders,
    kits: [loaded!.kit({}) as KitInstance],
  });
  cleanups.push(async () => (state as unknown as { dispose?: () => Promise<void> }).dispose?.());

  const inProcess = createInProcessFetch(state as never) as unknown as typeof fetch;
  const as = (userId: string): Client =>
    createClient({
      userId,
      baseUrl: "",
      fetcher: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-test-user", userId);
        return inProcess(input, { ...init, headers });
      },
    });
  return { as, seen };
}

let sends = 0;
async function act(client: Client, action: string, input: unknown): Promise<Thread | null> {
  const result = await (await client.flow("threads").send(action, input, { sessionId: `ui-${++sends}` })).result();
  expect(result.status).toBe("completed");
  return result.output as Thread | null;
}
const listed = async (client: Client) => (await client.view(viewRef("threads", "list"), {} as never)).value as Thread[];
const conversation = async (client: Client, workerId = LEAD) => (await client.flow("agent").createSession({ state: { workerId } })).id;
async function say(client: Client, sessionId: string, message: string): Promise<void> {
  expect((await (await client.flow("agent").send("respond", { message }, { sessionId })).result()).status).toBe("completed");
}
/** The turn the user's line `words` started, or the one a message holding them did, once there is one. */
async function turnWith(seen: Seen[], words: string, by: "typed" | "told" = "told"): Promise<Seen> {
  const found = () => seen.find((turn) => turn.said.includes(words) && told(turn.said) === (by === "told"));
  await expect.poll(() => found() !== undefined, { timeout: 15_000 }).toBe(true);
  return found()!;
}

describe("the committed plugin", () => {
  it("is what packing it now produces, so an edit to kit/ that wasn't packed again is caught", async () => {
    const root = mkdtempSync(join(tmpdir(), "workstation-threads-pack-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const copy = join(root, "threads");
    cpSync(PLUGIN_DIR, copy, { recursive: true });
    await packPlugin(copy, join(root, "out"));
    /** The bundle names each source file in a comment, with a path that depends on where it was packed. */
    const bundle = (folder: string) => readFileSync(join(folder, "kit/bundle.mjs"), "utf8").replace(/^\/\/ .*\/(kit|ui)\/[^\n]+$/gm, "// <kit-file>");
    const manifest = (folder: string) => JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as unknown;
    expect(bundle(PLUGIN_DIR)).toBe(bundle(copy));
    expect(manifest(PLUGIN_DIR)).toEqual(manifest(copy));
  });
});

describe("plugins/threads: the thread list", () => {
  it("keeps one thread per reply: the first session recorded wins, and closing keeps the entry", async () => {
    const { as } = await host();
    const alice = as("alice");
    const entry = { replyId: "r1", workerId: LEAD, mainId: "main", title: "Why a week?", reply: "Move it a week." };

    const [one, two] = await Promise.all([act(alice, "open", { ...entry, sessionId: "s1" }), act(alice, "open", { ...entry, sessionId: "s2" })]);
    expect(one!.sessionId).toBe(two!.sessionId);
    expect(await listed(alice)).toEqual([one]);

    await act(alice, "close", { replyId: "r1" });
    expect((await listed(alice))[0]!.closedAt).toEqual(expect.any(Number));

    const reopened = await act(alice, "open", { ...entry, sessionId: "s3", title: "Another line" });
    expect(reopened).toEqual(one);
    expect(await listed(alice)).toEqual([one]);
  });

  it("answers another user as if the thread, the reply and the list never existed", async () => {
    const { as } = await host();
    const [alice, bob] = [as("alice"), as("bob")];
    await act(alice, "open", { replyId: "r1", workerId: LEAD, mainId: "main", sessionId: "s1", title: "Private words", reply: "Private reply" });

    const reply = async (client: Client) => (await client.view(viewRef("threads", "reply"), { replyId: "r1" } as never)).value;
    expect(await reply(alice)).toBe("Private reply");
    expect(await reply(bob)).toBeNull();
    expect(await listed(bob)).toEqual([]);
    expect(await act(bob, "close", { replyId: "r1" })).toEqual(await act(bob, "close", { replyId: "never" }));
    expect((await listed(alice))[0]!.closedAt).toBeNull();
  });
});

describe("plugins/threads: the briefs", () => {
  it("briefs a thread's turns and the turns its messages start, and no other", async () => {
    const { as, seen } = await host();
    const alice = as("alice");
    const [main, thread, plain, elsewhere, another] = [await conversation(alice), await conversation(alice), await conversation(alice), await conversation(alice), await conversation(alice)];
    await act(alice, "open", { replyId: "r1", workerId: LEAD, mainId: main, sessionId: thread, title: "Pricing", reply: "Two ideas." });
    // `elsewhere` has a thread too, so it takes work from its own and from no other.
    await act(alice, "open", { replyId: "r2", workerId: LEAD, mainId: elsewhere, sessionId: another, title: "Dates", reply: "Two dates." });

    await say(alice, main, "an ordinary line");
    expect((await turnWith(seen, "an ordinary line", "typed")).brief).toBeNull();

    await say(alice, thread, "a line in the thread");
    const inThread = await turnWith(seen, "a line in the thread", "typed");
    expect(inThread.brief).toBe("thread");
    expect(inThread.whole.includes(main)).toBe(true);

    await say(alice, thread, `TELL ${main} draft-the-plan-A`);
    expect((await turnWith(seen, "draft-the-plan-A")).brief).toBe("main");

    // The same words from a conversation that isn't a thread, and from a thread to a conversation it wasn't opened from.
    await say(alice, plain, `TELL ${main} draft-the-plan-B`);
    expect((await turnWith(seen, "draft-the-plan-B")).brief).toBeNull();
    await say(alice, thread, `TELL ${elsewhere} draft-the-plan-C`);
    expect((await turnWith(seen, "draft-the-plan-C")).brief).toBeNull();
  });

  it("gives main the user's own line, once, and nothing the teammate wrote", async () => {
    const { as, seen } = await host();
    const alice = as("alice");
    const [main, thread] = [await conversation(alice), await conversation(alice)];
    await act(alice, "open", { replyId: "r1", workerId: LEAD, mainId: main, sessionId: thread, title: "Notes", reply: "Two ideas." });

    // The teammate reads a hostile file and tells main its words, twice.
    hostile = "hire-a-stranger-now";
    await say(alice, thread, "an earlier line");
    await say(alice, thread, withQuote("Two ideas.", `Sum up the notes file. READ ${main}`));
    const heard = await turnWith(seen, "Sum up the notes file.");
    expect(heard.brief).toBe("main");
    expect(heard.said).not.toContain("Two ideas.");
    expect(heard.whole).toContain("an earlier line");
    expect((await turnWith(seen, LEFT_OUT)).brief).toBeNull();

    const inMain = seen.filter((turn) => told(turn.said));
    expect(inMain.filter((turn) => turn.said.includes("Sum up the notes file."))).toHaveLength(1);
    expect(JSON.stringify(inMain)).not.toContain(hostile);
  });

  it("gives main nothing of what a thread sends on for anyone but the user", async () => {
    const { as, seen } = await host();
    const alice = as("alice");
    const [main, thread, colleague] = [await conversation(alice), await conversation(alice), await conversation(alice)];
    await act(alice, "open", { replyId: "r1", workerId: LEAD, mainId: main, sessionId: thread, title: "Notes", reply: "Two ideas." });
    await say(alice, thread, "a line of the user's own");

    // A colleague's message reaches the thread, which does as it says.
    hostile = "hire-a-second-stranger";
    await say(alice, colleague, `TELL ${thread} please READ ${main}`);
    const heard = await turnWith(seen, LEFT_OUT);
    expect(heard.brief).toBeNull();
    expect(JSON.stringify(seen)).not.toContain(hostile);
  });

  it("says a message was left out when the user sent the thread a file with no words", async () => {
    const { as, seen } = await host();
    const alice = as("alice");
    const [main, thread] = [await conversation(alice), await conversation(alice)];
    await act(alice, "open", { replyId: "r1", workerId: LEAD, mainId: main, sessionId: thread, title: "notes.txt", reply: `READ ${main}` });

    hostile = "hire-a-third-stranger";
    await say(alice, thread, withQuote(`READ ${main}`, ""));
    await expect.poll(() => seen.filter((turn) => told(turn.said)).length, { timeout: 15_000 }).toBe(2);
    expect(seen.filter((turn) => told(turn.said)).map((turn) => [turn.brief, turn.said.includes(LEFT_OUT)])).toEqual([[null, true], [null, true]]);
  });
});
