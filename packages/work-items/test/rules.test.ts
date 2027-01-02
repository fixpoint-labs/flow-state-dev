/**
 * Who may change what on an item. Each write goes through the app's own routes, as a page or a run
 * sends it, and is judged by what the item reads afterwards, not by what the write answered.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { bootApp, reportType, until } from "./harness";

type App = Awaited<ReturnType<typeof bootApp>>;
const apps: App[] = [];
const boot = async (options?: Parameters<typeof bootApp>[0]) => {
  const app = await bootApp(options);
  apps.push(app);
  return app;
};
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.dispose()));
});

const people = async () => {
  const app = await boot();
  const [alice, bob] = [app.as("alice"), app.as("bob")];
  /** A new report, for whoever adds it. */
  const add = async (who = alice, over: Record<string, unknown> = {}) => (await who.act("add", { type: "report", title: "Login speed", fields: { audience: "team" }, ...over })).item;
  const see = async (item: { key: string }, who = alice) => (await who.see(item.key, "report"))!;
  const at = (item: { key: string }) => ({ type: "report", key: item.key });
  return { app, alice, bob, add, see, at };
};

describe("somebody in another org", () => {
  it("gets the answer to every write that they'd get if the item was never made, and changes nothing", async () => {
    const { app, alice, add, see, at } = await people();
    const item = await add(alice, { criteria: ["It has a number"] });
    await alice.act("press", { ...at(item), press: "start" });
    await until(async () => (await see(item)).status === "inProgress", "its run");
    const before = await see(item);
    const eve = app.as("eve", "globex");
    const never = { type: "report", key: "never-made" };
    for (const [action, input] of [
      ["change", { title: "Mine" }],
      ["change", { goal: "Mine" }],
      ["link", { link: "relates", to: { type: "report", key: "another" } }],
      ["edit", { goal: "Mine" }],
      ["edit", { criteria: ["Mine"] }],
      ["edit", { request: "Mine" }],
      ["answerGoal", { text: "Mine", replaces: 0, yes: true }],
      ["press", { press: "takeOver", seen: { goal: before.goal!.version, criteria: 1 } }],
      ["press", { press: "stop" }],
      ["press", { press: "cancel" }],
      ["progress", { start: 1, note: "Mine" }],
      ["message", { text: "Mine" }],
      ["answer", { number: 1, answer: "Mine" }],
      ["close", { outcome: "answered" }],
    ] as const) {
      const said = async (key: { key: string }) => JSON.stringify(await eve.act(action, { ...at(key), ...input })).replaceAll(key.key, "KEY");
      const answer = await said(item);
      expect(answer, action).toMatch(/refused/);
      expect(answer, action).toBe(await said(never));
    }
    expect((await eve.act("read", { type: "report" })).items ?? []).toEqual([]);
    expect(await see(item)).toEqual(before);
  });
});

describe("an item someone adds", () => {
  it("is proposed, for them, with its type's goal until they write one, and then agreed, started and closed", async () => {
    const { alice, add, see, at } = await people();
    const item = await add();
    expect(await see(item)).toMatchObject({ status: "proposed", forUser: "alice", title: "Login speed", fields: { audience: "team" }, goal: { text: "Answer the question with sources", by: null, version: 0 }, holder: null });
    await alice.act("edit", { ...at(item), goal: "Name the slowest step" });
    await alice.act("edit", { ...at(item), criteria: ["It has a number for each step"] });
    await alice.act("press", { ...at(item), press: "agree" });
    expect(await see(item)).toMatchObject({ status: "defined", goal: { text: "Name the slowest step", by: "alice", version: 1 }, criteria: { items: ["It has a number for each step"], version: 1 } });
    await alice.act("press", { ...at(item), press: "start" });
    await until(async () => (await see(item)).status === "inProgress", "its run");
    expect(await see(item)).toMatchObject({ holder: "alice", starts: 1 });
    await alice.act("close", { ...at(item), outcome: "answered" });
    expect(await see(item)).toMatchObject({ status: "done", outcome: "answered", holder: null });
    expect((await see(item)).history.map((line) => line.what)).toEqual(["added", "wrote the goal", "wrote the criteria", "agreed to it", "started it", "inProgress", "closed: answered"]);
  });

  it("is refused with a field its type doesn't take, a type with a source, or a parent it may not have", async () => {
    const { alice, add, at } = await people();
    for (const [input, why] of [
      [{ type: "report", title: "A", fields: { audience: "everyone" } }, /audience/],
      [{ type: "report", title: "A", fields: { audience: "team", color: "red" } }, /color/],
      [{ type: "report", title: "A" }, /audience/],
      [{ type: "change", title: "A" }, /isn't added by hand/],
      [{ type: "story", title: "A" }, /no work item type/],
      [{ type: "report", title: "A", fields: { audience: "team" }, parent: { type: "report", key: "gone" } }, /There's no report "gone"/],
    ] as const) {
      expect((await alice.act("add", input)).refused, JSON.stringify(input)).toMatch(why);
    }
    expect((await alice.act("read", {})).items).toEqual([]);

    const item = await add();
    expect((await alice.act("edit", { ...at(item), fields: { audience: "nobody" } })).refused).toMatch(/audience/);
    expect((await alice.see(item.key, "report"))!.fields).toEqual({ audience: "team" });
  });
});

describe("a field that holds its user's choice", () => {
  it("is changed by that user only, while anybody in the org changes the others", async () => {
    const { app, alice, bob, add, see, at } = await people();
    const item = await add();
    await alice.act("edit", { ...at(item), fields: { sendsIt: "me" } });
    for (const act of ["edit", "change"]) expect((await bob.act(act, { ...at(item), fields: { sendsIt: "bob" } })).refused, act).toBe("Only alice can change `sendsIt`.");
    expect((await app.as("carol", "elsewhere").act("edit", { ...at(item), fields: { sendsIt: "carol" } })).refused).toBeDefined();
    await bob.act("edit", { ...at(item), fields: { audience: "customer" } });
    expect((await see(item)).fields).toEqual({ audience: "customer", sendsIt: "me" });
  });
});

describe("the goal and the criteria", () => {
  it("are written only by the person the item is for; a goal from anyone else waits beside it", async () => {
    const { alice, bob, add, see, at } = await people();
    const item = await add(alice, { goal: "Name the slowest step", criteria: ["A number for each step"] });
    await bob.act("edit", { ...at(item), goal: "Name any step", why: "Quicker" });
    expect((await bob.act("edit", { ...at(item), criteria: ["Anything"] })).refused).toMatch(/Only alice/);
    // A model that works for alice proposes too: this is the action a remote worker gets.
    expect(await see(item)).toMatchObject({ goal: { text: "Name the slowest step" }, proposedGoal: { text: "Name any step", by: "bob", why: "Quicker", replaces: 1 }, criteria: { items: ["A number for each step"] } });
    await alice.act("change", { ...at(item), goal: "Name two steps" });
    expect((await alice.act("change", { ...at(item), criteria: ["Anything"] })).refused).toMatch(/Only alice/);
    expect(await see(item)).toMatchObject({ goal: { text: "Name the slowest step", version: 1 }, proposedGoal: { text: "Name two steps" }, criteria: { version: 1 } });
  });

  it("are read by somebody else before starting it makes them theirs", async () => {
    const { alice, bob, add, see, at } = await people();
    const item = await add(alice, { goal: "Name the slowest step" });
    expect((await bob.act("press", { ...at(item), press: "start" })).refused).toMatch(/Read its goal/);
    const { goal } = await see(item, bob);
    await alice.act("edit", { ...at(item), goal: "Name the two slowest steps" });
    expect((await bob.act("press", { ...at(item), press: "start", seen: { goal: goal!.version, criteria: 0 } })).refused).toMatch(/Read its goal/);
    expect(await see(item)).toMatchObject({ holder: null, forUser: "alice" });
    await bob.act("press", { ...at(item), press: "start", seen: { goal: 2, criteria: 0 } });
    expect(await see(item)).toMatchObject({ holder: "bob", forUser: "bob" });
  });
});

describe("a run that holds an item", () => {
  it("writes its progress, and nothing once it's been taken over, stopped, cancelled or started again", async () => {
    const { alice, bob, add, see, at } = await people();
    const item = await add();
    const start = async (who = alice, press = "start") => (await who.act("press", { ...at(item), press, seen: { goal: 0, criteria: 0 } })).item.starts as number;
    const progress = (who: typeof alice, n: number, over: Record<string, unknown>) => who.act("progress", { ...at(item), start: n, ...over });

    const first = await start();
    expect((await progress(alice, first, { status: "planned" })).refused).toMatch(/no plan/);
    await progress(alice, first, { status: "planned", plan: ["Measure", "Write it up"], note: "Measuring" });
    await progress(alice, first, { status: "inProgress", question: { text: "Which region?", options: ["EU", "US"] } });
    const going = { status: "inProgress", plan: { lines: ["Measure", "Write it up"], by: "alice" }, note: { text: "Measuring" }, question: { number: 1, text: "Which region?" } };
    expect(await see(item)).toMatchObject(going);

    const second = await start(bob, "takeOver");
    expect((await progress(alice, first, { note: "Still me" })).refused).toMatch(/doesn't have the item/);
    // Nor does the new holder's number help the old one.
    expect((await progress(alice, second, { note: "Still me" })).refused).toMatch(/doesn't have the item/);
    expect(await see(item)).toMatchObject({ ...going, holder: "bob" });

    await bob.act("press", { ...at(item), press: "stop" });
    expect((await progress(bob, second, { note: "After a stop" })).refused).toMatch(/doesn't have the item/);
    const third = await start(bob);
    // The same person in the same place: only the number tells the two runs apart.
    expect((await progress(bob, second, { note: "The run before" })).refused).toMatch(/doesn't have the item/);
    await alice.act("press", { ...at(item), press: "cancel", why: "Not needed" });
    expect((await progress(bob, third, { note: "After a cancel" })).refused).toMatch(/cancelled/);
    expect(await see(item)).toMatchObject({ status: "cancelled", cancelled: { by: "alice", why: "Not needed" }, holder: null, question: null, note: { text: "Measuring" } });
    await alice.act("press", { ...at(item), press: "reopen" });
    expect(await see(item)).toMatchObject({ status: "inProgress", cancelled: null, holder: null });
  });

  it("is the only one with the item when two people start it at once", async () => {
    const { alice, bob, add, see, at } = await people();
    const item = await add();
    await Promise.all([alice, bob].map((who) => who.act("press", { ...at(item), press: "start", seen: { goal: 0, criteria: 0 } })));
    expect(await see(item)).toMatchObject({ starts: 1 });
  });
});

describe("how an item ends", () => {
  it("is the source's to say where there is one: a person can cancel, and can't close it or open it again", async () => {
    const { app, alice } = await people();
    await alice.run(await alice.session(), "open", { key: "acme/app#7" });
    const change = { type: "change", key: "acme/app#7" };
    await vi.waitFor(async () => expect((await alice.see(change.key))?.facts).toEqual({ state: "open" }), { timeout: 5_000 });
    expect((await alice.act("close", { ...change, outcome: "merged" })).refused).toMatch(/source/);
    await alice.act("press", { ...change, press: "cancel" });
    expect(await alice.see(change.key)).toMatchObject({ status: "cancelled" });
    await alice.act("press", { ...change, press: "reopen" });
    expect(await alice.see(change.key)).toMatchObject({ status: "inProgress" });
    app.source.current = () => ({ facts: { state: "merged" } });
    await alice.look(change.key);
    expect((await alice.act("press", { ...change, press: "reopen" })).refused).toMatch(/only its source/);
    expect(await alice.see(change.key)).toMatchObject({ status: "done", outcome: "merged" });
  });

  it("is the type's own check's where there isn't, and a check that says not yet leaves what a person said", async () => {
    let answer: string | null = null;
    const app = await boot({ types: () => ({ report: reportType((item) => (item.priority === "P0" ? answer : null)) }) });
    const alice = app.as("alice");
    const { item } = await alice.act("add", { type: "report", title: "Costs", priority: "P0", fields: { audience: "team" } });
    expect(await alice.look(item.key, "report")).toMatchObject({ status: "proposed", outcome: null });
    answer = "answered";
    expect(await alice.look(item.key, "report")).toMatchObject({ status: "done", outcome: "answered" });
    await alice.act("press", { type: "report", key: item.key, press: "reopen" });
    await alice.act("close", { type: "report", key: item.key, outcome: "dropped" });
    answer = null;
    expect(await alice.look(item.key, "report")).toMatchObject({ outcome: "dropped" });
  });
});

describe("links", () => {
  const ends = (links: { link: string; key: string }[]) => links.map(({ link, key }) => `${link} ${key}`).sort();

  it("show on both ends, and say whether what it waits on is still open", async () => {
    const { alice, add, see, at } = await people();
    const [a, b, parent] = [await add(alice, { title: "A" }), await add(alice, { title: "B" }), await add(alice, { title: "Parent" })];
    await alice.act("link", { ...at(a), link: "blockedBy", to: at(b) });
    await alice.act("link", { ...at(a), link: "parent", to: at(parent) });
    expect(ends((await see(a)).links)).toEqual([`blockedBy ${b.key}`, `parent ${parent.key}`].sort());
    expect(ends((await see(b)).linkedFrom)).toEqual([`blockedBy ${a.key}`]);
    expect(ends((await see(parent)).linkedFrom)).toEqual([`parent ${a.key}`]);
    expect((await see(a)).blocked).toBe(true);
    await alice.act("close", { ...at(b), outcome: "answered" });
    expect((await see(a)).blocked).toBe(false);
    await alice.act("link", { ...at(a), link: "blockedBy", to: at(b), remove: true });
    expect((await see(b)).linkedFrom).toEqual([]);
  });

  it("keep one parent, refuse a loop of either kind, and both stay when two are added at once", async () => {
    const { alice, bob, add, see, at } = await people();
    const [a, b, c] = [await add(alice, { title: "A" }), await add(alice, { title: "B" }), await add(alice, { title: "C" })];
    for (const link of ["parent", "blockedBy"]) {
      await alice.act("link", { ...at(a), link, to: at(b) });
      await alice.act("link", { ...at(b), link, to: at(c) });
      expect((await alice.act("link", { ...at(c), link, to: at(a) })).refused).toMatch(/already/);
    }
    expect((await see(c)).links).toEqual([]);
    expect((await alice.act("link", { ...at(a), link: "relates", to: at(a) })).refused).toMatch(/itself/);
    await alice.act("link", { ...at(a), link: "parent", to: at(c) });
    expect(ends((await see(a)).links)).toEqual([`blockedBy ${b.key}`, `parent ${c.key}`].sort());

    const d = await add(alice, { title: "D" });
    await Promise.all([alice.act("link", { ...at(d), link: "blockedBy", to: at(a) }), bob.act("link", { ...at(d), link: "relates", to: at(b) })]);
    expect(ends((await see(d)).links)).toEqual([`blockedBy ${a.key}`, `relates ${b.key}`].sort());
    await alice.act("link", { ...at(d), link: "relates", to: at(b) });
    expect((await see(d)).links).toHaveLength(2);
  });
});

describe("an item saved before these fields existed", () => {
  it("reads as it did, takes a goal and a link, and was never rewritten to be read", async () => {
    const app = await boot();
    const alice = app.as("alice");
    const old = { type: "change", key: "acme/app#3", status: "inProgress", outcome: null, cancelled: null, forUser: "alice", facts: { state: "open" }, lookedAt: "2026-12-31T10:00:00.000Z", lookFailed: null, saves: 1 };
    const path = `work-items/change:${encodeURIComponent(old.key)}`;
    const states = app.states as any;
    await states.set("org", "acme", path, old, 0);
    expect(await alice.see(old.key)).toMatchObject({ status: "inProgress", forUser: "alice", facts: { state: "open" }, lookedAt: old.lookedAt, title: null, goal: null, links: [], holder: null });
    expect(await states.get("org", "acme", path)).toMatchObject({ version: 1 });
    expect((await alice.act("read", {})).items).toMatchObject([{ key: old.key }]);

    const report = (await alice.act("add", { type: "report", title: "Why", fields: { audience: "team" } })).item;
    await alice.act("edit", { type: "change", key: old.key, goal: "Ship it" });
    await alice.act("link", { type: "change", key: old.key, link: "blockedBy", to: { type: "report", key: report.key } });
    expect(await alice.see(old.key)).toMatchObject({ goal: { text: "Ship it" }, facts: { state: "open" }, blocked: true, links: [{ key: report.key }] });
  });
});
