/** The `security-review` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import type { GeneratorModel, GeneratorModelResult } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";

// The shared host leaves the data folder to the process's own. Here it is the project's, as in the app.
vi.mock("../host.mts", async (original) => {
  const host = await original<typeof import("../host.mts")>();
  return { ...host, openWorkstation: (options: Parameters<typeof host.openWorkstation>[0]) => host.openWorkstation({ ...options, dataRoot: join(options.workdir!, ".flow-state/data/workstation") }) };
});

const SLUG = "security-review";
const key = process.env.OPENAI_API_KEY;
beforeAll(() => provideHostLibraries({}));
beforeEach(() => void (process.env.OPENAI_API_KEY = "test"));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  key === undefined ? delete process.env.OPENAI_API_KEY : (process.env.OPENAI_API_KEY = key);
  await closePlugins();
});
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

type PageProps = { item?: string; openPage: (key: string, item?: string) => void };
type ListProps = { page?: { key: string; item?: string }; openPage: PageProps["openPage"] };
/** The page and the list beside it as Workstation draws them, with what is open held outside it. `opened` is each address it asked for. */
async function draw(model?: GeneratorModel, through: (fetcher: typeof fetch) => typeof fetch = (fetcher) => fetcher) {
  const resolver = Object.assign(() => model!, { resolveId: () => "openai/gpt-6-sol" });
  const [app, Page, List] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<PageProps>(SLUG, "main-page.tsx"), loadScreen<ListProps>(SLUG, "main-list.tsx")]);
  const file = join(dirname(process.env.HOME!), "repo/src/go.ts");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'app.get("/go", (req, res) => res.redirect(req.query.to));\n');
  const opened: (string | undefined)[] = [];
  function Address() {
    const [item, setItem] = useState<string>();
    const openPage: PageProps["openPage"] = (key, next) => (expect(key).toBe(SLUG), opened.push(next), setItem(next));
    return (
      <>
        <List page={{ key: SLUG, item }} openPage={openPage} />
        <main>
          <Page item={item} openPage={openPage} />
        </main>
      </>
    );
  }
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={through(app.fetcher)}>
      <Address />
    </FlowProvider>,
  );
  return { app, opened };
}

describe("security-review screens", () => {
  it("shows a labelled sample that sends nothing, and removes it in one press", async () => {
    await draw();
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }));
    expect(screen.getByText("Sample.")).toBeTruthy();
    press(/Sign-in sends people to any address/);
    expect(screen.getByText(/The file changed since the last look/)).toBeTruthy();
    // The answer is played: the sample has no server behind it. It keeps to the rules all the same.
    const path = screen.getByLabelText("Path");
    fireEvent.change(path, { target: { value: "/pricing" } });
    press("Send request");
    expect((await within(screen.getByRole("article")).findAllByText(/an address you chose, localhost:3000\/pricing/)).length).toBeGreaterThan(0);
    expect(within(screen.getByRole("article")).getByText("Unconfirmed")).toBeTruthy();
    fireEvent.change(path, { target: { value: "/login/done" } });
    press("Send request again");
    expect(await within(screen.getByRole("article")).findByText("Confirmed")).toBeTruthy();
    press("All findings");
    fireEvent.click(screen.getByRole("tab", { name: "Report" }));
    expect(screen.getByText("Security review of lantern-invoices")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Coverage" }));
    expect(screen.getByText("Never covered")).toBeTruthy();
    press("Remove sample");
    expect(await screen.findByRole("button", { name: "Review repo" })).toBeTruthy();
  });

  it("keeps what is open in the page's address", async () => {
    const { opened } = await draw();
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }));
    press(/Sign-in sends people to any address/);
    expect(screen.getByRole("article")).toBeTruthy();
    press("All findings");
    fireEvent.click(screen.getByRole("tab", { name: "Report" }));
    expect(screen.getByText("Security review of lantern-invoices")).toBeTruthy();
    press("Remove sample");
    expect(opened).toEqual([expect.stringMatching(/^sr-/), undefined, "report", undefined]);
  });

  it("reviews the project, asks for the app before a request, and keeps a decision", async () => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      const finding = JSON.stringify(options.messages).includes("You review a project's own source");
      const answer = finding
        ? { findings: [{ check: "redirect", severity: "medium", title: "Links can send people anywhere", path: "src/go.ts", quote: "res.redirect(req.query.to)", line: 1, why: "It isn't checked.", steps: [], fix: "Check it.", route: "/go", param: "to" }] }
        : { says: "holds", why: "Nothing checks it.", path: "", quote: "" };
      return { text: JSON.stringify(answer), finishReason: "stop" } as GeneratorModelResult;
    };
    await draw({ modelId: "scripted/readers", generate: step, generateStep: step });
    await screen.findByRole("button", { name: "Show me a sample" });
    // Where the code goes is on screen before the press.
    expect(screen.getByText(/Your code is sent to GPT-6 Sol/)).toBeTruthy();
    // The files were written after the first read of the folder.
    fireEvent.click(await screen.findByRole("button", { name: "Review repo" }, { timeout: 9_000 }));
    fireEvent.click(await screen.findByRole("button", { name: /Links can send people anywhere/ }, { timeout: 9_000 }));
    // The address comes first, and only for an app that is the user's own.
    fireEvent.change(screen.getByLabelText(/Where does your app answer/), { target: { value: "example.com" } });
    expect((screen.getByRole("button", { name: "Use this address" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/This is my own app/));
    press("Use this address");
    expect((await screen.findByRole("alert")).textContent).toContain("Only an app on this computer");
    fireEvent.change(screen.getByLabelText(/Where does your app answer/), { target: { value: "localhost:1" } });
    press("Use this address");
    // The exact request is on screen before it can be sent.
    expect((await screen.findByText(/GET http:\/\/localhost:1\/go\?to=/)).textContent).toContain("security-review.invalid");
    fireEvent.click(await screen.findByRole("button", { name: "Send request" }));
    expect((await screen.findAllByText(/Nothing answers at http:\/\/localhost:1/, {}, { timeout: 9_000 })).length).toBeGreaterThan(0);

    press("Accept the risk");
    const form = screen.getByLabelText(/Why is the risk acceptable/);
    expect((screen.getByRole("button", { name: "Accept the risk" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(form, { target: { value: "Internal tool" } });
    press("Accept the risk");
    await waitFor(() => expect(within(screen.getByRole("article")).getByText("Risk accepted")).toBeTruthy());
    press("All findings");
    await waitFor(() => expect(screen.getByText("Nothing open")).toBeTruthy(), { timeout: 12_000 });
  }, 40_000);

  it("lists each review, and opens one on only what it found", async () => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      const text = JSON.stringify(options.messages);
      const own = text.split("Reference files.")[0]!;
      const hole = (path: string, title: string) => (own.includes(`FILE ${path}`) ? [{ check: "redirect", severity: "medium", title, path, quote: "res.redirect(req.query.to)", line: 1, why: "It isn't checked.", steps: [], fix: "Check it.", route: "", param: "" }] : []);
      const answer = text.includes("You review a project's own source") ? { findings: [...hole("src/go.ts", "The first hole"), ...hole("src/two.ts", "The second hole")] } : { says: "holds", why: "Nothing checks it.", path: "", quote: "" };
      return { text: JSON.stringify(answer), finishReason: "stop" } as GeneratorModelResult;
    };
    const { opened } = await draw({ modelId: "scripted/readers", generate: step, generateStep: step });
    const list = within(await screen.findByRole("navigation", { name: "Security Review" }));
    expect(list.getByText("Nothing reviewed yet")).toBeTruthy();
    const page = within(screen.getByRole("main"));
    fireEvent.click(await page.findByRole("button", { name: "Review repo" }, { timeout: 9_000 }));
    const first = await list.findByRole("button", { name: /1 file, 1 new, 1 open/ }, { timeout: 9_000 });
    writeFileSync(join(dirname(process.env.HOME!), "repo/src/two.ts"), 'app.get("/two", (req, res) => res.redirect(req.query.to));\n');
    fireEvent.click(await page.findByRole("button", { name: "New review" }, { timeout: 9_000 }));
    expect(await page.findByText(/^1 file: changed/, {}, { timeout: 15_000 })).toBeTruthy();
    // What is due is read unless the user asks for all.
    expect((page.getByLabelText(/^1 file: changed/) as HTMLInputElement).checked).toBe(true);
    press("Start review");
    expect(await list.findByRole("button", { name: /All findings.*2 open/ }, { timeout: 9_000 })).toBeTruthy();

    fireEvent.click(first);
    expect(first.getAttribute("aria-current")).toBe("page");
    expect(page.getByText(/Review of .*: 1 new finding/)).toBeTruthy();
    expect(page.queryByRole("button", { name: /The second hole/ })).toBeNull();
    // A finding opened there stays in that review, and another one like it opens among all of them.
    fireEvent.click(page.getByRole("button", { name: /The first hole/ }));
    expect(opened.at(-1)).toMatch(/^review-\w+\.sr-1$/);
    expect(first.getAttribute("aria-current")).toBe("page");
    fireEvent.click(within(page.getByRole("article")).getByRole("button", { name: /The second hole/ }));
    expect(opened.at(-1)).toBe("sr-2");
    expect(list.getByRole("button", { name: /All findings/ }).getAttribute("aria-current")).toBe("page");
  }, 60_000);

  it("lists the areas before a review, with what is unticked and why, and takes instructions for it", async () => {
    const told: string[] = [];
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => (told.push(JSON.stringify(options.messages)), { text: JSON.stringify({ findings: [] }), finishReason: "stop" } as GeneratorModelResult);
    const repo = () => join(dirname(process.env.HOME!), "repo");
    await draw({ modelId: "scripted/readers", generate: step, generateStep: step });
    mkdirSync(join(repo(), "examples"), { recursive: true });
    writeFileSync(join(repo(), "examples/one.ts"), "export const one = 1;\n");
    const examples = (await screen.findByLabelText("examples", {}, { timeout: 15_000 })) as HTMLInputElement;
    expect(examples.checked).toBe(false);
    expect(screen.getByText("By its name, an example or a demo")).toBeTruthy();
    expect((screen.getByLabelText("src") as HTMLInputElement).checked).toBe(true);
    // Nothing ticked, nothing to start.
    fireEvent.click(screen.getByLabelText("src"));
    expect(await screen.findByText(/Every area is left out/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Review repo" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByLabelText("src"));
    expect(await screen.findByText(/1 file in 1 request/, {}, { timeout: 9_000 })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Special instructions/), { target: { value: "Look hardest at redirects." } });
    press("Review repo");
    const list = within(screen.getByRole("navigation", { name: "Security Review" }));
    fireEvent.click(await list.findByRole("button", { name: /1 file, nothing new/ }, { timeout: 9_000 }));
    expect(screen.getByText("Left out: examples.")).toBeTruthy();
    expect(screen.getByText(/Your instructions: “Look hardest at redirects.”/)).toBeTruthy();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("Look hardest at redirects.");
    expect(told[0]).not.toContain("FILE examples/one.ts");
    // For that review only, and at hand for the next one.
    press("All findings");
    fireEvent.click(await screen.findByRole("button", { name: "New review" }));
    expect((screen.getByLabelText(/Special instructions/) as HTMLTextAreaElement).value).toBe("");
    press("Use the last ones");
    expect((screen.getByLabelText(/Special instructions/) as HTMLTextAreaElement).value).toBe("Look hardest at redirects.");
  }, 60_000);

  // The list of tasks it had before can lack the one that a coder is at work on.
  it("offers a coder for a hole that was handed over only once the tasks are read anew", async () => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) =>
      ({ text: JSON.stringify(JSON.stringify(options.messages).includes("You review a project's own source") ? { findings: [{ check: "redirect", severity: "medium", title: "The hole", path: "src/go.ts", quote: "res.redirect(req.query.to)", line: 1, why: "It isn't checked.", steps: [], fix: "Check it.", route: "", param: "" }] } : { says: "holds", why: "Nothing checks it.", path: "", quote: "" }), finishReason: "stop" }) as GeneratorModelResult;
    const taskOf = (id: string, status: string) => ({ id, status, ownerSessionId: "s1" });
    const inbox = { tasks: [taskOf("another", "done")], items: [] };
    let held: Promise<void> | undefined;
    let asked = 0;
    const views: [RegExp, () => unknown][] = [
      [/lab-context\/views\/context/, () => ({ coding: { on: true }, models: [] })],
      [/harnesses\/views\/readiness/, () => [{ harness: "cursor", ready: true }]],
      [/workforce-roster\/views\/roster/, () => [{ id: "teammates.chief-of-staff", flow: "lead", settings: { delegates: "all" } }, { id: "teammates.cody", name: "Cody", flow: "coder", settings: { harness: "cursor" } }]],
      [/workforce-roster\/views\/inbox/, () => inbox],
    ];
    const { app } = await draw({ modelId: "scripted/readers", generate: step, generateStep: step }, (fetcher) => async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      const view = views.find(([at]) => at.test(url));
      if (view === undefined) return fetcher(input, init);
      if (url.includes("inbox")) asked++, await held;
      return Response.json({ output: view[1](), topics: [] });
    });
    fireEvent.click(await screen.findByRole("button", { name: "Review repo" }, { timeout: 9_000 }));
    const hole = await screen.findByRole("button", { name: /The hole/ }, { timeout: 9_000 });
    const client = app.client();
    const { register } = (await client.view(viewRef(SLUG, "show"), {} as never)).value as { register: { findings: { id: string }[] } };
    await (await client.flow(SLUG).send("edit", { do: "handed", id: register.findings[0]!.id, task: "mine" } as never, { sessionId: oneOffSessionId() })).result();
    fireEvent.click(hole);
    const give = () => screen.getByRole<HTMLButtonElement>("button", { name: "Give it to Cody" });
    // The page knows that it was handed over once it reads the tasks.
    await waitFor(() => expect(asked).toBeGreaterThan(0), { timeout: 9_000 });
    await waitFor(() => expect(give().disabled).toBe(false));
    press("All findings");
    let go = () => {};
    held = new Promise((done) => (go = done));
    inbox.tasks.push(taskOf("mine", "running"));
    press(/The hole/);
    expect(give().disabled).toBe(true);
    go();
    expect(await screen.findByText(/A coder has this\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Give it to Cody" })).toBeNull();
  }, 40_000);

  it("offers the models enabled in Settings, and compares two of them", async () => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) =>
      ({ text: JSON.stringify(JSON.stringify(options.messages).includes("You review a project's own source") ? { findings: [{ check: "redirect", severity: "medium", title: "The hole", path: "src/go.ts", quote: "res.redirect(req.query.to)", line: 1, why: "It isn't checked.", steps: [], fix: "Check it.", route: "", param: "" }] } : { says: "holds", why: "Nothing checks it.", path: "", quote: "" }), finishReason: "stop" }) as GeneratorModelResult;
    await draw({ modelId: "scripted/readers", generate: step, generateStep: step });
    const reader = (await screen.findByLabelText("Model")) as HTMLSelectElement;
    const compare = screen.getByLabelText("Compare with") as HTMLSelectElement;
    const names = (select: HTMLSelectElement) => [...select.options].filter((option) => !option.disabled).map((option) => option.value);
    // This host's list is one model. A model isn't compared with itself.
    expect(names(reader)).toEqual(["", "openai/gpt-6-luna"]);
    fireEvent.change(reader, { target: { value: "openai/gpt-6-luna" } });
    expect(names(compare)).toEqual([""]);
    fireEvent.change(reader, { target: { value: "" } });
    fireEvent.change(compare, { target: { value: "openai/gpt-6-luna" } });
    expect(screen.getByText(/Your code is sent to GPT-6 Sol and to GPT-6 Luna/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Review repo" }, { timeout: 9_000 }));
    fireEvent.click(await screen.findByRole("button", { name: "Compare the two models" }, { timeout: 9_000 }));
    expect(screen.getByText("Both found")).toBeTruthy();
    expect(within(screen.getByRole("row", { name: /^Found / })).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["1", "1"]);
    expect(await within(screen.getByRole("navigation")).findByText("GPT-6 Sol and GPT-6 Luna", {}, { timeout: 9_000 })).toBeTruthy();
  }, 40_000);
});
