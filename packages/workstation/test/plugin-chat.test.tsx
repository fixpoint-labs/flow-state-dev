/** The chat and the layout Workstation gives plugins' screens, over the real host with a scripted model. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { useMemo, useState, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkforceClient, ROSTER_FLOW } from "@flow-state-dev/workforce/browser";
import { FlowProvider, useClient, useFlowContext, type ItemLine } from "@flow-state-dev/react";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { Chat, ChatSpeaker, type ChatProps, Screen, Split, SplitToggle, useSplit } from "../plugin-ui";
import { parkedOn, stepsFirst, timedLines, writesAnswer } from "../src/components/ConversationBody";
import { callTool, closePlugins, onPage, openPlugin, say, scriptedModel } from "./example-plugin-host";

const WRITER = "teammates.writer";
const SLOW = { timeout: 10_000 };
/** A picture of one pixel. */
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV|WORKSTATION)_|_API_KEY$/.test(name)) vi.stubEnv(name, undefined);
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A screen whose first message starts a conversation with Writer, as a plugin's does. */
function Started(props: Partial<ChatProps>) {
  const client = useClient();
  const workforce = useMemo(() => createWorkforceClient(client), [client]);
  const [session, setSession] = useState<string>();
  return (
    <Chat
      worker={WRITER}
      sessionId={session}
      draftId="note-1"
      onSend={async (text) => {
        const id = session ?? (await workforce.startSession(WRITER)).id;
        setSession(id);
        return workforce.send(id, `[About the title] ${text}`, { stream: true });
      }}
      {...props}
    />
  );
}
async function draw(props: Partial<ChatProps>, steps: Parameters<typeof scriptedModel>[0] = [], begin: Promise<void> = Promise.resolve()) {
  const { resolver, calls } = scriptedModel(steps);
  const model = resolver("", "") as GeneratorModel;
  const generate: GeneratorModel["generate"] = async (options) => (await begin, model.generateStep!(options));
  const app = await openPlugin("models-gallery", { model: Object.assign(() => ({ ...model, generate, generateStep: generate }), { resolveId: (id: string) => id }) as ModelResolver });
  const Page = await onPage(Started);
  const at = (next: Partial<ChatProps>) => (
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Page {...next} />
    </FlowProvider>
  );
  const { rerender } = render(at(props));
  await screen.findByRole("log", {}, SLOW);
  return { calls, app, rerender: (next: Partial<ChatProps>) => rerender(at(next)) };
}
const box = () => screen.getByRole(/* With people to offer it is a combobox. */ screen.queryByRole("combobox") === null ? "textbox" : "combobox") as HTMLTextAreaElement;
function type(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  box().setSelectionRange(text.length, text.length);
  fireEvent.select(box());
}
const send = async (text: string) => {
  type(text);
  fireEvent.click(await screen.findByRole("button", { name: "Send" }));
};

describe("a plugin's chat", () => {
  it("starts the conversation with the first message, and shows the reply under what led to it, in the plugin's words", async () => {
    let begin = () => {};
    const begun = new Promise<void>((done) => (begin = done));
    const onBusy = vi.fn<(busy: boolean) => void>();
    const readSent = (text: string) => (text.startsWith("[About the title] ") ? { about: "On the title", words: text.slice(18).replace("(no words)", "") } : { words: text });
    const { calls } = await draw({ empty: "Ask about the note.", toolWords: { listTasks: ["counting the tasks", "counted the tasks"] }, readSent, onBusy }, [callTool("listTasks", {}), say("Two are open.")], begun);
    expect(screen.getByText("Ask about the note.")).toBeTruthy();
    await send("How many are open?");
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(true), SLOW);
    begin();

    const reply = await screen.findByText("Two are open.", {}, SLOW);
    const did = await screen.findByText("Counted the tasks", {}, SLOW);
    expect(did.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The teammate reads what the plugin wrote before the user's words; the user sees it said over them.
    expect(calls[0]!.prompt).toContain("[About the title] How many are open?");
    expect(screen.getByText("How many are open?")).toBeTruthy();
    expect(screen.getByText("On the title")).toBeTruthy();
    expect(screen.queryByText("Ask about the note.")).toBeNull();
    expect(box().value).toBe("");
    // The day's first line has its time in view. The reply came right after, so its own waits to be pointed at.
    const lineOf = (words: string) => screen.getByText(words).closest("[data-in-window]")!;
    expect(lineOf("How many are open?").hasAttribute("data-timed")).toBe(true);
    expect(lineOf("How many are open?").querySelectorAll("time")).toHaveLength(1);
    await waitFor(() => expect(lineOf("Two are open.").querySelectorAll("time")).toHaveLength(1), SLOW);
    expect(lineOf("Two are open.").hasAttribute("data-timed")).toBe(false);
    await waitFor(() => expect(onBusy.mock.calls.map(([busy]) => busy)).toEqual([false, true, false]), SLOW);

    // A message that is only the plugin's: what it is about, and no empty line of the user's.
    await send("(no words)");
    await waitFor(() => expect(screen.getAllByText("On the title")).toHaveLength(2), SLOW);
    expect(screen.getAllByText("On the title")[1]!.parentElement!.children).toHaveLength(1);
  }, 60_000);

  it("keeps the words in the box when the plugin refuses them, and says why", async () => {
    await draw({ onSend: () => Promise.reject(new Error("The note was deleted.")) });
    await send("Shorter, please");
    expect(await screen.findByText(/The note was deleted\./, {}, SLOW)).toBeTruthy();
    expect(box().value).toBe("Shorter, please");
  }, 60_000);

  it("hands over the picture as the user picked it, beside the smaller copy the message carries", async () => {
    // A browser that makes each picture smaller, as it does a long screenshot.
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1440, height: 5000, close() {} }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const shrink = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob([PNG.slice(0, 8)], { type: "image/png" })));
    const onSend = vi.fn<NonNullable<ChatProps["onSend"]>>().mockRejectedValueOnce(new Error("Not now.")).mockResolvedValue(undefined);
    await draw({ onSend });
    const picked = [new File([PNG], "long.png", { type: "image/png" }), new File([PNG], "second.png", { type: "image/png" })];
    fireEvent.change(screen.getByLabelText("Upload files"), { target: { files: picked } });
    await send("Improve these");
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }, SLOW));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2), SLOW);
    expect(shrink).toHaveBeenCalledTimes(2);
    for (const [, files, originals] of onSend.mock.calls) {
      expect(files.map(({ filename }) => filename)).toEqual(["long.png", "second.png"]);
      expect(originals).toHaveLength(2);
      originals.forEach((file, n) => expect(file).toBe(picked[n]));
    }
  }, 60_000);

  it("takes no files where the plugin says so: no button, and a pasted one is refused", async () => {
    await draw({ files: false });
    expect(screen.queryByRole("button", { name: "Attach files" })).toBeNull();
    const file = new File([PNG], "one.png", { type: "image/png" });
    fireEvent.paste(box(), { clipboardData: { items: [{ kind: "file", getAsFile: () => file }], types: ["Files"] } });
    expect(await screen.findByText("Attachments aren't available here")).toBeTruthy();
    expect(screen.queryByRole("img", { name: "one.png" })).toBeNull();
  }, 60_000);

  it("puts the plugin's words in the box once for each time it asks", async () => {
    const { rerender } = await draw({ prefill: { text: "Change the second line: ", n: 1 } });
    await waitFor(() => expect(box().value).toBe("Change the second line: "));
    type("Something else");
    rerender({ prefill: { text: "Change the second line: ", n: 1 } });
    expect(box().value).toBe("Something else");
  }, 60_000);

  it("answers what its turns ask on the flow its session runs on, when that isn't the teammate's", async () => {
    const On = () => <p>On {useFlowContext().flowKind}</p>;
    const { app, rerender } = await draw({ children: <On /> });
    const own = await app.client().flow(ROSTER_FLOW).createSession();
    rerender({ children: <On />, sessionId: own.id });
    expect(await screen.findByText(`On ${ROSTER_FLOW}`, {}, SLOW)).toBeTruthy();
  }, 60_000);

  it("with several speaking: offers them after an @, draws each under their name, and stops what answers elsewhere", async () => {
    const people = [{ id: WRITER, name: "Writer" }, { id: `${WRITER}#2`, name: "Costs", teammate: WRITER }];
    const onStop = vi.fn(() => Promise.resolve());
    await draw({ people, busy: true, onStop, notes: "Then Writer", children: <ChatSpeaker who={people[1]!} note="is answering" text="It costs **eight**." working /> });
    const line = within(screen.getByRole("article", { name: "Costs" }));
    expect(line.getByText("is answering")).toBeTruthy();
    expect(line.getByText("eight")).toBeTruthy(); // Its Markdown is drawn.
    expect(line.getByRole("status").querySelector("[data-working]")).toBeTruthy();
    // Each says so themselves.
    expect(screen.queryByText(/Writer is answering/)).toBeNull();
    expect(screen.getByText("Then Writer")).toBeTruthy();

    type("Ask @co");
    expect(screen.getAllByRole("option").map(({ textContent }) => textContent)).toEqual(["Costs"]);
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(box().value).toBe("Ask @Costs "));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledOnce();
  }, 60_000);

  it("in a sheet over another conversation, is the only one the stop keys stop", async () => {
    const behind = vi.fn(() => Promise.resolve());
    const front = vi.fn(() => Promise.resolve());
    const { rerender } = await draw({ busy: true, onStop: behind });
    const press = () => fireEvent.keyDown(document.body, { key: ".", ctrlKey: true });
    const over = (children: ReactNode) => rerender({ busy: true, onStop: behind, children: <div role="dialog">{children}</div> });
    over(<Chat worker={WRITER} sessionId={undefined} draftId="front" busy onStop={front} onSend={async () => undefined} />);
    expect(screen.getAllByRole("log")).toHaveLength(2);
    press();
    expect([front.mock.calls.length, behind.mock.calls.length]).toEqual([1, 0]);
    // A sheet with no conversation in it leaves the keys to the one behind.
    over(<p>A task</p>);
    press();
    expect([front.mock.calls.length, behind.mock.calls.length]).toEqual([1, 1]);
  }, 60_000);
});

const line = (kind: string, requestId: string, id: string, more: object = {}) => ({ kind, requestId, id, item: {}, items: [], ...more }) as unknown as ItemLine;
describe("a chat's lines", () => {
  const ids = (lines: readonly ItemLine[]) => lines.map(({ id }) => id).join(" ");
  it("have each answer after its own turn's steps, and change nothing where it already is", () => {
    const lines = [line("user", "a", "u1"), line("assistant", "a", "a1"), line("steps", "a", "s1"), line("data", "a", "d1"), line("steps", "a", "s2"), line("user", "b", "u2"), line("assistant", "b", "a2")];
    expect(ids(stepsFirst(lines))).toBe("u1 s1 d1 s2 a1 u2 a2");
    const settled = [line("user", "a", "u1"), line("steps", "a", "s1"), line("assistant", "a", "a1")];
    expect(stepsFirst(settled)).toBe(settled);
  });
  it("have their time in view where a minute passed since the one before, and where a day begins", () => {
    const at = (id: string, ...when: [number, number, number, number?]) => line("user", "a", id, { item: { ts: new Date(2026, 11, ...when).getTime() } });
    // Each 50 seconds after the last: counted from the line before, not from the last time in view.
    const lines = [at("first", 30, 9, 0), at("50s", 30, 9, 0, 50), at("100s", 30, 9, 1, 40), at("minute later", 30, 9, 2, 40), at("late", 30, 23, 59, 50), at("new day", 31, 0, 0, 5)];
    expect([...timedLines(lines)]).toEqual(["first", "minute later", "late", "new day"]);
  });
  it("say the answer is being written only once it has words and no tool runs", () => {
    const answer = (text: string) => line("assistant", "a", "a1", { item: { content: [{ type: "text", text }] } });
    const steps = (status: string) => line("steps", "a", "s1", { items: [{ type: "tool_output", status }] });
    const user = line("user", "a", "u1");
    // The answer's message is opened, empty, before the tool runs: it is still to come while the teammate thinks after it.
    expect(writesAnswer([user, answer(""), steps("completed")])).toBe(false);
    expect(writesAnswer([user, answer("I'll look."), steps("in_progress")])).toBe(false);
    expect(writesAnswer([user, answer("Two are"), steps("completed")])).toBe(true);
    expect(writesAnswer([user, steps("completed")])).toBe(false);
  });
  it("name every turn that waits for a teammate, not one that waits for the user or ended", () => {
    const waits = (requestId: string, reason: string, more = {}) => line("suspension", requestId, `w-${requestId}`, { item: { reason }, ...more });
    expect(parkedOn([waits("a", "external_event"), waits("b", "user_approval"), waits("c", "external_event"), line("stopped", "c", "x"), waits("d", "external_event", { resolution: "resumed" }), waits("e", "external_event")])).toEqual(["a", "e"]);
  });
});

describe("a plugin's two sides", () => {
  function Note({ startOver }: { startOver?: boolean }) {
    const split = useSplit("note", { startOver });
    return (
      <Screen accent="teal">
        <Split split={split} label="Conversation" title="Writer" back="Note" side={<p>The chat</p>}>
          <SplitToggle split={split}>Writer</SplitToggle>
          <button onClick={split.showSide}>Talk about it</button>
        </Split>
      </Screen>
    );
  }
  const both = () => document.querySelector<HTMLElement>(".wsp-split-both")!.dataset;
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  it("closes its side and remembers that, until something on the page calls for it", () => {
    const first = render(<Note />);
    expect(both()).toMatchObject({ side: "open" });
    press("Hide Writer");
    first.unmount();
    render(<Note />);
    expect(both().side).toBe("closed");
    press("Talk about it");
    expect({ ...both() }).toMatchObject({ side: "open", over: "true" });
    // That was for this once: their choice is kept.
    cleanup();
    render(<Note />);
    expect(both().side).toBe("closed");
  });
  it("where one fits, begins with the side when told to, and goes back and forth", () => {
    render(<Note startOver />);
    expect(both().over).toBe("true");
    press("‹ Note");
    expect(both().over).toBeUndefined();
    press("Writer");
    expect(both().over).toBe("true");
  });
});
