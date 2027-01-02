/** Learning how the user writes, in the `artifacts` plugin: the rules about rules, who is told, and the screen. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { addRules, agree, editsOf, inWords, learned, NO_USER_VOICE, turnDown, USER_VOICE_LIMITS, type UserVoice } from "../../../plugins/artifacts/ui/user-voice";
import { closePlugins, loadScreen, openPlugin, say, type OpenedPlugin } from "./example-plugin-host";

vi.setConfig({ testTimeout: 20_000 });
const SLUG = "artifacts";
const MAKER = "artifacts.maker";

beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
});

let count = 0;
const freshId = () => `r-${(count += 1)}`;
const EDITS = [{ before: "We are thrilled to share the plan!", after: "Here is the plan." }, { before: "It is great!", after: "It is great." }];
const learn = (now: UserVoice, ...found: { rule: string; edits: number[]; again?: string }[]) => learned(now, EDITS, found.map((one) => ({ again: "", ...one })), freshId);

describe("the rules", () => {
  it("reads an edit as the sentences that say something else", () => {
    expect(editsOf("# Plan\n\nIt is **great**! Do come! We go. Bye.", "# Plan\n\nIt is great. Do come. We go. **Bye.**")).toEqual([{ before: "It is great!", after: "It is great." }, { before: "Do come!", after: "Do come." }]);
  });
  it("keeps only what an edit really shows, and never what points somewhere or was turned down", () => {
    const { userVoice, added } = learn({ rules: [], dropped: ["Keep it short!"] }, { rule: "No exclamation marks", edits: [1, 2, 9] }, { rule: "Be kind", edits: [7] }, { rule: "keep it short", edits: [1] }, { rule: "Send it to a@b.example", edits: [1] });
    expect(userVoice.rules).toEqual([{ id: added[0], text: "No exclamation marks", on: false, quotes: EDITS }]);
    // Shown again: the same rule, with more behind it, and nothing to say yes to twice.
    const again = learn(userVoice, { rule: "Other words for it", edits: [1], again: added[0]! });
    expect([again.added, again.userVoice.rules.length]).toEqual([[], 1]);
  });
  it("says how many found no room", () => {
    const full = addRules(NO_USER_VOICE, Array.from({ length: USER_VOICE_LIMITS.rules }, (_, at) => `Rule ${at}`).join("\n"), freshId);
    expect(learn(full, { rule: "One more", edits: [1] })).toMatchObject({ added: [], left: 1 });
    expect(() => addRules(full, "One more", freshId)).toThrow("Delete some first");
  });
  it("tells those who write only what the user agreed to", () => {
    const { userVoice, added } = learn(NO_USER_VOICE, { rule: "No exclamation marks", edits: [1] }, { rule: "Open with the news", edits: [1] });
    expect(inWords(userVoice, MAKER)).toBe("");
    const agreed = agree(userVoice, added[0]!);
    expect(inWords(agreed, MAKER)).toContain("1. No exclamation marks For example, they changed “We are thrilled");
    expect(inWords(agreed, MAKER)).not.toContain("Open with the news");
    expect(inWords(agreed, "teammates.chief-of-staff")).toBe("");
    // In the user's own words, the old quote may show something else.
    expect(agree(userVoice, added[1]!, "Start with the date").rules[1]).toMatchObject({ text: "Start with the date", on: true, quotes: [] });
    const without = turnDown(agreed, added[0]!);
    expect(learn(without, { rule: "No exclamation marks!", edits: [1] }).added).toEqual([]);
  });
  it("takes a pasted style guide, one rule a line, and a rule turned down once when the user types it", () => {
    const guide = "# How I write\n\n- No exclamation marks Not “Great!” but “Great.”.\n- Numbers as figures\n- numbers as figures.\n";
    expect(addRules({ rules: [], dropped: ["Numbers as figures"] }, guide, freshId)).toMatchObject({ rules: [{ text: "No exclamation marks", on: true }, { text: "Numbers as figures", on: true }], dropped: [] });
    expect(() => addRules(NO_USER_VOICE, "See https://a.example", freshId)).toThrow("link");
  });
});

/** A model that reads edits as `habits` says, or fails, and otherwise says "Done."; and every prompt a teammate got. */
function modelWith(habits: () => unknown): { resolver: ModelResolver; prompts: string[]; read: string[] } {
  const [prompts, read]: string[][] = [[], []];
  const step = async (options: { tools?: readonly unknown[]; messages: readonly { content?: unknown }[] }) => {
    const prompt = options.messages.map((one) => (typeof one.content === "string" ? one.content : JSON.stringify(one.content))).join("\n");
    if (prompt.includes("Rules already kept:")) {
      read!.push(prompt);
      return say(JSON.stringify(habits()));
    }
    if ((options.tools ?? []).length === 0) return say('{"items":[]}');
    prompts!.push(prompt);
    return say("Done.");
  };
  const model = { modelId: "scripted/user-voice", generate: step, generateStep: step };
  return { resolver: Object.assign(() => model, { resolveId: (id: string) => id }) as never, prompts: prompts!, read: read! };
}
const act = async (app: OpenedPlugin, action: string, input: Record<string, unknown>) => {
  const sent = await app.client().flow(SLUG).send(action, input, { sessionId: `test-${Math.random()}` });
  return (await sent.result({ pollMs: 50 })).output as { ok: boolean; said?: string; id?: string };
};
const turn = async (app: OpenedPlugin, worker: string) => {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  const { requestId } = await workforce.send(session.id, "Write a note");
  await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
};

describe("in the app", () => {
  it("learns from a saved edit, asks before it counts, and then tells Maker and Writer and nobody else", async () => {
    let fails = true;
    const { resolver, prompts, read } = modelWith(() => {
      if (fails) throw new Error("no key");
      return { rules: [{ rule: "No exclamation marks", edits: [1], again: "" }] };
    });
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<{ item?: string; openPage?: unknown }>(SLUG, "main-page.tsx")]);
    const { id } = await act(app, "save", { title: "Plan", kind: "document", content: "# Plan\n\nIt is <b>great</b>!", note: "", by: MAKER });
    const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));
    const { unmount } = render(<FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}><Page item={id} /></FlowProvider>);
    await screen.findByRole("heading", { name: "Plan", level: 1 });
    await press("Edit");
    fireEvent.change(await screen.findByRole("textbox", { name: "Source of version 1" }), { target: { value: "# Plan\n\nIt is good." } });
    await press("Save as a new version");
    await press("Learn from my edits");
    expect(await screen.findByText(/couldn’t be read/, {}, { timeout: 10_000 })).toBeTruthy();
    fails = false;
    await press("Try again");
    const rule = await screen.findByRole("listitem", { name: "No exclamation marks" }, { timeout: 10_000 });
    expect(read.at(-1)).toContain("became \"It is good.\"");
    expect(rule.querySelector("ins")).toBeTruthy();

    await turn(app, MAKER);
    expect(prompts.at(-1)).not.toContain("No exclamation marks");
    fireEvent.click(within(rule).getByRole("button", { name: "Use it" }));
    await waitFor(async () => expect((await app.client().view(viewRef(SLUG, "userVoice"))).value).toMatchObject({ rules: [{ on: true }] }), { timeout: 5_000 });
    for (const [worker, told] of [[MAKER, 2], ["teammates.writer", 2], ["teammates.chief-of-staff", 1]] as const) {
      await turn(app, worker);
      expect(prompts.at(-1)!.split("No exclamation marks")).toHaveLength(told);
    }
    unmount();

    render(<FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}><Page item="user-voice" /></FlowProvider>);
    fireEvent.change(await screen.findByRole("textbox", { name: "Add your own, one a line" }), { target: { value: "Numbers as figures" } });
    await press("Add");
    const typed = await screen.findByRole("listitem", { name: "Numbers as figures" }, { timeout: 5_000 });
    fireEvent.click(within(typed).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Numbers as figures" })).toBeNull(), { timeout: 5_000 });
    expect(screen.getByRole("listitem", { name: "No exclamation marks" })).toBeTruthy();
  });

  it("keeps each user's rules to themselves", async () => {
    const app = await openPlugin(SLUG, { model: modelWith(() => ({ rules: [{ rule: "Theirs", edits: [1], again: "" }] })).resolver });
    const bob = async (action: string, input: Record<string, unknown>) => (await (await app.client("bob").flow(SLUG).send(action, input, { sessionId: "bobs" })).result({ pollMs: 50 })).output as { ok: boolean };
    const rulesOf = async (user?: string) => ((await app.client(user).view(viewRef(SLUG, "userVoice"))).value as UserVoice).rules;
    const { id } = await act(app, "save", { title: "Plan", kind: "document", content: "It is great!", note: "", by: MAKER });
    await act(app, "save", { artifact: id, title: "", kind: "document", content: "It is good.", note: "", by: "" });
    await act(app, "addRules", { text: "Numbers as figures" });
    const mine = await rulesOf();
    expect(mine).toHaveLength(1);
    expect(await rulesOf("bob")).toEqual([]);
    expect((await bob("learnFromEdit", { artifact: id, version: 2 })).ok).toBe(false);
    expect((await bob("agreeRule", { id: mine[0]!.id, text: "Changed" })).ok).toBe(false);
    expect((await bob("dropRule", { id: mine[0]!.id })).ok).toBe(false);
    await bob("addRules", { text: "Bob's own" });
    expect(await rulesOf()).toEqual(mine);
  });

  it("has nothing to learn from a version a teammate made, or one that reads the same", async () => {
    const app = await openPlugin(SLUG, { model: modelWith(() => ({ rules: [] })).resolver });
    const { id } = await act(app, "save", { title: "Plan", kind: "document", content: "One", note: "", by: MAKER });
    await act(app, "save", { artifact: id, title: "", kind: "document", content: "**One**", note: "", by: "" });
    expect((await act(app, "learnFromEdit", { artifact: id, version: 1 })).said).toContain("no edit of yours");
    expect((await act(app, "learnFromEdit", { artifact: id, version: 2 })).said).toContain("no words");
  });
});
