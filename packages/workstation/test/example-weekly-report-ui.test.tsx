/** The `weekly-report` plugin's page, built as Workstation builds it, over the real host and a stand-in GitHub. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, type OpenedPlugin, openPlugin } from "./example-plugin-host";
import { fakeArtifacts, fakeGitHub, WEEK, writingModel, WRITTEN } from "./example-weekly-report-world";

const SLUG = "weekly-report";
/** Kits beside the plugin's own, for a test that sets one. */
const beside = vi.hoisted(() => ({ kits: [] as unknown[] }));
vi.mock("../host.mts", async (original) => {
  const host = await original<typeof import("../host.mts")>();
  return { ...host, openWorkstation: (options: Parameters<typeof host.openWorkstation>[0]) => host.openWorkstation({ ...options, kits: [...(options.kits ?? []), ...beside.kits] as never }) };
});
const SLOW = { timeout: 8_000 };
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  beside.kits = [];
  await closePlugins();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const page = (app: OpenedPlugin, children: React.ReactNode) =>
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      {children}
    </FlowProvider>,
  );
/** The page and the list beside it, as Workstation draws them: the week open is the address's, which only `openPage` moves. */
async function loadPage(opened: string[] = []) {
  const [Page, List] = await Promise.all([loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx"), loadScreen<Record<string, unknown>>(SLUG, "main-list.tsx")]);
  return function Opened() {
    const [item, setItem] = useState<string>();
    return (
      <>
        <nav aria-label="List">
          <List page={{ key: SLUG, item }} openPage={(_page: string, next?: string) => setItem(next)} />
        </nav>
        <main>
          <Page item={item} openPage={(page: string, next?: string) => void opened.push(`${page} ${next}`)} />
        </main>
      </>
    );
  };
}
const press = (name: string | RegExp, at: HTMLElement = document.body) => fireEvent.click(within(at).getByRole("button", { name }));
const list = () => screen.getByRole("navigation", { name: "List" });
/** The list's weeks, the open one marked. */
const weeksListed = () => within(list()).getAllByRole("button").map((week) => `${week.getAttribute("aria-current") === "page" ? "> " : ""}${[...week.children].map((part) => part.textContent).join(": ")}`);
const setUp = async (type = "acme/shop") => {
  fireEvent.change(await screen.findByLabelText("GitHub repository", undefined, SLOW), { target: { value: type } });
  press("Write last week’s report");
};

describe("weekly-report page", () => {
  it("goes from a repository's name to last week's report, linked and copied", async () => {
    fakeGitHub(WEEK);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: writingModel(() => WRITTEN).resolver }), loadPage()]);
    page(app, <Page />);
    await setUp();

    expect(await screen.findByText("5 pull requests reached main", undefined, SLOW)).toBeTruthy();
    const link = screen.getByRole("link", { name: "Pull request 12, feat(cart): save a cart for later" });
    expect(link.getAttribute("href")).toBe("https://github.com/Acme/shop/pull/12");
    expect(link.closest("li")!.textContent).toContain("Keep up to 20 carts for later");
    expect(screen.getAllByRole("heading", { level: 3 }).map((one) => one.textContent)).toEqual(["What you can do now", "What was broken and isn’t now", "What may surprise you", expect.stringMatching(/^Not moving, on /)]);
    // Nothing is left out in silence.
    expect(screen.getByText("2 more pull requests")).toBeTruthy();
    expect(screen.getByText("Gift cards")).toBeTruthy();
    expect(screen.getByText(/^1 merged into other branches/)).toBeTruthy();
    expect(screen.getByText("3 pull requests are open, 1 of them a draft. 1 that isn’t a draft has been quiet for a week or more.")).toBeTruthy();

    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    press("Copy Markdown");
    expect(await screen.findByText("Copied as Markdown.")).toBeTruthy();
    expect(writeText.mock.calls[0]![0]).toContain("- Keep up to 20 carts for later ([#12](https://github.com/Acme/shop/pull/12))");
    writeText.mockRejectedValueOnce(new Error("no"));
    press("Copy Markdown");
    expect(await screen.findByLabelText(/didn’t allow copying/)).toBeTruthy();
  }, 30_000);

  it("draws the week from the pull requests, and lights up those of a line", async () => {
    fakeGitHub(WEEK);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: writingModel(() => ({ ...WRITTEN, careful: [{ text: "The page `/checkout-old` is gone", pulls: [10] }] })).resolver }), loadPage()]);
    page(app, <Page />);
    await setUp();
    const figure = await screen.findByRole("figure", { name: "The week in pull requests" }, SLOW);
    // Hours 60 to 100 after Monday began.
    expect([...figure.querySelectorAll(".wk-day")].map((day) => day.querySelectorAll("[data-n]").length)).toEqual([0, 0, 2, 2, 1, 0, 0]);
    expect(figure.querySelector(".wk-key")!.textContent).toBe("New 1Fixed 1Other changes 1Plans, tests, docs and upkeep 2");
    expect(within(figure).getAllByRole("listitem").map((area) => area.textContent)).toEqual(["cart3", "mail1", "specs1"]);
    expect(screen.getByText("/checkout-old").tagName).toBe("CODE");

    const lit = () => [...figure.querySelectorAll("[data-n][data-on]")].map((one) => one.getAttribute("data-n"));
    fireEvent.pointerOver(screen.getByText("Keep up to 20 carts for later"));
    expect(lit()).toEqual(["12"]);
    fireEvent.pointerOver(figure.querySelector('[data-n="9"]')!);
    expect(within(figure).getByText("#9 Gift cards")).toBeTruthy();
    fireEvent.pointerOver(screen.getByText("5 pull requests reached main"));
    expect(lit()).toEqual([]);
    // Without Artifacts there is nowhere to save it.
    expect(screen.queryByRole("button", { name: /Artifacts/ })).toBeNull();
  }, 30_000);

  it("saves the report to Artifacts on a press, and then opens what was saved until it is written again or deleted there", async () => {
    fakeGitHub(WEEK);
    const artifacts = fakeArtifacts();
    beside.kits = [artifacts.kit];
    const opened: string[] = [];
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: writingModel(() => WRITTEN).resolver }), loadPage(opened)]);
    page(app, <Page />);
    await setUp();
    const button = (name: string) => screen.findByRole("button", { name }, SLOW);
    await button("Write again");
    await button("Save to Artifacts");
    expect(artifacts.kept).toEqual([]);
    press("Save to Artifacts");
    await screen.findByText("Saved to Artifacts.", undefined, SLOW);
    await button("Open in Artifacts");
    const first = artifacts.kept[0]!.id;
    expect(opened).toEqual([]);
    press("Open in Artifacts");
    await waitFor(() => expect(opened).toEqual([`artifacts ${first}`]), SLOW);
    expect(artifacts.kept[0]!.versions).toHaveLength(1);

    press("Write again");
    await button("Save to Artifacts");
    await waitFor(() => expect((screen.getByRole("button", { name: "Save to Artifacts" }) as HTMLButtonElement).disabled).toBe(false), SLOW);
    press("Save to Artifacts");
    await screen.findByText("Saved to Artifacts as a new version.", undefined, SLOW);
    await button("Open in Artifacts");
    expect(artifacts.kept.map((one) => one.versions.length)).toEqual([2]);

    // Deleted there: nothing is saved behind the user's back.
    artifacts.kept.length = 0;
    press("Open in Artifacts");
    await screen.findByText(/It was deleted in Artifacts/, undefined, SLOW);
    expect(artifacts.kept).toEqual([]);
    press("Save to Artifacts");
    await button("Open in Artifacts");
    expect(artifacts.kept).toHaveLength(1);
    expect(opened).toHaveLength(1);
  }, 40_000);

  it("shows another week on request only, and brings this one up to date", async () => {
    const github = fakeGitHub(WEEK);
    const model = writingModel(() => WRITTEN);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: model.resolver }), loadPage()]);
    page(app, <Page />);
    await setUp();
    await screen.findByText("5 pull requests reached main", undefined, SLOW);

    await waitFor(() => expect(weeksListed().slice(0, 2)).toEqual(["This week so far: Not written yet", "> Last week: 5 pull requests"]), SLOW);
    press(/^This week so far/, list());
    expect(await within(screen.getByRole("main")).findByText("This week so far")).toBeTruthy();
    press(await waitFor(() => screen.getByRole("button", { name: "Write it" }) && "Write it", SLOW));
    expect(await screen.findByText("1 pull request reached main", undefined, SLOW)).toBeTruthy();
    github.pulls = [...WEEK, { number: 20, title: "feat: more of this week", merged: Date.now() - 1_000 }];
    press("Bring up to date");
    expect(await screen.findByText("2 pull requests reached main", undefined, SLOW)).toBeTruthy();
    await waitFor(() => expect(weeksListed()[0]).toBe("> This week so far: 2 pull requests"), SLOW);
  }, 30_000);

  it("lists every report made, also one from too long ago to be written again, and the weeks without one", async () => {
    fakeGitHub(WEEK);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: writingModel(() => WRITTEN).resolver }), loadPage()]);
    page(app, <Page />);
    expect(await within(list()).findByText("Your reports will be listed here.", undefined, SLOW)).toBeTruthy();
    await setUp();
    await screen.findByText("5 pull requests reached main", undefined, SLOW);
    // This week, last week, and the 11 before.
    await waitFor(() => expect(weeksListed()).toHaveLength(13), SLOW);
    expect(within(list()).getByText("Weeks without a report").closest("details")!.querySelectorAll("li")).toHaveLength(11);
    const older = within(list()).getAllByRole("button")[2]!;
    fireEvent.click(older);
    fireEvent.click(await within(screen.getByRole("main")).findByRole("button", { name: "Write it" }, SLOW));
    await waitFor(() => expect(weeksListed()[2]).toMatch(/^> .*: \d+ pull requests?$/), SLOW);

    // Half a year on, both are still there to read.
    const now = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => now() + 26 * 7 * 86_400_000);
    cleanup();
    page(app, <Page />);
    await waitFor(() => expect(weeksListed().filter((week) => /\d pull requests?$/.test(week))).toHaveLength(2), SLOW);
    press(/5 pull requests$/, list());
    expect(await screen.findByText("5 pull requests reached main", undefined, SLOW)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Write again" })).toBeNull();
  }, 30_000);

  it("says why there is no report, and tries again", async () => {
    const github = fakeGitHub(WEEK);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: writingModel(() => "fail").resolver }), loadPage()]);
    page(app, <Page />);
    await setUp("acme/secret");
    expect((await screen.findByRole("alert", undefined, SLOW)).textContent).toContain("GitHub doesn’t show that repository");
    await setUp();
    await within(screen.getByRole("main")).findByText("Last week", undefined, SLOW);
    // The model being out leaves the titles, and says so.
    expect(await screen.findByText(/^No summary this time/, undefined, SLOW)).toBeTruthy();
    expect(screen.getByText("Save a cart for later")).toBeTruthy();

    github.fail = { status: 502 };
    press("Write again");
    const problem = await screen.findByRole("alert", undefined, SLOW);
    expect(problem.textContent).toContain("GitHub answered with an error (502)");
    expect(screen.getByText("Save a cart for later")).toBeTruthy();
    github.fail = undefined;
    press("Try again", problem);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull(), SLOW);
  }, 30_000);

  it("shows a sample that says it is one, links nowhere, and goes with one press", async () => {
    const github = fakeGitHub([]);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: writingModel(() => ({})).resolver }), loadPage()]);
    page(app, <Page />);
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, SLOW));
    expect(screen.getByText(/A made-up project’s week/)).toBeTruthy();
    expect(screen.getByText(/Move a booking by dragging it/)).toBeTruthy();
    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(github.asked).toEqual([]);
    press("Remove sample");
    expect(await screen.findByText("What did last week’s pull requests change?")).toBeTruthy();
  }, 30_000);
});
