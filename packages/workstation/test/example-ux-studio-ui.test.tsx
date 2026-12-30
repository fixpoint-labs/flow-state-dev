/** The `ux-studio` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { codingBoardViewRef } from "@flow-state-dev/harness-manager/browser";
import * as workforce from "@flow-state-dev/workforce/browser";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";

const SLUG = "ux-studio";
beforeAll(() => provideHostLibraries({ "@flow-state-dev/workforce/browser": workforce }));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
});

type PageProps = { item?: string; openPage: (key: string, item?: string) => void; openTask: () => void; openTeammate: () => void; openSheet: () => void };
type ListProps = { page?: { key: string; item?: string }; openPage: PageProps["openPage"] };
/** The page, and with `list` the list beside it in its own landmark, with Workstation's part played: opening it on another item. */
async function show({ list = false, answer }: { list?: boolean; answer?: Answers } = {}) {
  const [app, Page, List] = await Promise.all([openPlugin(SLUG), loadScreen<PageProps>(SLUG, "main-page.tsx"), loadScreen<ListProps>(SLUG, "main-list.tsx")]);
  const none = () => undefined;
  function Host() {
    const [item, setItem] = useState<string>();
    return (
      <FlowProvider userId="alice" baseUrl="" fetcher={answer === undefined ? app.fetcher : answering(app.fetcher, answer)}>
        {list ? (
          <nav aria-label="Left side">
            <List page={{ key: SLUG, item }} openPage={(_key, to) => setItem(to)} />
          </nav>
        ) : null}
        <Page item={item} openPage={(_key, to) => setItem(to)} openTask={none} openTeammate={none} openSheet={none} />
      </FlowProvider>
    );
  }
  render(<Host />);
  return app;
}
type Answers = Record<string, (value: never) => unknown>;
/** `fetcher`, with what some views answer changed on the way, by the view's name. */
const answering = (fetcher: typeof fetch, answers: Answers): typeof fetch => async (input, init) => {
  const got = await fetcher(input, init);
  const change = answers[/\/views\/([\w-]+)/.exec(String(input instanceof Request ? input.url : input))?.[1] ?? ""];
  if (change === undefined || !got.ok) return got;
  const body = (await got.json()) as { output: never };
  return Response.json({ ...body, output: change(body.output) });
};

describe("ux-studio screens", () => {
  it("starts empty, shows a labelled sample with an idea to compare, and removes it in one press", { timeout: 30_000 }, async () => {
    await show();
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 }));
    expect(await screen.findByText("Sample.", {}, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(screen.getByText("Say what the numbers ask for"));
    const slider = (await screen.findByRole("slider")) as HTMLInputElement;
    expect(slider.getAttribute("aria-valuetext")).toBe("100% idea");
    fireEvent.click(screen.getByRole("button", { name: "Now" }));
    expect(slider.getAttribute("aria-valuetext")).toBe("0% idea");
    // Nothing of a sample can be built.
    expect(screen.queryByRole("button", { name: /build/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Harbor Front Desk/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove sample" }));
    expect(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 })).toBeTruthy();
  });

  it("copies the picture that shows, as an image, and offers the file where the browser refuses", { timeout: 30_000 }, async () => {
    // The DOM here draws nothing: a redrawn picture is its own address, so the test can say which one was copied.
    let drawn = "";
    const kept = { decode: HTMLImageElement.prototype.decode, context: HTMLCanvasElement.prototype.getContext, toBlob: HTMLCanvasElement.prototype.toBlob };
    HTMLImageElement.prototype.decode = async () => undefined;
    HTMLCanvasElement.prototype.getContext = (() => ({ drawImage: (image: HTMLImageElement) => void (drawn = image.src) })) as never;
    HTMLCanvasElement.prototype.toBlob = function (done, type) {
      done(new Blob([drawn], { type }));
    };
    const copied: Blob[] = [];
    let refuse = false;
    vi.stubGlobal("ClipboardItem", class { constructor(readonly of: Record<string, Promise<Blob>>) {} });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async ([item]: [{ of: Record<string, Promise<Blob>> }]) => {
          if (refuse) throw new Error("NotAllowedError");
          copied.push(await item.of["image/png"]!);
        },
      },
    });
    try {
      await show();
      fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 }));
      fireEvent.click(await screen.findByRole("button", { name: "Copy the picture: Say what the numbers ask for" }, { timeout: 10_000 }));
      expect(await screen.findByText("Copied")).toBeTruthy();
      // Copying from a card stays on the brainstorm.
      expect(screen.queryByRole("slider")).toBeNull();
      fireEvent.click(screen.getByText("Say what the numbers ask for"));
      const then = (await screen.findByAltText(/with the idea: Say what the numbers ask for/)) as HTMLImageElement;
      const now = screen.getByAltText(/as it is now/) as HTMLImageElement;
      expect(copied[0]!.type).toBe("image/png");
      expect(await copied[0]!.text()).toBe(then.src);
      fireEvent.click(screen.getByRole("button", { name: "Now" }));
      fireEvent.click(await screen.findByText("Copy the screen now"));
      await waitFor(() => expect(copied).toHaveLength(2));
      expect(await copied[1]!.text()).toBe(now.src);
      refuse = true;
      fireEvent.click(screen.getByRole("button", { name: "Idea" }));
      fireEvent.click(await screen.findByText("Copy the idea"));
      const save = (await screen.findByRole("link", { name: "Couldn't copy. Save it" })) as HTMLAnchorElement;
      expect(save.href).toBe(then.src);
      expect(save.download).toMatch(/^Say-what-the-numbers-ask-for\.\w+$/);
    } finally {
      HTMLImageElement.prototype.decode = kept.decode;
      HTMLCanvasElement.prototype.getContext = kept.context;
      HTMLCanvasElement.prototype.toBlob = kept.toBlob;
      Reflect.deleteProperty(navigator, "clipboard");
      vi.unstubAllGlobals();
    }
  });

  it("says why an app couldn't be photographed, and keeps what was typed", { timeout: 30_000 }, async () => {
    await show();
    fireEvent.click(await screen.findByRole("button", { name: "New brainstorm" }, { timeout: 10_000 }));
    fireEvent.change(screen.getByLabelText("Address of the running app or page"), { target: { value: "ftp://files" } });
    fireEvent.change(screen.getByLabelText(/What should be better/), { target: { value: "Everything" } });
    const draw = (await screen.findByRole("button", { name: "Draw ideas" })) as HTMLButtonElement;
    await waitFor(() => expect(draw.disabled).toBe(false), { timeout: 10_000 });
    fireEvent.click(draw);
    expect((await screen.findByRole("alert", {}, { timeout: 10_000 })).textContent).toMatch(/Only http and https/);
    expect((screen.getByLabelText(/What should be better/) as HTMLTextAreaElement).value).toBe("Everything");
  });

  it("lists the brainstorms beside the page, and marks the open one on its ideas too", { timeout: 30_000 }, async () => {
    await show({ list: true });
    const side = within(await screen.findByRole("navigation"));
    expect(await side.findByText("No brainstorms yet.", {}, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, { timeout: 10_000 }));
    const line = () => side.findByRole("button", { name: /Harbor Front Desk/ }, { timeout: 10_000 });
    await waitFor(async () => expect((await line()).getAttribute("aria-current")).toBe("page"), { timeout: 10_000 });
    fireEvent.click(await screen.findByText("Say what the numbers ask for"));
    await screen.findByRole("slider");
    expect((await line()).getAttribute("aria-current")).toBe("page");
    fireEvent.click(side.getByRole("button", { name: "New brainstorm" }));
    expect(await screen.findByLabelText("Address of the running app or page")).toBeTruthy();
    expect((await line()).getAttribute("aria-current")).toBeNull();
    fireEvent.click(await line());
    expect(await screen.findByRole("button", { name: "Remove sample" }, { timeout: 10_000 })).toBeTruthy();
  });

  it("shows an idea's build in place of its checkbox, and starts one again that an update left behind", { timeout: 60_000 }, async () => {
    const idea = (id: string, title: string) => ({ id, screen: "s-1", title, why: "It helps.", changes: [], effort: "small", width: 1440, height: 900, noPicture: "No browser" });
    const ideas = [idea("i-1", "Search on top"), idea("i-2", "Fewer columns"), idea("i-3", "Bigger rows")];
    const build = (id: string, of: string) => ({ id, at: 1, ideas: [of], note: "", coder: "teammates.claude-code", task: null, failed: null });
    const one = {
      id: "b-1", title: "Orders", wish: "", by: "user", at: 1, rev: 1, seen: 1, chosen: [], sample: false,
      screens: [{ id: "s-1", label: "Orders", at: 1, size: "desktop", width: 1440, height: 900, url: null, copied: false }],
      rounds: [{ n: 1, at: 1, note: "", from: null, screens: ["s-1"], key: "r-1", coder: null, task: null, ideas, failed: null, endedAt: 2 }],
      builds: [build("d-running", "i-1"), build("d-left", "i-2")],
    };
    const task = (name: string, owner: string, status: string) => ({
      boardRef: "x.tasks", ownerSessionId: `x-${name}`, id: name, title: `Build ${name}`, goal: "Read brief.md", context: null, attachments: [], status, assignee: "teammates.claude-code", priority: null,
      labels: [`ux-studio:${name}`], deps: [], run: null, error: null, holds: [], steers: [], spend: null, createdAt: 1, updatedAt: Date.now(), startedAt: 1, completedAt: null, owner,
    });
    const app = await show({
      answer: {
        list: () => ({ brainstorms: [{ id: "b-1", title: "Orders", at: 1, rev: 1, by: "user", screen: "s-1", size: "desktop", ideas: 3, rounds: 1, builds: 2, drawing: false, unseen: false, sample: false }] }),
        one: () => ({ one }),
        inbox: (value: { tasks: object[] }) => ({ ...value, tasks: [task("d-running", "@ux-studio.designer", "running"), task("d-left", "@teammates.ux-studio-designer", "queued"), ...value.tasks] }),
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Orders/ }, { timeout: 10_000 }));
    const card = (title: string) => within(screen.getAllByText(title).map((each) => each.closest<HTMLElement>(".ux-idea-card")).find((each) => each !== null)!);
    // Being built: no way to ask for it a second time.
    await waitFor(() => expect(card("Search on top").getByText("Being built")).toBeTruthy(), { timeout: 10_000 });
    expect(card("Search on top").queryByRole("checkbox")).toBeNull();
    expect(card("Bigger rows").getByRole("checkbox")).toBeTruthy();
    // Its teammate is gone, so waiting on is no use.
    await waitFor(() => expect(card("Fewer columns").getByText("Never started")).toBeTruthy(), { timeout: 10_000 });
    expect(card("Fewer columns").getByRole("checkbox")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Start it again" }));
    await waitFor(
      async () => {
        const { tasks } = (await app.client().view(workforce.inboxViewRef, { done: true })).value;
        expect(tasks.filter((each) => each.labels.includes("ux-studio:d-left")).map((each) => [each.owner, each.goal])).toEqual([["@ux-studio.designer", "Read brief.md"]]);
      },
      { timeout: 20_000 },
    );
    // Its work stays on a branch here: a pull request for every design tried is noise.
    await waitFor(
      async () => {
        const board = (await app.client().view(codingBoardViewRef(), { sessionId: "ux-studio-designer_b-1" })).value;
        expect(board.map((each) => each.destination)).toEqual([{ workIn: "worktree", landOn: "local-branch", pullRequest: null }]);
      },
      { timeout: 20_000 },
    );
    await waitFor(() => expect(screen.queryByText("Never started")).toBeNull(), { timeout: 10_000 });
  });
});
