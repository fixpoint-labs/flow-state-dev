/**
 * A scripted GitHub: the REST calls Teammates' host and the scripted harness make, answered from
 * memory and a local bare repository, with no account and no network.
 *
 * Two accounts by token: the operator, who reviews and merges, and the coding agents', who opens. A
 * pull request's head is its branch's tip in the bare repository, so a push is a real push. No check
 * reports until the run says so (`check`), so the run decides whether anything follows a push.
 * `bin/` holds the `gh` a run's own commands reach.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

const REPO = "acme/app";
const LOGINS: Record<string, string> = { "operator-token": "goal-operator", "agent-token": "goal-agent" };

type Row = Record<string, any>;
interface Pull {
  number: number;
  title: string;
  branch: string;
  by: string;
  state: "open" | "closed";
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  closedBy: string | null;
  head: string;
  reviews: Row[];
  /** Comments on its conversation, not on a line. */
  comments: Row[];
}

export interface ScriptedGitHub {
  /** The repository's full name, `owner/name`. */
  readonly repo: string;
  /** Where its REST API answers: `http://127.0.0.1:<port>`. */
  readonly api: string;
  /** The git config that sends the repository's https address to the local bare one. */
  readonly gitconfig: string;
  /** The repository's ssh address, which the `ssh` in `bin` answers from `bare`. */
  readonly remote: string;
  /** The bare repository on disk. */
  readonly bare: string;
  /** The folder that holds the scripted `gh`, for `PATH`. */
  readonly bin: string;
  /** The operator's login. */
  readonly operator: string;
  readonly operatorToken: string;
  readonly agentToken: string;
  /** Pull request `n` as GitHub has it: its state, its head, its reviews. */
  pull(n: number): Readonly<Pull>;
  pulls(): readonly Readonly<Pull>[];
  /** Every commit pull request `n` has, oldest first: each is one push of the scripted harness. */
  heads(n: number): string[];
  /** Report `name` on commit `sha`: running without a conclusion. A second report updates the run. */
  check(sha: string, name: string, conclusion?: "success" | "failure"): void;
  /** Post a review on pull request `n`'s head as the operator. */
  review(n: number, body: string): void;
  /** Merge pull request `n`, as its owner does. */
  merge(n: number): void;
  close(): void;
}

/** Start it under `dir`, its `main` holding `files` and requiring the checks `required`. */
export async function scriptedGitHub(dir: string, required: readonly string[], files: Record<string, string>): Promise<ScriptedGitHub> {
  const bare = join(dir, `${REPO}.git`);
  const seed = join(dir, "seed");
  mkdirSync(bare, { recursive: true });
  mkdirSync(seed, { recursive: true });
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  git(bare, "init", "-q", "--bare", "-b", "main");
  git(seed, "init", "-q", "-b", "main");
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(seed, name, ".."), { recursive: true });
    writeFileSync(join(seed, name), text);
  }
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "start");
  git(seed, "push", "-q", bare, "main:main");

  const now = () => `${new Date().toISOString().slice(0, 19)}Z`;
  const pulls: Pull[] = [];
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
    number: p.number, html_url: url(p.number), title: p.title, body: "", draft: false, labels: [], changed_files: filesOf(p).length,
    state: p.state, merged: p.mergedAt !== null, merged_at: p.mergedAt, closed_at: p.state === "closed" ? p.updatedAt : null,
    created_at: p.createdAt, updated_at: p.updatedAt, user: user(p.by), author_association: "COLLABORATOR",
    head: { ref: p.branch, sha: p.head, repo: repository }, base: { ref: "main", sha: tip("main"), repo: repository },
  });
  const runJson = (run: (typeof runs)[number]) => ({
    id: run.id, name: run.name, head_sha: run.sha, status: run.conclusion === null ? "in_progress" : "completed", conclusion: run.conclusion,
    started_at: run.startedAt, completed_at: run.completedAt, html_url: `https://github.com/${REPO}/runs/${run.id}`,
    app: { slug: "github-actions", type: "Bot", login: "github-actions[bot]" }, check_suite: { id: run.id + 500_000 },
  });
  const review = (p: Pull, by: string, sha: string, body: string, event: string) => {
    const id = ++ids;
    p.reviews.push({ id, user: user(by), author_association: "OWNER", commit_id: sha, body, state: ({ APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED" } as Row)[event] ?? "COMMENTED", submitted_at: now(), html_url: `${url(p.number)}#pullrequestreview-${id}` });
    p.updatedAt = now();
    return p.reviews.at(-1)!;
  };
  const merge = (p: Pull, by: string) => {
    git(bare, "update-ref", `refs/heads/merged/${p.number}`, p.head);
    [p.state, p.updatedAt, p.mergedAt, p.closedBy] = ["closed", now(), now(), by];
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
      pulls.push({ number: pulls.length + 1, title: String(body.title), branch, by: login, state: "open", createdAt: now(), updatedAt: now(), mergedAt: null, closedBy: null, head: tip(branch), reviews: [], comments: [] });
      refresh();
      return [201, pullJson(pulls.at(-1)!)];
    }
    if (at === "/pulls") {
      const head = query.get("head")?.split(":").pop();
      return [200, pulls.filter((p) => (head === undefined || p.branch === head) && (query.get("state") === "all" || p.state === "open")).map(pullJson)];
    }
    let m = /^\/(pulls|issues)\/(\d+)(?:\/(.+))?$/.exec(at);
    if (m !== null) {
      const p = pulls[Number(m[2]) - 1];
      if (p === undefined) return [404, { message: "Not Found" }];
      const [, kind, , rest] = m;
      if (rest === undefined) return [200, kind === "pulls" ? pullJson(p) : { ...pullJson(p), pull_request: { url: `${api}${at}` }, closed_by: p.closedBy === null ? null : user(p.closedBy) }];
      if (rest === "reviews" && method === "POST") return [200, review(p, login, body.commit_id ?? p.head, body.body ?? "", body.event ?? "COMMENT")];
      if (rest === "reviews") return [200, p.reviews];
      if (rest === "files") return [200, filesOf(p)];
      if (rest === "comments" && kind === "issues" && method === "POST") {
        const id = ++ids;
        p.comments.push({ id, user: user(login), author_association: "OWNER", body: body.body, created_at: now(), updated_at: now(), html_url: `${url(p.number)}#issuecomment-${id}`, issue_url: `https://api.github.com/repos/${REPO}/issues/${p.number}` });
        p.updatedAt = now();
        return [201, p.comments.at(-1)!];
      }
      if (rest === "comments") return [200, kind === "issues" ? p.comments : []];
      if (rest === "timeline") return [200, p.closedBy === null ? [] : [{ event: "closed", created_at: p.updatedAt, actor: user(p.closedBy) }]];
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
  if (args[0] === "pr" && args[1] === "create") return process.stdout.write(JSON.parse(await call("POST", "repos/${REPO}/pulls", { title: flag("--title"), head: flag("--head"), base: flag("--base") })).html_url + "\\n");
  if (args[0] === "pr" && args[1] === "list") {
    // Which pull requests are open from a branch, as the host asks when a run ends.
    const open = JSON.parse(await call("GET", "repos/${REPO}/pulls?state=open&per_page=100")).filter((pr) => pr.head.ref === flag("--head"));
    return process.stdout.write(JSON.stringify(open.map((pr) => ({ number: pr.number, url: pr.html_url, baseRefName: pr.base.ref, isCrossRepository: false, headRefOid: pr.head.sha }))));
  }
  if (args[0] === "api" && !args.includes("-X") && !args.includes("--method")) return process.stdout.write(await call("GET", args.at(-1).replace(/^\\//, "")));
  process.stderr.write("stub gh: unexpected call " + args.join(" ") + "\\n");
  process.exit(1);
})();
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  // Git reaches the repository by its own GitHub address, which the host reads to know it is on GitHub: an
  // `insteadOf` would show it the bare one's path, and it would look for no pull request.
  writeFileSync(
    join(bin, "ssh"),
    `#!/bin/sh
for last; do :; done
case "$last" in
  git-upload-pack*) exec git upload-pack '${bare}' ;;
  git-receive-pack*) exec git receive-pack '${bare}' ;;
esac
echo "stub ssh: unexpected call $*" >&2
exit 1
`,
  );
  chmodSync(join(bin, "ssh"), 0o755);
  const gitconfig = `[user]\n\tname = goal\n\temail = goal@example.com\n`;
  return {
    repo: REPO, api, gitconfig, remote: `git@github.com:${REPO}.git`, bare, bin, operator: LOGINS["operator-token"]!, operatorToken: "operator-token", agentToken: "agent-token",
    pull: (n) => (refresh(), pulls[n - 1]!),
    pulls: () => (refresh(), pulls),
    heads: (n) => (refresh(), git(bare, "rev-list", "--reverse", `main..${pulls[n - 1]!.head}`).split("\n").filter(Boolean)),
    check: (sha, name, conclusion) => {
      let run = runs.find((r) => r.sha === sha && r.name === name);
      if (run === undefined) runs.push((run = { id: ++ids, sha, name, startedAt: now(), completedAt: null, conclusion: null }));
      if (conclusion !== undefined) [run.conclusion, run.completedAt] = [conclusion, now()];
    },
    review: (n, body) => {
      refresh();
      const p = pulls[n - 1]!;
      review(p, LOGINS["operator-token"]!, p.head, body, "COMMENT");
    },
    merge: (n) => (refresh(), merge(pulls[n - 1]!, LOGINS["operator-token"]!)),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
