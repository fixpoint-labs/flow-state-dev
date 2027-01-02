// @vitest-environment happy-dom
/**
 * The Threads plugin's screens (`plugins/threads/ui`), built as Workstation builds them and drawn over the
 * plugin's own `threads` flow: a reply's *Start thread*, the first message, and the thread found again. Its server
 * half is `threads-plugin.test.ts`. The roster and the teammate are stand-ins that answer what the screens read.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { useState, type ComponentType, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { bundleEntry } from "@flow-state-dev/app/kit";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import * as core from "@flow-state-dev/core";
import * as coreHelpers from "@flow-state-dev/core/helpers";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createFlowState, createInProcessFetch, inMemoryStores } from "@flow-state-dev/engine";
import { FlowProvider } from "@flow-state-dev/react";
import * as zod from "zod";
import * as workforce from "@flow-state-dev/workforce/browser";
import * as pluginUi from "../plugin-ui";
import { workstationRenderers } from "../src/components/lines";
import { onPage } from "./example-plugin-host";

const { defineFlow, defineView, handler } = core;
const { z } = zod;
const PLUGIN_DIR = resolve(import.meta.dirname, "../../../plugins/threads");
const HOST_LIBRARIES_GLOBAL = "__FLOW_STATE_HOST_LIBRARIES__";
const LEAD = "teammates.chief-of-staff";
/** Two paragraphs, so the quote has a blank line in it. */
const REPLY = "Two things are open.\n\nPrice: keep one plan.";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  cleanup();
  for (const undo of cleanups.splice(0).reverse()) await undo();
});

/** Build one of the plugin's files as a host does, and load it. */
async function load(root: string, file: string): Promise<Record<string, unknown>> {
  const built = await bundleEntry({ entry: join(PLUGIN_DIR, file), platform: "browser", outDir: join(root, file) });
  if (!built.ok) throw new Error(`${file}: ${built.error}`);
  const js = readFileSync(built.files.find((each) => each.endsWith(".js"))!, "utf8");
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`)) as Record<string, unknown>;
}

/** The plugin's three screens over its own flow, and what the teammate was sent. */
async function boot() {
  const root = mkdtempSync(join(tmpdir(), "threads-ui-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const table = globalThis as Record<string, unknown>;
  table[HOST_LIBRARIES_GLOBAL] = { "@flow-state-dev/core": core, "@flow-state-dev/core/helpers": coreHelpers, zod };
  const { threadsFlow } = (await load(root, "kit/flow.ts")) as { threadsFlow: FlowInstance };
  delete table[HOST_LIBRARIES_GLOBAL];
  provideHostLibraries({ "@flow-state-dev/workstation/plugin-ui": pluginUi, "@flow-state-dev/workforce/browser": workforce });
  const [Button, Tab, Sheet] = (await Promise.all(["ui/thread-button.tsx", "ui/threads-tab.tsx", "ui/thread.tsx"].map((file) => load(root, file)))).map((mod) => mod.default as ComponentType<Record<string, unknown>>);

  const sent: string[] = [];
  const respond = handler({
    name: "respond",
    inputSchema: z.object({ message: z.string() }),
    outputSchema: z.null(),
    execute: ({ message }, ctx) => {
      sent.push(message);
      if (message.includes("Draft it")) {
        ctx.emit.data("workforce:sent", { to: { session: "main" }, text: "Draft the one-pager.", messageId: "msg_1" });
        // Said before the answer comes, so the answer is a line of its own.
        ctx.emit.message("Passed on to our main conversation.");
        ctx.emit.data("workforce:received", { id: "msg_2", from: LEAD, text: "On it.", inReplyTo: "msg_1" });
        ctx.emit.data("workforce:received", { id: "msg_3", from: "teammates.writer", text: "Here you go.", inReplyTo: "msg_0" });
      }
      return null;
    },
  });
  const view = (name: string, value: object[]) => defineView({ scope: "user", block: handler({ name, inputSchema: z.object({ sessionId: z.string().optional() }), outputSchema: z.array(z.object({}).passthrough()), execute: () => value }) });
  const flowState = createFlowState({
    flows: [
      threadsFlow,
      defineFlow({ kind: "agent", session: { stateSchema: z.object({ workerId: z.string().default("") }) }, actions: { respond: { inputSchema: respond.inputSchema, userMessage: (input: { message: string }) => input.message, block: respond } } })({ id: "agent" }),
      defineFlow({
        kind: "workforce-roster",
        actions: {},
        views: { roster: view("roster", [{ id: LEAD, name: "The lead", flow: "agent" }, { id: "teammates.writer", name: "Writer", flow: "agent" }, { id: "teammates.plugin-manager", flow: "plugin-manager" }]), sessionTurns: view("sessionTurns", []) },
      })({ id: "workforce-roster" }),
    ] as never,
    stores: { default: { primary: inMemoryStores() } },
    resolvePrincipal: () => ({ userId: "alice", orgId: "test-org" }),
  });
  cleanups.push(() => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  const inProcess = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  /** While set, a message to the teammate is refused, as by a server that is going away. */
  const down = { now: false };
  /** While set, the list's `open` is run and its answer is lost on the way back. */
  const lost = { now: false };
  /** How often a conversation's turns were read. */
  const reads = { turns: 0 };
  const fetcher: typeof fetch = async (input, init) => {
    if (String(input).includes("sessionTurns")) reads.turns += 1;
    const posts = (action: string) => init?.method === "POST" && String(input).includes(`/${action}`);
    if (down.now && posts("respond")) return new Response("{}", { status: 503 });
    const answer = await inProcess(input, init);
    if (lost.now && posts("open")) throw new TypeError("Failed to fetch");
    return answer;
  };

  /** Two replies of the lead's, one of Plugin Manager's, the tab and the sheet, as Workstation places them. */
  function Page() {
    const [item, setItem] = useState<string>();
    const openSheet = (_key: string, opened?: string) => setItem(opened);
    const ReplyButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button onClick={onClick}>{children}</button>;
    const SheetItem = ({ item: opens, children }: { item: string; children: ReactNode }) => <button onClick={() => setItem(opens)}>{children}</button>;
    const reply = (replyId: string, workerId: string) => (
      <section aria-label={replyId}>
        <Button workerId={workerId} sessionId="main" replyId={replyId} text={REPLY} openSheet={openSheet} ReplyButton={ReplyButton} />
      </section>
    );
    return (
      <>
        {reply("older", LEAD)}
        {reply("newer", LEAD)}
        {reply("manager", "teammates.plugin-manager")}
        <aside aria-label="Threads">
          <Tab workerId={LEAD} SheetItem={SheetItem} />
        </aside>
        {item === undefined ? null : (
          <div role="dialog">
            <button onClick={() => setItem(undefined)}>Dismiss</button>
            <Sheet key={item} item={item} />
          </div>
        )}
      </>
    );
  }
  const Placed = await onPage(Page);
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={fetcher} renderers={workstationRenderers}>
      <Placed />
    </FlowProvider>,
  );
  return { sent, down, lost, reads };
}

it("takes one reply into a thread, sends it along, and finds the thread again from the reply and the tab", async () => {
  const { sent, reads } = await boot();
  const reply = (name: string) => within(screen.getByRole("region", { name }));
  const tab = within(screen.getByRole("complementary", { name: "Threads" }));

  await tab.findByText("No threads yet");
  fireEvent.click(await reply("older").findByRole("button", { name: "Start thread" }));
  // Plugin Manager runs on a flow the plugin can't brief, so its replies offer nothing.
  expect(reply("manager").queryByRole("button")).toBeNull();

  const box = await screen.findByRole("textbox", { name: "Message to The lead" });
  fireEvent.change(box, { target: { value: "Why not two plans?" } });
  fireEvent.keyDown(box, { key: "Enter" });

  // The teammate is sent the reply, then the question.
  await waitFor(() => expect(sent).toEqual(["About this reply of yours:\n\n> Two things are open.\n> \n> Price: keep one plan.\n\nWhy not two plans?"]), { timeout: 4_000 });
  // The reply now opens its thread; the other still starts one.
  await reply("older").findByRole("button", { name: "Open thread" }, { timeout: 4_000 });
  expect(reply("newer").getByRole("button").textContent).toBe("Start thread");

  // Found again from the tab: the question reads as it was typed, with the reply folded above it.
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  fireEvent.click(await tab.findByRole("button", { name: /Why not two plans\?/ }));
  const sheet = within(screen.getByRole("dialog"));
  expect(await sheet.findByText("Why not two plans?", {}, { timeout: 4_000 })).toBeTruthy();
  expect(sheet.queryByText(/About this reply of yours/)).toBeNull();
  expect(sheet.getByText("About this reply")).toBeTruthy();

  // Closed, it folds away in the tab, and its reply still opens it.
  fireEvent.click(sheet.getByRole("button", { name: "Close thread" }));
  await tab.findByText("Closed · 1", {}, { timeout: 4_000 });
  expect(reply("older").getByRole("button").textContent).toBe("Open thread");

  // Folded, a closed thread costs nothing: they only add up. A row reads its state every three seconds.
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await new Promise((done) => setTimeout(done, 500));
  const before = reads.turns;
  expect(before).toBeGreaterThan(0);
  await new Promise((done) => setTimeout(done, 3_500));
  expect(reads.turns).toBe(before);
}, 20_000);

it("keeps the reply when the first message is refused, however the thread is opened again", async () => {
  const { sent, down } = await boot();
  const reply = within(screen.getByRole("region", { name: "older" }));
  const type = async (message: string) => {
    const box = await screen.findByRole("textbox", { name: "Message to The lead" });
    fireEvent.change(box, { target: { value: message } });
    fireEvent.keyDown(box, { key: "Enter" });
  };

  down.now = true;
  fireEvent.click(await reply.findByRole("button", { name: "Start thread" }));
  await type("Why not two plans?");
  await screen.findByRole("alert", {}, { timeout: 4_000 });
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

  down.now = false;
  fireEvent.click(await reply.findByRole("button", { name: "Open thread" }, { timeout: 4_000 }));
  expect(await within(await screen.findByRole("dialog")).findByText(/keep one plan/, {}, { timeout: 4_000 })).toBeTruthy();
  await type("Why not two plans?");
  await waitFor(() => expect(sent).toHaveLength(1), { timeout: 4_000 });
  expect(sent[0]).toContain("> Price: keep one plan.\n\nWhy not two plans?");
}, 20_000);

it("keeps a thread the server saved when its answer is lost, and the next send goes to it", async () => {
  const { sent, lost } = await boot();
  const reply = within(screen.getByRole("region", { name: "older" }));
  lost.now = true;
  fireEvent.click(await reply.findByRole("button", { name: "Start thread" }));
  const box = await screen.findByRole("textbox", { name: "Message to The lead" });
  fireEvent.change(box, { target: { value: "Why not two plans?" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await screen.findByRole("alert", {}, { timeout: 4_000 });
  await reply.findByRole("button", { name: "Open thread" }, { timeout: 4_000 });
  expect(sent).toEqual([]);

  lost.now = false;
  const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
  await waitFor(() => expect(send.disabled).toBe(false), { timeout: 4_000 });
  fireEvent.click(send);
  await waitFor(() => expect(sent).toHaveLength(1), { timeout: 4_000 });
  expect(sent[0]).toContain("> Price: keep one plan.\n\nWhy not two plans?");
}, 20_000);

it("starts a thread on a page served over plain HTTP, where the browser has no crypto.randomUUID", async () => {
  const { sent } = await boot();
  const randomUUID = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
  Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
  cleanups.push(() => {
    if (randomUUID === undefined) delete (crypto as { randomUUID?: unknown }).randomUUID;
    else Object.defineProperty(crypto, "randomUUID", randomUUID);
  });
  fireEvent.click(await within(screen.getByRole("region", { name: "older" })).findByRole("button", { name: "Start thread" }));
  const box = await screen.findByRole("textbox", { name: "Message to The lead" });
  fireEvent.change(box, { target: { value: "Why not two plans?" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(sent).toHaveLength(1), { timeout: 4_000 });
}, 20_000);

it("names the main conversation and other teammates in what a thread passes on, never their ids", async () => {
  await boot();
  fireEvent.click(await within(screen.getByRole("region", { name: "older" })).findByRole("button", { name: "Start thread" }));
  const box = await screen.findByRole("textbox", { name: "Message to The lead" });
  fireEvent.change(box, { target: { value: "Draft it" } });
  fireEvent.keyDown(box, { key: "Enter" });
  const sheet = within(screen.getByRole("dialog"));
  // That conversation got the user's line, so the teammate's own words aren't shown as what was sent.
  const sent = (await sheet.findByRole("button", { name: /Messaged your main conversation: only what you typed goes there$/ }, { timeout: 4_000 })).closest("[data-line]");
  expect(sent?.textContent).toContain("your main conversation");
  expect(await sheet.findByRole("region", { name: "Reply from Your main conversation" })).toBeTruthy();
  expect(await sheet.findByRole("region", { name: "Reply from Writer" }, { timeout: 4_000 })).toBeTruthy();
  expect(screen.getByRole("dialog").textContent).not.toMatch(/conversation main|teammates\./);
}, 20_000);
