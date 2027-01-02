/** What the app's screens read of many items: that each user is told of what waits on them and no one else is, and that nothing open is left out. */
import { afterEach, describe, expect, it } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { WorkItemViews } from "../src/views";
import { namedWorkItemsView, workItemListView, workItemsNeedYouView, workItemConversationView, workItemTasksView } from "../src/browser";
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { defineWorkItemType } from "../src/index";
import { bootApp, changeType, essaySteps, essayType, reportType, until, type EssaySteps } from "./harness";

/** A type with no goal of its own, as `issue` is. */
const aimless = defineWorkItemType({
  name: "aimless",
  description: "Work whose goal is written for each.",
  outcomes: ["finished"],
  accept: handler({ name: "accept-aimless", inputSchema: z.any(), outputSchema: z.string().nullable(), execute: () => null }),
});

const apps: Awaited<ReturnType<typeof bootApp>>[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
});
async function boot(steps: EssaySteps = essaySteps()) {
  const app = await bootApp({ types: (source, reads) => ({ change: changeType(source, reads), essay: essayType(steps), report: reportType(), aimless }) });
  apps.push(app);
  return app;
}
type Who = ReturnType<Awaited<ReturnType<typeof bootApp>>["as"]>;
const list = async (who: Who, input: Record<string, number> = {}) => (await who.client.view(workItemListView, { closed: 50, ...input } as never)).value!;
const needs = async (who: Who) => (await who.client.view(workItemsNeedYouView, {})).value!;
const count = async (who: Who) => (await who.client.view(viewRef<WorkItemViews["needsYouCount"]>("work-item", "needsYouCount"), {})).value;

describe("the list", () => {
  it("holds open, observed and closed items apart, and says how far each is", async () => {
    const steps = essaySteps();
    steps.judge = () => ({ verdict: "notYet", reason: "No ending." });
    const { as } = await boot(steps);
    const mia = as("mia");
    const { item: report } = await mia.act("create", { type: "report", title: "Why rivers bend", fields: { audience: "team" } });
    await mia.act("create", { type: "essay", title: "On rivers", priority: "P1", start: true });
    const { item: gone } = await mia.act("create", { type: "report", title: "Old", fields: { audience: "team" } });
    await mia.act("press", { type: "report", key: gone.key, press: "cancel" });
    await mia.run(await mia.session(), "open", { key: "x#1" });

    await until(async () => (await needs(mia)).length > 0, "a question");
    const { types, open, closed } = await list(mia);
    expect(types.find(({ name }) => name === "essay")).toMatchObject({ hasSource: false, milestones: [{ name: "draft", rounds: 2 }, { name: "sources" }] });
    expect(types.find(({ name }) => name === "change")?.hasSource).toBe(true);
    expect(open.find(({ title }) => title === "On rivers")).toMatchObject({ holder: "mia", priority: "P1", milestone: "draft", round: { now: 2, most: 2 }, waits: expect.stringContaining("No ending.") });
    // Written by hand, so it's agreed to, and it runs nothing until somebody starts it.
    expect(open.find(({ key }) => key === report.key)).toMatchObject({ status: "defined", holder: null, waits: null });
    expect(closed.items.map(({ title, status }) => [title, status])).toEqual([["Old", "cancelled"]]);
    expect((await list(mia, { closed: 0 })).closed.items).toEqual([]);
    const named = (await mia.client.view(namedWorkItemsView, { items: [{ type: "report", key: gone.key }, { type: "report", key: "none" }] } as never)).value!;
    expect(named.map(({ title }) => title)).toEqual(["Old"]);
  });

  it("says there are more than it was asked for, and keeps another organization's out", async () => {
    const { as } = await boot();
    const mia = as("mia");
    for (const title of ["A", "B", "C"]) {
      const { item } = await mia.act("create", { type: "report", title, fields: { audience: "team" } });
      await mia.act("press", { type: "report", key: item.key, press: "cancel" });
    }
    expect((await list(mia, { closed: 2 })).closed).toMatchObject({ items: [{}, {}], more: true });
    expect((await list(mia, { closed: 3 })).closed).toMatchObject({ items: [{}, {}, {}], more: false });
    expect((await list(as("zoe", "other"))).closed.items).toEqual([]);
  });

  it("gets nothing from one added by hand with no goal, which nobody could start", async () => {
    const { as } = await boot();
    const mia = as("mia");
    for (const start of [true, false]) expect(await mia.act("create", { type: "aimless", title: "Something", start })).toEqual({ item: null, refused: expect.stringContaining("no goal") });
    expect((await list(mia)).open).toEqual([]);
  });
});

describe("what waits on you", () => {
  it("is told to the user an item is for, and is a new one when it comes up again", async () => {
    const steps = essaySteps();
    steps.judge = () => ({ verdict: "notYet", reason: "No ending." });
    const { as } = await boot(steps);
    const [mia, leo] = [as("mia"), as("leo")];
    const { item } = await mia.act("create", { type: "essay", title: "On rivers", start: true });
    const [first] = await until(async () => { const now = await needs(mia); return now.length > 0 && now; }, "a question");
    expect(first).toMatchObject({ title: "On rivers", item: `essay:${item.key}` });
    expect([await count(mia), await count(leo), (await needs(leo)).length]).toEqual([1, 0, 0]);
    expect((await list(leo)).open[0]).toMatchObject({ forUser: "mia", waits: null });
    await mia.act("answer", { type: "essay", key: item.key, number: 1, answer: "Try again" });
    const again = await until(async () => (await needs(mia)).find(({ id }) => id !== first!.id), "the next question");
    expect(again.item).toBe(first!.item);
    // What they stopped stops asking.
    await mia.act("press", { type: "essay", key: item.key, press: "stop" });
    expect(await count(mia)).toBe(0);
  });

  it("holds a goal somebody else wrote until its user says yes", async () => {
    const { as } = await boot();
    const [mia, leo] = [as("mia"), as("leo")];
    const { item } = await mia.act("create", { type: "report", title: "Why rivers bend", fields: { audience: "team" } });
    await leo.act("edit", { type: "report", key: item.key, goal: "Say it in one page" });
    expect(await needs(mia)).toMatchObject([{ why: expect.stringContaining("Say it in one page") }]);
  });
});

it("finds where a user's own orchestrator runs, and nobody else's", async () => {
  const { as } = await boot();
  const [mia, leo] = [as("mia"), as("leo")];
  const { item } = await mia.act("create", { type: "essay", title: "On rivers", start: true });
  const talk = async (who: Who) => (await who.client.view(workItemConversationView, { type: "essay", key: item.key })).value;
  expect(await until(() => talk(mia), "a session")).toMatchObject({ session: expect.any(String) });
  expect(await talk(leo)).toBeNull();
  // An orchestrator's own task is on no list.
  expect((await mia.client.view(workItemTasksView, {})).value).toEqual([]);
});

it("makes the missing item of something that's at its source, for the user, once", async () => {
  const { as, source } = await boot();
  const mia = as("mia");
  source.current = () => ({ facts: { state: "merged" } });
  const [{ item }] = await Promise.all([mia.act("follow", { type: "change", key: "x#1" }), mia.act("follow", { type: "change", key: "x#1" })]);
  expect(item).toMatchObject({ key: "x#1", forUser: "mia" });
  await until(async () => (await mia.see("x#1"))?.outcome === "merged", "its source read");
  expect((await mia.act("follow", { type: "report", key: "r" })).refused).toMatch(/isn't at a source/);
  expect((await mia.act("follow", { type: "nothing", key: "r" })).refused).toBeTruthy();
});
