// @vitest-environment happy-dom
/**
 * A plugin's screen opens what it shows: a teammate, a task, another sheet. Each lands where a
 * click in Workstation itself lands, so what opens is never hidden under the sheet or the panel the
 * click was in, and an id a plugin kept after its teammate was fired breaks nothing. The fills are
 * stood in (`ui-fills.ts`); the real build and page are the goal check's
 * (`goals/app-kit/a-plugin-screen-opens-links`).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import type { WorkstationPanelTabProps, WorkstationReplyButtonProps, WorkstationSheetProps } from "../src/components/fill-props";
import { PANEL_NARROW_QUERY } from "../src/lib/rail";
import { scriptedServer } from "./scripted-server";
import { codingTask, POPUP_READ, stubServer, TestProvider } from "./stub-server";
import { setUiFills } from "./ui-fills";

const LEAD = "teammates.chief-of-staff";
const WRITER = "teammates.writer";
const TASK_NAME = "Asked Researcher to plan it";
const TASK = { sessionId: `conversation:${LEAD}`, taskId: "t1" };

const original = window.matchMedia;
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.matchMedia = original;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

/** The plugin's board: one button for each thing it shows. */
const Board = ({ item, openSheet, openTeammate, openTask }: WorkstationSheetProps) => (
  <>
    <p>Board of {item ?? "everyone"}</p>
    <button onClick={() => openTeammate(WRITER)}>Writer's desk</button>
    <button onClick={() => openTeammate("teammates.fired")}>An empty desk</button>
    <button onClick={() => openTask(TASK)}>The plan</button>
    <button onClick={() => openTask({ ...TASK, taskId: "gone" })}>An old plan</button>
    <button onClick={() => openSheet("board/detail", "clue-7")}>Clue 7</button>
  </>
);
const SHEETS = [
  { slot: "sectionItems" as const, key: "workers/board", fields: { opens: "board/main" }, component: () => <span>Board</span> },
  { slot: "sheets" as const, key: "board/main", title: "Board", component: Board },
  { slot: "sheets" as const, key: "board/detail", title: "Detail", component: ({ item }: WorkstationSheetProps) => <p>Reading {item}</p> },
];

/** The app, Lead open, with one task Lead's conversation filed. */
async function open() {
  const { client } = stubServer({ board: { [TASK.sessionId]: [codingTask({ id: TASK.taskId, assignee: "teammates.researcher", title: "Plan it", status: "done" })] } });
  render(
    <TestProvider server={scriptedServer({ speed: 0.05 })} client={client}>
      <App />
    </TestProvider>,
  );
  await screen.findByLabelText("Message Lead");
}
const sheet = (name: string) => screen.queryByRole("dialog", { name });
async function openBoard() {
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Board" }));
  await screen.findByText("Board of everyone");
}
const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

describe("from a plugin's sheet", () => {
  beforeEach(() => setUiFills(SHEETS));

  it("opens a teammate's conversation and closes the sheet that covered it, as one Back step", async () => {
    await openBoard();
    const steps = window.history.length;
    await press("Writer's desk");
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    expect(sheet("Board")).toBeNull();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("worker")).toBe(WRITER));
    expect(window.history.length).toBe(steps + 1);
  });

  it("stays as it is for a teammate who isn't on the team any more", async () => {
    await openBoard();
    await press("An empty desk");
    await act(async () => undefined);
    expect(sheet("Board")).toBeTruthy();
    expect(screen.getByLabelText("Message Lead")).toBeTruthy();
  });

  it("opens a task in the sheet's place, whichever conversation filed it", async () => {
    await openBoard();
    await press("The plan");
    expect(await screen.findByRole("dialog", { name: TASK_NAME }, POPUP_READ)).toBeTruthy();
    expect(sheet("Board")).toBeNull();
  });

  it("says a task the plugin kept is gone, rather than that it hasn't started", async () => {
    await openBoard();
    await press("An old plan");
    expect(await screen.findByText("This task isn't here any more.", undefined, POPUP_READ)).toBeTruthy();
    expect(screen.queryByText("Not started yet.")).toBeNull();
  });

  it("opens another sheet in its place, on the item it names", async () => {
    await openBoard();
    await press("Clue 7");
    expect(await within(await screen.findByRole("dialog", { name: "Detail" })).findByText("Reading clue-7")).toBeTruthy();
    expect(sheet("Board")).toBeNull();
  });
});

it("opens a teammate, a task or a sheet from a button under a reply", async () => {
  setUiFills([
    ...SHEETS,
    {
      slot: "replyButtons",
      key: "hand-on",
      component: ({ openTeammate, openTask, openSheet, ReplyButton }: WorkstationReplyButtonProps) => (
        <>
          <ReplyButton onClick={() => openTask(TASK)}>The plan</ReplyButton>
          <ReplyButton onClick={() => openSheet("board/detail", "clue-7")}>Clue 7</ReplyButton>
          <ReplyButton onClick={() => openTeammate(WRITER)}>Ask Writer</ReplyButton>
        </>
      ),
    },
  ]);
  await open();
  const pressFirst = async (name: string) => fireEvent.click((await screen.findAllByRole("button", { name }))[0]!);
  await pressFirst("The plan");
  expect(await screen.findByRole("dialog", { name: TASK_NAME }, POPUP_READ)).toBeTruthy();
  await pressFirst("Clue 7");
  expect(await screen.findByText("Reading clue-7")).toBeTruthy();
  await pressFirst("Ask Writer");
  expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
});

describe("from a plugin's panel tab", () => {
  beforeEach(() =>
    setUiFills([
      {
        slot: "panelTabs",
        key: "board",
        title: "Board",
        component: ({ openTeammate, openTask }: WorkstationPanelTabProps) => (
          <>
            <button onClick={() => openTeammate(WRITER)}>Writer's desk</button>
            <button onClick={() => openTeammate("teammates.fired")}>An empty desk</button>
            <button onClick={() => openTask(TASK)}>The plan</button>
          </>
        ),
      },
    ]),
  );
  const tab = async () => fireEvent.click(await screen.findByRole("tab", { name: "Board" }));

  it("opens a task, and keeps it open when pressed again, as from any other screen", async () => {
    await open();
    await tab();
    await press("The plan");
    expect(await screen.findByRole("dialog", { name: TASK_NAME }, POPUP_READ)).toBeTruthy();
    await press("The plan");
    await act(async () => undefined);
    expect(sheet(TASK_NAME)).toBeTruthy();
  });

  it("folds a panel that lies over the conversation, so the task it opened shows", async () => {
    window.matchMedia = ((media: string) => ({ matches: media === PANEL_NARROW_QUERY, media, addEventListener() {}, removeEventListener() {} })) as never;
    await open();
    await tab();
    await press("The plan");
    expect(await screen.findByRole("dialog", { name: TASK_NAME }, POPUP_READ)).toBeTruthy();
    expect(document.querySelector("[data-panel-drawer]")).toBeNull();
  });

  it("folds a panel that lies over the conversation, so the teammate it opened shows", async () => {
    window.matchMedia = ((media: string) => ({ matches: media === PANEL_NARROW_QUERY, media, addEventListener() {}, removeEventListener() {} })) as never;
    await open();
    await tab();
    expect(document.querySelector("[data-panel-drawer]")).toBeTruthy();
    await press("Writer's desk");
    expect(await screen.findByLabelText("Message Writer")).toBeTruthy();
    expect(document.querySelector("[data-panel-drawer]")).toBeNull();
  });

  it("keeps that panel for a teammate who isn't on the team any more", async () => {
    window.matchMedia = ((media: string) => ({ matches: media === PANEL_NARROW_QUERY, media, addEventListener() {}, removeEventListener() {} })) as never;
    await open();
    await tab();
    await press("An empty desk");
    await act(async () => undefined);
    expect(document.querySelector("[data-panel-drawer]")).toBeTruthy();
  });
});
