/** The `ux-studio` example plugin in the real Workstation host: what is packed, a brainstorm from pictures to a build, its teammate, its data. Its screens: `example-ux-studio-ui.test.tsx`. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef, type Client } from "@flow-state-dev/client";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "ux-studio";
const WORKER = "ux-studio.designer";
const CODER = "teammates.claude-code";
/** One white pixel. */
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
const image = { from: "images", images: [{ name: "Orders.png", base64: PIXEL, width: 1440, height: 900 }] };

type Idea = { id: string; title: string; effort: string; noPicture: string | null };
type Brainstorm = { id: string; title: string; screens: { id: string }[]; rounds: { key: string; ideas: Idea[]; failed: string | null; endedAt: number | null; task: unknown }[]; builds: { id: string }[]; chosen: string[] };
type Answer = { one?: Brainstorm; refused?: string; file?: { title: string; goal: string; key: string }; folder?: string; build?: string };

const servers: Server[] = [];
/** With no data folder named, as here, the app's files are in the working one. This file deletes only what it added there. */
const DATA = join(process.cwd(), ".flow-state/data/app");
const filesIn = (folder: string) => (existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)) : []);
let before = new Set<string>();
/** What was added under `folder` of the app's data since the test began. */
const added = (folder: string) => filesIn(join(DATA, folder)).filter((file) => !before.has(file));
beforeEach(() => void (before = new Set(filesIn(DATA))));
afterEach(async () => {
  for (const server of servers.splice(0)) server.close();
  await closePlugins();
  for (const file of added("")) rmSync(file, { force: true });
});

/** The project the open plugin works in (`example-plugin-host.ts` puts it beside the home folder it sets). */
const project = () => join(dirname(process.env.HOME!), "repo");
async function open(model?: ModelResolver) {
  const app = await openPlugin(SLUG, model === undefined ? {} : { model });
  const git = (...args: string[]) => execFileSync("git", ["-C", project(), "-c", "user.name=t", "-c", "user.email=t@example.test", ...args]);
  git("commit", "-q", "--allow-empty", "-m", "Start");
  // The scripted coder always writes this file. Left out of git, its run changes nothing, as a drawing run does.
  mkdirSync(join(project(), ".git/info"), { recursive: true });
  writeFileSync(join(project(), ".git/info/exclude"), "SCRIPTED-RUN.md\n.flow-state/\n");
  return app;
}
const act = async (client: Client, action: string, input: Record<string, unknown>): Promise<Answer> => {
  const sent = await client.flow(SLUG).send(action, input, { sessionId: `test-${Math.random()}` });
  const done = await sent.result({ pollMs: 20 });
  expect(done.error).toBeFalsy();
  const answer = done.output as Answer;
  return answer;
};
/** A web app on this computer, answering as `answer` says. Its `localhost` address. */
async function serve(answer: (path: string, reply: ServerResponse) => void): Promise<string> {
  const server = createServer((request, reply) => answer(request.url!, reply.setHeader("content-type", "text/html"))).listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise((done) => server.once("listening", done));
  return `localhost:${(server.address() as AddressInfo).port}`;
}
const read = async (client: Client, id: string) => ((await client.view(viewRef(SLUG, "one"), { id } as never)).value as { one: Brainstorm | null }).one;
const list = async (client: Client) => {
  const { brainstorms } = (await client.view(viewRef(SLUG, "list"), {} as never)).value as { brainstorms: { id: string; unseen: boolean }[] };
  return brainstorms;
};

/** File a set's task with the designer, as the screens do, and do the coding agent's part: leave `files` where the brief says, in the run's own checkout. */
async function draw(client: Client, set: NonNullable<Answer["file"]>, files: (screen: string) => Record<string, string>) {
  const workforce = createWorkforceClient(client);
  const session = await workforce.ensureWorkerSession({ worker: WORKER });
  const flow = client.flow(session.flowId ?? session.flowKind);
  const sent = await flow.send("createTask_tasks", { title: set.title, goal: set.goal, assignee: CODER }, { sessionId: session.id });
  expect(((await sent.result({ pollMs: 20 })).output as { ok?: boolean }).ok).not.toBe(false);
  const brief = readFileSync(join(/Read (.+?)\/brief\.md/.exec(set.goal)![1]!, "brief.md"), "utf8");
  const out = /Write these in `([^`]+)`/.exec(brief)![1]!;
  const screen = /Screen "([^"]+)"/.exec(brief)![1]!;
  const checkout = await vi.waitFor(
    () => {
      const trees = execFileSync("git", ["-C", project(), "worktree", "list", "--porcelain"], { encoding: "utf8" }).split("\n").filter((line) => line.startsWith("worktree "));
      const newest = trees.slice(1).at(-1)?.slice("worktree ".length);
      if (newest === undefined || !existsSync(newest)) throw new Error("no checkout yet");
      return newest;
    },
    { timeout: 20_000, interval: 10 },
  );
  mkdirSync(join(checkout, out), { recursive: true });
  for (const [name, text] of Object.entries(files(screen))) writeFileSync(join(checkout, out, name), text);
  return brief;
}
const ended = (client: Client, id: string) =>
  vi.waitFor(
    async () => {
      const one = (await read(client, id))!;
      if (one.rounds.some((round) => round.endedAt === null)) throw new Error("still drawing");
      return one;
    },
    { timeout: 40_000, interval: 100 },
  );

describe("ux-studio plugin", () => {
  it("is packed as committed, with the sample's pictures", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    const sample = JSON.parse(readFileSync(new URL("../../../plugins/ux-studio/sample/sample.json", import.meta.url), "utf8")) as Brainstorm;
    for (const { id } of [...sample.screens, ...sample.rounds.flatMap((round) => round.ideas)]) expect(files).toContain(`sample/${id}.webp`);
    expect(files).not.toContain("screenshot.png");
  });

  it("goes from a picture to a set of ideas to a build, with no window open", { timeout: 90_000 }, async () => {
    const app = await open();
    const client = app.client();
    const { one } = await act(client, "start", { wish: "Find an order faster", source: image });
    const { file } = await act(client, "ask", { id: one!.id, note: "Keep the menu", coder: CODER });
    // The same set again when it was never filed, not a second one.
    expect((await act(client, "ask", { id: one!.id, note: "", coder: CODER })).file).toEqual(file);

    const brief = await draw(client, file!, (screen) => ({
      "idea-1.html": "<!doctype html><h1>Search on top</h1>",
      "ideas.json": JSON.stringify([
        { file: "idea-1.html", screen, title: "Put search on top", why: "It is what people come for.", changes: ["A search field"], effort: "small" },
        { file: "../../secret.html", screen, title: "Outside its folder", why: "", changes: [], effort: "small" },
      ]),
    }));
    expect(brief).toContain("> Find an order faster");
    expect(brief).toContain("> Keep the menu");

    const drawn = await ended(client, one!.id);
    expect(drawn.rounds[0]!.failed).toBeNull();
    expect(drawn.rounds[0]!.ideas.map((idea) => [idea.title, idea.effort])).toEqual([["Put search on top", "small"]]);
    const [idea] = drawn.rounds[0]!.ideas;
    // A machine with no browser can't take the picture, and says so.
    const picture = ((await client.view(viewRef(SLUG, "image"), { id: one!.id, of: idea!.id } as never)).value as { data: string | null }).data;
    if (idea!.noPicture === null) expect(picture).toMatch(/^data:image\/(webp|png);base64,/);
    else expect(idea!.noPicture).not.toBe("");
    expect((await list(client))[0]!.unseen).toBe(true);
    // What the agent was handed is a copy, gone soon after it has ended. The pages it drew are kept without it.
    await vi.waitFor(() => expect(added("ux-studio")).toEqual([]), { timeout: 10_000 });

    await act(client, "edit", { id: one!.id, change: { do: "choose", idea: idea!.id, on: true } });
    const { one: building, folder } = await act(client, "build", { id: one!.id, ideas: [idea!.id], note: "On phones too", coder: CODER });
    expect(building!.builds).toHaveLength(1);
    expect(building!.chosen).toEqual([]);
    const what = readFileSync(join(folder!, "brief.md"), "utf8");
    expect(what).toContain("Put search on top");
    expect(what).toContain("> On phones too");
    // The builder can open every picture its brief names.
    for (const [, path] of what.matchAll(/What it should look like: (\S+)/g)) expect(existsSync(path!)).toBe(true);
    expect(existsSync(join(folder!, one!.screens[0]!.id, "screen.png"))).toBe(true);

    // A set that goes on from the idea is told which page is its own.
    const { file: next } = await act(client, "ask", { id: one!.id, from: idea!.id, coder: CODER });
    const further = readFileSync(join(/Read (.+?)\/brief\.md/.exec(next!.goal)![1]!, "brief.md"), "utf8");
    expect(readFileSync(/Its page is (\S+\.html)\./.exec(further)![1]!, "utf8")).toContain("Search on top");
    if (idea!.noPicture !== null) expect(further).not.toContain("Its picture is");
  });

  it("opens no private address for anybody, and follows no app to one", { timeout: 90_000 }, async () => {
    const app = await open();
    const start = (address: string) => act(app.client(), "start", { wish: "", source: { from: "app", address, size: "desktop" } });
    for (const address of ["http://169.254.169.254/latest/meta-data/", "10.0.0.1", "http://192.168.1.1/", "http://[fd00:ec2::254]/", "http://[::ffff:169.254.169.254]/"]) expect((await start(address)).refused).toMatch(/private network/);

    const by = await serve((path, reply) => {
      if (path === "/redirect") reply.writeHead(302, { location: "http://169.254.169.254/" }).end();
      else if (path === "/script") reply.end("<script>location.href = 'http://10.0.0.1/'</script>");
      else reply.end("<title>Orders</title><h1>Orders</h1>");
    });
    const { one, refused } = await start(by);
    // Without a browser on the machine, that is what it says instead.
    if (one === undefined) return void expect(refused).toMatch(/Chrome/);
    expect(one.screens).toHaveLength(1);
    for (const path of ["/redirect", "/script"]) expect((await start(by + path)).refused).toMatch(/doesn't follow it/);
    expect(await list(app.client())).toHaveLength(1);
  });

  it("says when a coding agent left nothing, and takes a new set after", { timeout: 60_000 }, async () => {
    const app = await open();
    const client = app.client();
    const { one } = await act(client, "start", { wish: "", source: image });
    const { file } = await act(client, "ask", { id: one!.id, coder: CODER });
    await draw(client, file!, () => ({}));
    expect((await ended(client, one!.id)).rounds[0]!.failed).toMatch(/without leaving any ideas/);
    expect((await act(client, "ask", { id: one!.id, coder: CODER })).one!.rounds).toHaveLength(2);
  });

  it("starts from its teammate, on this computer's own apps only, and gives the tool to nobody else", { timeout: 60_000 }, async () => {
    let visits = 0;
    const address = await serve((_path, reply) => (visits++, reply.end("<title>Orders</title><h1>Orders</h1>")));
    const tool = (to: string) => callTool("startUxBrainstorm", { wish: "Calmer", address: to, phone: false });
    const { resolver, calls } = scriptedModel([tool("example.com"), say("Not started."), tool(address), say("Started."), say("Hello.")]);
    const app = await open(resolver);
    const workforce = createWorkforceClient(app.client());
    const turn = async (worker: string, message: string) => {
      const session = await workforce.ensureWorkerSession({ worker });
      const { requestId } = await workforce.send(session.id, message);
      return app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
    };
    await turn(WORKER, "Ideas for example.com, please");
    expect(calls[1]!.prompt).toMatch(/only photograph an app running on this computer/);
    expect(await list(app.client())).toEqual([]);

    await turn(WORKER, "Ideas for the orders page, please");
    // Without a browser on the machine, that is what it says instead.
    if (/ux-studio:b-/.test(calls[3]!.prompt)) {
      expect(calls[3]!.prompt).toContain("local-branch");
      expect(visits).toBeGreaterThan(0);
      expect(await list(app.client())).toHaveLength(1);
    } else expect(calls[3]!.prompt).toMatch(/Chrome/);

    await turn("teammates.writer", "Hi");
    expect(calls.at(-1)!.tools).not.toContain("startUxBrainstorm");
  });

  it("keeps brainstorms per user, pictures too, over a restart, and forgets a deleted one", { timeout: 60_000 }, async () => {
    let app = await open();
    const { one } = await act(app.client(), "start", { wish: "Mine", source: image });
    const picture = async (user: string) => (await app.client(user).view(viewRef(SLUG, "image"), { id: one!.id, of: one!.screens[0]!.id } as never)).value as { data: string | null };
    expect((await picture("alice")).data).toBe(`data:image/png;base64,${PIXEL}`);
    expect(await list(app.client("bob"))).toEqual([]);
    expect(await read(app.client("bob"), one!.id)).toBeNull();
    await expect(picture("bob")).rejects.toThrow();

    app = await app.restart();
    expect((await list(app.client())).map((line) => line.id)).toEqual([one!.id]);
    // Kept as the app keeps files, not in a folder of the plugin's own.
    expect(added("ux-studio")).toEqual([]);
    expect(added("blobs").length).toBeGreaterThan(0);
    await act(app.client(), "ask", { id: one!.id, coder: CODER });
    expect(added("ux-studio").length).toBeGreaterThan(0);
    await act(app.client(), "remove", { id: one!.id });
    expect(added("ux-studio")).toEqual([]);
    expect(added("blobs")).toEqual([]);
    expect(await list(app.client())).toEqual([]);
    expect((await act(app.client(), "ask", { id: one!.id, coder: CODER })).refused).toMatch(/deleted/);
  });

  it("refuses what isn't a picture, in words", async () => {
    const app = await open();
    const { refused } = await act(app.client(), "start", { wish: "", source: { from: "images", images: [{ ...image.images[0], base64: Buffer.from("<svg onload=x>").toString("base64") }] } });
    expect(refused).toMatch(/isn't a picture/);
    expect(await list(app.client())).toEqual([]);
  });

  it("adds a page and a list beside it that build", async () => {
    const app = await openPlugin(SLUG);
    for (const slot of ["pages", "sidebars"]) {
      const fill = (await app.fills(slot)).find((one) => one.key === SLUG);
      expect(fill).toBeDefined();
      expect(fill!.error).toBeUndefined();
    }
  });
});
