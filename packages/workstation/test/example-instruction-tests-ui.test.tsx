/** The `instruction-tests` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { type ComponentType, type ReactNode, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { closePlugins, loadScreen, openPlugin, type OpenedPlugin, say } from "./example-plugin-host";
import type { Kept, Run } from "../../../plugins/instruction-tests/ui/rules";

const SLUG = "instruction-tests";
const WRITER = "teammates.writer";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => {
  localStorage.clear();
  vi.stubEnv("OPENAI_API_KEY", "not-a-key");
});
afterEach(async () => {
  cleanup();
  vi.unstubAllEnvs();
  await closePlugins();
});
// Two models the team may use, as a user lists them in Settings.
vi.mock("../host.mts", async (original) => {
  const host = await original<typeof import("../host.mts")>();
  return { ...host, openWorkstation: (options: Parameters<typeof host.openWorkstation>[0]) => host.openWorkstation({ ...options, models: ["openai/gpt-6-luna", "openai/gpt-6-sol"] }) };
});
const later = { timeout: 8_000 };

/** Told to be warm, it writes a long answer, and a short one otherwise. */
const step: NonNullable<GeneratorModel["generateStep"]> = async (given) => {
  const all = JSON.stringify(given.messages);
  if (all.includes("You have no tools or files here")) return say(all.includes("Be warm") ? `Hello friend. ${"So lovely to hear from you. ".repeat(4)}` : "It costs $49.");
  return say((given.tools ?? []).length === 0 ? '{"items":[]}' : "It costs $49 a month.");
};
const resolver = Object.assign((id: string) => ({ modelId: id, generate: step, generateStep: step }), { resolveId: (id: string) => id }) as unknown as ModelResolver;

const open = async () => {
  const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<{ item?: string; openPage: (key: string, item?: string) => void }>(SLUG, "main-page.tsx")]);
  /** The page as Workstation draws it: what is open is held outside it. */
  function Opened({ item: first }: { item?: string }) {
    const [item, setItem] = useState(first);
    return <Page item={item} openPage={(_page, next) => setItem(next)} />;
  }
  const show = (item?: string) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Opened item={item} />
      </FlowProvider>,
    );
  return { app, show };
};
const kept = async (app: OpenedPlugin) => (await app.client().view(viewRef(SLUG, "show"), {} as never)).value as Kept;
const added = async (app: OpenedPlugin) => ((await app.client().view(viewRef("workforce-roster", "workerInstructions"), { id: WRITER } as never)).value as { additionalInstructions: string | null }).additionalInstructions;
const roster = async (app: OpenedPlugin, input: Record<string, unknown>) => {
  const done = await (await app.client().flow("workforce-roster").send("edit", { id: WRITER, ...input } as never, { sessionId: `edit-${Math.random()}` })).result();
  expect(done.error).toBeFalsy();
};
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }, later));
const save = async (app: OpenedPlugin) => {
  const saved = { id: "price", worker: WRITER, request: "What does it cost?", material: "", checks: [{ id: "c", kind: "most", words: "", count: 10 }], reply: null };
  await (await app.client().flow(SLUG).send("edit", { edit: { do: "save", saved } } as never, { sessionId: "save" })).result();
};
/** Write a change to the Writer's instructions and test it. */
const tryChange = async (words = "Be warm.") => {
  fireEvent.change(await screen.findByLabelText("Additional instructions", {}, later), { target: { value: words } });
  await press("Test this change");
};

describe("instruction-tests screens", () => {
  it("opens on a labelled sample that leads with what broke, hides it in one press, and stores none of it", async () => {
    const { app, show } = await open();
    show();
    const sample = within(await screen.findByRole("region", { name: "Sample result" }, later));
    expect(sample.getByRole("heading", { name: "1 request got worse, 1 got better, 1 stayed the same" })).toBeTruthy();
    // The one that broke is first, and open on the evidence.
    const requests = sample.getAllByRole("button", { expanded: undefined }).filter((one) => one.hasAttribute("aria-expanded"));
    expect(requests.map((one) => one.getAttribute("aria-expanded"))).toEqual(["true", "false", "false"]);
    expect(requests[0]!.textContent).toContain("Can I cancel my plan myself?");
    expect(sample.getByRole("row", { name: /At most 30 words 6 of 6 0 of 6/ })).toBeTruthy();
    fireEvent.click(sample.getByRole("button", { name: "Better" }));
    expect(sample.getByText("Your call. The checks said: got worse.")).toBeTruthy();
    fireEvent.click(sample.getByRole("button", { name: "Remove sample" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Sample result" })).toBeNull());
    expect(await kept(app)).toMatchObject({ saved: [], runs: [], version: 0 });
  });

  it("goes from a saved request to a tested change, on the teammate and back", async () => {
    const { app, show } = await open();
    show();
    await press("Add your first request");
    fireEvent.change(await screen.findByLabelText("Request"), { target: { value: "What does it cost?" } });
    await press("Save request");
    expect(await screen.findByText(/Add at least one check/)).toBeTruthy();
    await press("Word limit");
    const limit = screen.getByLabelText("At most");
    expect(document.activeElement).toBe(limit);
    fireEvent.change(limit, { target: { value: "10" } });
    await press("Save request");
    await screen.findByText("At most 10 words", {}, later);

    expect(((await screen.findByRole("button", { name: "Test this change" }, later)) as HTMLButtonElement).disabled).toBe(true);
    await tryChange();
    expect(await screen.findByRole("heading", { name: "1 request got worse" }, later)).toBeTruthy();
    expect(screen.getByRole("row", { name: /At most 10 words 6 of 6 0 of 6/ })).toBeTruthy();
    expect(within(screen.getByRole("article", { name: "Now" })).getByText("It costs $49.")).toBeTruthy();
    expect(within(screen.getByRole("article", { name: "With the change" })).getByText(/Hello friend/)).toBeTruthy();
    // Nothing was changed by testing it.
    expect(await added(app)).toBeNull();

    expect(screen.getByRole("button", { name: "Copy result" })).toBeTruthy();
    await press("Apply to Writer");
    await press("Put the old version back");
    await screen.findByText(/You put the old version back/, {}, later);
    expect(await added(app)).toBeNull();
    expect((await kept(app)).runs[0]!.outcome).toBe("undone");
  });

  it("opens what the address says", async () => {
    const { app } = await open();
    await save(app);
    const Page = await loadScreen<{ item?: string; openPage: (key: string, item?: string) => void }>(SLUG, "main-page.tsx");
    const openPage = vi.fn();
    const at = (item?: string) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item={item} openPage={openPage} />
      </FlowProvider>
    );
    const page = render(at());
    await tryChange();
    await waitFor(() => expect(openPage).toHaveBeenCalledWith(SLUG, expect.stringMatching(/^run-/)), later);
    const run = openPage.mock.calls[0]![1] as string;
    page.rerender(at(run));
    expect(await screen.findByRole("heading", { name: "1 request got worse" }, later)).toBeTruthy();
    // A reload lands on the same result.
    page.unmount();
    const again = render(at(run));
    expect(await screen.findByRole("heading", { name: "1 request got worse" }, later)).toBeTruthy();
    await press("← Writer");
    expect(openPage).toHaveBeenLastCalledWith(SLUG, undefined);
    again.rerender(at("price"));
    expect(((await screen.findByLabelText("Request", {}, later)) as HTMLTextAreaElement).value).toBe("What does it cost?");
    // A link to a request that was removed opens its teammate's page.
    again.rerender(at("request-gone"));
    expect(await screen.findByRole("heading", { name: /Saved requests/ })).toBeTruthy();
  });

  it("doesn't apply over a change made since the test", async () => {
    const { app, show } = await open();
    await save(app);
    show();
    await tryChange();
    const apply = await screen.findByRole("button", { name: "Apply to Writer" }, later);
    await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false), later);
    await roster(app, { additionalInstructions: "Mine." });
    fireEvent.click(apply);
    await screen.findAllByText(/was changed since this test/, {}, later);
    expect(await added(app)).toBe("Mine.");
    expect((await kept(app)).runs[0]!.outcome).toBeNull();
    // Taking the change up again says that it would replace what the Writer has now.
    await press("Edit the change");
    expect(((await screen.findByLabelText("Additional instructions")) as HTMLTextAreaElement).value).toBe("Be warm.");
    expect(await screen.findByText(/Your text would replace them/, {}, later)).toBeTruthy();
  });

  it("leaves another half-written change alone when a result is put aside", async () => {
    const { app, show } = await open();
    await save(app);
    show();
    await tryChange();
    await screen.findByRole("heading", { name: "1 request got worse" }, later);
    await press("← Writer");
    fireEvent.change(await screen.findByLabelText("Additional instructions", {}, later), { target: { value: "Something else." } });
    await press(/Added “Be warm\.”/);
    await press("Don't use it");
    await screen.findByText(/You chose not to use this change/, {}, later);
    await press("← Writer");
    expect(((await screen.findByLabelText("Additional instructions", {}, later)) as HTMLTextAreaElement).value).toBe("Something else.");
  });

  it("keeps what was typed since when an older result is put aside, and asks before replacing it", async () => {
    const { app, show } = await open();
    await save(app);
    const first = show();
    await tryChange();
    await screen.findByRole("heading", { name: "1 request got worse" }, later);
    // Opened again, as after a reload: what the page read then is the change that was tested.
    first.unmount();
    show();
    const words = async () => (await screen.findByLabelText("Additional instructions", {}, later)) as HTMLTextAreaElement;
    fireEvent.change(await words(), { target: { value: "Newer words." } });
    await press(/Added “Be warm\.”/);
    await press("Edit the change");
    await press("Keep mine");
    await press("Don't use it");
    await screen.findByText(/You chose not to use this change/, {}, later);
    await press("← Writer");
    expect((await words()).value).toBe("Newer words.");
    await press(/Added “Be warm\.”/);
    await press("Edit the change");
    await press("Replace it");
    expect((await words()).value).toBe("Be warm.");
    // Turned down, it is no longer being written, whichever screen reads it.
    await press(/Added “Be warm\.”/);
    await press("Apply to Writer");
    await press("Put the old version back");
    await screen.findByText(/You put the old version back/, {}, later);
    await press("← Writer");
    expect((await words()).value).toBe("");
  });

  it("keeps the teammate that is open here when another window opens a different one", async () => {
    const { app, show } = await open();
    await save(app);
    show();
    const picker = async () => (await screen.findByLabelText("Teammate", {}, later)) as HTMLSelectElement;
    expect((await picker()).value).toBe(WRITER);
    const other = [...(await picker()).options].find((one) => one.value !== WRITER)!.value;
    // What another window's pick does here: the store changes, and the page is told.
    const key = Object.keys(localStorage).find((one) => one.startsWith("instruction-tests.teammate.")) ?? "instruction-tests.teammate.alice";
    localStorage.setItem(key, JSON.stringify(other));
    fireEvent(window, new StorageEvent("storage", { key }));
    expect((await picker()).value).toBe(WRITER);
    // And a pick made here stays.
    fireEvent.change(await picker(), { target: { value: other } });
    localStorage.setItem(key, JSON.stringify(WRITER));
    fireEvent(window, new StorageEvent("storage", { key }));
    expect((await picker()).value).toBe(other);
  });

  it("doesn't move a teammate back to the model it had when the words were written", async () => {
    const { app, show } = await open();
    await save(app);
    const first = show();
    fireEvent.change(await screen.findByLabelText("Additional instructions", {}, later), { target: { value: "Be warm." } });
    first.unmount();
    await roster(app, { settingsPatch: { model: "openai/gpt-6-sol" } });
    show();
    await press("Test this change");
    await press("Apply to Writer");
    await press("Put the old version back");
    const team = (await app.client().view(viewRef("workforce-roster", "roster"), {} as never)).value as { id: string; settings: { model?: string } }[];
    expect(team.find((one) => one.id === WRITER)!.settings.model).toBe("openai/gpt-6-sol");
  });

  it("runs on the team's model for a teammate that has none, and adds no answers from another to a result", async () => {
    const { app, show } = await open();
    await save(app);
    const first = show();
    await tryChange();
    await screen.findByRole("heading", { name: "1 request got worse" }, later);
    const [{ id }] = (await kept(app)).runs as [Kept["runs"][number]];
    const read = async (run: string) => ((await app.client().view(viewRef(SLUG, "run"), { id: run } as never)).value as { run: Run }).run;
    const run = await read(id);
    expect([run.now, run.changed]).toMatchObject([{ model: "openai/gpt-6-luna", team: true }, { model: "openai/gpt-6-luna", team: true }]);
    first.unmount();
    // A result from when the team was on another model.
    const [now, changed] = [run.now, run.changed].map((one) => ({ ...one, model: "openai/gpt-6-terra" }));
    await (await app.client().flow(SLUG).send("test", { id: "run-before", worker: WRITER, name: "Writer", fixed: run.fixed, now, changed } as never, { sessionId: "before" })).result();
    show("run-before");
    await press("Get more answers");
    await screen.findByText(/This test ran on GPT 6 Terra, and your team is on GPT 6 Luna now/, {}, later);
    expect((await read("run-before")).tests[0]!.now).toHaveLength(6);
  });

  it("says when a request was saved again elsewhere, and survives an address cut by hand", async () => {
    const { app, show } = await open();
    await save(app);
    const first = show("price");
    fireEvent.change(await screen.findByLabelText("Request", {}, later), { target: { value: "Half typed" } });
    first.unmount();
    const newer = { id: "price", worker: WRITER, request: "Newer words", material: "", checks: [{ id: "c", kind: "most", words: "", count: 99 }], reply: null };
    await (await app.client().flow(SLUG).send("edit", { edit: { do: "save", saved: newer } } as never, { sessionId: "elsewhere" })).result();
    const second = show("price");
    await screen.findByText(/was changed after you started editing it/, {}, later);
    await press("Show the saved one");
    expect((screen.getByLabelText("Request") as HTMLTextAreaElement).value).toBe("Newer words");
    second.unmount();
    show("100%");
    expect(await screen.findByRole("heading", { name: /Saved requests/ }, later)).toBeTruthy();
  });

  it("keeps a half-written change over closing, and removes a request", async () => {
    const { app, show } = await open();
    await save(app);
    const first = show();
    fireEvent.change(await screen.findByLabelText("Additional instructions", {}, later), { target: { value: "Be brief." } });
    first.unmount();
    show();
    expect(((await screen.findByLabelText("Additional instructions", {}, later)) as HTMLTextAreaElement).value).toBe("Be brief.");
    await press(/What does it cost\?/);
    await press("Remove request");
    expect((await kept(app)).saved).toHaveLength(1);
    await press("Remove request for good");
    await screen.findByRole("heading", { name: "Test a change to a teammate's instructions" }, later);
    expect((await kept(app)).saved).toEqual([]);
  });

  it("saves a real reply as a test, with what was asked and said before it", async () => {
    const { app, show } = await open();
    const Reply = await loadScreen<Record<string, unknown>>(SLUG, "reply-button.tsx");
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: WRITER });
    for (const message of ["Hello there", "What does it cost?"]) {
      const { requestId } = await workforce.send(session.id, message);
      await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
    }
    const { items } = await app.client().sessions.state(session.id, { includeItems: true, itemTypes: ["message"], limit: 100 } as never);
    const reply = (items as { id: string; role: string }[]).filter((one) => one.role === "assistant").at(-1)!;
    const openPage = vi.fn();
    const ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }> = (props) => <button onClick={props.onClick}>{props.children}</button>;
    const under = () =>
      render(
        <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
          <Reply workerId={WRITER} sessionId={session.id} replyId={reply.id} text="It costs $49 a month." openPage={openPage} ReplyButton={ReplyButton} />
        </FlowProvider>,
      );
    const button = under();
    await press("Save as test");
    const [key, item] = openPage.mock.calls[0] as [string, string];
    expect(key).toBe(SLUG);
    button.unmount();

    show(item);
    await screen.findByRole("heading", { name: "Save this reply as a test" }, later);
    expect((screen.getByLabelText("Request") as HTMLTextAreaElement).value).toBe("What does it cost?");
    expect((screen.getByLabelText("Facts the answer needs") as HTMLTextAreaElement).value).toContain("User: Hello there");
    await press("Must contain");
    fireEvent.change(screen.getByLabelText("Contains"), { target: { value: "$59" } });
    expect(screen.getByText("This reply fails")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Contains"), { target: { value: "$49 a month" } });
    expect(screen.getByText("This reply passes")).toBeTruthy();
    // Nothing is kept until it is saved.
    expect((await kept(app)).saved).toEqual([]);
    await press("Save request");
    await waitFor(async () => expect((await kept(app)).saved).toMatchObject([{ worker: WRITER, request: "What does it cost?", reply: reply.id }]), later);
    cleanup();
    under();
    expect(await screen.findByRole("button", { name: "Open its test" }, later)).toBeTruthy();
  });
});
