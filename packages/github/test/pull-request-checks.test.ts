/**
 * A pull request's checks, read from a scripted GitHub.
 *
 * Why it matters: "every required check passed" is said only when GitHub's answers prove it. A list
 * that can't be read, a check of the right name from the wrong app, and a head no check has reported
 * on each look like green to a reader that guesses, and a merge would rest on that guess.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import { describe, expect, it } from "vitest";
import { checksOf } from "../src/pull-request-checks";

const sha = (n: number) => n.toString(16).padStart(40, "0");
const REQUIRED = ["ci / test", "ci / lint"];

/** GitHub Actions' app id: the app a scripted check run is from unless it says another. */
const ACTIONS = 15368;
/** Classic protection's checks by name alone, as GitHub returns ones any app may report. */
const anyApp = (names: readonly string[]) => names.map((context) => ({ context, app_id: null }));

/** acme/api as the reader sees it, one pull request at a time. */
function scriptedGitHub() {
  const prs = new Map<number, { head: string; runs: Array<{ id: number; name: string; head: string; status: string; conclusion: string | null; app: { id: number; slug?: string }; check_suite?: { id: number } }>; statuses: Array<{ context: string; head: string; state: string }> }>();
  let runId = 0;
  /** The workflow runs on a head, each with the check suite its jobs report in. */
  const workflowRuns: Array<{ id: number; head_sha: string; workflow_id: number; event: string; head_repository: { id: number } | null; head_branch: string; check_suite_id: number; status: string; conclusion: string | null; run_started_at: string; pull_requests: Array<{ number: number }> }> = [];
  /** When the next attempt starts, a minute after the last. */
  const nextStart = (() => {
    let minute = 0;
    return () => new Date(Date.UTC(2027, 0, 1, 0, minute++)).toISOString();
  })();
  /** What the base branch requires: by classic protection, by its rulesets' active rules, and what this token can't read. */
  let classic: Array<{ context: string; app_id: number | null }> = anyApp(REQUIRED);
  let rules: Array<Record<string, unknown>> = [];
  const unreadable = new Set<"branch" | "rules" | "actions">();
  const pr = (n: number) => {
    if (!prs.has(n)) prs.set(n, { head: sha(n * 100 + 1), runs: [], statuses: [] });
    return prs.get(n)!;
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const call = async (_ctx: BlockContext, path: string) => {
    const at = /^\/repos\/acme\/api\/(.+?)(\?.*)?$/.exec(path)?.[1] ?? "";
    let m: RegExpExecArray | null;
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
    if (at === "actions/runs") {
      if (unreadable.has("actions")) return json({ message: "Resource not accessible by personal access token" }, 403);
      return json({ workflow_runs: workflowRuns.filter((run) => run.head_sha === /[?&]head_sha=([0-9a-f]{40})/.exec(path)?.[1]) });
    }
    return json({ message: "Not Found" }, 404);
  };
  return {
    call,
    pr,
    /** What `main` requires from here on: by classic protection (a bare name: from any app), and by rulesets. */
    requires: (by: { classic?: Array<string | { context: string; app_id: number | null }>; rules?: Array<Record<string, unknown>> }) => void ([classic, rules] = [(by.classic ?? []).flatMap((check) => (typeof check === "string" ? anyApp([check]) : [check])), by.rules ?? []]),
    unreadable: (what: "branch" | "rules" | "actions") => void unreadable.add(what),
    check: (n: number, name: string, status: "in_progress" | "completed", conclusion: string | null = null, app = ACTIONS) => void pr(n).runs.push({ id: ++runId, name, head: pr(n).head, status, conclusion, app: { id: app } }),
    /** A GitHub Actions workflow started on the head: its later jobs, and how it ended, are the returned calls. */
    workflow: (n: number, { workflow = 1, event = "pull_request", from = 1, pulls = [n] }: { workflow?: number; event?: string; from?: number | null; pulls?: number[] } = {}) => {
      const suite = 9_000 + workflowRuns.length;
      const run = { id: suite, head_sha: pr(n).head, workflow_id: workflow, event, head_repository: from === null ? null : { id: from }, head_branch: "fix", check_suite_id: suite, status: "in_progress", conclusion: null as string | null, run_started_at: nextStart(), pull_requests: pulls.map((number) => ({ number })) };
      workflowRuns.push(run);
      return {
        job: (name: string, conclusion: string | null) => void pr(n).runs.push({ id: ++runId, name, head: pr(n).head, status: conclusion === null ? "in_progress" : "completed", conclusion, app: { id: ACTIONS, slug: "github-actions" }, check_suite: { id: suite } }),
        ends: (conclusion: string) => void Object.assign(run, { status: "completed", conclusion }),
        /** Re-run: the same run and suite, whose jobs report again. */
        reruns: () => void Object.assign(run, { status: "in_progress", conclusion: null, run_started_at: nextStart() }),
      };
    },
    /** A legacy commit status on the head, as an external CI posts one. */
    status: (n: number, context: string, state: "pending" | "success" | "failure") => void pr(n).statuses.push({ context, head: pr(n).head, state }),
  };
}

/** What the reader says of pull request `n`'s checks now. */
const checks = (gh: ReturnType<typeof scriptedGitHub>, n: number) => checksOf(gh.call, {} as BlockContext, "/repos/acme/api", gh.pr(n).head, "main");

describe("a pull request's checks, read from GitHub", () => {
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

  // FIX-3566: closed and reopened on one commit, GitHub cancels the workflow run and starts another.
  describe("once a newer run of the same workflow replaces a failed one on the head", () => {
    const reopened = (required: string[]) => {
      const gh = scriptedGitHub();
      gh.requires({ classic: required });
      const old = gh.workflow(430);
      old.job("unit", "cancelled");
      old.job("ci / test", "failure");
      old.ends("cancelled");
      return gh;
    };

    it.each([["a required check", ["ci / test"]], ["every check, when none is required", []]])("reads as running, for %s, until the newer run ends", async (_what, required) => {
      const gh = reopened(required);
      expect(await checks(gh, 430)).toBe("red");
      // Queued: it has reported no job yet.
      const next = gh.workflow(430);
      expect(await checks(gh, 430)).toBe("running");
      next.job("unit", "success");
      expect(await checks(gh, 430)).toBe("running");
      next.job("ci / test", "success");
      next.ends("success");
      expect(await checks(gh, 430)).toBe("green");
    });

    it("is red again when the newer run fails, and never hides another workflow's or another event's failure", async () => {
      const gh = reopened(["ci / test"]);
      gh.workflow(430, { workflow: 2 });
      gh.workflow(430, { event: "push" });
      expect(await checks(gh, 430)).toBe("red");
      gh.workflow(430).job("ci / test", "failure");
      expect(await checks(gh, 430)).toBe("red");
    });

    it.each([["going", false], ["ended", true]])("isn't replaced by a fork's run on the same commit and branch name, %s", async (_what, ended) => {
      const gh = reopened([]);
      gh.check(430, "preview", "completed", "success");
      for (const from of [2, null]) {
        const fork = gh.workflow(430, { from });
        if (ended) fork.ends("success");
      }
      expect(await checks(gh, 430)).toBe("red");
    });

    it("counts an older run that was re-run after the newer one passed: its failure is the later answer", async () => {
      const gh = scriptedGitHub();
      gh.requires({});
      const old = gh.workflow(430);
      old.job("unit", "failure");
      old.ends("failure");
      const next = gh.workflow(430);
      next.job("unit", "success");
      next.ends("success");
      expect(await checks(gh, 430)).toBe("green");
      old.reruns();
      old.job("unit", "failure");
      old.ends("failure");
      expect(await checks(gh, 430)).toBe("red");
    });

    it.each([["each run names its own", [[430], [431]]], ["both runs name both", [[430, 431], [430, 431]]]])("keeps the failure when the branch has two pull requests and %s", async (_what, [first, second]) => {
      const gh = scriptedGitHub();
      gh.requires({});
      const old = gh.workflow(430, { pulls: first });
      old.job("migrations", "failure");
      old.ends("failure");
      const other = gh.workflow(430, { pulls: second });
      other.job("unit", "success");
      other.ends("success");
      expect(await checks(gh, 430)).toBe("red");
    });

    it("keeps the failure when it can't read the workflow runs", async () => {
      const gh = reopened(["ci / test"]);
      gh.workflow(430);
      gh.unreadable("actions");
      expect(await checks(gh, 430)).toBe("red");
    });
  });

  it("counts every check on the head when nothing is required, and says there are none while nothing has reported", async () => {
    const gh = scriptedGitHub();
    // A ruleset that requires no check, as a repository with a merge queue only has.
    gh.requires({ rules: [{ type: "merge_queue", parameters: {} }] });
    expect(await checks(gh, 420)).toBe("none");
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
