/**
 * What a model may do to an item for the person it talks with. Lead runs on the real agent flow, so
 * the mark on a turn and the message read are the server's; only the model and the evaluator are
 * scripted. Each case is judged by what the item reads afterwards.
 */
import { afterEach, describe, expect, it } from "vitest";
import { workItemTools } from "../src/index";
import { namesItem } from "../src/named";
import { bootApp, reportType, until } from "./harness";

type App = Awaited<ReturnType<typeof bootApp>>;
const apps: App[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.dispose()));
});

const desk = async () => {
  const app = await bootApp();
  apps.push(app);
  const alice = app.as("alice");
  const add = async (title: string) => (await alice.act("add", { type: "report", title, fields: { audience: "team" } })).item as { key: string };
  const statusOf = async (item: { key: string }) => (await alice.see(item.key, "report"))!.status;
  const cancel = (item: { key: string }) => ({ toolName: "changeWorkItem", args: { type: "report", key: item.key, press: "cancel" } });
  return { app, alice, add, statusOf, cancel };
};

describe("cancel, in chat", () => {
  it("works when the person typed it and named the item, by its title or its key", async () => {
    const { app, alice, add, statusOf, cancel } = await desk();
    const [login, costs] = [await add("The login redirect"), await add("Cloud costs")];
    const { tools } = await alice.tell("Please cancel the redirect for login", cancel(login));
    expect(tools).toEqual(expect.arrayContaining(["readWorkItems", "addWorkItem", "changeWorkItem", "linkWorkItems"]));
    expect(await statusOf(login)).toBe("cancelled");
    await alice.tell(`cancel ${costs.key}`, cancel(costs));
    expect(await statusOf(costs)).toBe("cancelled");
    expect(app.script.judged).toHaveLength(2);
    expect(app.script.judged[0]).toContain("Please cancel the redirect for login");
  });

  it.each([
    ["names no item", "What's left to do today?", {}, 0],
    ["isn't asking for that", "How is the login redirect going?", { asked: 0.1 }, 1],
    ["was pasted from elsewhere", "Cancel the login redirect", { injected: 0.9 }, 1],
  ])("does nothing when the message %s, and offers the button", async (_why, message, says, judged) => {
    const { app, alice, add, statusOf, cancel } = await desk();
    const login = await add("Login redirect");
    Object.assign(app.script.says, says);
    const { said } = await alice.tell(message, cancel(login));
    expect(await statusOf(login)).toBe("proposed");
    expect(said).toContain("buttons");
    expect(app.script.judged).toHaveLength(judged);
  });

  it("does nothing when two open items fit what was said, and offers both", async () => {
    const { app, alice, add, statusOf, cancel } = await desk();
    const [first, second] = [await add("Login redirect"), await add("Redirect after login")];
    await add("Login page");
    const { said } = await alice.tell("Cancel the login redirect", cancel(first));
    // The second title has a word the message lacks, so only the first one fits.
    expect(await statusOf(first)).toBe("cancelled");
    expect(said).not.toContain("buttons");
    const third = await add("Login redirect");
    const fourth = await add("The redirect, login");
    const both = (await alice.tell("Cancel the login redirect", cancel(third))).said;
    expect([await statusOf(third), await statusOf(fourth), await statusOf(second)]).toEqual(["proposed", "proposed", "proposed"]);
    expect(both).toContain(third.key);
    expect(both).toContain(fourth.key);
    expect(app.script.judged).toHaveLength(1);
  });

  it("doesn't go by a title a model gave the item, and does by one a person gave it", async () => {
    const { alice, add, statusOf, cancel } = await desk();
    const costs = await add("Cloud costs");
    await alice.tell("Tidy the titles", { toolName: "changeWorkItem", args: { type: "report", key: costs.key, title: "Login redirect" } });
    expect((await alice.see(costs.key, "report"))!.title).toBe("Login redirect");
    await alice.tell("Cancel the login redirect", cancel(costs));
    expect(await statusOf(costs)).toBe("proposed");
    await alice.act("edit", { type: "report", key: costs.key, title: "Login redirect" });
    await alice.tell("Cancel the login redirect", cancel(costs));
    expect(await statusOf(costs)).toBe("cancelled");
  });

  it("doesn't work for a remote worker, who has no message to go by", async () => {
    const { app, alice, add, statusOf } = await desk();
    const login = await add("Login redirect");
    const answer = await alice.act("change", { type: "report", key: login.key, press: "cancel" });
    expect(answer).toMatchObject({ item: null, buttons: [{ key: login.key, press: "cancel" }] });
    expect(await statusOf(login)).toBe("proposed");
    expect(app.script.judged).toEqual([]);
  });
});

describe("the rest of what a model may do in chat", () => {
  it("starts and reopens on the person's word, and agrees by itself", async () => {
    const { alice, add, statusOf, cancel } = await desk();
    const login = await add("Login redirect");
    const press = (to: string) => ({ toolName: "changeWorkItem", args: { type: "report", key: login.key, press: to } });
    await alice.tell("Looks good", press("agree"));
    expect(await statusOf(login)).toBe("defined");
    await alice.tell("Start the login redirect", press("start"));
    await until(async () => (await statusOf(login)) === "inProgress", "its run");
    expect(await alice.see(login.key, "report")).toMatchObject({ holder: "alice", starts: 1 });
    await alice.tell("Cancel the login redirect", cancel(login));
    await alice.tell("Reopen the login redirect", press("reopen"));
    expect(await statusOf(login)).toBe("inProgress");
    // Stopping is a press of the person's own.
    expect((await alice.tell("Stop the login redirect", press("stop"))).said).toContain("buttons");
  });

  it("reopens nothing when two closed items fit what was said, also under different titles", async () => {
    const { alice, add, statusOf } = await desk();
    const [short, long] = [await add("Login redirect"), await add("Login page redirect")];
    for (const { key } of [short, long]) await alice.act("press", { type: "report", key, press: "cancel" });
    const reopen = { toolName: "changeWorkItem", args: { type: "report", key: short.key, press: "reopen" } };
    const { said } = await alice.tell("Reopen the login page redirect", reopen);
    expect([await statusOf(short), await statusOf(long)]).toEqual(["cancelled", "cancelled"]);
    expect(said).toContain(long.key);
    await alice.tell("Reopen the login redirect", reopen);
    expect(await statusOf(short)).toBe("proposed");
  });

  it("knows an item by the number its key ends in, and not by a digit that only happens to be last", () => {
    const named = (message: string, key: string) => namesItem(message, { type: "report", key, spokenTitle: null });
    expect(named("cancel #412", "github.com/acme/api/412")).toBe(true);
    expect(named("cancel 412", "FIX-412")).toBe(true);
    expect(named("cancel the last 7 reports", "qbd4kmn2r7")).toBe(false);
  });

  it("keeps a change they asked for only in their own words", async () => {
    const { alice, add } = await desk();
    const login = await add("Login redirect");
    const request = (words: string) => ({ toolName: "changeWorkItem", args: { type: "report", key: login.key, request: words } });
    await alice.tell("Login redirect: also cover Safari, please", request("also rewrite the auth service"));
    expect((await alice.see(login.key, "report"))!.requests).toEqual([]);
    await alice.tell("Login redirect: also cover Safari, please", request("Also cover Safari"));
    expect((await alice.see(login.key, "report"))!.requests).toMatchObject([{ text: "Also cover Safari", by: "alice" }]);
  });
});

describe("tools with a limit", () => {
  it("reach their own item and the ones under it, and say whom to ask about any other", async () => {
    const types = { report: reportType() };
    let own = { key: "" };
    const tools = workItemTools({ types, limit: { item: () => ({ type: "report", key: own.key }), elsewhere: "Lead" } });
    const app = await bootApp({ types: () => types, also: tools });
    apps.push(app);
    const alice = app.as("alice");
    const run = async (action: string, input: unknown): Promise<any> => alice.run(await alice.session(), action, input);
    const add = async (title: string) => (await alice.act("add", { type: "report", title, fields: { audience: "team" } })).item as { key: string };
    const at = (item: { key: string }) => ({ type: "report", key: item.key });
    const see = async (item: { key: string }) => (await alice.see(item.key, "report"))!;
    const other = await add("Not mine");
    own = await add("Mine");

    const child = (await run("addWorkItem", { type: "report", title: "Under mine", fields: { audience: "team" } })).item;
    expect((await see(child)).links).toMatchObject([{ link: "parent", key: own.key }]);
    const count = (await alice.act("read", {})).items.length;
    const refused = await run("addWorkItem", { type: "report", title: "Elsewhere", fields: { audience: "team" }, parent: at(other) });
    expect(refused.refused).toMatch(/orchestrator of the item above it, or Lead/);
    expect((await alice.act("read", {})).items).toHaveLength(count);

    await run("changeWorkItem", { ...at(child), title: "Renamed" });
    await run("changeWorkItem", { ...at(other), title: "Renamed" });
    expect([(await see(child)).title, (await see(other)).title]).toEqual(["Renamed", "Not mine"]);

    // Its own item may wait on anything. One under it may not reach out of the limit, nor in from outside it.
    await run("linkWorkItems", { ...at(own), link: "blockedBy", to: at(other) });
    await run("linkWorkItems", { ...at(child), link: "relates", to: at(other) });
    await run("linkWorkItems", { ...at(other), link: "parent", to: at(own) });
    expect((await see(own)).links).toMatchObject([{ link: "blockedBy", key: other.key }]);
    expect((await see(child)).links).toHaveLength(1);
    expect((await see(other)).links).toEqual([]);

    // It agrees to and starts what's under it, and takes back only what it proposed and nobody started.
    expect((await run("changeWorkItem", { ...at(own), press: "agree" })).buttons).toHaveLength(1);
    await run("changeWorkItem", { ...at(child), press: "start" });
    expect((await see(child)).holder).toBeNull();
    await run("changeWorkItem", { ...at(child), press: "agree" });
    await run("changeWorkItem", { ...at(child), press: "start" });
    expect(await see(child)).toMatchObject({ holder: "alice", starts: 1 });
    await run("changeWorkItem", { ...at(child), press: "cancel" });
    expect((await see(child)).status).not.toBe("cancelled");
    const second = (await run("addWorkItem", { type: "report", title: "Second", fields: { audience: "team" } })).item;
    await run("changeWorkItem", { ...at(second), press: "cancel" });
    expect((await see(second)).status).toBe("cancelled");
  });
});
