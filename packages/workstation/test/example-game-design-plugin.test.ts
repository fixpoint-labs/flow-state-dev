/** The `game-design` plugin in the real Workstation host: what is packed, what Game Maker may do, and what is kept. Its screens: `example-game-design-ui.test.tsx`. */
import { createContext, runInContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { type Client, viewRef } from "@flow-state-dev/client";
import { boxed, SANDBOX, standalone } from "../../../plugins/game-design/ui/frame";
import { aheadOf, apply, chatOf, type Built, carriedBy, type Game, notesFor, pastOf, playedWith, Refused, tallyOf, unitless, wordsOf, wrongWith } from "../../../plugins/game-design/ui/rules";
import { sample } from "../../../plugins/game-design/kit/sample";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "game-design";
const MAKER = "game-design.maker";
/** The game `g1` and its own conversation, as the page names it. */
const SECRET = "0123456789abcdef";
const CHAT = chatOf("g1", SECRET);
const CODE = "let x = 0; game.start({ reset() { x = 0 }, update(dt) { x += tune.speed * dt; if (x > 800) game.over({ won: true }) }, draw(g) { g.fillRect(x, 0, 9, 9) } });";
const SPEED = { key: "speed", name: "Speed", unit: "px/s", min: 0, max: 400, step: 10, values: [100], labels: [], round: false };
const handIn = (over: Record<string, unknown> = {}) => ({ name: "Runner", title: "First version", controls: "It runs by itself.", document: [{ title: "Goal", text: "Run at {speed} to the far side." }], numbers: [SPEED], code: CODE, dropped: [], ...over });
const built = (over: Partial<Built> = {}): Built => ({ game: "Runner", title: "First", controls: "Watch", sections: [{ title: "Goal", text: "Run at {speed}." }], dials: [SPEED], code: "v", ...over });

afterEach(closePlugins);

type App = Awaited<ReturnType<typeof openPlugin>>;
const run = async <T>(client: Client, action: string, input: Record<string, unknown>): Promise<T> => {
  const result = await (await client.flow(SLUG).send(action, input, { sessionId: `s-${Math.random()}` })).result({ pollMs: 20 });
  if (result.status !== "completed") throw new Error(result.error?.message ?? result.status);
  return result.output as T;
};
const gameOf = async (app: App, id: string, user?: string) => ((await app.client(user).view(viewRef(SLUG, "game"), { id } as never)).value as { game: Game | null }).game;
/** What the page does when something is said to Game Maker: it opens the conversation, unless it is there. */
const ask = async (app: App, conversation: string, message: string, worker = MAKER) => {
  const roster = (await app.client().view(viewRef("workforce-roster", "roster"))).value as { id: string; flow: string }[];
  const flow = app.client().flow(roster.find((one) => one.id === worker)!.flow);
  await flow.createSession({ sessionId: conversation, state: { workerId: worker } }).catch((error: { status?: number }) => (error.status === 409 ? undefined : Promise.reject(error)));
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
    await run(app.client(), "start", { id: "g1", idea: "A runner", version: { id: "v1", secret: SECRET } });
    expect((await gameOf(app, "g1"))!.versions[0]).toMatchObject({ state: "building", number: 1 });
    await ask(app, CHAT, "Build version v1 of game g1.");
    expect((await gameOf(app, "g1"))!).toMatchObject({ title: "Runner", versions: [{ state: "ready", title: "First version" }] });

    await run(app.client(), "edit", { game: "g1", edits: [{ do: "tune", version: "v1", values: { speed: [240] } }] });
    await run(app.client(), "edit", { game: "g1", edits: [{ do: "note", id: "n1", version: "v1", text: "Too fast at the end", values: {}, seconds: 12 }] });
    await run(app.client(), "edit", { game: "g1", edits: [{ do: "build", id: "v2", from: "v1", ask: "Start slower" }] });
    await ask(app, CHAT, "Build version v2 of game g1.");
    // Both in the one conversation, each with its card.
    const { items } = await app.client().sessions.state(CHAT, { includeItems: true });
    expect(items!.flatMap((item) => ((item as { dataType?: string }).dataType === "game-design:game" ? [(item as unknown as { value: { version: string } }).value.version] : []))).toEqual(["v1", "v2"]);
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

  it("builds from a version whose number the user set beyond its range", async () => {
    const { resolver, calls } = scriptedModel([
      callTool("readGameDesign", { game: "g1", version: "v1" }),
      callTool("buildGameDesign", { game: "g1", version: "v1", ...handIn() }),
      say("Done."),
      callTool("readGameDesign", { game: "g1", version: "v3" }),
      // The maker keeps the number and, wrongly, its old range.
      callTool("buildGameDesign", { game: "g1", version: "v3", ...handIn({ numbers: [{ ...SPEED, values: [900] }] }) }),
      say("Done."),
    ]);
    const app = await openPlugin(SLUG, { model: resolver });
    await run(app.client(), "start", { id: "g1", idea: "A runner", version: { id: "v1", secret: SECRET } });
    await ask(app, CHAT, "Build version v1 of game g1.");
    await run(app.client(), "edit", { game: "g1", edits: [{ do: "tune", version: "v1", values: { speed: [900] } }, { do: "save", version: "v1", id: "v2", title: "" }, { do: "build", id: "v3", from: "v2", ask: "Add a jump" }] });
    await ask(app, CHAT, "Build version v3 of game g1.");
    expect(calls.at(-1)!.prompt).toContain("is ready to play");
    expect((await gameOf(app, "g1"))!.versions.at(-1)).toMatchObject({ state: "ready", dials: [{ values: [900], max: 400 }] });
  });

  it("asks for a number the user set when a build leaves it out, and keeps two builds handed in at once apart", async () => {
    const GRAVITY = { ...SPEED, key: "gravity", name: "Gravity" };
    const without = handIn({ numbers: [GRAVITY], document: [{ title: "Goal", text: "Fall at {gravity}." }], code: CODE.replace("speed", "gravity") });
    const twice = { ...callTool("a", {}), toolCalls: ["A", "B"].map((title) => ({ toolCallId: title, toolName: "buildGameDesign", args: { game: "g1", version: "v2", ...handIn({ title, code: `${CODE} // ${title}` }) } })) } as ReturnType<typeof callTool>;
    const { resolver, calls } = scriptedModel([callTool("buildGameDesign", { game: "g1", version: "v1", ...handIn() }), say("."), callTool("buildGameDesign", { game: "g1", version: "v2", ...without }), twice, say(".")]);
    const app = await openPlugin(SLUG, { model: resolver });
    await run(app.client(), "start", { id: "g1", idea: "A runner", version: { id: "v1", secret: SECRET } });
    await ask(app, CHAT, "Build it");
    await run(app.client(), "edit", { game: "g1", edits: [{ do: "tune", version: "v1", values: { speed: [240] } }, { do: "build", id: "v2", from: "v1", ask: "Fall instead" }] });
    await ask(app, CHAT, "Build it");
    expect(calls[3]!.prompt).toContain("Keep the number speed");
    const done = (await gameOf(app, "g1"))!.versions[1]!;
    const { code } = (await app.client().view(viewRef(SLUG, "code"), { id: done.code } as never)).value as { code: string };
    expect(code).toContain(`// ${done.title}`);
  });

  it("won't change a number the user saved in an earlier version, unless that is what they asked for", async () => {
    const at = (value: number) => ({ ...SPEED, values: [value] });
    const to = { game: "g1", version: "v3" };
    const { resolver, calls } = scriptedModel([callTool("buildGameDesign", { game: "g1", version: "v1", ...handIn() }), say("."), callTool("buildGameDesign", { ...to, ...handIn({ numbers: [at(300)] }) }), callTool("buildGameDesign", { ...to, ...handIn({ numbers: [at(300)], dropped: ["speed"] }) }), say(".")]);
    const app = await openPlugin(SLUG, { model: resolver });
    await run(app.client(), "start", { id: "g1", idea: "A runner", version: { id: "v1", secret: SECRET } });
    await ask(app, CHAT, "Build it");
    await run(app.client(), "edit", { game: "g1", edits: [{ do: "tune", version: "v1", values: { speed: [240] } }, { do: "save", version: "v1", id: "v2", title: "" }, { do: "build", id: "v3", from: "v2", ask: "Make it faster" }] });
    await ask(app, CHAT, "Build it");
    expect(calls[3]!.prompt).toContain("set Speed to 240");
    expect((await gameOf(app, "g1"))!.versions[2]!.dials[0]!.values).toEqual([300]);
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

  it("tells Game Maker how the game stands, and starts a change from the version the user has open", async () => {
    const { resolver, calls } = scriptedModel([callTool("buildGameDesign", { game: "g1", version: "v1", ...handIn() }), say("."), callTool("changeGameDesign", { game: "g1", from: "", change: "Add a jump" }), say("I couldn't."), say("Hello.")]);
    const app = await openPlugin(SLUG, { model: resolver });
    await run(app.client(), "start", { id: "g1", idea: "A runner", version: { id: "v1", secret: SECRET } });
    await ask(app, CHAT, "A runner");
    expect(calls[0]!.prompt).toContain("Waiting for you to build here: version 1 (id v1)");
    await run(app.client(), "edit", { game: "g1", edits: [{ do: "tune", version: "v1", values: { speed: [240] } }, { do: "save", version: "v1", id: "v2", title: "Fast" }, { do: "look", version: "v1" }] });
    await ask(app, CHAT, "Add a jump");
    expect(calls[2]!.prompt).toContain("The user has version 1 open");
    expect((await gameOf(app, "g1"))!.versions[2]).toMatchObject({ from: "v1", ask: "Add a jump", state: "failed" });
    await ask(app, CHAT, "And now?");
    expect(calls.at(-1)!.prompt).toContain("Nothing came of it");
    // Another conversation is told nothing of it, even one named like the game's.
    const other = chatOf("g1", "ffffffffffffffff");
    await ask(app, other, "Hi");
    expect(calls.at(-1)!.prompt).not.toContain("The user has version");
  });

  it("isn't on the list of teammates", async () => {
    const app = await openPlugin(SLUG);
    const roster = (await app.client().view(viewRef("workforce-roster", "roster"))).value as { id: string; userSession?: string }[];
    expect(roster.find((one) => one.id === MAKER)).toMatchObject({ userSession: "none" });
  });

  it("gives its tools to nobody else, and refuses a build that isn't this conversation's", async () => {
    const { resolver, calls } = scriptedModel([say("Hello."), callTool("buildGameDesign", { game: "g1", version: "v1", ...handIn() }), say("No.")]);
    const app = await openPlugin(SLUG, { model: resolver });
    await run(app.client(), "start", { id: "g1", idea: "A runner", version: { id: "v1", secret: SECRET } });
    await ask(app, "w", "Hi", "teammates.writer");
    expect(calls[0]!.tools.filter((name) => /GameDesign/.test(name))).toEqual([]);
    await ask(app, "elsewhere", "Build it");
    expect(calls.at(-1)!.prompt).toContain("Not taken.");
    expect((await gameOf(app, "g1"))!.versions[0]!.state).toBe("building");
  });

  it("doesn't let a screen finish a build", async () => {
    const app = await openPlugin(SLUG);
    await run(app.client(), "start", { id: "g1", idea: "A runner", version: { id: "v1", secret: SECRET } });
    await expect(run(app.client(), "edit", { game: "g1", edits: [{ do: "land", id: "v1", turn: { conversation: "c1", request: "r" }, built: built(), dropped: [] }] })).rejects.toThrow();
  });

  it("adds a page that builds, with a tab on the rail", async () => {
    const app = await openPlugin(SLUG);
    const page = (await app.fills("pages")).find((one) => one.key === "game-design");
    expect(page).toMatchObject({ title: "Game Design", fields: { icon: "map-pin" } });
    expect(page!.error).toBeUndefined();
  });
});

describe("what a build must be", () => {
  it.each([
    ["never starts", {}, "tune.speed; game.over({})", "game.start"],
    ["never ends", {}, "game.start({}); tune.speed", "never ends"],
    ["reaches for the page", {}, `${CODE} fetch("/api")`, `no "fetch"`],
    ["has a number the code ignores", {}, CODE.replace("tune.speed", "5"), "never reads tune.speed"],
    ["reads a number it doesn't have", {}, `${CODE} tune.gravity`, "tune.gravity"],
    ["leaves a number out of the document", { sections: [{ title: "Goal", text: "Run." }] }, CODE, "never names {speed}"],
  ])("is refused when it %s", (_what, over, code, said) => {
    expect(wrongWith(built(over), code)).toContain(said);
  });
  it("needn't name a number the user took out of the document", () => {
    const over = { sections: [{ title: "Goal", text: "Run." }] };
    expect(wrongWith(built(over), CODE, ["speed"])).toBeUndefined();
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
  it("keeps a deleted rule in sight until a build takes it out of the game", () => {
    const [first, ...rest] = last.sections;
    const after = apply(game, [{ do: "write", version: last.id, sections: [{ ...first!, gone: true, ahead: true }, ...rest] }], 1).versions.at(-1)!;
    expect(aheadOf(after).map((one) => one.id)).toEqual([first!.id]);
  });
  it("holds a number the user set through builds and a deleted ancestor, until they ask to change it", () => {
    const key = last.dials[0]!.key;
    const turn = { conversation: "c", request: "r" };
    const { title, controls, sections, code } = last;
    const brought = { game: "", title, controls, sections, dials: last.dials.map((dial) => (dial.key === key ? { ...dial, values: [210] } : dial)), code };
    const saved = apply(game, [{ do: "tune", version: last.id, values: { [key]: [200] } }, { do: "save", version: last.id, id: "mine", title: "" }, { do: "drop", id: last.id }], 1);
    expect(saved.versions.at(-1)!.byHand).toEqual([key]);
    // The same number, not saved yet when the build is asked for.
    const waiting = apply(game, [{ do: "tune", version: last.id, values: { [key]: [200] } }, { do: "build", id: "next", from: last.id, ask: "Bears", conversation: "c" }], 1);
    const land = (dropped: string[]) => apply(waiting, [{ do: "land", id: "next", turn, built: brought, dropped }], 2).versions.at(-1)!;
    const seen = [land([]), land([key])].map((one) => [one.dials[0]!.values, one.byHand]);
    expect(seen).toEqual([[[200], [key]], [[210], []]]);
  });
  it("notes the numbers a round is played with, not one that waits for the next round", () => {
    const waits = last.dials.find((dial) => dial.round)!.key;
    const live = last.dials.find((dial) => !dial.round)!.key;
    const tuned = { ...last, changes: { ...last.changes, values: { [waits]: [5], [live]: [200] } } };
    expect(playedWith(tuned, {})).toEqual({ [live]: [200] });
    expect(playedWith(tuned, { [waits]: [4] })).toEqual({ [waits]: [4], [live]: [200] });
  });
  it("won't lose what a waiting build is made from", () => {
    const waiting = apply(game, [{ do: "build", id: "next", from: last.id, ask: "Add bears", conversation: "c" }], 1);
    expect(() => apply(waiting, [{ do: "drop", id: last.id }], 2)).toThrow(Refused);
  });
  it("knows when a draft is in a later version, and only while it hasn't moved on", () => {
    const tune = (value: number) => ({ do: "tune", version: last.id, values: { [last.dials[0]!.key]: [value] } }) as const;
    const turn = { conversation: "c", request: "r" };
    const { title, controls, sections, dials, code } = last;
    const landed = apply(game, [tune(200), { do: "build", id: "next", from: last.id, ask: "Bears", conversation: "c" }, { do: "land", id: "next", turn, built: { game: "", title, controls, sections, dials, code }, dropped: [] }], 1);
    const draft = (now: Game) => carriedBy(now, now.versions.find((one) => one.id === last.id)!)?.id;
    expect([draft(landed), draft(apply(landed, [tune(210)], 2))]).toEqual(["next", undefined]);
  });
  it("lets a build fail as unreached only while nobody has read it", () => {
    const waiting = apply(game, [{ do: "talk", secret: SECRET }, { do: "build", id: "next", from: last.id, ask: "Bears" }], 1);
    const unreached = { do: "unreached", id: "next" } as const;
    const read = apply(waiting, [{ do: "claim", id: "next", turn: { conversation: waiting.chat!, request: "r" } }], 2);
    expect([waiting, read].map((now) => apply(now, [unreached], 3).versions.at(-1)!.state)).toEqual(["failed", "building"]);
  });
  it("keeps the first name its conversation gets, and the older conversations of versions built before it had one", () => {
    const old = apply(game, [{ do: "build", id: "next", from: last.id, ask: "Bears", conversation: "old" }], 1);
    const now = apply(old, [{ do: "talk", secret: SECRET }, { do: "talk", secret: "ffffffffffffffff" }], 2);
    expect(now.chat).toBe(chatOf(game.id, SECRET));
    expect(pastOf(now, now.versions.at(-1)!)).toBe("old");
    // The user can stop what is built beside the game. What another conversation builds is that one's.
    expect(apply(now, [{ do: "stopped", id: "next" }], 3).versions.at(-1)!.state).toBe("building");
    const here = apply(now, [{ do: "build", id: "b", from: last.id, ask: "Owls" }], 3);
    expect(pastOf(here, here.versions.at(-1)!)).toBeUndefined();
    expect(apply(here, [{ do: "stopped", id: "b" }], 4).versions.at(-1)!.state).toBe("failed");
  });
  it("takes a draft's rounds and its notes along when it is saved, and starts the notes afresh after a build", () => {
    const key = last.dials[0]!.key;
    const [turn, values] = [{ conversation: "c", request: "r" }, { [key]: [200] }];
    const { title, controls, sections, dials, code } = last;
    const play = { do: "play", version: last.id, seconds: 30, won: true, score: null } as const;
    const saved = apply(game, [{ do: "tune", version: last.id, values }, { ...play, values }, { ...play, values: {} }, { do: "note", id: "n", version: last.id, text: "Too fast", values, seconds: 9 }, { do: "save", version: last.id, id: "mine", title: "" }], 1);
    expect(["mine", last.id].map((id) => tallyOf(saved, id)?.plays)).toEqual([1, 1]);
    const notes = (now: Game) => notesFor(now, now.versions.at(-1)!).map((one) => one.id);
    const landed = apply(saved, [{ do: "build", id: "next", from: "mine", ask: "Bears", conversation: "c" }, { do: "land", id: "next", turn, built: { game: "", title, controls, sections, dials, code }, dropped: [] }], 2);
    expect(notes(saved)).toContain("n");
    expect(notes(landed)).toEqual([]);
  });
  it("keeps older notes with what was made from a deleted version, but not those a build has answered", () => {
    const { title, controls, sections, dials, code } = last;
    const save = (from: string, id: string, value: number) => [{ do: "tune", version: from, values: { [last.dials[0]!.key]: [value] } }, { do: "save", version: from, id, title: "" }] as const;
    const note = (id: string, version: string) => ({ do: "note", id, version, text: id, values: {}, seconds: null }) as const;
    const built = [{ do: "build", id: "b", from: "a", ask: "Bears", conversation: "c" }, { do: "land", id: "b", turn: { conversation: "c", request: "r" }, built: { game: "", title, controls, sections, dials, code }, dropped: [] }] as const;
    const long = apply(game, [note("old", last.id), ...save(last.id, "a", 200), ...built, note("new", "b"), ...save("b", "c", 210), ...save("c", "d", 220)], 1);
    const notes = (id: string) => (now: Game) => notesFor(now, now.versions.find((one) => one.id === id)!).map((one) => one.id).filter((one) => ["old", "new"].includes(one));
    expect(notes("d")(apply(long, [{ do: "drop", id: "c" }], 2))).toEqual(["new"]);
    const without = apply(long, [{ do: "drop", id: "b" }], 2);
    expect(notes("d")(without)).toEqual([]);
    expect(without.versions.find((one) => one.id === "c")).toMatchObject({ from: "a", ask: "Bears" });
  });
  it("doesn't let one window write over a rule another has changed, unless it has seen that", () => {
    const [first, second] = last.sections;
    const put = (section: typeof first, text: string, was: string | null) => ({ do: "rule", version: last.id, id: section!.id, next: { ...section!, text, ahead: true }, was }) as const;
    const seen = wordsOf(last, first);
    const once = apply(game, [put(first, "Mine.", seen)], 1);
    expect(() => apply(once, [put(first, "Yours.", seen)], 2)).toThrow(/another window/);
    // Another rule is no clash, and neither is the same words again.
    const both = apply(once, [put(second, "Other.", wordsOf(last, second)), put(first, "Mine.", seen)], 2);
    expect(both.versions.at(-1)!.changes.sections!.slice(0, 2).map((one) => one.text)).toEqual(["Mine.", "Other."]);
  });
  it("drops the unit of a number whose sentence names it", () => {
    const { title, controls } = last;
    const one = (text: string, unit: string) => apply(apply(game, [{ do: "build", id: "b", from: last.id, ask: "Bears", conversation: "c" }], 1), [{ do: "land", id: "b", turn: { conversation: "c", request: "r" }, dropped: [], built: { game: "", title, controls, code: "v", dials: [{ ...SPEED, unit }], sections: [{ title: "Goal", text }] } }], 2).versions.at(-1)!.dials[0]!.unit;
    expect([one("Add {speed} distinct toppings.", "toppings"), one("Run at {speed}.", "px/s"), one("It costs {speed}. You have water.", "water")]).toEqual(["", "px/s", "water"]);
  });
  it("won't build the same rewritten rules twice at once", () => {
    const sections = last.sections.map((one, at) => (at === 0 ? { ...one, text: "Survive two nights.", ahead: true } : one));
    const build = (id: string, ask: string) => ({ do: "build", id, from: last.id, ask, conversation: id }) as const;
    const once = apply(game, [{ do: "write", version: last.id, sections }, build("a", "")], 1);
    expect(() => apply(once, [build("b", "")], 2)).toThrow(/being built from exactly that/);
    expect(apply(once, [build("b", "And bears")], 2).versions).toHaveLength(game.versions.length + 2);
  });
  it.each([
    ["{towerCost} water each", "water", "{towerCost} each"],
    ["{towerCost} px, then", "px/s", "{towerCost}, then"],
    ["{towerCost} px per second", "px/s", "{towerCost}"],
    ["{towerCost} seconds", "s", "{towerCost}"],
    ["{towerCost} waterfalls", "water", "{towerCost} waterfalls"],
    ["{towerCost} so", "s", "{towerCost} so"],
  ])("writes a unit once: %s", (text, unit, said) => {
    expect(unitless(text, [{ key: "towerCost", unit }])).toBe(said);
  });
  it("counts plays by the numbers they were played with", () => {
    const play = { do: "play", version: last.id, seconds: 30, won: true, score: null } as const;
    const other = { [last.dials[0]!.key]: [last.dials[0]!.values[0]! + last.dials[0]!.step] };
    const after = apply(game, [{ ...play, values: {} }, { ...play, values: other }], 1);
    expect([tallyOf(after, last.id)?.plays, tallyOf(after, last.id, other)?.plays]).toEqual([1, 1]);
  });
});

describe("the box a game runs in", () => {
  /** The worker's own script, run without a browser. */
  const worker = (code: string) => {
    const said: { over?: { score?: number }; error?: string }[] = [];
    let hear = (_event: { data: object }) => {};
    const canvas = new Proxy({}, { get: () => () => {}, set: () => true });
    const context = createContext({ postMessage: (message: object) => said.push(message), addEventListener: (_name: string, listen: typeof hear) => (hear = listen) });
    runInContext("self = globalThis", context);
    runInContext(JSON.parse(/var SOURCE=(".*?[^\\]");/.exec(boxed(code))![1]!) as string, context);
    const tell = (data: object) => hear({ data });
    tell({ canvas: { getContext: () => canvas } });
    return { said, tell };
  };
  const input = { held: [], pressed: [], pointer: { x: 0, y: 0, down: false, pressed: false } };
  it("gives the same luck however often the picture is drawn", () => {
    const code = "let t = 0, sum = 0; game.start({ reset() { t = 0; sum = 0 }, update() { sum += Math.random(); if (++t === 60) game.over({ score: sum }) }, draw() { Math.random() } });";
    const scores = [1, 3].map((steps) => {
      const { said, tell } = worker(code);
      tell({ round: 7 });
      for (let at = 0; at < 60; at += steps) tell({ steps, input });
      return said.find((one) => one.over !== undefined)!.over!.score;
    });
    expect(scores[0]).toBeGreaterThan(0);
    expect(scores[0]).toBe(scores[1]);
  });
  it("cuts a huge error short before it reaches the page", () => {
    const { said, tell } = worker('game.start({ reset() {}, update() { throw new Error("x".repeat(1e6)) }, draw() {} });');
    tell({ round: 1 });
    tell({ steps: 1, input });
    expect(said.find((one) => one.error !== undefined)!.error).toHaveLength(300);
  });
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
