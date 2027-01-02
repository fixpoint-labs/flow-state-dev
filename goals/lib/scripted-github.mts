/**
 * A scripted GitHub: the REST calls Workstation's host and the scripted harness make, answered from
 * memory and a local bare repository, with no account and no network.
 *
 * Two accounts by token: the operator, who reviews and merges, and the coding agents', who opens. A
 * pull request's head is its branch's tip in the bare repository, so a push is a real push. No check
 * reports until the run says so (`check`), so the run decides whether anything follows a push.
 * Reviews, the merge, a close and a reopen are the run's to make too, as whoever it names, and so are
 * someone else's pull request and their commit on `main`, which git itself says conflicts or not. The
 * app reads a pull request's files and posts a review of its own, as the account whose token it sends.
 * `bin/` holds the `gh` a run's own commands reach, and the `ssh` git does: both go first on `PATH`.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "acme/app";
const OPERATOR = "goal-operator";
/** Who opens a pull request the app had no part in. */
const STRANGER = "goal-stranger";
const LOGINS: Record<string, string> = { "operator-token": OPERATOR, "agent-token": "goal-agent" };

type Row = Record<string, any>;
interface Pull {
  number: number;
  title: string;
  branch: string;
  by: string;
  state: "open" | "closed";
  draft: boolean;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  closedBy: string | null;
  head: string;
  reviews: Row[];
  /** What its timeline says of its state: each close and reopen. */
  timeline: Row[];
}

/** What a reviewer says with a review. */
type ReviewState = "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED";

export interface ScriptedGitHub {
  /** The repository's full name, `owner/name`. */
  readonly repo: string;
  /** Where its REST API answers: `http://127.0.0.1:<port>`. */
  readonly api: string;
  /** The git config that sends the repository's https address to the local bare one. */
  readonly gitconfig: string;
  /** The folder that holds the scripted `gh`, for `PATH`. */
  readonly bin: string;
  /** The operator's login. */
  readonly operator: string;
  readonly operatorToken: string;
  readonly agentToken: string;
  /** Pull request `n` as GitHub has it: its state, its head, its reviews. */
  pull(n: number): Readonly<Pull>;
  pulls(): readonly Readonly<Pull>[];
  /** Report `name` on commit `sha`: running without a conclusion. A second report updates the run. */
  check(sha: string, name: string, conclusion?: "success" | "failure"): void;
  /** Post a review on pull request `n`'s head as `by`, saying `body`. */
  review(n: number, by: string, state: ReviewState, body?: string): void;
  /** Open a pull request that puts `files` on a branch of their own, as a stranger to the app does. @returns its number. */
  openOutside(title: string, files: Record<string, string>): number;
  /** Mark draft `n` ready for review. */
  ready(n: number): void;
  /** What `file` says on pull request `n`'s latest commit. */
  fileOn(n: number, file: string): string;
  /** Merge pull request `n`, as its owner does. */
  merge(n: number): void;
  /** Put `files` on `main` in one commit, as someone else's merge does. */
  pushToMain(files: Record<string, string>): void;
  /** Close pull request `n` without merging it. */
  closeUnmerged(n: number): void;
  reopen(n: number): void;
  /** Answer every read of pull request `n` as GitHub does for an account that can't see it, from now on. */
  hide(n: number): void;
  close(): void;
}

/**
 * Start it under `dir`, its `main` holding `files` and requiring the checks `required`. A pull request
 * whose title `mergedAtOnce` picks is merged in the same moment it is opened.
 */
export async function scriptedGitHub(dir: string, required: readonly string[], files: Record<string, string>, mergedAtOnce: (title: string) => boolean = () => false): Promise<ScriptedGitHub> {
  const bare = join(dir, `${REPO}.git`);
  const seed = join(dir, "seed");
  mkdirSync(bare, { recursive: true });
  mkdirSync(seed, { recursive: true });
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  git(bare, "init", "-q", "--bare", "-b", "main");
  git(seed, "init", "-q", "-b", "main");
  const commitFiles = (changes: Record<string, string>, message: string) => {
    for (const [name, text] of Object.entries(changes)) {
      mkdirSync(join(seed, name, ".."), { recursive: true });
      writeFileSync(join(seed, name), text);
    }
    git(seed, "add", "-A");
    git(seed, "commit", "-q", "-m", message);
  };
  commitFiles(files, "start");
  git(seed, "push", "-q", bare, "main:main");

  const now = () => `${new Date().toISOString().slice(0, 19)}Z`;
  const pulls: Pull[] = [];
  const hidden = new Set<number>();
  const runs: Array<{ id: number; sha: string; name: string; startedAt: string; completedAt: string | null; conclusion: string | null }> = [];
  let ids = 1_000;
  const tip = (branch: string) => {
    try {
      return git(bare, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`);
    } catch {
      return "";
    }
  };
  /** Read each open pull request's head from its branch. */
  const refresh = () => {
    for (const pull of pulls) {
      const head = pull.state === "open" ? tip(pull.branch) : "";
      if (head !== "" && head !== pull.head) [pull.head, pull.updatedAt] = [head, now()];
    }
  };

  const user = (login: string) => ({ login, type: "User" });
  let api = "";
  const url = (n: number) => `https://github.com/${REPO}/pull/${n}`;
  const repository = { full_name: REPO, name: "app", private: false, default_branch: "main", owner: { login: "acme" }, url: `https://api.github.com/repos/${REPO}` };
  /** Whether a merge into `main` is clean, as GitHub says it of an open pull request. */
  const mergeable = (p: Pull): boolean | null => {
    if (p.state !== "open") return null;
    try {
      git(bare, "merge-tree", "--write-tree", "main", p.head);
      return true;
    } catch {
      return false;
    }
  };
  /** Each file the pull request changes, with its diff, as GitHub lists them. */
  const filesOf = (p: Pull): Row[] =>
    git(bare, "diff", "--name-status", "--no-renames", `main...${p.head}`)
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [status, filename] = line.split("\t") as [string, string];
        const diff = git(bare, "diff", "--no-renames", `main...${p.head}`, "--", filename);
        return { filename, status: { A: "added", D: "removed" }[status] ?? "modified", patch: diff.slice(diff.indexOf("\n@@") + 1) };
      });
  const pullJson = (p: Pull) => ({
    number: p.number, html_url: url(p.number), title: p.title, body: "", draft: p.draft, labels: [], changed_files: git(bare, "diff", "--name-only", `main...${p.head}`).split("\n").filter(Boolean).length,
    state: p.state, mergeable: mergeable(p), merged: p.mergedAt !== null, merged_at: p.mergedAt, closed_at: p.state === "closed" ? p.updatedAt : null,
    created_at: p.createdAt, updated_at: p.updatedAt, user: user(p.by), author_association: "COLLABORATOR",
    head: { ref: p.branch, sha: p.head, repo: repository }, base: { ref: "main", sha: tip("main"), repo: repository },
  });
  const issueJson = (p: Pull) => ({ ...pullJson(p), pull_request: { url: `https://api.github.com/repos/${REPO}/pulls/${p.number}`, merged_at: p.mergedAt }, closed_by: p.closedBy === null ? null : user(p.closedBy) });
  const runJson = (run: (typeof runs)[number]) => ({
    id: run.id, name: run.name, head_sha: run.sha, status: run.conclusion === null ? "in_progress" : "completed", conclusion: run.conclusion,
    started_at: run.startedAt, completed_at: run.completedAt, html_url: `https://github.com/${REPO}/runs/${run.id}`,
    app: { slug: "github-actions", type: "Bot", login: "github-actions[bot]" }, check_suite: { id: run.id + 500_000 },
  });
  /** `now()`, moved past pull request `p`'s last change: GitHub's times are whole seconds, and two changes must not share one. */
  const changed = (p: Pull) => (p.updatedAt = `${new Date(Math.max(Date.now(), Date.parse(p.updatedAt) + 1_000)).toISOString().slice(0, 19)}Z`);
  const review = (p: Pull, by: string, sha: string, state: ReviewState, body: string) => {
    const id = ++ids;
    p.reviews.push({ user: user(by), author_association: "COLLABORATOR", commit_id: sha, id, body, state, submitted_at: changed(p), html_url: `${url(p.number)}#pullrequestreview-${id}` });
  };
  const close = (p: Pull, merged: boolean) => {
    const at = changed(p);
    if (merged) git(bare, "update-ref", `refs/heads/merged/${p.number}`, p.head);
    [p.state, p.mergedAt, p.closedBy] = ["closed", merged ? at : null, OPERATOR];
    p.timeline.push({ event: "closed", id: ++ids, created_at: at, actor: user(OPERATOR) });
  };

  const answer = (method: string, path: string, body: Row, login: string): [number, unknown] => {
    refresh();
    if (path === "/user") return [200, user(login)];
    const at = path.startsWith(`/repos/${REPO}`) ? path.slice(`/repos/${REPO}`.length).split("?")[0]! : undefined;
    const query = new URLSearchParams(path.split("?")[1] ?? "");
    if (at === undefined) return [404, { message: "Not Found" }];
    if (at === "") return [200, repository];
    if (at === "/pulls" && method === "POST") {
      const branch = String(body.head).split(":").pop()!;
      const open = pulls.find((p) => p.branch === branch && p.state === "open");
      if (open !== undefined) return [422, { message: `a pull request for branch "${branch}" into branch "main" already exists:\n${url(open.number)}` }];
      pulls.push({ number: pulls.length + 1, title: String(body.title), branch, by: login, state: "open", draft: body.draft === true, createdAt: now(), updatedAt: now(), mergedAt: null, closedBy: null, head: tip(branch), reviews: [], timeline: [] });
      refresh();
      if (mergedAtOnce(String(body.title))) close(pulls.at(-1)!, true);
      return [201, pullJson(pulls.at(-1)!)];
    }
    if (at === "/pulls") {
      const head = query.get("head")?.split(":").pop();
      return [200, pulls.filter((p) => (head === undefined || p.branch === head) && (query.get("state") === "all" || p.state === "open")).map(pullJson)];
    }
    // The whole repository, as a follow of it reads: everything as an issue, and what happened to each.
    if (at === "/issues") return [200, pulls.map(issueJson)];
    if (at === "/issues/comments" || at === "/pulls/comments") return [200, []];
    if (at === "/issues/events") return [200, pulls.flatMap((p) => p.timeline.map((event): Row => ({ ...event, issue: issueJson(p) }))).sort((a, b) => b.id - a.id).slice(0, 100)];
    let m = /^\/(pulls|issues)\/(\d+)(?:\/(.+))?$/.exec(at);
    if (m !== null) {
      const p = pulls[Number(m[2]) - 1];
      if (p === undefined || hidden.has(p.number)) return [404, { message: "Not Found" }];
      const [, kind, , rest] = m;
      if (rest === undefined) return [200, kind === "pulls" ? pullJson(p) : issueJson(p)];
      if (rest === "reviews" && method === "POST") {
        const state = ({ APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED" } as const)[String(body.event) as "APPROVE"] ?? "COMMENTED";
        review(p, login, String(body.commit_id ?? p.head), state, String(body.body ?? ""));
        return [200, p.reviews.at(-1)!];
      }
      if (rest === "reviews") return [200, p.reviews];
      if (rest === "files") return [200, filesOf(p)];
      if (rest === "comments") return [200, []];
      if (rest === "timeline") return [200, p.timeline];
    }
    m = /^\/commits\/([0-9a-f]{40})\/(check-runs|check-suites|status)$/.exec(at);
    if (m !== null) {
      const on = runs.filter((run) => run.sha === m![1]);
      if (m[2] === "status") return [200, { state: "pending", statuses: [] }];
      if (m[2] === "check-runs") return [200, { total_count: on.length, check_runs: on.map(runJson) }];
      const from = pulls.find((p) => p.head === m![1]);
      return [200, { check_suites: from === undefined ? [] : on.map((run) => ({ id: run.id + 500_000, pull_requests: [{ number: from.number, head: { ref: from.branch, repo: { url: repository.url } } }] })) }];
    }
    if (at === "/actions/runs") {
      return [200, { workflow_runs: runs.filter((run) => run.sha === query.get("head_sha")).map((run) => ({ id: run.id, check_suite_id: run.id + 500_000, head_repository: repository })) }];
    }
    // What `main` requires, as the branch itself says it, its rules, and classic protection's own route.
    const requires = { enforcement_level: "non_admins", contexts: required, checks: required.map((context) => ({ context, app_id: null })) };
    if (at === "/branches/main") return [200, { name: "main", protected: true, protection: { enabled: true, required_status_checks: requires } }];
    if (at === "/rules/branches/main") return [200, []];
    if (at === "/branches/main/protection/required_status_checks") return [200, requires];
    if (/^\/collaborators\/[^/]+\/permission$/.test(at)) return [200, { permission: "admin", role_name: "admin" }];
    m = /^\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(at);
    if (m !== null) {
      const contains = (a: string, b: string) => {
        try {
          git(bare, "merge-base", "--is-ancestor", b, a);
          return true;
        } catch {
          return false;
        }
      };
      return [200, { status: m[1] === m[2] ? "identical" : contains(m[1]!, m[2]!) ? "behind" : "ahead" }];
    }
    return [404, { message: "Not Found" }];
  };

  const read = async (req: IncomingMessage) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    return text === "" ? {} : (JSON.parse(text) as Row);
  };
  const server = createServer(async (req, res) => {
    const token = (req.headers.authorization ?? "").replace(/^(Bearer|token) /, "");
    const login = LOGINS[token];
    let [status, body]: [number, unknown] = [401, { message: "Bad credentials" }];
    try {
      if (login !== undefined) [status, body] = answer(req.method ?? "GET", req.url ?? "/", await read(req), login);
    } catch (error) {
      [status, body] = [500, { message: String(error) }];
    }
    const text = JSON.stringify(body);
    const etag = `"${createHash("sha1").update(text).digest("hex")}"`;
    if (status === 200 && req.headers["if-none-match"] === etag) return void res.writeHead(304, { etag }).end();
    res.writeHead(status, { "content-type": "application/json", ...(status === 200 ? { etag } : {}) }).end(text);
  });
  await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
  api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // The stub names its address itself: the host hands its children only the variables it lists.
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, "gh"),
    `#!${process.execPath}
const args = process.argv.slice(2);
const flag = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const call = async (method, path, body) => {
  const res = await fetch(${JSON.stringify(api)} + "/" + path, { method, headers: { authorization: "Bearer " + (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "") }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  if (!res.ok) { process.stderr.write("gh: " + (JSON.parse(text).message ?? text) + " (HTTP " + res.status + ")\\n"); process.exit(1); }
  return text;
};
(async () => {
  if (args[0] === "pr" && args[1] === "create") return process.stdout.write(JSON.parse(await call("POST", "repos/${REPO}/pulls", { title: flag("--title"), head: flag("--head"), base: flag("--base"), draft: args.includes("--draft") })).html_url + "\\n");
  // How the harness asks whether a run already pushed its work to a pull request of its own.
  if (args[0] === "pr" && args[1] === "list") return process.stdout.write(JSON.stringify(JSON.parse(await call("GET", "repos/${REPO}/pulls?state=open&head=acme:" + flag("--head"))).map((pr) => ({ number: pr.number, url: pr.html_url, baseRefName: pr.base.ref, isCrossRepository: false, headRefOid: pr.head.sha }))));
  if (args[0] === "api" && !args.includes("-X") && !args.includes("--method")) return process.stdout.write(await call("GET", args.at(-1).replace(/^\\//, "")));
  process.stderr.write("stub gh: unexpected call " + args.join(" ") + "\\n");
  process.exit(1);
})();
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  // Git reaches the repository's https address in the bare one, whoever pushes and as which account: by
  // ssh, through a stub, so its address still names GitHub, which is how the harness knows to ask about pull requests.
  const ssh = fileURLToPath(new URL("./github-stub/bin/ssh", import.meta.url));
  writeFileSync(join(bin, "ssh"), `#!/bin/sh\nGOAL_SSH_ROOT='${dir}' exec '${process.execPath}' '${ssh}' "$@"\n`, { mode: 0o755 });
  const gitconfig = `[url "git@github.com:${REPO}.git"]\n\tinsteadOf = https://github.com/${REPO}.git\n[user]\n\tname = goal\n\temail = goal@example.com\n`;
  return {
    repo: REPO, api, gitconfig, bin, operator: OPERATOR, operatorToken: "operator-token", agentToken: "agent-token",
    pull: (n) => (refresh(), pulls[n - 1]!),
    pulls: () => (refresh(), pulls),
    check: (sha, name, conclusion) => {
      let run = runs.find((r) => r.sha === sha && r.name === name);
      if (run === undefined) runs.push((run = { id: ++ids, sha, name, startedAt: now(), completedAt: null, conclusion: null }));
      if (conclusion !== undefined) [run.conclusion, run.completedAt] = [conclusion, now()];
    },
    review: (n, by, state, body = "") => (refresh(), review(pulls[n - 1]!, by, pulls[n - 1]!.head, state, body)),
    openOutside: (title, files) => {
      const branch = `outside-${++ids}`;
      git(seed, "switch", "-q", "-c", branch, "main");
      commitFiles(files, title);
      git(seed, "push", "-q", bare, `${branch}:${branch}`);
      git(seed, "switch", "-q", "main");
      pulls.push({ number: pulls.length + 1, title, branch, by: STRANGER, state: "open", draft: false, createdAt: now(), updatedAt: now(), mergedAt: null, closedBy: null, head: tip(branch), reviews: [], timeline: [] });
      return pulls.length;
    },
    ready: (n) => {
      const p = pulls[n - 1]!;
      p.draft = false;
      p.timeline.push({ event: "ready_for_review", id: ++ids, created_at: changed(p), actor: user(OPERATOR) });
    },
    fileOn: (n, file) => (refresh(), `${git(bare, "show", `${pulls[n - 1]!.head}:${file}`)}\n`),
    merge: (n) => (refresh(), close(pulls[n - 1]!, true)),
    pushToMain: (files) => {
      commitFiles(files, "someone else's change");
      git(seed, "push", "-q", bare, "main:main");
    },
    closeUnmerged: (n) => (refresh(), close(pulls[n - 1]!, false)),
    reopen: (n) => {
      const p = pulls[n - 1]!;
      [p.state, p.closedBy] = ["open", null];
      p.timeline.push({ event: "reopened", id: ++ids, created_at: changed(p), actor: user(OPERATOR) });
    },
    hide: (n) => void hidden.add(n),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
