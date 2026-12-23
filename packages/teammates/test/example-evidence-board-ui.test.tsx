/** The `evidence-board` example plugin's screens, built as the page builds them, over the real host. Dragging and slashing need a real layout, so they are tried in a browser. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import type { Edit } from "../../../examples/plugins/evidence-board/ui/rules";
import { closePlugins, loadScreen, openPlugin, type OpenedPlugin } from "./example-plugin-host";

const SLUG = "evidence-board";
beforeAll(() => provideHostLibraries({}));
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  await closePlugins();
});

const open = async () => {
  const [app, Sheet, Row] = await Promise.all([openPlugin(SLUG), loadScreen(SLUG, "board-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const show = (fetcher = app.fetcher) =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Row />
        <Sheet />
      </FlowProvider>,
    );
  return { app, show };
};
const edit = async (app: OpenedPlugin, edits: Edit[]) => (await app.client().flow(SLUG).send("edit", { edits }, { sessionId: "from-elsewhere" })).result();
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
    const stored = (await app.client().view({ flowKind: SLUG, name: "show" } as never, {} as never).catch(() => undefined)) as { value: { question: string } } | undefined;
    expect(stored?.value.question ?? "").toBe("");
  });

  it("builds a board from the keyboard alone: a question, a theory, a clue that holds it up", async () => {
    const { show } = await open();
    show();
    fireEvent.change(await screen.findByLabelText("What are you trying to work out?"), { target: { value: "Why was it slow?" } });
    fireEvent.click(screen.getByRole("button", { name: "Start a board" }));
    expect(await screen.findByRole("heading", { name: "Why was it slow?" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add a theory" }));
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
    fireEvent.click(within(standings).getByRole("button", { name: "Keep" }));
    expect(within(standings).queryByText("Skeptic: Wrong server.")).toBeNull();

    await edit(app, [{ do: "cut", id: "s1" }]);
    expect(await screen.findByText("“A bad deploy” leads", {}, later)).toBeTruthy();
    expect(within(standings).getByText("Fallen")).toBeTruthy();
  });

  it("puts the board back and says so when a change can't be saved", async () => {
    const { app, show } = await open();
    await edit(app, AS_STORED);
    let down = false;
    show((input, init) => (down && init?.method === "POST" ? Promise.reject(new Error("offline")) : app.fetcher(input, init)));
    const standings = await screen.findByRole("region", { name: "Standings" });
    down = true;
    fireEvent.click(within(standings).getByRole("button", { name: "Cut “Full from 9 to 11”" }));
    expect(screen.getByText("“A bad deploy” leads")).toBeTruthy();
    expect(await screen.findByText(/That change wasn't saved/, {}, later)).toBeTruthy();
    await waitFor(() => expect(screen.getByText("“The queue filled up” leads, 3 to 1")).toBeTruthy());
  });
});
