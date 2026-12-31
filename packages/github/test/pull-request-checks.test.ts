/**
 * A pull request's state and checks, read from a scripted GitHub.
 *
 * Why it matters: "every required check passed" is said only when GitHub's answers prove it. A list
 * that can't be read, a check of the right name from the wrong app, and a head no check has reported
 * on each look like green to a reader that guesses, and a merge would rest on that guess.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import { describe, expect, it } from "vitest";
import { readPullRequest } from "../src/pull-request-checks";

const sha = (n: number) => n.toString(16).padStart(40, "0");
const REQUIRED = ["ci / test", "ci / lint"];

/** GitHub Actions' app id: the app a scripted check run is from unless it says another. */
const ACTIONS = 15368;
/** Classic protection's checks by name alone, as GitHub returns ones any app may report. */
const anyApp = (names: readonly string[]) => names.map((context) => ({ context, app_id: null }));

/** acme/api as the reader sees it, one pull request at a time. */
function scriptedGitHub() {
  const prs = new Map<number, { head: string; state: "open" | "closed" | "merged"; reviews: Array<{ commit_id: string; state: string }>; runs: Array<{ id: number; name: string; head: string; status: string; conclusion: string | null; app: { id: number } }>; statuses: Array<{ context: string; head: string; state: string }> }>();
  let runId = 0;
  /** What the base branch requires: by classic protection, by its rulesets' active rules, and what this token can't read. */
  let classic: Array<{ context: string; app_id: number | null }> = anyApp(REQUIRED);
  let rules: Array<Record<string, unknown>> = [];
  const unreadable = new Set<"branch" | "rules">();
  const pr = (n: number) => {
    if (!prs.has(n)) prs.set(n, { head: sha(n * 100 + 1), state: "open", reviews: [], runs: [], statuses: [] });
    return prs.get(n)!;
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const call = async (_ctx: BlockContext, path: string) => {
    const at = /^\/repos\/acme\/api\/(.+?)(\?.*)?$/.exec(path)?.[1] ?? "";
    let m: RegExpExecArray | null;
    if ((m = /^pulls\/(\d+)$/.exec(at))) {
      const p = pr(Number(m[1]));
      return json({ number: Number(m[1]), head: { sha: p.head }, base: { ref: "main" }, state: p.state === "open" ? "open" : "closed", merged: p.state === "merged" });
    }
    if ((m = /^pulls\/(\d+)\/reviews$/.exec(at))) return json(pr(Number(m[1])).reviews);
    // The branch itself says what classic protection requires, to a token that is no admin's.
    if (at === "branches/main") {
      if (unreadable.has("branch")) return json({ message: "Not Found" }, 404);
      return json({ name: "main", protected: classic.length + rules.length > 0, protection: { enabled: classic.length > 0, required_status_checks: { enforcement_level: classic.length > 0 ? "non_admins" : "off", contexts: classic.map((check) => check.context), checks: classic } } });
    }
    // Only an admin's token reads the protection's own route.
    if (at.startsWith("branches/main/protection")) return json({ message: "Resource not accessible by integration" }, 403);
    // The active rules, a page at a time: a bare list, whatever ruleset each is from.
    if (at === "rules/branches/main") {
      if (unreadable.has("rules")) return json({ message: "Resource not accessible by integration" }, 403);
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
      const last = Math.max(1, rules.length);
      const link = `<https://api.github.com/repos/acme/api/rules/branches/main?per_page=100&page=${last}>; rel="last"`;
      // One rule a page, so a rule past the first page is one a reader can miss.
      return new Response(JSON.stringify(rules.slice(page - 1, page)), { status: 200, headers: { "content-type": "application/json", ...(last > 1 ? { link } : {}) } });
    }
    if ((m = /^commits\/([0-9a-f]{40})\/check-runs$/.exec(at))) {
      // A hundred a page, oldest first, the last page named in `link` as GitHub names it.
      const runs = [...prs.values()].flatMap((p) => p.runs).filter((r) => r.head === m![1]);
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
      const last = Math.max(1, Math.ceil(runs.length / 100));
      const link = `<https://api.github.com/repos/acme/api/commits/${m[1]}/check-runs?per_page=100&page=${last}>; rel="last"`;
      return new Response(JSON.stringify({ total_count: runs.length, check_runs: runs.slice((page - 1) * 100, page * 100) }), { status: 200, headers: { "content-type": "application/json", ...(last > 1 ? { link } : {}) } });
    }
    if ((m = /^commits\/([0-9a-f]{40})\/status$/.exec(at))) {
      // The combined status: each context's latest commit status on the head.
      const latest = new Map([...prs.values()].flatMap((p) => p.statuses).filter((s) => s.head === m![1]).map((s) => [s.context, s]));
      return json({ total_count: latest.size, statuses: [...latest.values()] });
    }
    return json({ message: "Not Found" }, 404);
  };
  return {
    call,
    pr,
    /** What `main` requires from here on: by classic protection (a bare name: from any app), and by rulesets. */
    requires: (by: { classic?: Array<string | { context: string; app_id: number | null }>; rules?: Array<Record<string, unknown>> }) => void ([classic, rules] = [(by.classic ?? []).flatMap((check) => (typeof check === "string" ? anyApp([check]) : [check])), by.rules ?? []]),
    unreadable: (what: "branch" | "rules") => void unreadable.add(what),
    push: (n: number, head: string) => void (pr(n).head = head),
    check: (n: number, name: string, status: "in_progress" | "completed", conclusion: string | null = null, app = ACTIONS) => void pr(n).runs.push({ id: ++runId, name, head: pr(n).head, status, conclusion, app: { id: app } }),
    /** A legacy commit status on the head, as an external CI posts one. */
    status: (n: number, context: string, state: "pending" | "success" | "failure") => void pr(n).statuses.push({ context, head: pr(n).head, state }),
  };
}

/** What the reader says of pull request `n` now. */
const read = (gh: ReturnType<typeof scriptedGitHub>, n: number, withChecks = true) =>
  readPullRequest(gh.call, {} as BlockContext, { owner: "acme", name: "api", number: n }, withChecks);
const checks = async (gh: ReturnType<typeof scriptedGitHub>, n: number) => (await read(gh, n)).checks;

describe("a pull request read from GitHub", () => {
  it("says whether it is open, closed or merged, and whether its current head is reviewed", async () => {
    const gh = scriptedGitHub();
    const first = gh.pr(412).head;
    expect(await read(gh, 412, false)).toEqual({ head: first, state: "open", reviewedHead: false });
    // A review not submitted yet is no review.
    gh.pr(412).reviews.push({ commit_id: first, state: "PENDING" });
    expect((await read(gh, 412, false)).reviewedHead).toBe(false);
    gh.pr(412).reviews.push({ commit_id: first, state: "COMMENTED" });
    expect((await read(gh, 412, false)).reviewedHead).toBe(true);
    // A push: the review is of the head before it.
    gh.push(412, sha(999));
    expect(await read(gh, 412, false)).toEqual({ head: sha(999), state: "open", reviewedHead: false });
    gh.pr(412).state = "closed";
    expect((await read(gh, 412, false)).state).toBe("closed");
    gh.pr(412).state = "merged";
    expect((await read(gh, 412, false)).state).toBe("merged");
  });

  it("throws when GitHub can't be read, rather than answering for a pull request it never saw", async () => {
    const at = { owner: "acme", name: "api", number: 1 };
    await expect(readPullRequest(async () => undefined, {} as BlockContext, at, true)).rejects.toThrow(/no GitHub token/);
    await expect(readPullRequest(async () => new Response("", { status: 502 }), {} as BlockContext, at, true)).rejects.toThrow(/answered 502/);
  });

  it("is green only once every required check has passed", async () => {
    const gh = scriptedGitHub();
    gh.check(412, "ci / test", "completed", "success");
    expect(await checks(gh, 412)).toBe("running");
    gh.check(412, "ci / lint", "in_progress");
    expect(await checks(gh, 412)).toBe("running");
    gh.check(412, "ci / lint", "completed", "success");
    expect(await checks(gh, 412)).toBe("green");
  });

  it.each([
    ["the branch, so its classic protection", (gh: ReturnType<typeof scriptedGitHub>) => (gh.requires({}), gh.unreadable("branch"))],
    ["the branch's rules", (gh: ReturnType<typeof scriptedGitHub>) => (gh.requires({}), gh.unreadable("rules"))],
    // The rule gates the merge on a workflow it names by file, not by check: nothing on the head says it reported.
    ["which checks a required workflow reports", (gh: ReturnType<typeof scriptedGitHub>) => gh.requires({ rules: [{ type: "workflows", parameters: { workflows: [{ path: ".github/workflows/ci.yml", repository_id: 1 }] } }] })],
  ])("is unknown when it can't read %s, though every run so far passed", async (_what, arrange) => {
    const gh = scriptedGitHub();
    arrange(gh);
    // Lint finished first; the tests haven't registered a run yet.
    gh.check(415, "ci / lint", "completed", "success");
    expect(await checks(gh, 415)).toBe("unknown");
  });

  it("needs the checks a ruleset requires, wherever in the rules it is, beside the ones classic protection does", async () => {
    const gh = scriptedGitHub();
    gh.requires({ classic: ["ci / test"], rules: [{ type: "deletion" }, { type: "required_status_checks", parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: "ci / lint", integration_id: ACTIONS }] } }] });
    // Classic protection's one check passed; the ruleset's hasn't reported.
    gh.check(419, "ci / test", "completed", "success");
    expect(await checks(gh, 419)).toBe("running");
    gh.check(419, "ci / lint", "completed", "success");
    // A check nobody requires doesn't hold it.
    gh.check(419, "nightly", "completed", "failure");
    expect(await checks(gh, 419)).toBe("green");
  });

  it.each([
    ["a ruleset", { rules: [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "ci", integration_id: 123 }] } }] }],
    ["classic protection", { classic: [{ context: "ci", app_id: 123 }] }],
  ])("takes a check %s requires of one app from that app alone: another app's run, or a commit status, under its name is no proof", async (_what, required) => {
    const gh = scriptedGitHub();
    gh.requires(required);
    // Only others have reported it: a status names no app, so whose it is can't be told.
    gh.check(421, "ci", "completed", "success", 456);
    gh.status(421, "ci", "success");
    expect(await checks(gh, 421)).toBe("unknown");
    // The app it is required of failed it, and the other app's newer run is green.
    gh.check(421, "ci", "completed", "failure", 123);
    gh.check(421, "ci", "completed", "success", 456);
    expect(await checks(gh, 421)).toBe("red");
    // That app's re-run passed; another app's failure of the name isn't the required one.
    gh.check(421, "ci", "completed", "success", 123);
    gh.check(421, "ci", "completed", "failure", 456);
    expect(await checks(gh, 421)).toBe("green");
  });

  it.each([
    ["-1", { rules: [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "ci", integration_id: -1 }] } }] }],
    ["null", { classic: [{ context: "ci", app_id: null }] }],
    ["no required check", {}],
  ])("with %s for the app, any app's run counts, and one app's green doesn't hide another's failure", async (_what, required) => {
    const gh = scriptedGitHub();
    gh.requires(required);
    gh.check(422, "ci", "completed", "failure", 123);
    gh.check(422, "ci", "completed", "success", 456);
    expect(await checks(gh, 422)).toBe("red");
    gh.check(422, "ci", "completed", "success", 123);
    expect(await checks(gh, 422)).toBe("green");
  });

  it("counts every check on the head when nothing is required, and never calls a head no check has reported on green", async () => {
    const gh = scriptedGitHub();
    // A ruleset that requires no check, as a repository with a merge queue only has.
    gh.requires({ rules: [{ type: "merge_queue", parameters: {} }] });
    // Nothing has reported: CI may not have started.
    expect(await checks(gh, 420)).toBe("running");
    gh.check(420, "ci / test", "completed", "failure");
    gh.status(420, "preview", "pending");
    expect(await checks(gh, 420)).toBe("red");
    gh.check(420, "ci / test", "completed", "success");
    expect(await checks(gh, 420)).toBe("running");
    gh.status(420, "preview", "success");
    expect(await checks(gh, 420)).toBe("green");
  });

  it("reads every page of the head's check runs: a required check's latest run past the first hundred decides", async () => {
    const gh = scriptedGitHub();
    gh.check(416, "ci / test", "completed", "success");
    gh.check(416, "ci / lint", "completed", "success");
    for (let n = 0; n < 98; n += 1) gh.check(416, `matrix / ${n}`, "completed", "success");
    expect(await checks(gh, 416)).toBe("green");
    gh.check(416, "ci / test", "completed", "failure");
    expect(await checks(gh, 416)).toBe("red");
  });

  it("reads a required check that is a commit status, not a check run, and needs both to pass when GitHub reports both", async () => {
    const gh = scriptedGitHub();
    gh.check(417, "ci / test", "completed", "success");
    gh.status(417, "ci / lint", "pending");
    expect(await checks(gh, 417)).toBe("running");
    gh.status(417, "ci / lint", "success");
    gh.status(417, "ci / test", "failure");
    expect(await checks(gh, 417)).toBe("red");
    gh.status(417, "ci / test", "success");
    expect(await checks(gh, 417)).toBe("green");
  });
});
