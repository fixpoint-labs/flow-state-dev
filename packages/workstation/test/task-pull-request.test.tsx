// @vitest-environment happy-dom
// FIX-3484.
/**
 * A pull request on a task's sheet. Its badge says the one thing that needs you first, read from the
 * record every task on that pull request shares, so it's right after the task is cancelled and
 * without a press. The panel it opens reads GitHub again, and a read that fails keeps the last facts
 * and says how old they are: a stale fact must never look like a fresh one.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PullRequestFacts } from "@flow-state-dev/github/browser";
import type { WorkItem } from "@flow-state-dev/work-items/browser";
import { PopupView } from "../src/components/Popups";
import { lookOf } from "../src/lib/looks";
import { pullRequestStanding, recordKeyOf, workedOnBy } from "../src/lib/pull-requests";
import { codingTask, stubServer, TestProvider, type StubData } from "./stub-server";

afterEach(cleanup);

const link = (n: number) => `https://github.com/acme/app/pull/${n}`;
const recordKey = (n: number) => `github.com/acme/app/${n}`;
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

const facts = (over: Partial<PullRequestFacts> = {}): PullRequestFacts => ({
  title: "Make the export button work",
  url: link(7),
  head: "abc",
  state: "open",
  checks: "green",
  conflicts: false,
  fork: false,
  reviews: { said: "none", by: [] },
  ...over,
});
const record = (over: Partial<WorkItem<PullRequestFacts>> = {}, n = 7): WorkItem<PullRequestFacts> => ({
  type: "pull-request",
  key: recordKey(n),
  status: "inProgress",
  outcome: null,
  forUser: "u",
  facts: facts(),
  lookedAt: minutesAgo(2),
  lookFailed: null,
  title: null, goal: null, proposedGoal: null, criteria: null, proposedCriteria: null, results: [], priority: null, fields: {}, plan: null, milestone: null, rounds: {}, judged: null, movedOn: {}, filed: {}, note: null, question: null,
  holder: null, starts: 0, cancelled: null, requests: [], links: [], linkedFrom: [], blocked: false, history: [],
  ...over,
});

const task = codingTask({ id: "t-7", status: "cancelled", assignee: "coder.cursor", harness: "cursor", title: "Fix the export", run: { sessionId: "run-7", requestId: "r-1", attempt: 1 }, pullRequests: [] });

async function open(records: Record<string, unknown>, over: Partial<StubData> & { task?: typeof task; numbers?: number[] } = {}) {
  const { task: shown = task, numbers = [7], ...data } = over;
  const server = stubServer({ board: { s1: [shown] }, recorded: { "run-7": { pullRequests: numbers.map((number) => ({ number, url: link(number), title: null, repository: "acme/app" })) } }, records, ...data });
  render(
    <TestProvider client={server.client}>
      <PopupView popup={{ kind: "task", sessionId: "s1", taskId: shown.id }} nameOf={(id) => id} lookOf={(id) => lookOf({ id, name: id })} isCoding={() => true} onClose={() => {}} />
    </TestProvider>,
  );
  const popup = await screen.findByRole("dialog");
  return { popup, server, looks: () => server.posts.filter((post) => post.path.includes("/work-item/")) };
}
const badge = (popup: HTMLElement, n = 7) => within(popup).findByRole("button", { name: new RegExp(`^Pull request #${n}`) });

describe("what the badge says", () => {
  const asked = { said: "changes-requested", by: [{ login: "maya", said: "changes-requested", onHead: false }] } as const;
  it.each([
    ["a merge ends it, whatever a reviewer asked", { state: "merged", checks: null, reviews: asked }, "merged"],
    ["so does a close", { state: "closed", checks: null, reviews: asked }, "closed"],
    ["conflicts beat a failing check and a request for changes: nothing merges past them", { conflicts: true, checks: "red", reviews: asked }, "conflicts"],
    ["a merge ended them too", { state: "merged", conflicts: true, checks: null }, "merged"],
    ["GitHub not knowing yet is no conflict", { conflicts: null, reviews: asked }, "changes-requested"],
    ["a failing check beats a request for changes, and a draft", { state: "draft", checks: "red", reviews: asked }, "checks-failing"],
    ["a request for changes beats a draft, on an older commit too", { state: "draft", checks: "green", reviews: asked }, "changes-requested"],
    ["a draft says so", { state: "draft" }, "draft"],
    ["running checks aren't yours to act on", { checks: "running" }, "open"],
    ["nor are ones nobody could read", { checks: "unknown" }, "open"],
  ] as const)("%s", (_why, over, standing) => {
    expect(pullRequestStanding(facts(over as Partial<PullRequestFacts>))).toBe(standing);
  });

  it("is on a cancelled task, and moves with the record with nothing pressed", async () => {
    const records: Record<string, unknown> = { [recordKey(7)]: record({ facts: facts({ checks: "red" }) }) };
    const { popup, looks } = await open(records);
    const shown = await badge(popup);
    expect([shown.textContent, shown.getAttribute("aria-label"), shown.getAttribute("aria-expanded")]).toEqual(["PR #7 · Checks failing", "Pull request #7, checks failing", "false"]);
    records[recordKey(7)] = record({ status: "done", outcome: "merged", facts: facts({ state: "merged", checks: null }) });
    await waitFor(() => expect(shown.textContent).toBe("PR #7 · Merged"), { timeout: 8_000 });
    expect(looks()).toEqual([]);
  }, 15_000);

  it("is the plain link for a pull request nothing keeps a record of", async () => {
    const { popup } = await open({});
    await waitFor(() => expect(popup.querySelector("a[data-place-pull-request]")?.getAttribute("href")).toBe(link(7)));
    expect(popup.querySelector("button[data-place-pull-request]")).toBeNull();
  });

  // An agent can steer the link its run recorded.
  it("asks for no record of a pull request that isn't on github.com", () => {
    expect([recordKeyOf("https://evil.example/acme/app/pull/7"), recordKeyOf("javascript:alert(1)"), recordKeyOf(link(7))]).toEqual([undefined, undefined, recordKey(7)]);
  });

  it("is one for one pull request, however its address is spelled or whether the wait knew it", () => {
    const landed = { kind: "pull-request" as const, number: 7, url: link(7), state: "merged" as const };
    const recorded = [{ number: 7, url: "https://github.com/Acme/App/pull/7", title: null, repository: "Acme/App", state: "merged" }];
    expect(workedOnBy({ ...task, landed, recordedPullRequests: recorded } as never)).toEqual([{ number: 7, url: recorded[0]!.url }]);
    expect(workedOnBy({ ...task, pullRequests: [7], landed } as never)).toEqual([{ number: 7, url: link(7) }]);
    expect(workedOnBy({ ...task, landed: { ...landed, url: "https://github.com/acme/other/pull/7" }, recordedPullRequests: recorded } as never)).toHaveLength(2);
  });

  it("lists the ones the task still waits on first, then the open ones", async () => {
    const recorded = { "run-7": { pullRequests: [{ number: 5, url: link(5), title: null, state: "merged" }, { number: 6, url: link(6), title: null, state: "open" }, { number: 7, url: link(7), title: null, state: "open" }] } };
    const { popup } = await open({}, { recorded, task: { ...task, status: "waiting", pullRequests: [7] } });
    await waitFor(() => expect([...popup.querySelectorAll("[data-place-pull-request]")].map((el) => el.textContent)).toEqual(["PR #7", "PR #6", "PR #5"]));
  });
});

describe("the panel under the badge", () => {
  it("reads GitHub as it opens, and says the state, GitHub's checks and what each reviewer last said", async () => {
    const reviews = { said: "changes-requested", by: [{ login: "maya", said: "changes-requested", onHead: true }, { login: "leo", said: "approved", onHead: false }] } as const;
    const { popup, looks } = await open({ [recordKey(7)]: record({ facts: facts({ checks: "red", reviews: reviews as unknown as PullRequestFacts["reviews"] }) }) }, { answer: () => record() });
    const shown = await badge(popup);
    shown.focus();
    fireEvent.click(shown);
    const panel = await within(popup).findByRole("region", { name: "Pull request #7" });
    expect(looks().map((post) => post.body.input)).toEqual([{ type: "pull-request", key: recordKey(7) }]);
    const title = within(panel).getByRole("link", { name: "Make the export button work" });
    expect(title.getAttribute("href")).toBe(link(7));
    expect([...panel.querySelectorAll("dl > div")].map((fact) => [fact.querySelector("dt")!.textContent, [...fact.querySelectorAll("li")].map((li) => li.textContent).join(" | ") || fact.querySelector("dd")!.textContent])).toEqual([
      ["State", "Open"],
      ["GitHub checks", "Failing"],
      ["Reviews", "maya asked for changes | leo approved, on an earlier commit"],
    ]);
    expect(panel.querySelector("[data-pull-request-read]")?.textContent).toBe("Read from GitHub 2 min ago");
    expect([shown.getAttribute("aria-expanded"), document.activeElement === shown]).toEqual(["true", true]);
    await waitFor(() => expect(within(popup).getAllByRole("status").some((el) => el.textContent === "Read from GitHub.")).toBe(true));
  });

  it("names conflicts first, over the changes someone asked for", async () => {
    const reviews = { said: "changes-requested", by: [{ login: "maya", said: "changes-requested", onHead: false }] } as unknown as PullRequestFacts["reviews"];
    const now = record({ facts: facts({ conflicts: true, reviews }) });
    const { popup } = await open({ [recordKey(7)]: now }, { answer: () => now });
    const shown = await badge(popup);
    expect(shown.textContent).toBe("PR #7 · Merge conflicts");
    fireEvent.click(shown);
    const panel = await within(popup).findByRole("region", { name: "Pull request #7" });
    expect([...panel.querySelectorAll("dl > div")].map((fact) => `${fact.querySelector("dt")!.textContent}: ${fact.querySelector("dd")!.textContent}`)).toEqual([
      "State: Open",
      "Merging: Conflicts with its base branch",
      "GitHub checks: Passed",
      "Reviews: maya asked for changes, on an earlier commit",
    ]);
  });

  it("keeps the last facts when a read fails, with the reason that read gave and their age", async () => {
    const stood = record({ lookedAt: minutesAgo(125) });
    const why = "This GitHub account can't see that pull request.";
    const { popup } = await open({ [recordKey(7)]: stood }, { answer: () => ({ ...stood, lookFailed: { why, at: new Date().toISOString() } }) });
    fireEvent.click(await badge(popup));
    const panel = await within(popup).findByRole("region", { name: "Pull request #7" });
    await waitFor(() => expect(panel.querySelector("[data-pull-request-read]")?.textContent).toBe(`${why}This is from 2 h ago`));
    expect(panel.textContent).toContain("Passed");
    expect((await badge(popup)).textContent).toBe("PR #7 · Open");
  });

  it("drops your failed read's reason once a newer read lands", async () => {
    const stood = record({ lookedAt: minutesAgo(125) });
    const records: Record<string, unknown> = { [recordKey(7)]: stood };
    const { popup } = await open(records, { answer: () => ({ ...stood, lookFailed: { why: "GitHub didn't answer.", at: new Date().toISOString() } }) });
    fireEvent.click(await badge(popup));
    const panel = await within(popup).findByRole("region", { name: "Pull request #7" });
    await waitFor(() => expect(panel.textContent).toContain("GitHub didn't answer."));
    records[recordKey(7)] = record({ lookedAt: minutesAgo(0) });
    await waitFor(() => expect(panel.querySelector("[data-pull-request-read]")?.textContent).toBe("Read from GitHub just now"), { timeout: 8_000 });
  }, 15_000);

  it("never puts your failed read's reason on facts read while it ran", async () => {
    const records: Record<string, unknown> = { [recordKey(7)]: record({ lookedAt: minutesAgo(125) }) };
    const fresh = record({ lookedAt: minutesAgo(3) });
    const answer = () => {
      records[recordKey(7)] = fresh;
      return { ...fresh, lookFailed: { why: "GitHub didn't answer.", at: new Date().toISOString() } };
    };
    const { popup } = await open(records, { answer });
    fireEvent.click(await badge(popup));
    const panel = await within(popup).findByRole("region", { name: "Pull request #7" });
    await waitFor(() => expect(panel.querySelector("[data-pull-request-read]")?.textContent).toBe("Read from GitHub 3 min ago"));
  });

  it("opens for one GitHub was never read for, and says so", async () => {
    const { popup } = await open({ [recordKey(7)]: record({ facts: null, lookedAt: null }) });
    const shown = await badge(popup);
    expect([shown.textContent, shown.getAttribute("aria-label")]).toEqual(["PR #7", "Pull request #7"]);
    fireEvent.click(shown);
    const panel = await within(popup).findByRole("region", { name: "Pull request #7" });
    expect(panel.querySelector("[data-pull-request-read]")?.textContent).toBe("GitHub hasn't been read yet");
  });

  it("sends no second look while one runs", async () => {
    let land = (_: unknown) => {};
    const { popup, looks } = await open({ [recordKey(7)]: record() }, { answer: () => new Promise((resolve) => (land = resolve)) });
    const shown = await badge(popup);
    fireEvent.click(shown);
    const refresh = await within(popup).findByRole("button", { name: "Reading GitHub…" });
    fireEvent.click(refresh);
    fireEvent.click(shown);
    fireEvent.click(shown);
    expect(looks()).toHaveLength(1);
    land(record());
    fireEvent.click(await within(popup).findByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(looks()).toHaveLength(2));
  });

  it("opens one at a time, and hides when the task was last checked while it's open", async () => {
    const waiting = { ...task, status: "waiting" as const, pullRequests: [7, 8] };
    const { popup } = await open({ [recordKey(7)]: record(), [recordKey(8)]: record({}, 8) }, { task: waiting, numbers: [7, 8], routines: [] });
    await waitFor(() => expect(popup.querySelector("[data-pull-request-check]")).not.toBeNull());
    fireEvent.click(await badge(popup, 7));
    fireEvent.click(await badge(popup, 8));
    expect([...popup.querySelectorAll("[data-pull-request-panel]")].map((el) => el.getAttribute("data-pull-request-panel"))).toEqual(["8"]);
    expect(popup.querySelector("[data-pull-request-check]")).toBeNull();
    fireEvent.click(await badge(popup, 8));
    expect([popup.querySelector("[data-pull-request-panel]"), popup.querySelector("[data-pull-request-check]") !== null]).toEqual([null, true]);
  });
});

describe("a task whose work landed on a pull request", () => {
  const landed = { kind: "pull-request" as const, url: link(7), number: 7, branch: "b", base: "main", state: "merged" as const };

  it("leaves how it stands to the badge", async () => {
    const { popup } = await open({ [recordKey(7)]: record({ facts: facts({ state: "merged", checks: null }) }) }, { task: { ...task, status: "done", landed }, numbers: [] });
    expect((await badge(popup)).textContent).toBe("PR #7 · Merged");
    expect(popup.querySelector("[data-landed]")).toBeNull();
  });
});
