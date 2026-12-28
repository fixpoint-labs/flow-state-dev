/** The `weekly-report` plugin's page, built as Teammates builds it, over the real host and a stand-in GitHub. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, type OpenedPlugin, openPlugin } from "./example-plugin-host";
import { fakeGitHub, WEEK, writingModel, WRITTEN } from "./example-weekly-report-world";

const SLUG = "weekly-report";
const SLOW = { timeout: 8_000 };
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  await closePlugins();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const page = (app: OpenedPlugin, children: React.ReactNode) =>
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      {children}
    </FlowProvider>,
  );
/** The page as Teammates draws it: the week open in it is the address's, which only `openPage` moves. */
async function loadPage() {
  const Page = await loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx");
  return function Opened() {
    const [item, setItem] = useState<string>();
    return <Page item={item} openPage={(_page: string, next?: string) => setItem(next)} />;
  };
}
const press = (name: string | RegExp, at: HTMLElement = document.body) => fireEvent.click(within(at).getByRole("button", { name }));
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

  it("shows another week on request only, and brings this one up to date", async () => {
    const github = fakeGitHub(WEEK);
    const model = writingModel(() => WRITTEN);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: model.resolver }), loadPage()]);
    page(app, <Page />);
    await setUp();
    await screen.findByText("5 pull requests reached main", undefined, SLOW);

    press("Later week");
    expect(await screen.findByText("This week so far")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Later week" }).disabled).toBe(true);
    press(await waitFor(() => screen.getByRole("button", { name: "Write it" }) && "Write it", SLOW));
    expect(await screen.findByText("1 pull request reached main", undefined, SLOW)).toBeTruthy();
    github.pulls = [...WEEK, { number: 20, title: "feat: more of this week", merged: Date.now() - 1_000 }];
    press("Bring up to date");
    expect(await screen.findByText("2 pull requests reached main", undefined, SLOW)).toBeTruthy();
  }, 30_000);

  it("says why there is no report, and tries again", async () => {
    const github = fakeGitHub(WEEK);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: writingModel(() => "fail").resolver }), loadPage()]);
    page(app, <Page />);
    await setUp("acme/secret");
    expect((await screen.findByRole("alert", undefined, SLOW)).textContent).toContain("GitHub doesn’t show that repository");
    await setUp();
    await screen.findByText("Last week", undefined, SLOW);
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
