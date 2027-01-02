/** The `budget-keeper` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { closePlugins, loadScreen, openPlugin, type OpenedPlugin } from "./example-plugin-host";

const SLUG = "budget-keeper";
const WRITER = "teammates.writer";
const DEAR = "openai/gpt-6-sol";
const CHEAP = "openai/gpt-6-luna";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => {
  localStorage.clear();
  team.models = undefined;
  answer = "";
  vi.stubEnv("OPENAI_API_KEY", "not-a-key");
});
afterEach(async () => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await closePlugins();
});
/** The models the team may use, which a user lists in Settings. Set before `open`. */
const team = vi.hoisted(() => ({ models: undefined as string[] | undefined }));
vi.mock("../host.mts", async (original) => {
  const host = await original<typeof import("../host.mts")>();
  return { ...host, openWorkstation: (options: Parameters<typeof host.openWorkstation>[0]) => host.openWorkstation({ ...options, ...(team.models === undefined ? {} : { models: team.models }) }) };
});
const later = { timeout: 5_000 };

/** What both models answer a comparison with; by default, which one it is. */
let answer = "";
/** Models that don't answer. */
const silent = new Set<string>();
/** A model that says which it is, and counts tokens. */
const generate = (id: string): NonNullable<GeneratorModel["generateStep"]> => async (options) => {
  if (silent.has(id)) throw new Error("That model is asleep.");
  const blind = JSON.stringify(options.messages).includes("no tools or files here");
  const text = blind ? answer || `Words from ${id === DEAR ? "one" : "another"}` : (options.tools ?? []).length === 0 ? '{"items":[]}' : "Done.";
  return { text, finishReason: "stop", usage: { promptTokens: 1000, completionTokens: 100, totalTokens: 1100 } } as never;
};
const resolver = Object.assign((id: string) => ({ modelId: id, generate: generate(id), generateStep: generate(id) }), { resolveId: (id: string) => id }) as unknown as ModelResolver;

const open = async () => {
  const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx")]);
  /** Each item the page put in its address. */
  const opened: (string | undefined)[] = [];
  /** The page as Workstation draws it: `openPage` puts the item in the address, which draws it again. */
  function Opened({ item: first, ...links }: { item?: string }) {
    const [item, setItem] = useState(first);
    return <Page {...links} item={item} openPage={(_page: string, next?: string) => (opened.push(next), setItem(next))} />;
  }
  const show = (options: { fetcher?: typeof fetch; links?: Record<string, unknown> } = {}) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={options.fetcher ?? app.fetcher}>
        <Opened {...options.links} />
      </FlowProvider>,
    );
  return { app, show, opened };
};
const roster = async (app: OpenedPlugin) => (await app.client().view(viewRef("workforce-roster", "roster"), {} as never)).value as { id: string; settings: { model?: string } }[];
const work = async (app: OpenedPlugin, worker: string) => {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  const { requestId } = await workforce.send(session.id, "Hi");
  await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
  const used = async () => ((await app.client().view(viewRef("workforce-roster", "workerUsage"), { days: 7 } as never)).value as { workers: { worker: string }[] }).workers;
  await vi.waitFor(async () => expect((await used()).some((one) => one.worker === worker)).toBe(true));
};
describe("budget-keeper screens", () => {
  it("opens on a labelled sample that goes from the headline to the switch, and stores none of it", async () => {
    const { app, show } = await open();
    show();
    await screen.findByText("Sample.");
    expect(screen.getByRole("heading", { name: "$10.60 this month" })).toBeTruthy();
    expect(screen.getByText("Writer costs 64% of your spend.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Compare Haiku 5.5 for Writer" }));
    fireEvent.click(screen.getByRole("button", { name: "Run comparison" }));
    const better = await screen.findByRole("button", { name: "A is better" }, later);
    // No name anywhere while it is blind.
    expect(screen.queryByText("Haiku 5.5")).toBeNull();
    expect(screen.queryByText("Opus 5.6")).toBeNull();
    fireEvent.click(better);
    expect(await screen.findByRole("heading", { name: "You preferred Haiku 5.5, which cost 98% less." })).toBeTruthy();
    expect(screen.getByRole("article", { name: "Answer A, by Haiku 5.5" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch Writer to Haiku 5.5" }));
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    expect(await screen.findByText("Writer now runs on Haiku 5.5.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch back Writer to Opus 5.6" }));
    await waitFor(() => expect(screen.queryByText(/now runs on/)).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Hide sample" }));
    expect(await screen.findByRole("heading", { name: "See what each teammate costs" })).toBeTruthy();
    expect((await app.client().view(viewRef(SLUG, "show"), {} as never)).value).toMatchObject({ version: 0, tries: [], switches: [] });
    expect((await roster(app)).find((one) => one.id === WRITER)!.settings.model).toBeUndefined();
  });

  it("shows real usage instead of the sample, and says why there is nothing cheaper to compare", async () => {
    const { app, show } = await open();
    await work(app, WRITER);
    show();
    expect(await screen.findByText("Writer is all of your spend.", {}, later)).toBeTruthy();
    expect(screen.queryByText("Sample.")).toBeNull();
    expect(screen.getByText(/has one model to run on/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See a sample" }));
    fireEvent.click(await screen.findByRole("button", { name: "Back to your team" }));
    expect(await screen.findByText("Writer is all of your spend.")).toBeTruthy();
  });

  it("doesn't say nobody has worked from an old answer when it is opened again", async () => {
    const { app } = await open();
    const Page = await loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx");
    let held: Promise<unknown> | undefined;
    const fetcher: typeof fetch = async (...asked) => {
      await held;
      return app.fetcher(...asked);
    };
    // One app around the page: what it read stays known while the page is closed.
    const at = (page: boolean) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        {page ? <Page openPage={() => undefined} /> : null}
      </FlowProvider>
    );
    const { rerender } = render(at(true));
    await screen.findByText("Sample.");
    rerender(at(false));
    await work(app, WRITER);
    let release = () => {};
    held = new Promise<void>((done) => (release = done));
    rerender(at(true));
    await screen.findByLabelText("Loading what your team costs");
    expect(screen.queryByText("Sample.")).toBeNull();
    release();
    await screen.findByRole("heading", { name: /this month$/ }, later);
    expect(screen.queryByText("Sample.")).toBeNull();
  });

  it("shows today and yesterday apart, says which hours those are, and what each provider and gateway took of the budget", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const { app, show } = await open();
    await work(app, WRITER);
    await (await app.client().flow(SLUG).send("edit", { edit: { do: "budget", usd: 1 } } as never, { sessionId: "budget" })).result();
    show();
    const providers = within(await screen.findByRole("region", { name: "By provider" }, later));
    expect(providers.getByText("under 1% of budget")).toBeTruthy();
    // The test's model names no account, as usage from before it was kept.
    const gateways = within(screen.getByRole("region", { name: "By gateway" }));
    expect(gateways.getByText("Not recorded")).toBeTruthy();
    expect(gateways.getByText(/Nothing is recorded through OpenRouter or Vercel AI Gateway in this period\. Not recorded is mostly work from before/)).toBeTruthy();
    expect(gateways.getByText("under 1% of budget")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/ today$/);
    expect(screen.getByText(/^Since \w+day (at )?[45]:00.PM, your time\. Workstation counts days in UTC\.$/)).toBeTruthy();
    expect(screen.queryByText(/of budget$/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Yesterday" }));
    expect(screen.getByRole("heading", { name: "Nothing yesterday" })).toBeTruthy();
    expect(screen.getByText(/^From \w+day .* to \w+day /)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "By provider" })).toBeNull();
    expect(screen.queryByRole("region", { name: "By gateway" })).toBeNull();
  });

  it("compares models for a real teammate blind, switches it, and switches it back", async () => {
    team.models = [CHEAP, DEAR];
    const { app, show } = await open();
    const setModel = async (model: string) => (await app.client().flow("workforce-roster").send("edit", { id: WRITER, settingsPatch: { model } } as never, { sessionId: `set-${model}` })).result();
    await setModel(DEAR);
    await work(app, WRITER);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Compare GPT 6 Luna for Writer" }, later));
    fireEvent.change(screen.getByLabelText("A job Writer really does"), { target: { value: "Write a note." } });
    fireEvent.click(screen.getByRole("button", { name: "Run comparison" }));
    fireEvent.click(await screen.findByRole("button", { name: "No difference" }, later));
    expect(await screen.findByRole("heading", { name: "You saw no difference, and GPT 6 Luna cost 95% less." }, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch Writer to GPT 6 Luna" }));
    expect(await screen.findByText("Writer runs on GPT 6 Luna now.", {}, later)).toBeTruthy();
    expect((await roster(app)).find((one) => one.id === WRITER)!.settings.model).toBe(CHEAP);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    // The two calls of the comparison are in the total, on a line of their own.
    expect(screen.getByText("Jobs you ran on two models")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Switch back Writer to GPT 6 Sol" }));
    await waitFor(async () => expect((await roster(app)).find((one) => one.id === WRITER)!.settings.model).toBe(DEAR), later);
  });

  it("offers the switch but no comparison for a model the server won't compare", async () => {
    const PRO = "openai/gpt-5.5-pro"; // Listed at $180 written, over what the server will run for a comparison.
    team.models = [CHEAP, DEAR, PRO];
    const { app, show } = await open();
    await (await app.client().flow("workforce-roster").send("edit", { id: WRITER, settingsPatch: { model: PRO } } as never, { sessionId: "set" })).result();
    await work(app, WRITER);
    show();
    expect(await screen.findByText(/GPT 5.5 Pro is over the price limit for a comparison/, {}, later)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Compare/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Switch Writer to GPT 6 Luna" }));
    await waitFor(async () => expect((await roster(app)).find((one) => one.id === WRITER)!.settings.model).toBe(CHEAP), later);
  });

  it("doesn't cut a job that is too long: it says so and runs nothing", async () => {
    team.models = [CHEAP, DEAR];
    const { app, show } = await open();
    await (await app.client().flow("workforce-roster").send("edit", { id: WRITER, settingsPatch: { model: DEAR } } as never, { sessionId: "set" })).result();
    await work(app, WRITER);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Compare GPT 6 Luna for Writer" }, later));
    const job = screen.getByLabelText("A job Writer really does") as HTMLTextAreaElement;
    fireEvent.change(job, { target: { value: "x".repeat(12_001) } });
    expect(screen.getByRole("alert").textContent).toContain("This job has 12,001 characters");
    expect(job.value).toHaveLength(12_001);
    expect((screen.getByRole("button", { name: "Run comparison" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(job, { target: { value: "x".repeat(12_000) } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows an answer's code, table and inner lists as they were written, and nothing it could run or load", async () => {
    const { app, show } = await open();
    await work(app, WRITER);
    answer = [
      "Run:", "```npm i left-pad```", "then **this**:", "```python", "def f(x):", "    if x:", "", "        return `x`", "```", "",
      "| Name | *Cost* |", "|---|:---:|", "| a\\|b | **2** |", "",
      "1. Renewals", "   - EMEA", "   - APAC", "", "2. Expansion", "", "   More on it.", "- Loose", "",
      ">".repeat(5_000) + " deep", "", "<img src=x onerror=alert(1)> [link](https://example.com) ![pic](https://example.com/a.png) 2 * 3 * 4", "", "```", "cut off",
    ].join("\n");
    await (await app.client().flow(SLUG).send("try", { id: "t1", worker: WRITER, name: "Writer", job: "Write a note.", from: DEAR, to: CHEAP, instructions: "" } as never, { sessionId: "try" })).result();
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Review answers" }, later));
    const container = screen.getByRole("article", { name: "Answer A" }).querySelector(".bk-words")!;
    expect(container.querySelector("p")!.innerHTML).toBe("Run:<br><code>npm i left-pad</code><br>then <strong>this</strong>:");
    expect(container.querySelector("pre")!.textContent).toBe("def f(x):\n    if x:\n\n        return `x`");
    expect([...container.querySelectorAll("th, td")].map((cell) => cell.innerHTML)).toEqual(["Name", "<em>Cost</em>", "a|b", "<strong>2</strong>"]);
    expect([...container.querySelectorAll("ol > li")].map((item) => item.querySelectorAll("ul > li").length)).toEqual([2, 0]);
    expect(container.querySelector("ol > li:last-child")!.textContent).toBe("ExpansionMore on it.");
    expect(container.querySelector("img, a, script")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)> [link](https://example.com)");
    expect(container.textContent).toContain("2 * 3 * 4");
    // Cut off inside a fence, and before that a quote made to nest without end.
    expect([...container.querySelectorAll("pre")].at(-1)!.textContent).toBe("cut off");
    expect(container.querySelectorAll("blockquote").length).toBeLessThan(10);
  });

  it("says why nothing is suggested after you preferred the dearer model", async () => {
    team.models = [CHEAP, DEAR];
    const { app, show } = await open();
    const send = async (flow: string, action: string, input: object) => (await app.client().flow(flow).send(action, input as never, { sessionId: `s-${action}-${JSON.stringify(input).length}` })).result();
    await send("workforce-roster", "edit", { id: WRITER, settingsPatch: { model: DEAR } });
    await work(app, WRITER);
    await send(SLUG, "try", { id: "t1", worker: WRITER, name: "Writer", job: "Write a note.", from: DEAR, to: CHEAP, instructions: "" });
    const [ready] = ((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as { tries: { answers: string[] }[] }).tries;
    await send(SLUG, "edit", { edit: { do: "pick", id: "t1", pick: ready!.answers[0] === "Words from one" ? "first" : "second" } });
    show();
    expect(await screen.findByText(/in your comparisons you preferred the ones your team runs on/, {}, later)).toBeTruthy();
    expect(screen.queryByText(/None of your team's other models/)).toBeNull();
    // Deleting that comparison takes the verdict back.
    fireEvent.click(screen.getByRole("button", { name: "Write a note." }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete comparison" }));
    expect(await screen.findByRole("button", { name: "Compare GPT 6 Luna for Writer" }, later)).toBeTruthy();
  });

  it("keeps a budget, a typed price, and shows both in another window", async () => {
    const { app, show } = await open();
    await work(app, WRITER);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Set a monthly budget" }, later));
    fireEvent.change(screen.getByLabelText(/Monthly budget/), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/left of your \$20 budget/)).toBeTruthy();
    // Another window makes Luna dear enough to go over.
    const price = await app.client().flow(SLUG).send("edit", { edit: { do: "price", model: CHEAP, price: [10_000, 10_000] } } as never, { sessionId: "elsewhere" });
    await price.result();
    expect(await screen.findByText(/over your \$20 budget this month/, {}, later)).toBeTruthy();
    // It stays in sight whichever period is shown, and having been seen it no longer counts on the tab.
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    expect(screen.getByText(/over your \$20 budget this month/)).toBeTruthy();
    await vi.waitFor(async () => expect((await app.client().view(viewRef(SLUG, "waiting"), {} as never)).value).toBe(0), later);
  });

  it("opens each teammate's models by keyboard and says what each cost", async () => {
    const { show } = await open();
    show();
    const entry = await screen.findByRole("button", { name: /^Writer/ });
    expect(entry.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(entry);
    expect(within(screen.getByRole("list", { name: "Cheaper models for Writer" })).getAllByRole("listitem")).toHaveLength(3);
  });

  it("says so when the numbers don't load, and tries again", async () => {
    const { app, show } = await open();
    let down = true;
    show({ fetcher: (input, init) => (down ? Promise.reject(new Error("offline")) : app.fetcher(input, init)) });
    await screen.findByText("The numbers didn't load.", {}, later);
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Sample.", {}, later)).toBeTruthy();
  });

  it("keeps the way back when the answer to a switch is lost", { timeout: 20_000 }, async () => {
    team.models = [CHEAP, DEAR];
    const { app, show } = await open();
    await (await app.client().flow("workforce-roster").send("edit", { id: WRITER, settingsPatch: { model: DEAR } } as never, { sessionId: "set" })).result();
    await work(app, WRITER);
    let lose = false;
    show({
      fetcher: async (input, init) => {
        const answer = await app.fetcher(input, init);
        // The server made the change; the page never hears.
        if (lose && String(init?.body ?? "").includes("settingsPatch")) throw new Error("offline");
        return answer;
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Compare GPT 6 Luna for Writer" }, later));
    fireEvent.change(screen.getByLabelText("A job Writer really does"), { target: { value: "Write a note." } });
    fireEvent.click(screen.getByRole("button", { name: "Run comparison" }));
    fireEvent.click(await screen.findByRole("button", { name: "No difference" }, later));
    lose = true;
    fireEvent.click(await screen.findByRole("button", { name: "Switch Writer to GPT 6 Luna" }, later));
    await waitFor(async () => expect((await roster(app)).find((one) => one.id === WRITER)!.settings.model).toBe(CHEAP), later);
    fireEvent.click(await screen.findByRole("button", { name: "Done" }, later));
    expect(await screen.findByRole("button", { name: "Switch back Writer to GPT 6 Sol" }, later)).toBeTruthy();
  });

  it("keeps the open comparison in the address, so a link opens it and an unknown one shows the costs", async () => {
    team.models = [CHEAP, DEAR];
    const { app, show, opened } = await open();
    await (await app.client().flow("workforce-roster").send("edit", { id: WRITER, settingsPatch: { model: DEAR } } as never, { sessionId: "set" })).result();
    await work(app, WRITER);
    const visit = (item?: string) => show({ links: { item } });
    visit();
    fireEvent.click(await screen.findByRole("button", { name: "Compare GPT 6 Luna for Writer" }, later));
    expect(opened).toEqual([WRITER]);
    fireEvent.change(screen.getByLabelText("A job Writer really does"), { target: { value: "Write a note." } });
    fireEvent.click(screen.getByRole("button", { name: "Run comparison" }));
    await screen.findByRole("button", { name: "A is better" }, later);
    const id = opened.at(-1)!;
    expect(id).toMatch(/^try-/);
    expect((await app.client().view(viewRef(SLUG, "waiting"), {} as never)).value).toBe(1);
    cleanup();

    visit(id);
    fireEvent.click(await screen.findByRole("button", { name: "No difference" }, later));
    await screen.findByRole("heading", { name: /^You saw no difference/ }, later);
    expect((await app.client().view(viewRef(SLUG, "waiting"), {} as never)).value).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /All costs/ }));
    expect(opened.at(-1)).toBeUndefined();
    // It stays in the list, and opens again from there.
    fireEvent.click(await screen.findByRole("button", { name: "Write a note." }));
    expect(opened.at(-1)).toBe(id);
    cleanup();

    visit("try-gone");
    expect(await screen.findByRole("heading", { name: /this month$/ }, later)).toBeTruthy();
  });

  it("doesn't wait for a comparison that another window deleted", async () => {
    team.models = [CHEAP, DEAR];
    const { app, show } = await open();
    const send = async (flow: string, action: string, input: object) => (await app.client().flow(flow).send(action, input as never, { sessionId: `s-${flow}-${action}` })).result();
    await send("workforce-roster", "edit", { id: WRITER, settingsPatch: { model: DEAR } });
    await work(app, WRITER);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Compare GPT 6 Luna for Writer" }, later));
    fireEvent.change(screen.getByLabelText("A job Writer really does"), { target: { value: "Write a note." } });
    fireEvent.click(screen.getByRole("button", { name: "Run comparison" }));
    await screen.findByRole("button", { name: "A is better" }, later);
    const { tries } = (await app.client().view(viewRef(SLUG, "show"), {} as never)).value as { tries: { id: string }[] };
    await send(SLUG, "edit", { edit: { do: "drop", id: tries[0]!.id } });
    expect(await screen.findByText(/^That comparison was stopped or deleted/, {}, later)).toBeTruthy();
    expect(screen.queryByText("Both models are writing")).toBeNull();
    expect(screen.getByRole("button", { name: "Run comparison" })).toBeTruthy();
  });

  it("leaves the budget warning on the tab while nobody is in the window", async () => {
    const { app, show } = await open();
    await work(app, WRITER);
    const edit = async (one: object) => (await app.client().flow(SLUG).send("edit", { edit: one } as never, { sessionId: "e" })).result();
    await edit({ do: "price", model: CHEAP, price: [10_000, 10_000] });
    await edit({ do: "budget", usd: 1 });
    const waiting = async () => (await app.client().view(viewRef(SLUG, "waiting"), {} as never)).value;
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      show();
      await screen.findByText(/over your \$1 budget this month/, {}, later);
      await new Promise((done) => setTimeout(done, 500));
      expect(await waiting()).toBe(1);
      focus.mockReturnValue(true);
      fireEvent.focus(window);
      await vi.waitFor(async () => expect(await waiting()).toBe(0), later);
    } finally {
      focus.mockRestore();
    }
  });

  it("shows a comparison that didn't work until it is dismissed", async () => {
    const { app, show } = await open();
    await work(app, WRITER);
    const send = async (action: string, input: object) => (await app.client().flow(SLUG).send(action, input as never, { sessionId: `s-${action}` })).result();
    silent.add(DEAR);
    try {
      await send("try", { id: "t1", worker: WRITER, name: "Writer", job: "Write a note.", from: DEAR, to: CHEAP, instructions: "" });
    } finally {
      silent.delete(DEAR);
    }
    show();
    expect(await screen.findByText("The comparison for Writer didn't work.", {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByText(/didn't work/)).toBeNull(), later);
  });

  it("lists every teammate it switched, and puts them all back in one press before it is removed", async () => {
    team.models = [CHEAP, DEAR];
    const { app, show } = await open();
    const RESEARCHER = "teammates.researcher";
    const send = async (flow: string, action: string, input: object) => (await app.client().flow(flow).send(action, input as never, { sessionId: `s-${JSON.stringify(input).length}-${action}` })).result();
    for (const worker of [WRITER, RESEARCHER]) {
      await send(SLUG, "edit", { edit: { do: "switched", change: { worker, from: DEAR, to: CHEAP } } });
      await send("workforce-roster", "edit", { id: worker, settingsPatch: { model: CHEAP } });
    }
    await work(app, WRITER);
    show();
    const list = await screen.findByRole("region", { name: "Teammates you switched" }, later);
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText(/Removing Budget Keeper doesn't undo these/)).toBeTruthy();
    fireEvent.click(within(list).getByRole("button", { name: "Switch all back" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Teammates you switched" })).toBeNull(), later);
    const models = (await roster(app)).filter((one) => [WRITER, RESEARCHER].includes(one.id)).map((one) => one.settings.model);
    expect(models).toEqual([DEAR, DEAR]);
  });
});

/** Workstation's server asks OpenRouter for the scores: this answers instead, and says how often it was asked and with what. */
const scoresAnswer = (coding: Record<string, number>) => {
  const asked: { url: string; init?: RequestInit }[] = [];
  let down = false;
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://openrouter.ai/")) return real(input, init);
    asked.push({ url, init });
    if (down) return new Response("", { status: 503 });
    const entry = ([id, score]: [string, number]) => ({ id, description: `About ${id}.`, context_length: 1_000_000, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, supported_parameters: ["tools"], benchmarks: { artificial_analysis: { coding_agent_index: score } } });
    return Response.json({ data: Object.entries(coding).map(entry) });
  });
  return { asked, fail: (on: boolean) => (down = on) };
};
const codingWork = () => localStorage.setItem("budget-keeper.work", "coding");

describe("budget-keeper models", () => {
  it("lists every model with its use, score and price before anyone has worked, and asks for scores with nothing about the user", async () => {
    codingWork();
    team.models = [CHEAP, DEAR];
    const { asked } = scoresAnswer({ [CHEAP]: 26, [DEAR]: 48 });
    const { show, opened } = await open();
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Models" }, later));
    expect(opened).toEqual(["models"]);
    expect(screen.queryByText("Sample.")).toBeNull();
    expect(await screen.findByText("GPT 6 Sol scores highest at coding.", {}, later)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "2 models are set up" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^GPT 6/ }).map((one) => one.textContent)).toEqual([expect.stringMatching(/^GPT 6 Sol.*48/), expect.stringMatching(/^GPT 6 Luna.*26/)]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toBe("https://openrouter.ai/api/v1/models");
    expect(asked[0]!.init?.headers).toBeUndefined();
    expect(asked[0]!.init?.body).toBeUndefined();
    // Whose scores, and from when.
    expect(screen.getByRole("link", { name: "Artificial Analysis" })).toBeTruthy();
    expect(screen.getByText(/through .*read|^Scores by/).textContent).toContain(String(new Date().getFullYear()));
    // Read today, so opening it again asks nobody.
    cleanup();
    show({ links: { item: "models" } });
    await screen.findByText("GPT 6 Sol scores highest at coding.", {}, later);
    expect(asked).toHaveLength(1);
  });

  it("offers the better fit for a teammate, compares it and comes back to the models", async () => {
    codingWork();
    team.models = [CHEAP, DEAR];
    scoresAnswer({ [CHEAP]: 50, [DEAR]: 48 });
    const { app, show, opened } = await open();
    await (await app.client().flow("workforce-roster").send("edit", { id: WRITER, settingsPatch: { model: DEAR } } as never, { sessionId: "set" })).result();
    show({ links: { item: "models" } });
    expect(await screen.findByText(/^Scores about the same \(2 points higher\) and costs 95% less\.$/, {}, later)).toBeTruthy();
    // Nobody has worked, and a comparison still runs for real.
    fireEvent.click(screen.getByRole("button", { name: "Compare GPT 6 Luna for Writer" }));
    fireEvent.change(await screen.findByLabelText("A job Writer really does"), { target: { value: "Write a note." } });
    fireEvent.click(screen.getByRole("button", { name: "Run comparison" }));
    fireEvent.click(await screen.findByRole("button", { name: "No difference" }, later));
    await screen.findByRole("heading", { name: /^You saw no difference/ }, later);
    fireEvent.click(screen.getByRole("button", { name: "← Models" }));
    expect(opened.at(-1)).toBe("models");
    expect(await screen.findByText(/As good or better in 1 of 1 blind comparison/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch Writer to GPT 6 Luna" }));
    await waitFor(async () => expect((await roster(app)).find((one) => one.id === WRITER)!.settings.model).toBe(CHEAP), later);
    expect(await screen.findByRole("button", { name: "Switch back Writer to GPT 6 Sol" }, later)).toBeTruthy();
  });

  it("lets a dearer model be tried from its own row, where it is never called a better fit", async () => {
    codingWork();
    team.models = [CHEAP, DEAR];
    scoresAnswer({ [CHEAP]: 26, [DEAR]: 48 });
    const { show } = await open();
    show({ links: { item: "models" } });
    expect(await screen.findByText(/^Nobody would plainly gain from a swap at coding/, {}, later)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^GPT 6 Sol/ }));
    expect(screen.getByText(/^About openai\/gpt-6-sol\./).textContent).toContain("OpenRouter's description.");
    // Budget Keeper's own teammate runs on no model, so it is offered none.
    expect(screen.getByRole("option", { name: "Writer" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Budget Keeper" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Compare GPT 6 Sol for/ }));
    expect(((await screen.findByLabelText("Instead")) as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("GPT 6 Sol");
  });

  it("shows prices when the scores can't be had, says so once, and tries again by hand", async () => {
    codingWork();
    const answering = scoresAnswer({ [CHEAP]: 26 });
    answering.fail(true);
    const { show } = await open();
    show({ links: { item: "models" } });
    expect((await screen.findByRole("alert", {}, later)).textContent).toMatch(/only prices are shown.*503/);
    expect(screen.getByRole("button", { name: /^GPT 6 Luna.*\$0\.10 \/ \$0\.50/ })).toBeTruthy();
    expect(screen.queryByText("no score")).toBeNull();
    expect(answering.asked).toHaveLength(1);
    answering.fail(false);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull(), later);
    expect(await screen.findByRole("button", { name: /^GPT 6 Luna.*26/ }, later)).toBeTruthy();
  });
});
