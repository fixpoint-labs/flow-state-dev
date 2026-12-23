/** The `evidence-board` example plugin's screens, built as the page builds them, over the real host. Dragging and slashing need a real layout, so they are tried in a browser. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { viewRef } from "@flow-state-dev/client";
import { type Board, type Edit, MOST } from "../../../plugins/evidence-board/ui/rules";
import { closePlugins, loadScreen, openPlugin, type OpenedPlugin, say, scriptedModel } from "./example-plugin-host";

const SLUG = "evidence-board";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});

const open = async (options: Parameters<typeof openPlugin>[1] = {}) => {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, options), loadScreen(SLUG, "board-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const show = (fetcher = app.fetcher, links: Record<string, unknown> = {}) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Launch />
        <Sheet {...links} />
      </FlowProvider>,
    );
  return { app, show };
};
const edit = async (app: OpenedPlugin, edits: Edit[]) => (await app.client().flow(SLUG).send("edit", { edits }, { sessionId: "from-elsewhere" })).result();
const stored = async (app: OpenedPlugin) => (await app.client().view(viewRef(SLUG, "show"), {} as never)).value as Board;
const AS_STORED: Edit[] = [
  { do: "start", question: "Why was it slow?" },
  { do: "pin", card: { id: "a", kind: "theory", text: "The queue filled up" } },
  { do: "pin", card: { id: "b", kind: "theory", text: "A bad deploy" } },
  { do: "pin", card: { id: "1", kind: "clue", text: "Full from 9 to 11", weight: "solid" } },
  { do: "pin", card: { id: "2", kind: "clue", text: "Deployed at 9", weight: "shaky" } },
  { do: "tie", tie: { id: "s1", clue: "1", theory: "a", side: "for", doubt: { by: "Skeptic", why: "Wrong server." } } },
  { do: "tie", tie: { id: "s2", clue: "2", theory: "b", side: "for" } },
];
const later = { timeout: 5_000 };

describe("evidence-board screens", () => {
  it("opens on a sample whose leader falls when its frayed string is cut, and stores none of it", async () => {
    const { app, show } = await open();
    show();
    await screen.findByText("Sample.");
    expect(screen.getByText("“The new signup form is broken” leads, 3 to 2")).toBeTruthy();
    // By label: the board has no size here, so it counts as hidden and its roles aren't listed.
    fireEvent.click(screen.getByLabelText(/^Cut the string from “214 failed signups/));
    expect(screen.getByText("“The price change put people off” leads, 2 to 1")).toBeTruthy();
    expect(screen.getByLabelText(/signup form is broken\. Strength 0, fallen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByText("“The new signup form is broken” leads, 3 to 2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hide sample" }));
    expect(screen.queryByText("Sample.")).toBeNull();
    expect((await stored(app)).question).toBe("");
  });

  it("stays at its beginning while a slow read brings the board in, and lets go once the user does something", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    let answer = () => {};
    const slow = new Promise<void>((done) => (answer = done));
    const { container } = show(async (...sent: Parameters<typeof app.fetcher>) => {
      await slow;
      return app.fetcher(...sent);
    });
    // What Teammates does to a sheet that grows: it goes to the end, as a conversation does.
    const toEnd = () => {
      container.scrollTop = 500;
      fireEvent.scroll(container);
      return container.scrollTop;
    };
    await new Promise((done) => setTimeout(done, 400));
    answer();
    await screen.findByRole("heading", { name: "Why was it slow?" });
    expect(toEnd()).toBe(0);
    fireEvent.wheel(container);
    expect(toEnd()).toBe(500);
  });

  it("builds a board from the keyboard alone: a question, a theory, a clue that holds it up", async () => {
    const { show } = await open();
    show();
    fireEvent.change(await screen.findByLabelText("What are you trying to work out?"), { target: { value: "Why was it slow?" } });
    fireEvent.click(screen.getByRole("button", { name: "Start a board" }));
    expect(await screen.findByRole("heading", { name: "Why was it slow?" })).toBeTruthy();

    // The empty cork has the button, and so does the narrow window's list; CSS shows one.
    fireEvent.click(screen.getAllByRole("button", { name: "Add a theory" })[0]!);
    fireEvent.change(screen.getByLabelText("One possible answer"), { target: { value: "The queue filled up" } });
    fireEvent.click(screen.getByRole("button", { name: "Pin it" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a clue" }));
    fireEvent.change(screen.getByLabelText("What you found"), { target: { value: "Full from 9 to 11" } });
    fireEvent.click(screen.getByRole("radio", { name: "Solid, counts 3" }));
    fireEvent.click(screen.getByRole("button", { name: "Pin it" }));
    expect(screen.getByText("“The queue filled up” leads")).toBeTruthy();
    // The sidebar row reads for itself.
    expect(await screen.findByText("Leads: The queue filled up", {}, later)).toBeTruthy();
  });

  it("shows a cut made in another window, and lets a doubt be dismissed", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    show();
    const standings = await screen.findByRole("region", { name: "Standings" });
    expect(within(standings).getByText("Skeptic: Wrong server.")).toBeTruthy();
    fireEvent.click(within(standings).getByRole("button", { name: "Keep string" }));
    expect(within(standings).queryByText("Skeptic: Wrong server.")).toBeNull();

    await edit(app, [{ do: "cut", id: "s1" }]);
    expect(await screen.findByText("“A bad deploy” leads", {}, later)).toBeTruthy();
    expect(within(standings).getByText("Fallen")).toBeTruthy();
  });

  it("puts the board back and says so when a change can't be saved", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    let down = false;
    show((input, init) => (down && init?.method === "POST" ? Promise.reject(new TypeError("Failed to fetch")) : app.fetcher(input, init)));
    const standings = await screen.findByRole("region", { name: "Standings" });
    down = true;
    fireEvent.click(within(standings).getByRole("button", { name: "Cut “Full from 9 to 11”" }));
    expect(screen.getByText("“A bad deploy” leads")).toBeTruthy();
    expect(await screen.findByText(/didn't confirm that change.*Teammates isn't answering/, {}, later)).toBeTruthy();
    await waitFor(() => expect(screen.getByText("“The queue filled up” leads, 3 to 1")).toBeTruthy());
    // Nothing changed, so there is nothing to take back.
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();

    // An Undo that isn't saved can be tried again.
    down = false;
    fireEvent.click(within(standings).getByRole("button", { name: "Cut “Full from 9 to 11”" }));
    await waitFor(async () => expect((await stored(app)).ties).toHaveLength(1), later);
    down = true;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText(/didn't confirm that change/, {}, later)).toBeTruthy();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await stored(app)).ties).toHaveLength(2), later);
  }, 20_000);

  it("pins nothing made for one question on the board another window started first", async () => {
    const { app, show } = await open();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    show(async (input, init) => {
      if (String(input).endsWith("/actions/edit")) await held;
      return app.fetcher(input, init);
    });
    fireEvent.change(await screen.findByLabelText("What are you trying to work out?"), { target: { value: "Question A?" } });
    fireEvent.click(screen.getByRole("button", { name: "Start a board" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Add a theory" })[0]!);
    fireEvent.change(screen.getByLabelText("One possible answer"), { target: { value: "Meant for A" } });
    fireEvent.click(screen.getByRole("button", { name: "Pin it" }));
    await edit(app, [{ do: "start", question: "Question B?" }]);
    release();
    expect(await screen.findByRole("heading", { name: "Question B?" }, later)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await stored(app)).cards).toEqual([]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  }, 15_000);

  it("keeps newer words from another window when a field was only looked at, and a draft that doesn't fit", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    show();
    const standings = await screen.findByRole("region", { name: "Standings" });
    fireEvent.click(within(standings).getByRole("button", { name: /^The queue filled up/ }));
    const words = screen.getByDisplayValue("The queue filled up");
    fireEvent.focus(words);
    await edit(app, [{ do: "change", id: "a", text: "The queue never drained" }]);
    await screen.findByDisplayValue("The queue never drained", {}, later);
    fireEvent.blur(words);
    await edit(app, ["c", "d", "e"].slice(0, MOST.theory - 2).map((id) => ({ do: "pin", card: { id, kind: "theory", text: `Theory ${id}` } }) as const));
    expect((await stored(app)).cards.find((card) => card.id === "a")!.text).toBe("The queue never drained");

    await screen.findByLabelText(/^Theory: Theory e/, {}, later);
    fireEvent.click(screen.getByRole("button", { name: "Add a theory" }));
    const draft = screen.getByLabelText("One possible answer");
    fireEvent.change(draft, { target: { value: "One too many" } });
    fireEvent.submit(draft.closest("form")!);
    expect(screen.getByDisplayValue("One too many")).toBeTruthy();
  }, 20_000); // It waits for the live board to be read again three times.

  it("keeps a teammate's answer when the board goes full window, and links to it where Teammates allows", async () => {
    const { app, show } = await open({ model: scriptedModel([say("The log is weak.")]).resolver });
    await edit(app, AS_STORED);
    const opened: string[] = [];
    show(app.fetcher, { openTeammate: (id: string) => opened.push(id) });
    fireEvent.click(await screen.findByRole("button", { name: "Ask Skeptic to find a weak clue" }));
    await screen.findByText("The log is weak.", {}, later);
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    expect(screen.getByText("The log is weak.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open conversation" }));
    expect(opened).toEqual(["teammates.evidence-board-skeptic"]);
  });

  it("keeps a half-written card, and the keyboard in it, when the board goes full window", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add a clue" }));
    fireEvent.change(screen.getByLabelText("What you found"), { target: { value: "Half a tho" } });
    fireEvent.click(screen.getByRole("radio", { name: "Solid, counts 3" }));
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    expect(screen.getByLabelText("What you found")).toBe(document.activeElement);
    expect(screen.getByDisplayValue("Half a tho")).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Solid, counts 3" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Pin it" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a clue" }));
    expect((screen.getByLabelText("What you found") as HTMLTextAreaElement).value).toBe("");
  });

  it("leaves full window on Escape after the focused control went away", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Full window" }));
    const exit = screen.getByRole("button", { name: "Exit full window" });
    exit.focus();
    exit.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Exit full window" })).toBeNull();
  });

  it("shows the answer without the link where Teammates can't open one", async () => {
    const { app, show } = await open({ model: scriptedModel([say("The log is weak.")]).resolver });
    await edit(app, AS_STORED);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Ask Skeptic to find a weak clue" }));
    await screen.findByText("The log is weak.", {}, later);
    expect(screen.queryByRole("button", { name: "Open conversation" })).toBeNull();
  });
});
