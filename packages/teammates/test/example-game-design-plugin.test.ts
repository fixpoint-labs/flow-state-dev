/** The `game-design` plugin in the real Teammates host: what is packed, what Game Maker may do, and what is kept. Its screens: `example-game-design-ui.test.tsx`. */
import { afterEach, describe, expect, it } from "vitest";
import { type Client, viewRef } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { boxed, SANDBOX, standalone } from "../../../plugins/game-design/ui/frame";
import { apply, type Built, type Game, wrongWith } from "../../../plugins/game-design/ui/rules";
import { sample } from "../../../plugins/game-design/kit/sample";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "game-design";
const MAKER = "teammates.game-design-maker";
const CODE = "let x = 0; game.start({ reset() { x = 0 }, update(dt) { x += tune.speed * dt; if (x > 800) game.over({ won: true }) }, draw(g) { g.fillRect(x, 0, 9, 9) } });";
const SPEED = { key: "speed", name: "Speed", unit: "px/s", min: 0, max: 400, step: 10, values: [100], labels: [], round: false };
const handIn = (over: Record<string, unknown> = {}) => ({ name: "Runner", title: "First version", controls: "It runs by itself.", document: [{ title: "Goal", text: "Run at {speed} to the far side." }], numbers: [SPEED], code: CODE, ...over });
const built = (over: Partial<Built> = {}): Built => ({ game: "Runner", title: "First", controls: "Watch", sections: [{ title: "Goal", text: "Run at {speed}." }], dials: [SPEED], code: "v", ...over });

afterEach(closePlugins);

type App = Awaited<ReturnType<typeof openPlugin>>;
const run = async <T>(client: Client, action: string, input: Record<string, unknown>): Promise<T> => {
  const result = await (await client.flow(SLUG).send(action, input, { sessionId: `s-${Math.random()}` })).result({ pollMs: 20 });
  if (result.status !== "completed") throw new Error(result.error?.message ?? result.status);
  return result.output as T;
};
const gameOf = async (app: App, id: string, user?: string) => ((await app.client(user).view(viewRef(SLUG, "game"), { id } as never)).value as { game: Game | null }).game;
/** What the page does to have a version built: a conversation of its own with Game Maker. */
const ask = async (app: App, conversation: string, message: string, worker = MAKER) => {
  const roster = (await app.client().view(viewRef("workforce-roster", "roster"))).value as { id: string; flow: string }[];
  const flow = app.client().flow(roster.find((one) => one.id === worker)!.flow);
  await flow.createSession({ sessionId: conversation, state: { workerId: worker } });
  return (await flow.send("respond", { message }, { sessionId: conversation })).result({ pollMs: 20 });
};

describe("game-design plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built: now } = await packExample(SLUG);
    expect(now).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("builds a version from the page, then another that keeps the number the user tuned", async () => {
    const { resolver, calls } = scriptedModel([
      callTool("readGameDesign", { game: "g1", version: "v1" }),
      callTool("buildGameDesign", { game: "g1", version: "v1", ...handIn() }),
      say("Try the speed."),
      callTool("readGameDesign", { game: "g1", version: "v2" }),
      callTool("buildGameDesign", { game: "g1", version: "v2", ...handIn({ title: "Slower start", numbers: [{ ...SPEED, values: [50] }] }) }),
      say("Done."),
    ]);
    let app = await openPlugin(SLUG, { model: resolver });
    await run(app.client(), "start", { id: "g1", idea: "A runner", version: { id: "v1", conversation: "c1" } });
    expect((await gameOf(app, "g1"))!.versions[0]).toMatchObject({ state: "building", number: 1 });
    await ask(app, "c1", "Build version v1 of game g1.");
    expect((await gameOf(app, "g1"))!).toMatchObject({ title: "Runner", versions: [{ state: "ready", title: "First version" }] });

    await run(app.client(), "edit", { game: "g1", edits: [{ do: "tune", version: "v1", values: { speed: [240] } }] });
    await run(app.client(), "edit", { game: "g1", edits: [{ do: "note", id: "n1", version: "v1", text: "Too fast at the end", values: {}, seconds: 12 }] });
    await run(app.client(), "edit", { game: "g1", edits: [{ do: "build", id: "v2", from: "v1", ask: "Start slower", conversation: "c2" }] });
    await ask(app, "c2", "Build version v2 of game g1.");
    // The brief carries what was asked, the user's note, and the number they set.
    const brief = calls.at(-1)!.prompt;
    for (const part of ["Start slower", "Too fast at the end", "speed 240 px/s"]) expect(brief).toContain(part);
    const [first, second] = (await gameOf(app, "g1"))!.versions;
    expect(second).toMatchObject({ state: "ready", from: "v1", dials: [{ key: "speed", values: [240] }] });
    // The version it came from stays as it was built.
    expect(first!.dials[0]!.values).toEqual([100]);

    app = await app.restart();
    expect((await gameOf(app, "g1"))!.versions).toHaveLength(2);
    expect(await gameOf(app, "g1", "bob")).toBeNull();
  });

  it("starts a game from a conversation, and puts its card there", async () => {
    const { resolver } = scriptedModel([callTool("startGameDesign", { idea: "A runner" }), say("On it.")]);
    const app = await openPlugin(SLUG, { model: resolver });
    await ask(app, "chat", "Make me a runner");
    const { games } = (await app.client().view(viewRef(SLUG, "games"), {} as never)).value as { games: { id: string }[] };
    expect(games).toHaveLength(1);
    const { items } = await app.client().sessions.state("chat", { includeItems: true });
    expect(items!.filter((item) => item.type === "data" && (item as { dataType?: string }).dataType === "game-design:game")).toHaveLength(1);
    // A turn that ends without handing the game in leaves a version that says so, not one that waits forever.
    expect((await gameOf(app, games[0]!.id))!.versions[0]).toMatchObject({ state: "failed" });
  });

  it("gives its tools to nobody else, and refuses a build that isn't this conversation's", async () => {
    const { resolver, calls } = scriptedModel([say("Hello."), callTool("buildGameDesign", { game: "g1", version: "v1", ...handIn() }), say("No.")]);
    const app = await openPlugin(SLUG, { model: resolver });
    await run(app.client(), "start", { id: "g1", idea: "A runner", version: { id: "v1", conversation: "c1" } });
    await ask(app, "w", "Hi", "teammates.writer");
    expect(calls[0]!.tools.filter((name) => /GameDesign/.test(name))).toEqual([]);
    await ask(app, "elsewhere", "Build it");
    expect(calls.at(-1)!.prompt).toContain("Not taken.");
    expect((await gameOf(app, "g1"))!.versions[0]!.state).toBe("building");
  });

  it("doesn't let a screen finish a build", async () => {
    const app = await openPlugin(SLUG);
    await run(app.client(), "start", { id: "g1", idea: "A runner", version: { id: "v1", conversation: "c1" } });
    await expect(run(app.client(), "edit", { game: "g1", edits: [{ do: "land", id: "v1", turn: { conversation: "c1", request: "r" }, built: built() }] })).rejects.toThrow();
  });

  it("adds a sidebar row and a sheet that build", async () => {
    const app = await openPlugin(SLUG);
    for (const [slot, key] of [["sectionItems", "workers/game-design"], ["sheets", "game-design/main"]] as const) {
      const fill = (await app.fills(slot)).find((one) => one.key === key);
      expect(fill).toBeDefined();
      expect(fill!.error).toBeUndefined();
    }
  });
});

describe("what a build must be", () => {
  it.each([
    ["never starts", {}, "tune.speed; game.over({})", "game.start"],
    ["never ends", {}, "game.start({}); tune.speed", "never ends"],
    ["reaches for the page", {}, `${CODE} fetch("/api")`, `no "fetch"`],
    ["has a number the code ignores", {}, CODE.replace("tune.speed", "5"), "never reads tune.speed"],
    ["reads a number it doesn't have", {}, `${CODE} tune.gravity`, "tune.gravity"],
    ["writes a unit twice", { sections: [{ title: "Goal", text: "Run at {speed} px/s." }] }, CODE, "already shows its unit"],
    ["leaves a number out of the document", { sections: [{ title: "Goal", text: "Run." }] }, CODE, "never names {speed}"],
  ])("is refused when it %s", (_what, over, code, said) => {
    expect(wrongWith(built(over), code)).toContain(said);
  });
  it("is taken when it holds together, the sample's versions included", () => {
    expect(wrongWith(built(), CODE)).toBeUndefined();
    const { game, codes } = sample(0);
    for (const one of game.versions) expect(wrongWith({ game: game.title, title: one.title, controls: one.controls, sections: one.sections, dials: one.dials, code: one.code }, codes[one.code as keyof typeof codes]!)).toBeUndefined();
  });
});

describe("versions", () => {
  const { game } = sample(0);
  const last = game.versions.at(-1)!;
  it("saves tuned numbers as a new version and leaves the old one as it was", () => {
    const [dial] = last.dials;
    const moved = [dial!.values[0]! + dial!.step];
    const after = apply(game, [{ do: "tune", version: last.id, values: { [dial!.key]: moved } }, { do: "save", version: last.id, id: "next", title: "" }], 1);
    const saved = after.versions.at(-1)!;
    expect(saved).toMatchObject({ id: "next", from: last.id, code: last.code });
    expect(saved.dials[0]!.values).toEqual(moved);
    expect(after.versions.find((one) => one.id === last.id)).toEqual(last);
  });
  it("marks a rule whose words ran ahead of the game", () => {
    const sections = last.sections.map((one, at) => (at === 0 ? { ...one, text: "Survive two nights.", ahead: true } : one));
    const after = apply(game, [{ do: "write", version: last.id, sections }], 1).versions.at(-1)!;
    expect(after.changes.sections!.map((one) => one.ahead)).toEqual(last.sections.map((_, at) => at === 0));
  });
  it("counts only plays with the version's own numbers", () => {
    const play = { do: "play", version: last.id, seconds: 30, won: true, score: null } as const;
    const other = { [last.dials[0]!.key]: [last.dials[0]!.values[0]! + last.dials[0]!.step] };
    const after = apply(game, [{ ...play, values: {} }, { ...play, values: other }], 1);
    expect(after.plays.filter((one) => Object.keys(one.values).length === 0)).toHaveLength(1);
  });
});

describe("the box a game runs in", () => {
  const hostile = `</script><script>parent.alert(1)</script><!-- ${CODE}`;
  it("gives the frame scripts and nothing else, under a policy that opens no connection", () => {
    expect(SANDBOX).toBe("allow-scripts");
    for (const page of [boxed(CODE), standalone("Runner", CODE, "Watch", [])]) {
      const policy = /content="([^"]+)"/.exec(page)![1]!;
      expect(policy.split("; ").sort()).toEqual(["default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", "worker-src blob:"]);
    }
  });
  it("doesn't let code or a title end the script it stands in", () => {
    for (const page of [boxed(hostile), standalone("</title><script>1</script>", hostile, "</p><img src=x>", [])]) {
      expect(page.match(/<\/script>/g)).toHaveLength(1);
      expect(page).not.toContain("<img");
    }
  });
});
