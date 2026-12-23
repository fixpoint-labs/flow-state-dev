/**
 * The `focus-group` example plugin in the real Teammates host: what is packed, the rules that decide
 * what a customer may hold against you, and six model calls that share one record. Its screens:
 * `example-focus-group-ui.test.tsx`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { apply, deal, type Edit, fit, type Group, isIn, LONGEST, modelName, mood, NO_GROUP, PATIENCE, Refused, type Reply, TOO_LONG, withoutWrongMonths, unsettling } from "../../../plugins/focus-group/ui/rules";
import { PEOPLE } from "../../../plugins/focus-group/ui/people";
import { sampleGroup, sampleReplies, sampleShow } from "../../../plugins/focus-group/ui/sample";
import { callTool, closePlugins, openPlugin, type OpenedPlugin, packExample, say, scriptedModel } from "./example-plugin-host";
import { customers, onlyKeys, send, SHOWS, startGroup, showThem, stored } from "./example-focus-group-model";

const SLUG = "focus-group";
beforeEach(() => onlyKeys({ AI_GATEWAY_API_KEY: "test-only" }));
afterEach(async () => {
  await closePlugins();
  vi.unstubAllEnvs();
});

const NOW = Date.parse("2026-12-23T12:00:00Z");
const IDS = PEOPLE.map((one) => one.id);
const reply = (over: Partial<Reply> = {}): Reply => ({ said: "Fine.", feeling: "fine", about: "absent", proof: "", ask: null, ...over });
const wants = (topic: string): Reply["ask"] => ({ topic, want: `use ${topic}` });
const START: Edit = { do: "start", product: "Tally", people: IDS.map((id) => ({ id, job: "Works", uses: "uses it", model: "m" })) };
/** `group` after showing it `id` and everyone answering: `said` for some, a plain word from the rest. */
const shown = (group: Group, id: string, said: Record<string, Partial<Reply>> = {}, more: { text?: string; date?: string; kind?: "release" | "idea" } = {}): Group =>
  IDS.reduce(
    (now, who) => apply(now, { do: "answer", show: id, who, run: id, reply: reply(said[who]) }, NOW),
    apply(group, { do: "show", run: id, show: { id, name: id, date: more.date ?? "2026-12-01", kind: more.kind ?? "release", text: more.text ?? "Dark mode." } }, NOW),
  );
const who = (group: Group, id: string) => group.people.find((one) => one.id === id)!;
const said = (group: Group, id: string) => group.shows.at(-1)!.answers.find((one) => one.who === id)!;

describe("what a customer may hold against you", () => {
  const waiting = shown(apply(NO_GROUP, START, NOW), "october", { marge: { ask: wants("export") } }, { date: "2026-10-14" });

  it("keeps what was asked and when, and brings it back with every release that lacks it", () => {
    expect(who(waiting, "marge").waiting).toMatchObject({ topic: "export", date: "2026-10-14", showName: "october", passed: [] });
    const later = shown(shown(waiting, "november"), "december");
    expect(said(later, "marge").grudge).toMatchObject({ topic: "export", date: "2026-10-14", passed: ["november", "december"] });
    expect(mood(who(later, "marge"))).toBe(2);
    // Theo asked for nothing, so nothing is held against you, whatever the model says about it.
    expect(said(later, "theo").grudge).toBeNull();
  });

  it("settles only on words that are really in the release, and only when it is out", () => {
    const text = "You can now export every invoice to a file. Printing is planned for spring.";
    const answer = (over: Partial<Reply>) => shown(waiting, "december", { marge: over }, { text });
    const got = answer({ about: "fixed", proof: "export every invoice, to a FILE" });
    expect(who(got, "marge").waiting).toBeNull();
    expect(said(got, "marge").settled).toEqual({ topic: "export", proof: "export every invoice, to a FILE" });

    // Planned, made up, or one word: still waiting.
    for (const over of [
      { about: "mentioned", proof: "Printing is planned for spring" },
      { about: "fixed", proof: "export to every accounting app" },
      { about: "fixed", proof: "export" },
    ] as const) {
      expect(who(answer(over), "marge").waiting?.passed).toEqual(["december"]);
      expect(said(answer(over), "marge").settled).toBeNull();
    }
    expect(isIn("", text)).toBe(false);
    // Terse notes, and scripts without spaces.
    expect(isIn("CSV export", "- Dark mode\n- CSV export")).toBe(true);
    expect(isIn("CSV export", "CSV export is delayed")).toBe(false);
    expect(isIn("請求書を書き出せます", "新機能：請求書を書き出せます。")).toBe(true);
  });

  it("never counts an idea as a release: it settles nothing and holds nothing against you", () => {
    const now = shown(waiting, "pricing", { marge: { about: "fixed", proof: "export every invoice" } }, { kind: "idea", text: "What if you could export every invoice?" });
    expect(who(now, "marge").waiting?.passed).toEqual([]);
    expect(said(now, "marge").grudge).toBeNull();
  });

  it("lets one walk out a release at most, whoever waited longest, and wins them back by settling it", () => {
    let now = shown(apply(NO_GROUP, START, NOW), "first", { otto: { ask: wants("offline") } }, { date: "2026-08-01" });
    now = shown(now, "r0", Object.fromEntries(IDS.filter((id) => id !== "otto").map((id) => [id, { ask: wants(id) }])), { date: "2026-08-02" });
    for (let i = 1; i < PATIENCE; i += 1) now = shown(now, `r${i}`);
    expect(now.people.filter((one) => one.left !== null).map((one) => one.id)).toEqual(["otto"]);
    now = shown(now, "all-out-of-patience");
    expect(now.people.filter((one) => one.left !== null)).toHaveLength(2);

    const back = shown(now, "offline", { otto: { about: "fixed", proof: "It works without a signal" } }, { text: "It works without a signal." });
    expect(who(back, "otto")).toMatchObject({ left: null, waiting: null });
  });

  it("counts a release once however often one is tried again, and drops an answer to an earlier try", () => {
    const show: Edit = { do: "show", run: "a", show: { id: "december", name: "December", date: "2026-12-01", kind: "release", text: "Dark mode." } };
    const answer = (run: string, value: Reply | null): Edit => ({ do: "answer", show: "december", who: "marge", run, reply: value });
    let now = apply(apply(waiting, show, NOW), answer("a", null), NOW);
    expect(said(now, "marge").state).toBe("failed");
    expect(who(now, "marge").waiting!.passed).toEqual([]);
    now = apply(now, { do: "again", show: "december", who: "marge", run: "b" }, NOW);
    expect(apply(now, answer("a", reply({ said: "Late." })), NOW)).toBe(now);
    now = apply(apply(now, answer("b", reply()), NOW), answer("b", reply()), NOW);
    expect(who(now, "marge").waiting!.passed).toEqual(["december"]);
    expect(() => apply(now, { do: "again", show: "december", who: "marge", run: "c" }, NOW)).toThrow("already answered");
  });

  it("takes the last release back with all it did, but not what was settled by hand since", () => {
    const now = shown(waiting, "december", { theo: { ask: wants("api") } });
    const back = apply(now, { do: "takeBack", show: "december" }, NOW);
    expect(back.shows.map((one) => one.id)).toEqual(["october"]);
    expect(who(back, "marge").waiting!.passed).toEqual([]);
    expect(who(back, "theo").waiting).toBeNull();
    const settled = apply(now, { do: "settle", who: "marge", how: "fixed" }, NOW);
    expect(who(apply(settled, { do: "takeBack", show: "december" }, NOW), "marge").waiting).toBeNull();
    expect(() => apply(now, { do: "takeBack", show: "october" }, NOW)).toThrow("Only the last");
    // Settled and undone: the request is back, as it stood in October.
    const held = who(now, "marge").waiting!;
    const undone = apply(settled, { do: "unsettle", who: "marge", ask: held, left: null, fact: null }, NOW);
    expect(who(apply(undone, { do: "takeBack", show: "december" }, NOW), "marge").waiting).toEqual({ ...held, passed: [] });
  });

  it("keeps what was settled by hand settled, however many releases are taken back", () => {
    const now = shown(shown(waiting, "november"), "december");
    const held = who(now, "marge").waiting!;
    const back = (group: Group) => apply(apply(group, { do: "takeBack", show: "december" }, NOW), { do: "takeBack", show: "november" }, NOW);
    const settled = apply(now, { do: "settle", who: "marge", how: "fixed" }, NOW);
    expect(who(back(settled), "marge").waiting).toBeNull();
    const undone = apply(settled, { do: "unsettle", who: "marge", ask: held, left: null, fact: null }, NOW);
    expect(who(apply(undone, { do: "takeBack", show: "december" }, NOW), "marge").waiting!.passed).toEqual(["november"]);
    expect(who(back(undone), "marge").waiting!.passed).toEqual([]);
  });

  it("lets nobody else walk out after a release that already lost you one, even once that one is won back", () => {
    let now = shown(apply(NO_GROUP, START, NOW), "first", { otto: { ask: wants("offline") }, bea: { ask: wants("sharing") } }, { date: "2026-08-01" });
    for (let i = 1; i < PATIENCE; i += 1) now = shown(now, `r${i}`);
    now = apply(now, { do: "show", run: "a", show: { id: "last", name: "Last", date: "2026-12-01", kind: "release", text: "Dark mode." } }, NOW);
    for (const id of IDS) now = apply(now, { do: "answer", show: "last", who: id, run: "a", reply: id === "theo" ? null : reply() }, NOW);
    const gone = now.people.filter((one) => one.left !== null);
    expect(gone).toHaveLength(1);
    now = apply(now, { do: "settle", who: gone[0]!.id, how: "fixed" }, NOW);
    now = apply(now, { do: "again", show: "last", who: "theo", run: "b" }, NOW);
    now = apply(now, { do: "answer", show: "last", who: "theo", run: "b", reply: reply() }, NOW);
    expect(now.people.filter((one) => one.left !== null)).toEqual([]);
  });

  it("remembers what you already have, and forgets it again on undo", () => {
    const ask = who(waiting, "marge").waiting!;
    const now = apply(waiting, { do: "settle", who: "marge", how: "have" }, NOW);
    expect(now.facts).toEqual(["use export"]);
    const undone = apply(now, { do: "unsettle", who: "marge", ask, left: null, fact: ask.want }, NOW);
    expect(undone.facts).toEqual([]);
    expect(who(undone, "marge").waiting).toEqual(ask);
    // Said for two who want the same, and taken back for one: it still stands for the other.
    const both = shown(waiting, "november", { theo: { ask: wants("export") } });
    const one = apply(both, { do: "settle", who: "marge", how: "have" }, NOW);
    const theo = who(one, "theo");
    const back = apply(apply(one, { do: "settle", who: "theo", how: "have" }, NOW), unsettling(one, { ...theo, waiting: theo.waiting! }, "have"), NOW);
    expect(back.facts).toEqual(["use export"]);
  });

  it("refuses in words: out of order, from the future, too long, or while they still read", () => {
    const show = (over: object): Edit => ({ do: "show", run: "x", show: { id: "x", name: "X", date: "2026-12-01", kind: "release", text: "x", ...over } });
    expect(() => apply(waiting, show({ date: "2026-09-01" }), NOW)).toThrow("They've already seen “october” from 14 October.");
    expect(() => apply(waiting, show({ date: "2027-02-01" }), NOW)).toThrow("hasn't come yet");
    expect(() => apply(waiting, show({ text: "x".repeat(LONGEST.text + 1) }), NOW)).toThrow("more than they'll read");
    expect(() => apply(waiting, show({ text: "  " }), NOW)).toThrow(Refused);
    const reading = apply(waiting, show({}), NOW);
    expect(() => apply(reading, show({ id: "y" }), NOW)).toThrow("still answering");
    // The app was closed in the middle: after a while they can be shown the next thing.
    const moved = apply(reading, show({ id: "y" }), NOW + TOO_LONG);
    expect(moved.shows).toHaveLength(3);
    // An answer to the one before comes too late to count against anybody.
    expect(apply(moved, { do: "answer", show: "x", who: "marge", run: "x", reply: reply() }, NOW + TOO_LONG)).toBe(moved);
    expect(() => apply(waiting, START, NOW)).toThrow("already have a group");
  });
});

describe("words from a model", () => {
  it("are kept in whole sentences", () => {
    expect(fit("One is short. Two is a bit longer.", 20)).toBe("One is short.");
    expect(fit("a sentence that never ends", 15)).toBe("a sentence…");
  });
  it("never keep a month nobody told them: it becomes the one they asked in, or its sentence goes", () => {
    expect(withoutWrongMonths("I asked in March. It still isn't here.", "In October you asked", "October")).toBe("I asked in October. It still isn't here.");
    expect(withoutWrongMonths("api. asked in march", "In October you asked", "October")).toBe("api. asked in october");
    expect(withoutWrongMonths("Lovely. I needed it in March.", "October")).toBe("Lovely.");
    expect(withoutWrongMonths("I asked in October. May I leave? I march on.", "October", "October")).toBe("I asked in October. May I leave? I march on.");
  });
  it("come from as many makers as there are", () => {
    expect(deal(["openai/a", "openai/b", "anthropic/c"], 6)).toEqual(["openai/a", "anthropic/c", "openai/b", "openai/a", "anthropic/c", "openai/b"]);
    expect(deal([], 6)).toEqual([]);
    expect(modelName("vercel:anthropic/claude-sonnet-5-5")).toBe("Sonnet 5.5");
    expect(modelName("openai/gpt-6-luna")).toBe("GPT-6 Luna");
  });
});

describe("the sample", () => {
  it("holds on any day: Marge's grudge is real by the rules, Theo's is settled, Otto leaves", () => {
    for (const now of [NOW, Date.parse("2026-03-01T12:00:00Z"), Date.parse("2027-01-31T12:00:00Z")]) {
      const show = sampleShow(now);
      const end = Object.entries(sampleReplies(now)).reduce((held, [id, one]) => apply(held, { do: "answer", show: show.id, who: id, run: "s", reply: one }, now), apply(sampleGroup(now), { do: "show", show, run: "s" }, now));
      expect(said(end, "marge").said).toMatch(/^You still haven't fixed export\. I asked in [A-Z]\w+\.$/);
      expect(said(end, "marge").grudge!.passed).toHaveLength(2);
      expect(said(end, "theo").settled).not.toBeNull();
      expect(end.people.filter((one) => one.left !== null).map((one) => one.id)).toEqual(["otto"]);
      for (const one of end.shows.flatMap((each) => each.answers)) expect(one.said.length).toBeLessThanOrEqual(LONGEST.said);
    }
  });
});

const turn = async (app: OpenedPlugin, worker: string, message: string) => {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  const { requestId } = await workforce.send(session.id, message);
  return app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
};

describe("focus-group plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("has Marge hold October against December, on her own model, over a restart, and lets it go when it ships", async () => {
    const { resolver, calls } = customers();
    let app = await openPlugin(SLUG, { model: resolver });
    await startGroup(app);
    await showThem(app, SHOWS.october);
    expect(who(await stored(app), "marge").waiting).toMatchObject({ topic: "export", date: "2026-10-14" });
    app = await app.restart();

    await showThem(app, SHOWS.november);
    const now = await stored(app);
    expect(said(now, "marge")).toMatchObject({ said: "I asked in October.", grudge: { topic: "export", passed: ["november"] } });
    // She was told what she asked and when, and that the last one lacked it; Theo was told only his own.
    const [marge] = calls.filter((call) => call.who === "Marge" && call.prompt.includes("November notes"));
    expect(marge!.prompt).toContain("In October you asked for: “get my records in a file”");
    const [theo] = calls.filter((call) => call.who === "Theo" && call.prompt.includes("November notes"));
    expect(theo!.prompt).not.toContain("get my records in a file");
    // Six customers, three models.
    expect(new Set(calls.filter((call) => call.who === "Marge").map((call) => call.model))).toEqual(new Set(["openai/gpt-6-luna"]));
    expect(new Set(calls.filter((call) => call.who === "Theo").map((call) => call.model))).toEqual(new Set(["anthropic/claude-haiku-5-5"]));

    await showThem(app, SHOWS.december);
    expect(said(await stored(app), "marge").settled).toEqual({ topic: "export", proof: "download your records as a file" });
    // Another user of the same app has a group of their own.
    expect((await stored(app, "bob")).product).toBe("");
  });

  it("runs only its own models, whatever a request names", async () => {
    const { resolver, calls } = customers();
    const app = await openPlugin(SLUG, { model: resolver });
    const dear = "anthropic/claude-opus-5-6";
    await send(app, "start", { product: "Tally", models: Array(6).fill(dear) });
    await expect(send(app, "edit", { edit: { do: "model", who: "marge", model: dear } })).rejects.toThrow();
    await send(app, "edit", { edit: { do: "model", who: "marge", model: "google/gemini-3.8-flash" } });
    await showThem(app, SHOWS.october);
    expect(new Set(calls.map((call) => call.model))).toEqual(new Set(["openai/gpt-6-luna", "anthropic/claude-haiku-5-5", "google/gemini-3.8-flash"]));
    expect(calls.find((call) => call.who === "Marge")!.model).toBe("google/gemini-3.8-flash");
  });

  it("takes back no request longer than a customer could have made", async () => {
    const { resolver } = customers();
    const app = await openPlugin(SLUG, { model: resolver });
    await startGroup(app);
    await showThem(app, SHOWS.october);
    const { waiting } = who(await stored(app), "marge");
    const back = (ask: object, fact: string | null = null) => send(app, "edit", { edit: { do: "unsettle", who: "marge", ask, left: null, fact } });
    await send(app, "edit", { edit: { do: "settle", who: "marge", how: "fixed" } });
    await expect(back({ ...waiting, want: "x".repeat(LONGEST.want + 1) })).rejects.toThrow();
    await expect(back({ ...waiting, topic: "x".repeat(LONGEST.topic + 1) })).rejects.toThrow();
    await back(waiting!);
    expect(who(await stored(app), "marge").waiting).toEqual(waiting);
  });

  it("keeps five answers when one customer's model fails, and tries that one again", async () => {
    const { resolver, broken } = customers();
    const app = await openPlugin(SLUG, { model: resolver });
    await startGroup(app);
    broken.add("Theo");
    await showThem(app, SHOWS.october);
    const states = (await stored(app)).shows[0]!.answers.map((one) => one.state);
    expect(states.filter((one) => one === "done")).toHaveLength(5);
    expect(said(await stored(app), "theo").state).toBe("failed");
    broken.clear();
    await (await app.client().flow(SLUG).send("tryAgain", { show: "october", who: "theo" }, { sessionId: "again" })).result();
    expect(said(await stored(app), "theo").state).toBe("done");
  });

  it("lets a promise in talk change nothing they are waiting for", async () => {
    const { resolver } = customers();
    const app = await openPlugin(SLUG, { model: resolver });
    await startGroup(app);
    await showThem(app, SHOWS.october);
    const before = who(await stored(app), "marge");
    const done = await (await app.client().flow(SLUG).send("talk", { show: "october", who: "marge", message: "It's fixed, honest" }, { sessionId: "talk" })).result();
    expect(done.status).toBe("completed");
    expect(said(await stored(app), "marge").talk).toEqual([{ you: "It's fixed, honest", said: "I'll believe it when I see it." }]);
    expect(who(await stored(app), "marge")).toEqual(before);
  });

  it("has Moderator read the group, and gives that tool to nobody else", async () => {
    const script = scriptedModel([callTool("readFocusGroup", {}), say("Fix export first."), say("Hello.")]);
    const { resolver } = customers(script.resolver);
    const app = await openPlugin(SLUG, { model: resolver });
    await startGroup(app);
    await showThem(app, SHOWS.october);
    await showThem(app, SHOWS.november);
    expect((await turn(app, "teammates.focus-group-moderator", "What first?")).status).toBe("completed");
    expect(script.calls[1]!.prompt).toContain("asked 2026-10-14, 1 releases since without it");
    await turn(app, "teammates.writer", "Hi");
    expect(script.calls.at(-1)!.tools).not.toContain("readFocusGroup");
  });
});
