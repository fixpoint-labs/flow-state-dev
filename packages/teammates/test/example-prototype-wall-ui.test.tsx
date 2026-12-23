/** The Prototype Wall plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { FlowProvider } from "@flow-state-dev/react";
import { callTool, closePlugins, loadScreen, openPlugin, say } from "./example-plugin-host";

const SLUG = "prototype-wall";
const SLOW = { timeout: 8_000 };

beforeAll(() => {
  provideHostLibraries({});
  // Nothing has a size here, so everything counts as on screen.
  globalThis.IntersectionObserver = class {
    constructor(private readonly seen: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() {
      this.seen([{ isIntersecting: true }]);
    }
    disconnect() {}
  } as never;
});
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});

/** Builders that read, then pin. `fails` names one that gives up. */
function builders(fails?: string): ModelResolver {
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    if ((options.tools ?? []).length === 0) return say('{"items":[]}');
    const messages = options.messages as { role: string; content?: unknown }[];
    const all = messages.map((one) => JSON.stringify(one.content)).join();
    const who = /You are (\w+)/.exec(all)![1]!;
    const from = messages.map((one) => one.role).lastIndexOf("user");
    const version = /Build version (v-\w+)/.exec(JSON.stringify(messages[from]!.content))![1]!;
    const steps = messages.slice(from).filter((one) => one.role === "tool").length;
    if (who === fails || steps > 1) return say("That's all.");
    return steps === 0 ? callTool("readPrototype", { version }) : callTool("pinPrototype", { version, title: `By ${who}`, note: "One difference.", html: `<p>${who}</p>` });
  };
  const model: GeneratorModel = { modelId: "scripted/builders", generate: step, generateStep: step };
  return Object.assign(() => model, { resolveId: (id: string) => id });
}

type Fetch = typeof fetch;
const wall = async (app: Awaited<ReturnType<typeof openPlugin>>) => (await app.client().view(viewRef(SLUG, "show"), {} as never)).value;
async function openWall(model?: ModelResolver, through: (fetcher: Fetch) => Fetch = (fetcher) => fetcher) {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, model ? { model } : {}), loadScreen(SLUG, "wall-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const page = (
    <FlowProvider userId="alice" baseUrl="" fetcher={through(app.fetcher)}>
      <Launch />
      <Sheet />
    </FlowProvider>
  );
  render(page);
  return { app, page };
}
const start = async (idea = "a tip splitter") => {
  fireEvent.change(await screen.findByLabelText("What do you want to see?"), { target: { value: idea } });
  fireEvent.click(screen.getByRole("button", { name: "Show me three versions" }));
};
const card = (name: RegExp) => screen.findByRole("article", { name }, SLOW);

describe("prototype-wall screens", () => {
  it("opens on a working, labelled sample that one press removes", async () => {
    await openWall();
    expect(await screen.findByText(/^Sample:/)).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(4);
    expect((await screen.findByTitle("1, One tap, by Purist")).getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(screen.getByText("From 2 and 3:")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove sample" }));
    expect(screen.queryAllByRole("article")).toHaveLength(0);
  });

  it("turns one idea into three working prototypes, then grows one and mixes two", async () => {
    await openWall(builders());
    await start();
    // The three frames are there at once, each with its builder's name.
    for (const name of ["Purist", "Showoff", "Tinkerer"]) expect(screen.getByText(new RegExp(`${name} is building`))).toBeTruthy();
    for (const name of [/1, By Purist/, /2, By Showoff/, /3, By Tinkerer/]) expect((await within(await card(name)).findByTitle(name)).tagName).toBe("IFRAME");
    await waitFor(() => expect(screen.getByText("3 versions")).toBeTruthy(), SLOW);

    fireEvent.click(screen.getByRole("button", { name: "Open 2, By Showoff" }));
    const large = await screen.findByRole("dialog", { name: "A tip splitter" });
    fireEvent.change(within(large).getByLabelText("What should change?"), { target: { value: "Make it louder" } });
    fireEvent.click(within(large).getByLabelText(/Purist/));
    fireEvent.click(within(large).getByRole("button", { name: "Make a new version" }));
    // Back on the wall, where the new version hangs with what was asked.
    expect(screen.queryByRole("dialog")).toBeNull();
    await card(/4, By Purist/);
    expect(screen.getByText("Make it louder").closest("p")!.textContent).toBe("From 2: Make it louder");

    fireEvent.click(screen.getByLabelText("Compare 1, By Purist"));
    fireEvent.click(screen.getByLabelText("Compare 3, By Tinkerer"));
    fireEvent.click(screen.getByRole("button", { name: "Compare or mix 2" }));
    const both = await screen.findByRole("dialog");
    fireEvent.change(within(both).getByLabelText("What should the mix take from each?"), { target: { value: "Calm and full" } });
    fireEvent.click(within(both).getByRole("button", { name: "Mix them" }));
    await card(/5, By Purist/);
    expect(screen.getByText("From 1 and 3:")).toBeTruthy();
  }, 20_000);

  it("picks one, says so in the sidebar, and brings back what was taken down", async () => {
    const { app, page } = await openWall(builders());
    await start();
    await card(/1, By Purist/);
    await card(/2, By Showoff/);
    fireEvent.click(screen.getByRole("button", { name: "Open 1, By Purist" }));
    fireEvent.click(await screen.findByRole("button", { name: "Pick this one" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.getByText("Picked: By Purist")).toBeTruthy(), SLOW);
    fireEvent.click(screen.getByRole("button", { name: "Open 2, By Showoff" }));
    fireEvent.click(await screen.findByRole("button", { name: "Take down" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: /By Showoff/ })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await card(/2, By Showoff/)).toBeTruthy();
    // Down for good, it can still be put back once the page has forgotten.
    fireEvent.click(screen.getByRole("button", { name: "Open 1, By Purist" }));
    fireEvent.click(await screen.findByRole("button", { name: "Take down" }));
    await waitFor(() => expect(screen.getByText("Took down 1, By Purist.", { selector: ".pw-note span" })).toBeTruthy());
    await waitFor(async () => expect(JSON.stringify(await wall(app))).toContain('"down":true'), SLOW);
    cleanup();
    render(page);
    expect(await screen.findByText("Taken down (1)", {}, SLOW)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    fireEvent.click(screen.getByText("Put it back"));
    expect(await card(/1, By Purist/)).toBeTruthy();
  }, 20_000);

  it("keeps what was typed when it can't be saved, and clears it when it was", async () => {
    let offline = false;
    await openWall(builders(), (fetcher) => async (input, init) => {
      if (offline && init?.method === "POST") throw new TypeError("offline");
      return fetcher(input, init);
    });
    await start();
    await card(/2, By Showoff/);
    fireEvent.click(screen.getByRole("button", { name: "New idea" }));
    expect((await screen.findByLabelText<HTMLInputElement>("What do you want to see?")).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "A tip splitter" }));

    offline = true;
    fireEvent.click(await screen.findByRole("button", { name: "Open 2, By Showoff" }));
    fireEvent.change(await screen.findByLabelText("What should change?"), { target: { value: "Louder" } });
    fireEvent.click(screen.getByRole("button", { name: "Make a new version" }));
    expect(await screen.findByText(/didn’t confirm that change/, {}, SLOW)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open 2, By Showoff" }));
    expect((await screen.findByLabelText<HTMLTextAreaElement>("What should change?")).value).toBe("Louder");
  }, 20_000);

  it("says which builder failed and offers another try", async () => {
    await openWall(builders("Tinkerer"));
    await start();
    expect(await screen.findByText("Tinkerer stopped without a prototype.", {}, SLOW)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(await card(/1, By Purist/)).toBeTruthy();
  });

  it("holds back a prototype that was running when the page stopped answering", async () => {
    localStorage.setItem("prototype-wall.running.sample-2", String(Date.now() - 60_000));
    await openWall();
    const stopped = await screen.findByRole("article", { name: /2, Watch it steep/ });
    expect(within(stopped).queryByTitle(/Watch it steep/)).toBeNull();
    fireEvent.click(within(stopped).getByRole("button", { name: "Run it" }));
    expect(within(stopped).getByTitle(/Watch it steep/)).toBeTruthy();
  });

  it("draws a round in a conversation, live, from the ids alone", async () => {
    const { page } = await openWall(builders());
    await start();
    await card(/3, By Tinkerer/);
    const Card = await loadScreen<{ item: unknown }>(SLUG, "versions-card.tsx");
    const app = page.props as { fetcher: typeof fetch };
    const ids = [...new Set([...screen.getAllByRole("listitem")].map((one) => one.getAttribute("data-version")).filter((id) => id !== null))];
    cleanup();
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Card item={{ value: { versions: ids.slice(0, 2) } }} />
      </FlowProvider>,
    );
    expect(await screen.findByText("A tip splitter")).toBeTruthy();
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });
});
