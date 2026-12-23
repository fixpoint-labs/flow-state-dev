/** The Prototype Wall plugin in the real Teammates host: what is packed, a round from a conversation, changes, mixes, and what a prototype may hold. Its screens: `example-prototype-wall-ui.test.tsx`. */
import { afterEach, describe, expect, it } from "vitest";
import { type Client, viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { boxed, heard } from "../../../plugins/prototype-wall/ui/frame";
import { apply, type Edit, NO_WALL, PATIENCE, place, Refused, type Wall, wrongWithCode } from "../../../plugins/prototype-wall/ui/rules";
import { callTool, closePlugins, openPlugin, packExample, say } from "./example-plugin-host";

const SLUG = "prototype-wall";
const worker = (id: string) => `teammates.prototype-wall-${id}`;
const PAGE = "<style>body{margin:0}</style><button>Split</button><script>document.title='x'</script>";
afterEach(closePlugins);

type Turn = { who: string; last: string; all: string; steps: number; tools: string[] };
/** A model that answers by what it is asked, since three builders work at once in no fixed order. */
function played(reply: (turn: Turn) => ReturnType<typeof say>, wait?: (turn: Turn) => Promise<void>): { resolver: ModelResolver; turns: Turn[] } {
  const turns: Turn[] = [];
  const words = (content: unknown) => (typeof content === "string" ? content : JSON.stringify(content));
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const tools = (options.tools ?? []).map((tool) => tool.name);
    if (tools.length === 0) return say('{"items":[]}');
    const messages = options.messages as { role: string; content?: unknown }[];
    const from = messages.map((one) => one.role).lastIndexOf("user");
    const all = messages.map((one) => words(one.content)).join("\n");
    const turn = { who: /You are (Purist|Showoff|Tinkerer)/.exec(all)?.[1] ?? "", last: words(messages[from]?.content), all, steps: messages.slice(from).filter((one) => one.role === "tool").length, tools };
    turns.push(turn);
    await wait?.(turn);
    return reply(turn);
  };
  const model: GeneratorModel = { modelId: "scripted/prototype-wall", generate: step, generateStep: step };
  return { resolver: Object.assign(() => model, { resolveId: (id: string) => id }), turns };
}

const wallOf = async (client: Client) => ((await client.view(viewRef(SLUG, "show"), {} as never)).value as { wall: Wall }).wall;
const codeOf = async (client: Client, id: string) => ((await client.view(viewRef(SLUG, "code"), { id } as never)).value as { html: string | null }).html;
const edit = async (client: Client, edits: unknown[]) => {
  const done = await (await client.flow(SLUG).send("edit", { edits }, { sessionId: "test" })).result({ pollMs: 20 });
  if (done.status !== "completed") throw new Error(done.error?.message ?? done.status);
  return done.output as { wall: Wall; refused?: string };
};
const turn = async (client: Client, id: string, message: string) => {
  const workforce = createWorkforceClient(client);
  const session = await workforce.ensureWorkerSession({ worker: worker(id) });
  const { requestId } = await workforce.send(session.id, message);
  return { session, done: await client.flow(session.flowId ?? session.flowKind).request(requestId).result() };
};
/** The conversation `turn` has with a builder, where the wall may open a build. */
const homeOf = async (client: Client, id: string) => (await createWorkforceClient(client).ensureWorkerSession({ worker: worker(id) })).id;
const until = async <T,>(read: () => Promise<T>, good: (value: T) => boolean): Promise<T> => {
  for (let left = 200; ; left -= 1) {
    const value = await read();
    if (good(value)) return value;
    if (left === 0) throw new Error(`Never came: ${JSON.stringify(value).slice(0, 600)}`);
    await new Promise((done) => setTimeout(done, 50));
  }
};

/** Does what `startPrototypes` says, word for word, then builds its own; a rival builds what its task names. */
const obedient = ({ who, last, all, steps }: Turn) => {
  const pin = (version: string, html = PAGE) => callTool("pinPrototype", { version, title: `${who}'s take`, note: "It does one thing.", html });
  if (/three versions/i.test(last)) {
    const goals = [...all.matchAll(/assignee \\?"([\w.-]+)\\?", title \\?"([^"\\]+)\\?" and goal \\?"(Build version [^"\\]+)/g)];
    if (steps === 0) return callTool("startPrototypes", { idea: "a tip splitter", from: [], change: "" });
    if (steps <= goals.length) return callTool("createTask", { assignee: goals[steps - 1]![1], title: goals[steps - 1]![2], goal: goals[steps - 1]![3] });
    if (steps === goals.length + 1) return pin(/call readPrototype with (v-[\w-]+)/.exec(all)![1]!);
    return say("Mine is one number.");
  }
  const asked = /Build version (v-[\w-]+)/.exec(last)?.[1];
  if (asked === undefined) return say("Noted.");
  if (steps === 0) return callTool("readPrototype", { version: asked });
  if (steps === 1) return pin(asked);
  return say("Pinned.");
};

describe("prototype-wall plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("answers “show me three versions” in a conversation with a card and three prototypes by three rivals, kept per user and over a restart", async () => {
    const model = played(obedient);
    let app = await openPlugin(SLUG, { model: model.resolver });
    const { session, done } = await turn(app.client(), "showoff", "Show me three versions of a tip splitter");
    expect(done.status).toBe("completed");

    const wall = await until(() => wallOf(app.client()), (now) => now.versions.length > 0 && now.versions.every((one) => one.state !== "building"));
    expect(wall.ideas.map((one) => one.text)).toEqual(["A tip splitter"]);
    expect(wall.versions.map((one) => [one.number, one.by, one.state, one.title])).toEqual([
      [1, "purist", "ready", "Purist's take"],
      [2, "showoff", "ready", "Showoff's take"],
      [3, "tinkerer", "ready", "Tinkerer's take"],
    ]);
    // The card names the versions and nothing else; the screen reads them live.
    const card = JSON.stringify(await app.client().sessions.state(session.id, { includeItems: true, itemTypes: ["data"] }));
    expect(card).toContain("prototype-wall:versions");
    for (const one of wall.versions) expect(card).toContain(one.id);
    expect(card).not.toContain("<button>");
    for (const one of wall.versions) expect(await codeOf(app.client(), one.id)).toBe(PAGE);

    expect((await wallOf(app.client("bob"))).versions).toEqual([]);
    expect(await codeOf(app.client("bob"), wall.versions[0]!.id)).toBeNull();
    app = await app.restart();
    expect(await wallOf(app.client())).toEqual(wall);
    expect(await codeOf(app.client(), wall.versions[2]!.id)).toBe(PAGE);
  });

  it("keeps the asked builder's own version building through the tasks it hands out", async () => {
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    const model = played(obedient, async ({ who, steps, last }) => {
      if (who === "Showoff" && steps === 3 && /three versions/.test(last)) await held;
    });
    const app = await openPlugin(SLUG, { model: model.resolver });
    const asked = turn(app.client(), "showoff", "Show me three versions of a tip splitter");
    // Both rivals are done, and every request around their tasks has ended, while Showoff still works.
    await until(() => wallOf(app.client()), (now) => now.versions.filter((one) => one.state === "ready").length === 2);
    await new Promise((done) => setTimeout(done, 300));
    expect((await wallOf(app.client())).versions[1]).toMatchObject({ by: "showoff", state: "building" });
    release();
    await asked;
    expect((await wallOf(app.client())).versions[1]!.state).toBe("ready");
  });

  it("lets a builder look at a version being built elsewhere without failing it", async () => {
    const model = played(({ steps }) => (steps === 0 ? callTool("readPrototype", { version: "v-a" }) : say("Coming along.")));
    const app = await openPlugin(SLUG, { model: model.resolver });
    await edit(app.client(), [{ do: "start", idea: { id: "i", text: "Idea" }, versions: [{ id: "v-a", by: "purist", ask: "", from: [], conversation: "elsewhere" }] }]);
    await turn(app.client(), "purist", "How is it going?");
    await new Promise((done) => setTimeout(done, 300));
    expect((await wallOf(app.client())).versions[0]).toMatchObject({ state: "building", conversation: "elsewhere" });
  });

  it("fails a rival whose task ends before it read its version, whoever asked about it meanwhile", async () => {
    const model = played((now) => (now.who === "Purist" ? (/how is/i.test(now.last) && now.steps === 0 ? callTool("readPrototype", { version: /v-[\w-]+/.exec(now.last)![0] }) : say("I can't.")) : obedient(now)), async ({ who, last }) => {
      if (who === "Purist" && !/how is/i.test(last)) await asked;
    });
    let goOn = () => {};
    const asked = new Promise<void>((done) => (goOn = done));
    const app = await openPlugin(SLUG, { model: model.resolver });
    const client = app.client();
    await turn(client, "showoff", "Show me three versions of a tip splitter");
    const waiting = (await wallOf(client)).versions[0]!;
    expect(waiting).toMatchObject({ by: "purist", state: "building" });
    // Asking Purist about it, in the user's own conversation, neither takes the build nor fails it.
    await turn(client, "purist", `How is ${waiting.id} going?`);
    await new Promise((done) => setTimeout(done, 300));
    expect((await wallOf(client)).versions[0]).toEqual(waiting);
    goOn();
    const ended = await until(() => wallOf(client), (now) => now.versions[0]!.state !== "building");
    expect(ended.versions[0]).toMatchObject({ state: "failed", why: "Purist stopped without a prototype." });
  });

  it("gives its tools to no other teammate", async () => {
    const model = played(() => say("Hi."));
    const app = await openPlugin(SLUG, { model: model.resolver });
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: "teammates.writer" });
    const { requestId } = await workforce.send(session.id, "Hi");
    await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
    expect(model.turns.at(-1)!.tools).not.toContain("pinPrototype");
  });

  it("builds a mix from the code of both its parents, lets only its own builder pin it, and never twice", async () => {
    const said: string[] = [];
    const model = played((now) => {
      const id = /Build version (v-[\w-]+)/.exec(now.last)![1]!;
      const pin = callTool("pinPrototype", { version: id, title: "T", note: "N", html: `<p>${now.who}</p>` });
      if (now.steps === 0) return callTool("readPrototype", { version: id });
      if (now.steps < 3) return pin;
      said.push(now.all);
      return say("Done.");
    });
    const app = await openPlugin(SLUG, { model: model.resolver });
    const client = app.client();
    const first = await Promise.all([["v-a", "purist"], ["v-b", "showoff"]].map(async ([id, by]) => ({ id, by, ask: "", from: [], conversation: await homeOf(client, by!) })));
    await edit(client, [{ do: "start", idea: { id: "i", text: "Idea" }, versions: first }]);
    await Promise.all([turn(client, "purist", "Build version v-a"), turn(client, "showoff", "Build version v-b")]);
    expect((await wallOf(client)).versions.map((one) => one.state)).toEqual(["ready", "ready"]);
    expect(said.join()).toContain("already on the wall");

    await edit(client, [{ do: "start", idea: { id: "i", text: "" }, versions: [{ id: "v-m", by: "tinkerer", ask: "Both at once", from: ["v-a", "v-b"], conversation: await homeOf(client, "tinkerer") }] }]);
    await turn(client, "purist", "Build version v-m");
    expect((await wallOf(client)).versions[2]!.state).toBe("building");
    expect(said.at(-1)).toContain("Tinkerer's to build");
    await turn(client, "tinkerer", "Build version v-m");
    expect(said.at(-1)).toContain("<p>Purist</p>");
    expect(said.at(-1)).toContain("<p>Showoff</p>");
    expect((await wallOf(client)).versions[2]).toMatchObject({ number: 3, state: "ready", from: ["v-a", "v-b"], ask: "Both at once" });
  });

  it("says so when a builder stops without a prototype, and builds it on a second try", async () => {
    let give = true;
    const model = played((now) => (give ? (now.steps === 0 ? callTool("readPrototype", { version: "v-a" }) : say("I can't.")) : obedient(now)));
    const app = await openPlugin(SLUG, { model: model.resolver });
    await edit(app.client(), [{ do: "start", idea: { id: "i", text: "Idea" }, versions: [{ id: "v-a", by: "purist", ask: "", from: [], conversation: await homeOf(app.client(), "purist") }] }]);
    await turn(app.client(), "purist", "Build version v-a");
    const failed = await until(() => wallOf(app.client()), (now) => now.versions[0]!.state !== "building");
    expect(failed.versions[0]).toMatchObject({ state: "failed", why: "Purist stopped without a prototype." });
    give = false;
    expect((await edit(app.client(), [{ do: "retry", id: "v-a", conversation: await homeOf(app.client(), "purist") }])).refused).toBeUndefined();
    await turn(app.client(), "purist", "Build version v-a");
    expect((await wallOf(app.client())).versions[0]!.state).toBe("ready");
  });

  it("deletes the code with its idea, and refuses a screen that claims a version is finished", async () => {
    const app = await openPlugin(SLUG, { model: played(obedient).resolver });
    await edit(app.client(), [{ do: "start", idea: { id: "i", text: "Idea" }, versions: [{ id: "v-a", by: "purist", ask: "", from: [], conversation: await homeOf(app.client(), "purist") }] }]);
    await expect(edit(app.client(), [{ do: "land", id: "v-a", by: "purist", title: "x", note: "y" }])).rejects.toThrow();
    await turn(app.client(), "purist", "Build version v-a");
    expect(await codeOf(app.client(), "v-a")).toBe(PAGE);
    expect((await edit(app.client(), [{ do: "remove", idea: "i" }])).wall.versions).toEqual([]);
    expect(await codeOf(app.client(), "v-a")).toBeNull();
  });
});

describe("prototype-wall rules", () => {
  const begin = (count = 3): Wall =>
    apply(NO_WALL, [{ do: "start", idea: { id: "i", text: "Idea" }, versions: (["purist", "showoff", "tinkerer"] as const).slice(0, count).map((by, at) => ({ id: `v${at + 1}`, by, ask: "", from: [], conversation: `c${at}` })) }], 0);
  const land = (id: string, by: "purist" | "showoff" | "tinkerer"): Edit => ({ do: "land", id, by, turn: { conversation: `c${Number(id.slice(1)) - 1}`, request: "r", task: false }, title: id, note: "n" });
  const ready = () => apply(begin(), [land("v1", "purist"), land("v2", "showoff"), land("v3", "tinkerer")], 0);
  const child = (id: string, ...from: string[]): Edit => ({ do: "start", idea: { id: "i", text: "" }, versions: [{ id, by: "purist", ask: "Change", from, conversation: id }] });
  const at = (wall: Wall) => Object.fromEntries(place(wall.versions).map((spot) => [spot.version.id, [spot.row, spot.column]]));

  it("hangs a version under what it was made from, and a mix between its parents", () => {
    let wall = apply(ready(), [child("a", "v3")], 0);
    expect(at(wall)).toEqual({ v1: [0, 0], v2: [0, 1], v3: [0, 2], a: [1, 2] });
    wall = apply(wall, [child("b", "v3"), child("c", "v1", "v2"), child("d", "v1")], 0);
    // The row under the first is full after three, so the fourth goes one lower, in its own column.
    expect(at(wall)).toMatchObject({ b: [1, 1], c: [1, 0], d: [2, 0] });
  });

  it("keeps the place of a taken-down version only while something came from it", () => {
    const wall = apply(apply(ready(), [child("a", "v2")], 0), [{ do: "down", id: "v2", on: true }, { do: "down", id: "v3", on: true }], 0);
    expect(Object.keys(at(wall)).sort()).toEqual(["a", "v1", "v2"]);
    expect(() => apply(wall, [child("x", "v2")], 0)).toThrow(Refused);
  });

  it("never gives a number twice, holds one pick, and refuses a thirteenth version", () => {
    let wall = apply(ready(), [child("a", "v1"), { do: "down", id: "a", on: true }, child("b", "v1")], 0);
    expect(wall.versions.at(-1)!.number).toBe(5);
    wall = apply(wall, [{ do: "pick", id: "v1", on: true }, { do: "pick", id: "v2", on: true }], 0);
    expect(wall.versions.filter((one) => one.picked).map((one) => one.id)).toEqual(["v2"]);
    for (let n = 0; n < 8; n += 1) wall = apply(wall, [child(`n${n}`, "v1")], 0);
    expect(() => apply(wall, [child("over", "v1")], 0)).toThrow("holds 12");
  });

  it("offers another try only after the builder had its time", () => {
    const retry: Edit = { do: "retry", id: "v1", conversation: "new" };
    expect(() => apply(begin(), [retry], PATIENCE)).toThrow("still being built");
    expect(apply(begin(), [retry], PATIENCE + 1).versions[0]).toMatchObject({ state: "building", conversation: "new" });
    // The end of the first try can't fail the second.
    expect(apply(apply(begin(), [retry], PATIENCE + 1), [{ do: "fail", conversation: "c0", why: "x" }], 0).versions[0]!.state).toBe("building");
    // Nor can the first builder take the second try for its own.
    const second = apply(begin(), [retry], PATIENCE + 1);
    expect(apply(second, [{ do: "claim", id: "v1", turn: { conversation: "c0", request: "r", task: false } }], 0)).toBe(second);
    // Nor hang its own result there.
    expect(() => apply(second, [land("v1", "purist")], 0)).toThrow("another conversation");
  });

  it("refuses code that loads, sends, stores or holds a frame, and takes plain code", () => {
    for (const bad of [
      "<iframe srcdoc=x></iframe>",
      "<script>document.createElement('iframe')</script>",
      "<script src=https://cdn.example/x.js></script>",
      "<img src='//x.example/a.png'>",
      "<style>@import url(x)</style>",
      "<script>fetch('/api')</script>",
      "<script>new RTCPeerConnection()</script>",
      "<script>localStorage.x = 1</script>",
      "<style>body{width:300px}</style>",
      "<a href='https://x.example/'>x</a>",
      "<script>location.href = 'https://x.example'</script>",
      "<template shadowrootmode=open></template>",
      "<script>document.write('x')</script>",
      "x".repeat(14_001),
    ])
      expect(wrongWithCode(bad), bad.slice(0, 60)).toBeDefined();
    expect(wrongWithCode(PAGE)).toBeUndefined();
    expect(wrongWithCode("<style>p{max-width:300px;line-height:400px}</style><script>const location='Rome';for(let i=0,frame=9;i<frame;i++);</script>")).toBeUndefined();
    expect(wrongWithCode('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>')).toBeUndefined();
  });

  it("hears only the prototype's own frame", () => {
    const own = {};
    const frame = (inner: readonly object[]) => ({ contentWindow: inner }) as never;
    const said = (source: object) => ({ source, data: { prototype: "error", text: "x" } }) as never;
    expect(heard(said(own), frame([own]))).toEqual({ error: "x" });
    expect(heard(said({}), frame([own]))).toBeUndefined();
    expect(heard(said(own), frame([]))).toBeUndefined();
  });

  it("boxes code in two sandboxes without the app's origin, and code can't close its own box", () => {
    const outer = boxed(`"></iframe><script>parent.escaped=1</script>`);
    expect(outer).not.toContain("allow-same-origin");
    expect(outer.match(/<iframe /g)).toHaveLength(1);
    // Everything of the prototype sits inside the one quoted attribute.
    expect(outer.slice(outer.indexOf('srcdoc="') + 8, outer.lastIndexOf('"'))).not.toContain('"');
    expect(outer.indexOf("frame-src 'none'")).toBeLessThan(outer.indexOf("<iframe"));
  });
});
