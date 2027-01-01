/**
 * One shared record per piece of work, on the real engine and the real kits: how many there are,
 * what outlives what, which look wins, and who may read. Only the type and its source are made up.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { workItemView } from "../src/browser";
import { itemSessionId } from "../src/record";
import { bootApp, gate, changeType, gate } from "./harness";

const KEY = "acme/app#42";
type App = Awaited<ReturnType<typeof bootApp>>;
const apps: App[] = [];
const boot = async (options?: Parameters<typeof bootApp>[0]) => {
  const app = await bootApp(options);
  apps.push(app);
  return app;
};

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(apps.splice(0).map((app) => app.dispose()));
});

const until = (check: () => unknown) => vi.waitFor(check, { timeout: 5_000, interval: 5 });
const open = { facts: { state: "open" } };
const merged = { facts: { state: "merged" } };

describe("one record", () => {
  it("is what two of a person's sessions share when both open the same work at once", async () => {
    const app = await boot();
    const alice = app.as("alice");
    const [a, b] = [await alice.session(), await alice.session()];
    await Promise.all([alice.run(a, "open", { key: KEY }), alice.run(b, "open", { key: KEY })]);
    await until(async () => expect(await alice.see(KEY)).toMatchObject({ key: KEY, forUser: "alice", status: "inProgress", outcome: null, facts: { state: "open" } }));
    expect(await alice.listening()).toHaveLength(1);
    await until(async () => expect(await alice.run(a, "read", { key: KEY })).toEqual(await alice.run(b, "read", { key: KEY })));
  });

  it("is what two people share when both open it at once, for whoever made it, and only that person listens", async () => {
    const app = await boot();
    const [alice, bob] = [app.as("alice"), app.as("bob")];
    await Promise.all([alice.run(await alice.session(), "open", { key: KEY }), bob.run(await bob.session(), "open", { key: KEY })]);
    await until(async () => expect((await alice.see(KEY))?.lookedAt).not.toBeNull());
    const item = await alice.see(KEY);
    expect(await bob.see(KEY)).toEqual(item);
    const [owner, other] = item!.forUser === "alice" ? [alice, bob] : [bob, alice];
    expect(await owner.listening()).toHaveLength(1);
    expect(await other.listening()).toHaveLength(0);
    expect(new Set(app.reads.map((read) => read.user))).toEqual(new Set([item!.forUser]));
  });

  it("takes another task's opening as one more look, not a second item", async () => {
    const app = await boot();
    const alice = app.as("alice");
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(async () => expect((await alice.see(KEY))?.facts).toEqual({ state: "open" }));
    app.source.current = () => merged;
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(async () => expect(await alice.see(KEY)).toMatchObject({ status: "done", outcome: "merged" }));
    expect(await alice.listening()).toHaveLength(1);
  });

  it("fails the opening for a type the app doesn't have, rather than leave work nobody follows", async () => {
    const app = await boot({ types: () => ({}) });
    const alice = app.as("alice");
    await expect(alice.run(await alice.session(), "open", { key: KEY })).rejects.toThrow(/no work item type|isn't followed/);
  });

  it("lets nobody take an item's listening session before its owner does", async () => {
    const app = await boot();
    const [alice, mallory] = [app.as("alice"), app.as("mallory")];
    const hers = await itemSessionId({ userId: "alice", orgId: "acme" }, { type: "change", key: KEY });
    // Neither on the item's own flow nor on any other one.
    for (const kind of ["work-item", "desk"]) {
      const flow = mallory.client.flow(kind);
      await expect(flow.createSession({ sessionId: hers })).rejects.toThrow(/internal session/);
      await expect(flow.send(kind === "desk" ? "read" : "look", { type: "change", key: KEY }, { sessionId: hers })).rejects.toThrow(/internal session/);
    }
    // Nor does an item get a second session under some other id.
    await expect(mallory.client.flow("work-item").createSession({ state: { type: "change", key: KEY } })).rejects.toThrow(/only for the user/);

    await alice.run(await alice.session(), "open", { key: KEY });
    await until(async () => expect((await alice.see(KEY))?.lookedAt).not.toBeNull());
    expect((await alice.listening()).map((session: any) => session.id)).toEqual([hers]);
    expect(await mallory.listening()).toEqual([]);
    expect(app.reads.map((read) => read.user)).toEqual(["alice"]);
  });
});

describe("outlives the work", () => {
  it("still hears its source, and closes, after the session that opened it is deleted", async () => {
    const app = await boot();
    const alice = app.as("alice");
    const task = await alice.session();
    await alice.run(task, "open", { key: KEY });
    await until(async () => expect((await alice.see(KEY))?.facts).toEqual({ state: "open" }));
    await alice.client.sessions.delete(task);

    app.source.current = () => merged;
    await alice.run(await alice.session(), "announce", {});
    await until(async () => expect(await alice.see(KEY)).toMatchObject({ status: "done", outcome: "merged", facts: { state: "merged" } }));
  });
});

describe("old answer last", () => {
  it("never puts back what a newer look replaced", async () => {
    const app = await boot();
    const alice = app.as("alice");
    const first = gate<unknown>();
    const second = gate<unknown>();
    // The opening look stalls with an answer from before the merge. Once it reads again, it stalls again, so what it did with the first answer shows.
    app.source.current = ({ session }) => (session !== null && app.reads.length === 1 ? first.held : app.reads.length > 2 ? second.held : merged);
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(() => expect(app.reads).toHaveLength(1));

    expect(await alice.look(KEY)).toMatchObject({ outcome: "merged" });
    first.release(open);
    // The stalled look is through with that answer: it reads again, or it saved it.
    await until(async () => expect(app.reads.length === 3 || (await alice.see(KEY))?.outcome === null).toBe(true));
    expect(await alice.see(KEY)).toMatchObject({ outcome: "merged", facts: { state: "merged" } });
    second.release(merged);
  });

  it("drops an old failure the same way", async () => {
    const app = await boot();
    const alice = app.as("alice");
    const stalled = gate<unknown>();
    const last = gate<unknown>();
    app.source.current = () => [stalled.held, merged, last.held][app.reads.length - 1];
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(() => expect(app.reads).toHaveLength(1));
    await alice.look(KEY);
    stalled.release({ failed: "GitHub is down." });
    // The opening's turn is over once another one in the same session reads, and that one is held so it can't tidy up.
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(() => expect(app.reads).toHaveLength(3));
    expect(await alice.see(KEY)).toMatchObject({ outcome: "merged", lookFailed: null });
    last.release(merged);
  });

  it("gives up after reading again three times, and answers with what is saved", async () => {
    const app = await boot();
    const [alice, bob] = [app.as("alice"), app.as("bob")];
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(async () => expect((await alice.see(KEY))?.lookedAt).not.toBeNull());
    app.reads.length = 0;
    app.source.current = async ({ user }) => {
      // Someone else's look saves during every one of alice's.
      if (user === "alice") await bob.look(KEY);
      return user === "alice" ? open : merged;
    };
    expect(await alice.look(KEY)).toMatchObject({ outcome: "merged", lookFailed: null });
    expect(app.reads.filter((read) => read.user === "alice")).toHaveLength(4);
  });
});

describe("failed look", () => {
  const cases: [string, () => unknown, string][] = [
    ["refuses", () => ({ failed: "You can't see this change." }), "You can't see this change."],
    ["throws, as a timeout does", () => Promise.reject(new Error("ETIMEDOUT 10.0.0.1")), "Couldn't read it just now."],
    ["answers nonsense", () => ({ facts: { state: "sideways" } }), "Couldn't read it just now."],
    ["answers nothing", () => undefined, "Couldn't read it just now."],
  ];
  it.each(cases)("keeps the facts, their time and the outcome when the source %s, and says why until one works", async (_name, broken, why) => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = await boot();
    const alice = app.as("alice");
    app.source.current = () => merged;
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(async () => expect((await alice.see(KEY))?.outcome).toBe("merged"));
    const before = (await alice.see(KEY))!;

    app.source.current = broken;
    const after = await alice.look(KEY);
    expect(after).toEqual({ ...before, lookFailed: { why, at: expect.any(String) } });
    expect(await alice.see(KEY)).toEqual(after);
    // What a person isn't shown is in the log.
    if (why === "Couldn't read it just now.") expect(warned).toHaveBeenCalledWith(expect.stringContaining("a look at a change failed"));

    app.source.current = () => merged;
    expect(await alice.look(KEY)).toMatchObject({ outcome: "merged", lookFailed: null });
  });

  it("counts an outcome the type doesn't list as nonsense", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = await boot({ types: (source, reads) => ({ change: changeType(source, reads, () => "vanished") }) });
    const alice = app.as("alice");
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(async () => expect(await alice.see(KEY)).toMatchObject({ status: "inProgress", outcome: null, facts: null, lookFailed: { why: "Couldn't read it just now." } }));
  });
});

describe("opens again", () => {
  it("clears the outcome in the same save as the new facts", async () => {
    const app = await boot();
    const alice = app.as("alice");
    app.source.current = () => ({ facts: { state: "closed" } });
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(async () => expect(await alice.see(KEY)).toMatchObject({ status: "done", outcome: "closed" }));
    app.source.current = () => open;
    expect(await alice.look(KEY)).toMatchObject({ status: "inProgress", outcome: null, facts: { state: "open" } });
  });
});

describe("someone else", () => {
  it("in the org reads it, and looks again with their own access", async () => {
    const app = await boot();
    const [alice, bob] = [app.as("alice"), app.as("bob")];
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(async () => expect((await bob.see(KEY))?.facts).toEqual({ state: "open" }));
    app.reads.length = 0;

    app.source.current = () => merged;
    expect(await bob.look(KEY)).toMatchObject({ forUser: "alice", outcome: "merged" });
    expect(app.reads).toEqual([{ key: KEY, session: null, user: "bob" }]);
    expect(await alice.see(KEY)).toMatchObject({ outcome: "merged" });

    // Their own trouble is told to them, and stays off the item.
    app.source.current = () => ({ failed: "You can't see this change." });
    expect(await bob.look(KEY)).toMatchObject({ outcome: "merged", lookFailed: { why: "You can't see this change." } });
    expect(await alice.see(KEY)).toMatchObject({ outcome: "merged", lookFailed: null });
  });

  it("in another org gets the answer they'd get if it was never made", async () => {
    const app = await boot();
    const [alice, eve] = [app.as("alice"), app.as("eve", "globex")];
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(async () => expect((await alice.see(KEY))?.lookedAt).not.toBeNull());
    app.reads.length = 0;
    expect(await eve.see(KEY)).toEqual(await eve.see("never/made#1"));
    expect(await eve.look(KEY)).toEqual(await eve.look("never/made#1"));
    expect(await eve.see(KEY)).toBeNull();
    expect(app.reads).toEqual([]);
  });
});

describe("what its user says as it's stopped", () => {
  it("is heard once they start it again", async () => {
    const app = await boot();
    const alice = app.as("alice");
    const item = { type: "change", key: KEY };
    await alice.run(await alice.session(), "open", { key: KEY });
    await until(async () => expect((await alice.see(KEY))?.lookedAt).not.toBeNull());
    await alice.act("edit", { ...item, goal: "It's merged" });
    // The item's own session is busy with a look, so the message waits behind it.
    const [looking, looked] = [gate<void>(), gate<unknown>()];
    const { current } = app.source;
    app.source.current = () => (looking.release(), looked.held);
    await alice.act("press", { ...item, press: "start" });
    await looking.held;
    await alice.act("message", { ...item, text: "Mind the tests." });
    await alice.act("press", { ...item, press: "stop" });
    app.source.current = current;
    looked.release({ facts: { state: "open" } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(app.script.orchestrator.heard).toEqual([]);
    await alice.act("press", { ...item, press: "start" });
    await until(async () => expect(app.script.orchestrator.heard.join()).toContain("Mind the tests."));
  });
});

describe("the live view", () => {
  it("hears the org's items change, also before there is one to show", async () => {
    const app = await boot();
    const { client } = app.as("alice");
    const answer = await client.view(workItemView(), { type: "change", key: KEY });
    expect(answer).toMatchObject({ value: null, hears: [{ topic: { scope: "org" }, paths: ["work-items"] }] });
  });
});

describe("a type that changed", () => {
  it("leaves the item readable with no facts, and says so when it can't be read at all", async () => {
    const first = await boot();
    first.source.current = () => merged;
    await first.as("alice").run(await first.as("alice").session(), "open", { key: KEY });
    await until(async () => expect((await first.as("alice").see(KEY))?.outcome).toBe("merged"));

    const later = await boot({ stores: first.stores, types: () => ({}) });
    const alice = later.as("alice");
    expect(await alice.see(KEY)).toMatchObject({ status: "done", outcome: "merged", facts: null });
    expect(await alice.look(KEY)).toMatchObject({ outcome: "merged", facts: null, lookFailed: { why: "This app can't read that kind of work." } });
  });
});
