/** The `pull-request-manager` plugin's page and list, built as Workstation builds them, over the real host and a stand-in GitHub. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { execFileSync } from "node:child_process";
import { useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, type OpenedPlugin, openPlugin } from "./example-plugin-host";
import { checks, claim, fakeGitHub, type FakePull, FINE, JOIN, reviewers, SOL, SONNET } from "./example-pull-request-manager-world";

const SLUG = "pull-request-manager";
// The shared host names no models beside the team's. Here Settings has one more.
vi.mock("../host.mts", async (original) => {
  const host = await original<typeof import("../host.mts")>();
  return { ...host, openWorkstation: (options: Parameters<typeof host.openWorkstation>[0]) => host.openWorkstation({ ...options, models: ["openai/gpt-6-sol", "anthropic/claude-sonnet-5-6"] }) };
});
const SLOW = { timeout: 8_000 };
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const press = (name: string | RegExp, at: HTMLElement = document.body) => fireEvent.click(within(at).getByRole("button", { name }));
const list = () => screen.getByRole("navigation", { name: "Pull requests" });
const main = () => screen.getByRole("main");
/** The page and the list beside it, as Workstation draws them: what is open is the address's. */
async function draw(pulls: FakePull[], script: Parameters<typeof reviewers>[0] = { find: () => [] }): Promise<{ app: OpenedPlugin; calls: ReturnType<typeof reviewers>["calls"]; world: ReturnType<typeof fakeGitHub>; opened: unknown[] }> {
  const world = fakeGitHub(pulls);
  const { resolver, calls } = reviewers(script);
  const [app, Page, List] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<Record<string, unknown>>(SLUG, "main-page.tsx"), loadScreen<Record<string, unknown>>(SLUG, "main-list.tsx")]);
  const opened: unknown[] = [];
  function Opened() {
    const [item, setItem] = useState<string>();
    const openTask = (task: unknown) => opened.push(task);
    const openPage = (_page: string, next?: string) => setItem(next);
    return (
      <>
        <List page={{ key: SLUG, item }} openPage={openPage} />
        <main>
          <Page item={item} openPage={openPage} openTask={openTask} />
        </main>
      </>
    );
  }
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Opened />
    </FlowProvider>,
  );
  return { app, calls, world, opened };
}
const setUp = async () => {
  fireEvent.change(await screen.findByLabelText("GitHub repository", undefined, SLOW), { target: { value: "acme/shop" } });
  press("Show its pull requests");
  await within(main()).findByRole("heading", { level: 2, name: "Acme/shop" }, SLOW);
};

describe("pull-request-manager screens", () => {
  it("shows a labelled sample with two models compared, and leaves it in one press", async () => {
    const { world } = await draw([]);
    fireEvent.click(await screen.findByRole("button", { name: "Show me a sample" }, SLOW));
    expect(screen.getByText("Sample.")).toBeTruthy();
    press(/^feat\(teams\): invite people by email/);
    // It goes down to the reviews. A changed address would make Workstation leave the page.
    const address = location.href;
    press(/must-fix findings? to settle here$/);
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Reviews" }));
    expect(location.href).toBe(address);
    expect(screen.getByRole("heading", { name: /^Both found/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^Only GPT-6 Sol found/ })).toBeTruthy();
    expect(screen.getByRole("row", { name: "Claude Sonnet 5.6 2 1 1 0" })).toBeTruthy();
    // Nothing in it can be pressed to change anything, and GitHub isn't asked.
    expect(screen.getAllByRole<HTMLButtonElement>("button", { name: "Not a problem" }).every((one) => one.disabled)).toBe(true);
    press("Remove sample");
    expect(await screen.findByRole("button", { name: "Show me a sample" })).toBeTruthy();
    expect(world.asked).toEqual([]);
  });

  it("goes from a repository's name to the list, filters it, and opens one from the sidebar", async () => {
    await draw([JOIN, FINE, { n: 10, title: "docs: carts", node: { mergeable: "CONFLICTING", isCrossRepository: true, authorAssociation: "NONE", author: { __typename: "User", login: "lu" } } }]);
    await setUp();
    expect(await screen.findByRole("button", { name: "2 Ready to merge" }, SLOW)).toBeTruthy();
    const listed = () => [...main().querySelectorAll(".prm-rows strong")].map((one) => one.textContent);
    expect(listed()).toEqual(["feat: join a team", "fix: one receipt for each order", "docs: carts"]);
    expect(within(main()).getByRole("button", { name: /^docs: carts/ }).textContent).toContain("Conflicts with main");
    press("Docs 1", main());
    expect(listed()).toEqual(["docs: carts"]);
    press(/^2 Ready to merge|^0 Ready to merge/, main());
    expect(listed()).toEqual([]);
    press("Show all 3", main());
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "outside" } });
    expect(listed()).toEqual(["docs: carts"]);

    fireEvent.click(await within(list()).findByRole("button", { name: /^docs: carts/ }, SLOW));
    const heading = await within(main()).findByRole("heading", { level: 2, name: "docs: carts #10" });
    expect(document.activeElement).toBe(heading);
    expect(within(list()).getByRole("button", { name: /^docs: carts/ }).getAttribute("aria-current")).toBe("page");
    expect(within(main()).getByRole("link", { name: "Conflicts with main" }).getAttribute("href")).toBe("https://github.com/Acme/shop/pull/10");
    expect(within(main()).getByText(/comes from outside your team/)).toBeTruthy();
  }, 30_000);

  it("lets the user choose the models, compares them, and settles a finding", async () => {
    const { calls } = await draw([JOIN], {
      find: (model) => (model === SOL ? [claim()] : [claim(), claim({ topic: "tests", severity: "minor", title: "No test", why: "Nothing calls `join` here.", quote: "return { ok: true, id };", line: 3 })]),
    });
    await setUp();
    fireEvent.click(await within(main()).findByRole("button", { name: /^feat: join a team/ }, SLOW));
    const second = await within(main()).findByRole<HTMLInputElement>("checkbox", { name: /^Claude Sonnet 5.6/ }, SLOW);
    expect(within(main()).getByRole<HTMLInputElement>("checkbox", { name: /^GPT-6 Sol/ }).checked).toBe(true);
    // Until it is chosen, nothing goes to it.
    expect(calls).toEqual([]);
    expect(within(main()).getByText(/are sent to GPT-6 Sol\./)).toBeTruthy();
    fireEvent.click(second);
    expect(within(main()).getByText(/are sent to GPT-6 Sol and Claude Sonnet 5.6\./)).toBeTruthy();
    fireEvent.change(within(main()).getByLabelText(/^Special instructions/), { target: { value: "Mind the ids." } });
    press("Review with 2 models", main());

    expect(await within(main()).findByRole("heading", { name: /^Both found/ }, SLOW)).toBeTruthy();
    expect(within(main()).getByRole("heading", { name: /^Only Claude Sonnet 5.6 found/ })).toBeTruthy();
    expect(within(main()).getByText(/Your instructions: “Mind the ids.”/)).toBeTruthy();
    // What a model marks as code is drawn as code.
    expect(within(main()).getByText("join", { selector: "code" }).closest("p")!.textContent).toBe("Nothing calls join here.");
    expect(new Set(calls.map((call) => call.model))).toEqual(new Set([SOL, SONNET]));
    expect(within(main()).getByRole("link", { name: "src/join.ts, line 2" }).getAttribute("href")).toBe("https://github.com/Acme/shop/blob/head12/src/join.ts#L2");
    expect(await within(main()).findByText("Something is outstanding", undefined, SLOW)).toBeTruthy();

    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    press("Copy the open findings as Markdown", main());
    await waitFor(() => expect(writeText.mock.calls[0]![0]).toContain("### Both found"));

    press("Not a problem", within(main()).getByText("Anyone can join").closest("li")!);
    expect(await within(main()).findByText("Ready to merge", undefined, SLOW)).toBeTruthy();
    expect(await within(main()).findByRole("button", { name: "Open again" }, SLOW)).toBeTruthy();
  }, 40_000);

  it("has a coder fix a finding on the pull request itself, one at a time, only in its own project", async () => {
    const { app, opened } = await draw([JOIN, { ...FINE, node: { isCrossRepository: true, ...checks("FAILURE", { FAILURE: 1 }, ["lint"]) } }], { find: () => [claim()] });
    await setUp();
    const open = async (name: RegExp) => fireEvent.click(await within(main()).findByRole("button", { name }, SLOW));
    await open(/^feat: join a team/);
    await open(/^Review$/);
    // The folder that is open came from somewhere else.
    expect(await within(main()).findByText(/open the folder of Acme\/shop/, undefined, SLOW)).toBeTruthy();
    expect(within(main()).queryByRole("button", { name: "Fix this" })).toBeNull();

    const { folder } = (await app.client().view(viewRef("lab-context", "context"), {} as never)).value as { folder: string };
    execFileSync("git", ["-C", folder, "remote", "add", "origin", "https://github.com/acme/shop.git"]);
    press("All pull requests", main());
    await open(/^feat: join a team/);
    expect(await within(main()).findByText("work-12", undefined, SLOW)).toBeTruthy();
    await open(/^Fix this$/);
    const task = await within(main()).findByRole("button", { name: "Open the task" }, SLOW);
    fireEvent.click(task);
    const { sessionId, taskId } = opened[0] as { sessionId: string; taskId: string };
    const board = (await app.client().view(viewRef("harnesses", "codingBoard"), { sessionId } as never)).value as { id: string; goal: string; destination: unknown }[];
    expect(board).toHaveLength(1);
    expect(board[0]).toMatchObject({ id: taskId, title: "Pull request #12: fix a must-fix finding", destination: { workIn: "worktree", landOn: "pull-request", pullRequest: 12 } });
    // No GitHub to push to here, so it ends without one, and can be tried again.
    expect(await within(main()).findByText(/didn’t finish. Its task says why/, undefined, SLOW)).toBeTruthy();
    await waitFor(() => expect(within(main()).getByRole<HTMLButtonElement>("button", { name: "Fix this" }).disabled).toBe(false));

    press("All pull requests", main());
    await open(/^fix: one receipt/);
    expect(await within(main()).findByText(/comes from a fork, where a coder here can’t push/, undefined, SLOW)).toBeTruthy();
    expect(within(main()).queryByRole("button", { name: "Fix this" })).toBeNull();
  }, 60_000);

  it("shows what goes to GitHub before it goes, and posts what is ticked", async () => {
    const { world } = await draw([JOIN], {
      find: (model) => (model === SOL ? [claim(), claim({ topic: "tests", title: "No test", severity: "should", quote: "return { ok: true, id };", line: 3 })] : [claim()]),
      check: () => ({ says: "disagrees", why: "There is one." }),
    });
    await setUp();
    fireEvent.click(await within(main()).findByRole("button", { name: /^feat: join a team/ }, SLOW));
    fireEvent.click(await within(main()).findByRole("checkbox", { name: /^Claude Sonnet 5.6/ }, SLOW));
    press("Review with 2 models", main());
    const box = (name: string) => within(main()).getByRole<HTMLInputElement>("checkbox", { name: `Post “${name}”` });
    await within(main()).findByRole("checkbox", { name: "Post “No test”" }, SLOW);
    // What another model doubts goes only if the user says so.
    expect([box("Anyone can join").checked, box("No test").checked]).toEqual([true, false]);
    press("Tick all", main());
    press("See the review first", main());
    const panel = await within(main()).findByRole("region", { name: "Post on GitHub" }, SLOW);
    expect(document.activeElement).toBe(within(panel).getByRole("heading"));
    expect(await within(panel).findByText(/One review with 2 comments on the code, on pull request #12, as mira/, undefined, SLOW)).toBeTruthy();
    // A changed choice closes what was shown for the old one.
    fireEvent.click(box("No test"));
    expect(within(main()).queryByRole("region", { name: "Post on GitHub" })).toBeNull();
    fireEvent.click(box("No test"));
    press("See the review first", main());
    const again = await within(main()).findByRole("region", { name: "Post on GitHub" }, SLOW);
    const shown = (await within(again).findAllByText(/Flow State Station review/, undefined, SLOW)).map((one) => one.textContent);
    expect(world.posted).toEqual([]);
    press("Post on GitHub", again);
    expect((await within(again).findByRole("link", { name: "See it on GitHub" }, SLOW)).getAttribute("href")).toContain("#posted-1");
    expect([world.posted[0]!.body.body, ...world.posted[0]!.body.comments!.map((one) => one.body)]).toEqual(shown);
    await waitFor(() => expect(within(main()).getAllByRole("link", { name: "On GitHub" })).toHaveLength(2), SLOW);
    expect(within(main()).queryByRole("checkbox", { name: /^Post “/ })).toBeNull();
  }, 60_000);

  it("lists what was reviewed, opens it at its review, and keeps it once it is merged", async () => {
    const { world } = await draw([JOIN, FINE], { find: () => [claim()] });
    await setUp();
    fireEvent.click(await within(main()).findByRole("button", { name: "Reviewed here 0" }, SLOW));
    expect(within(main()).getByText(/Nothing was reviewed here yet/)).toBeTruthy();
    press("All open 2", main());
    fireEvent.click(within(main()).getByRole("button", { name: /^feat: join a team/ }));
    fireEvent.click(await within(main()).findByRole("button", { name: "Review" }, SLOW));
    expect(await within(main()).findByText("Something is outstanding", undefined, SLOW)).toBeTruthy();
    press("All pull requests", main());
    // Marked in the whole list, and alone in its own.
    expect(within(main()).getAllByText("Reviewed").map((one) => one.closest("button")!.querySelector("strong")!.textContent)).toEqual(["feat: join a team"]);
    press("Reviewed here 1", main());
    const listed = () => within(main()).getByRole("list", { name: /^Reviewed here/ });
    expect(within(listed()).getAllByRole("button").map((one) => one.textContent)).toEqual([expect.stringMatching(/^feat: join a team#12 · GPT-6 Sol, just nowOutstanding1 must fix$/)]);

    world.pulls.splice(world.pulls.findIndex((pull) => pull.n === JOIN.n), 1);
    press("All open 2", main());
    press("Refresh", main());
    await within(main()).findByRole("button", { name: "All open 1" }, SLOW);
    // From the sidebar too, though GitHub no longer lists it.
    press(/^feat: join a team/, list());
    const reviews = await within(main()).findByRole("region", { name: "Reviews" }, SLOW);
    expect(within(main()).getByRole("heading", { level: 2 }).textContent).toBe("feat: join a team #12");
    expect(within(reviews).getByText("Anyone can join")).toBeTruthy();
    // The review is what was asked for, so it comes first.
    expect(reviews.compareDocumentPosition(within(main()).getByText(/isn’t among the open pull requests any more/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    press("Reviewed here", main());
    expect(within(listed()).getByText("Not open any more")).toBeTruthy();
  }, 40_000);

  it("says when a review is of an older version, and gives a failure its real reason", async () => {
    const pull = { ...JOIN };
    let fail = false;
    const { world } = await draw([pull], {
      find: () => {
        if (fail) throw new Error("Your credit balance is too low.");
        return [];
      },
    });
    await setUp();
    fireEvent.click(await within(main()).findByRole("button", { name: /^feat: join a team/ }, SLOW));
    fireEvent.click(await within(main()).findByRole("button", { name: "Review" }, SLOW));
    expect(await within(main()).findByText(/^No finding\./, undefined, SLOW)).toBeTruthy();
    pull.head = "newer";
    press("All pull requests", main());
    press("Refresh", main());
    expect(await within(main()).findByText("Reviewed, nothing open, on an older version", undefined, SLOW)).toBeTruthy();
    fireEvent.click(within(main()).getByRole("button", { name: /^feat: join a team/ }));
    expect(await within(main()).findByText(/changed since this review/, undefined, SLOW)).toBeTruthy();
    fail = true;
    press("Review again", main());
    fireEvent.click(await within(main()).findByRole("button", { name: "Review" }, SLOW));
    expect(await within(main()).findByText(/credit balance is too low/, undefined, SLOW)).toBeTruthy();
    expect(within(main()).getByLabelText<HTMLSelectElement>("Which review").options).toHaveLength(2);
    world.fail = { status: 403, body: { message: "Blocked by SSO" } };
    press("All pull requests", main());
    press("Refresh", main());
    expect(await within(main()).findByText(/Blocked by SSO/, undefined, SLOW)).toBeTruthy();
    // What was read before is still there.
    expect(within(main()).getByRole("button", { name: /^feat: join a team/ })).toBeTruthy();
  }, 40_000);
});
