/**
 * A GitHub for a rehearsal: the REST calls the closure's run and the packed host make, answered
 * from memory and a local bare repository, with no account and no network. A rehearsal shows the
 * check can pass and can fail; it is never the closure's verdict, which reads GitHub's own record.
 *
 * Two accounts by token (the operator, who merges; the coding agents', who opens and reviews). A
 * pull request's head is its branch's tip in the bare repository, so a push is a real push. Each
 * new head gets one check run, which finishes {@link CI_MS} after it is first seen, red while a file
 * under `goal-work/` says `ci: red`. `bin/` holds the `gh` the host's and a run's own commands reach.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

/** How long a head's check run takes. */
const CI_MS = 8_000;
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
}

export interface ScriptedGitHub {
  readonly repo: string;
  readonly api: string;
  /** The git config that sends the repository's https address to the local bare one. */
  readonly gitconfig: string;
  /** The repository's ssh address, which the `ssh` in `bin` answers from `bare`. */
  readonly remote: string;
  /** The bare repository on disk. */
  readonly bare: string;
  readonly bin: string;
  readonly operatorToken: string;
  readonly agentToken: string;
  close(): void;
}

/** Start it under `dir`, its `main` holding `files`, `check` the one required check. */
export async function scriptedGitHub(dir: string, check: string, files: Record<string, string>): Promise<ScriptedGitHub> {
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
  const runs = new Map<string, { id: number; pull: number; seenAt: number; red: boolean }>();
  let ids = 1_000;
  const tip = (branch: string) => {
    try {
      return git(bare, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`);
    } catch {
      return "";
    }
  };
  /** Read each open pull request's head from its branch, and start its check. */
  const refresh = () => {
    for (const pull of pulls) {
      if (pull.state !== "open") continue;
      const head = tip(pull.branch);
      if (head !== "" && head !== pull.head) [pull.head, pull.updatedAt] = [head, now()];
      if (runs.has(pull.head)) continue;
      let red = false;
      try {
        red = git(bare, "grep", "-l", "^ci: red$", pull.head, "--", "goal-work") !== "";
      } catch {} // git grep exits 1 with no match
      runs.set(pull.head, { id: ++ids, pull: pull.number, seenAt: Date.now(), red });
    }
  };
  const ticking = setInterval(refresh, 1_000);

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
  const runJson = (sha: string) => {
    const run = runs.get(sha);
    if (run === undefined) return [];
    const done = Date.now() - run.seenAt >= CI_MS;
    const at = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;
    return [{ id: run.id, name: check, head_sha: sha, status: done ? "completed" : "in_progress", conclusion: done ? (run.red ? "failure" : "success") : null, started_at: at(run.seenAt), completed_at: done ? at(run.seenAt + CI_MS) : null, html_url: `https://github.com/${REPO}/runs/${run.id}`, app: { slug: "github-actions", type: "Bot", login: "github-actions[bot]" }, check_suite: { id: run.id + 500_000 } }];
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
      pulls.push({ number: pulls.length + 1, title: String(body.title), branch, by: login, state: "open", createdAt: now(), updatedAt: now(), mergedAt: null, closedBy: null, head: tip(branch), reviews: [] });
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
      if (rest === undefined && method === "PATCH") {
        [p.state, p.updatedAt, p.closedBy] = ["closed", now(), login];
        return [200, pullJson(p)];
      }
      if (rest === undefined) return [200, kind === "pulls" ? pullJson(p) : { ...pullJson(p), pull_request: { url: `${api}${at}` }, closed_by: p.closedBy === null ? null : user(p.closedBy) }];
      if (rest === "merge") {
        if (body.sha !== undefined && body.sha !== p.head) return [409, { message: "Head branch was modified" }];
        git(bare, "update-ref", `refs/heads/merged/${p.number}`, p.head);
        [p.state, p.updatedAt, p.mergedAt, p.closedBy] = ["closed", now(), now(), login];
        return [200, { merged: true, sha: p.head }];
      }
      if (rest === "reviews" && method === "POST") {
        const id = ++ids;
        const base = { user: user(login), author_association: "OWNER", commit_id: body.commit_id ?? p.head };
        p.reviews.push({ ...base, id, body: body.body ?? "", state: "COMMENTED", submitted_at: now(), html_url: `${url(p.number)}#pullrequestreview-${id}` });
        p.updatedAt = now();
        return [200, p.reviews.at(-1)];
      }
      if (rest === "commits") return [200, git(bare, "rev-list", "--reverse", `main..${p.head}`).split("\n").filter(Boolean).map((sha) => ({ sha }))];
      if (rest === "reviews") return [200, p.reviews];
      if (rest === "files") return [200, filesOf(p)];
      if (rest === "comments") return [200, []];
      if (rest === "timeline") return [200, p.closedBy === null ? [] : [{ event: "closed", created_at: p.updatedAt, actor: user(p.closedBy) }]];
    }
    m = /^\/commits\/([0-9a-f]{40})\/(check-runs|check-suites|status)$/.exec(at);
    if (m !== null) {
      const run = runs.get(m[1]!);
      if (m[2] === "status") return [200, { statuses: [] }];
      if (m[2] === "check-runs") return [200, { check_runs: runJson(m[1]!) }];
      return [200, { check_suites: run === undefined ? [] : [{ id: run.id + 500_000, pull_requests: [{ number: run.pull, head: { ref: pulls[run.pull - 1]!.branch, repo: { url: repository.url } } }] }] }];
    }
    if (at === "/actions/runs") {
      const run = runs.get(query.get("head_sha") ?? "");
      return [200, { workflow_runs: run === undefined ? [] : [{ id: run.id, check_suite_id: run.id + 500_000, head_repository: repository }] }];
    }
    // What `main` requires, as the branch itself says it, its rules, and classic protection's own route.
    const requires = { contexts: [check], checks: [{ context: check, app_id: null }] };
    if (at === "/branches/main") return [200, { name: "main", protected: true, protection: { enabled: true, required_status_checks: requires } }];
    if (at === "/rules/branches/main") return [200, []];
    if (at === "/branches/main/protection/required_status_checks") return [200, requires];
    if (/^\/collaborators\/[^/]+\/permission$/.test(at)) return [200, { permission: "admin", role_name: "admin" }];
    if (at.startsWith("/contents/")) return files[at.slice("/contents/".length)] === undefined ? [404, { message: "Not Found" }] : [200, { path: at }];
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
    repo: REPO, api, gitconfig, remote: `git@github.com:${REPO}.git`, bare, bin, operatorToken: "operator-token", agentToken: "agent-token",
    close: () => {
      clearInterval(ticking);
      server.closeAllConnections();
      server.close();
    },
  };
}
