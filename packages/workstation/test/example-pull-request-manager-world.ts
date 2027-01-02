/** What the Pull Request Manager tests stand in for: GitHub's API, and models that review a change. */
import { vi } from "vitest";
import { modelKey } from "@flow-state-dev/core/helpers";
import { rowsIn } from "../../../plugins/pull-request-manager/kit/change";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";

export const [SOL, SONNET] = ["openai/gpt-6-sol", "anthropic/claude-sonnet-5-6"];
export interface FakePull {
  readonly n: number;
  readonly title: string;
  readonly body?: string;
  /** Laid over what GitHub's list says of an ordinary pull request with nothing outstanding. */
  readonly node?: Record<string, unknown>;
  /** Its comments on the code: whether each is resolved. */
  readonly threads?: readonly boolean[];
  /** The lines it adds, by new file. */
  readonly files?: Readonly<Record<string, string>>;
  /** Files as GitHub's REST API lists them, for more than new ones. */
  readonly listed?: readonly Record<string, unknown>[];
  head?: string;
  /** The repository its branch is in, and whether it is open. */
  readonly from?: string;
  readonly state?: string;
  /** Its checks as GitHub's REST API lists them. The log of one with a job is `log`. */
  readonly ran?: readonly { readonly name: string; readonly conclusion: string; readonly job?: number; readonly log?: string }[];
}
interface Spot { path: string; line: number; side: string; start_line?: number; body: string }
const nodes = <T>(all: readonly T[]) => ({ nodes: all });
const count = (states: Readonly<Record<string, number>>) => Object.entries(states).map(([state, n]) => ({ state, count: n }));
/** The checks of a pull request as the list has them. */
export const checks = (state: string, counts: Readonly<Record<string, number>>, failing: readonly string[] = []) => ({
  commits: nodes([{ commit: { statusCheckRollup: { state, contexts: { checkRunCountsByState: count(counts), statusContextCountsByState: [], ...nodes(failing.map((name) => ({ __typename: "CheckRun", name, conclusion: "FAILURE" }))) } } } }]),
});
const headOf = (pull: FakePull) => pull.head ?? `head${pull.n}`;
/** A hundred of its comments, as GitHub pages them. */
const threadsOf = ({ threads = [] }: FakePull, from: number) => ({ totalCount: threads.length, pageInfo: { hasNextPage: from + 100 < threads.length, endCursor: String(from + 100) }, ...nodes(threads.slice(from, from + 100).map((isResolved) => ({ isResolved }))) });
const nodeOf = (pull: FakePull) => ({
  id: `id-${pull.n}`, number: pull.n, title: pull.title, isDraft: false, baseRefName: "main", headRefName: `work-${pull.n}`, headRefOid: headOf(pull), createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-20T00:00:00Z",
  additions: 10, deletions: 1, changedFiles: Object.keys(pull.files ?? {}).length || 1, isCrossRepository: false, authorAssociation: "MEMBER", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: null,
  author: { __typename: "User", login: "mira" }, labels: nodes([]), files: nodes(Object.keys(pull.files ?? {}).map((path) => ({ path }))), latestOpinionatedReviews: nodes([]), reviewThreads: threadsOf(pull, 0), commits: nodes([{ commit: { statusCheckRollup: null } }]),
  ...pull.node,
});
/** GitHub with these pull requests open in `Acme/shop`. Change `pulls` or `fail` between calls. */
export function fakeGitHub(pulls: FakePull[]) {
  const world = {
    pulls,
    fail: undefined as { status: number; body?: unknown; headers?: Record<string, string> } | undefined,
    errors: undefined as readonly unknown[] | undefined,
    /** A list of more than this many gets the answer GitHub gives when it runs out of time. */
    most: 100,
    /** GitHub gives no more than the first hundred comments. */
    deaf: false,
    /** What was posted, and what GitHub answers instead of taking it. */
    posted: [] as { to: string; body: { body: string; event?: string; comments?: Spot[] } & Partial<Spot> }[],
    refuses: undefined as { status: number; body?: unknown } | "no answer" | undefined,
    asked: [] as { method: string; path: string; authorization: string | null; query?: string; first?: number }[],
  };
  vi.stubEnv("GITHUB_TOKEN", "a-made-up-token");
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== "https://api.github.com") throw new Error(`A test asked ${url.origin}.`);
    const { query, variables } = (init?.body === undefined ? {} : JSON.parse(String(init.body))) as { query?: string; variables?: { first?: number; after?: string | null; ids?: string[]; id?: string } };
    world.asked.push({ method: init?.method ?? "GET", path: decodeURIComponent(url.pathname + url.search), authorization: new Headers(init?.headers).get("authorization"), query, first: variables?.first });
    if (world.fail !== undefined) return Response.json(world.fail.body ?? {}, world.fail);
    if (url.pathname === "/graphql") {
      if (variables!.ids !== undefined) return Response.json({ data: { nodes: world.pulls.filter((pull) => variables!.ids!.includes(`id-${pull.n}`)).map((pull) => ({ number: pull.n, headRefOid: headOf(pull), mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" })) } });
      if (variables!.id !== undefined) return world.deaf ? new Response("", { status: 502 }) : Response.json({ data: { node: { reviewThreads: threadsOf(world.pulls.find((pull) => `id-${pull.n}` === variables!.id)!, Number(variables!.after)) } } });
      if (variables!.first! > world.most) return new Response("", { status: 502 });
      const from = Number(variables!.after ?? 0);
      const page = world.pulls.slice(from, from + variables!.first!);
      return Response.json({ data: { viewer: { login: "mira" }, repository: { defaultBranchRef: { name: "main" }, pullRequests: { totalCount: world.pulls.length, pageInfo: { hasNextPage: from + page.length < world.pulls.length, endCursor: String(from + page.length) }, nodes: page.map(nodeOf) } } }, ...(world.errors === undefined ? {} : { errors: world.errors }) });
    }
    if (url.pathname.toLowerCase() === "/repos/acme/shop") return Response.json({ full_name: "Acme/shop" });
    if (url.pathname === "/user") return Response.json({ login: "mira" });
    const job = /\/actions\/jobs\/(\d+)\/logs$/.exec(url.pathname)?.[1];
    if (job !== undefined) return new Response(world.pulls.flatMap((each) => each.ran ?? []).find((each) => each.job === Number(job))?.log ?? "", { status: 200 });
    const version = /\/commits\/(\w+)\/(check-runs|status)$/.exec(url.pathname);
    if (version?.[2] === "status") return Response.json({ statuses: [] });
    if (version !== null) return Response.json({ check_runs: (world.pulls.find((each) => headOf(each) === version[1])?.ran ?? []).map(({ name, conclusion, job: id }) => ({ name, conclusion, details_url: id === undefined ? null : `https://github.com/Acme/shop/actions/runs/1/job/${id}`, output: null })) });
    const one = /^\/repos\/Acme\/shop\/pulls\/(\d+)(\/files|\/comments|\/reviews)?$/.exec(url.pathname);
    const pull = world.pulls.find((each) => each.n === Number(one?.[1]));
    if (one === null || pull === undefined) return Response.json({ message: "Not Found" }, { status: 404 });
    const listed = pull.listed ?? Object.entries(pull.files ?? {}).map(([filename, text]) => {
      const lines = text.split("\n");
      return { filename, status: "added", sha: "s", changes: lines.length, additions: lines.length, deletions: 0, patch: `@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join("\n")}` };
    });
    if (one[2] === "/comments" || one[2] === "/reviews") {
      if (world.refuses === "no answer") throw new TypeError("fetch failed");
      if (world.refuses !== undefined) return Response.json(world.refuses.body ?? {}, world.refuses);
      const body = JSON.parse(String(init!.body)) as (typeof world.posted)[number]["body"];
      // As GitHub does, it takes comments only on lines of the patch.
      const spots = one[2] === "/comments" ? [body as Spot] : body.comments!;
      const wrong = spots.some((spot) => ![spot.line, spot.start_line ?? spot.line].every((line) => rowsIn(String(listed.find((file) => file.filename === spot.path)?.patch ?? "")).some((shown) => (spot.side === "LEFT" ? shown.mark !== "+" && shown.old === line : shown.mark !== "-" && shown.line === line))));
      if (wrong) return Response.json({ message: "Validation Failed", errors: ["Line could not be resolved"] }, { status: 422 });
      world.posted.push({ to: one[2].slice(1), body });
      return Response.json({ html_url: `https://github.com/Acme/shop/pull/${pull.n}#posted-${world.posted.length}` });
    }
    if (one[2] !== undefined) return Response.json(listed);
    return Response.json({ title: pull.title, body: pull.body ?? null, user: { login: "mira" }, state: pull.state ?? "open", head: { sha: headOf(pull), repo: { full_name: pull.from ?? "Acme/shop" } }, changed_files: listed.length });
  });
  return world;
}

export const claim = (over: Record<string, unknown> = {}) => ({ severity: "must", topic: "security", title: "Anyone can join", path: "src/join.ts", line: 2, quote: "await add(id);", why: "It never checks.", fix: "Check it.", ...over });
interface Script {
  readonly find: (model: string, told: string) => unknown[] | Promise<unknown[]>;
  /** Asked for each claim put before a model. */
  readonly check?: (model: string, claim: string, told: string) => { says: string; why?: string; same?: string };
  readonly sort?: (told: string) => unknown[];
}
/** Which models can be reached is read from the keys. These are made up, and no call leaves the test. */
export function madeUpKeys(): void {
  for (const key of ["OPENROUTER_API_KEY", "AI_GATEWAY_API_KEY", "WORKSTATION_MODEL", "WORKSTATION_MODELS"]) vi.stubEnv(key, undefined);
  for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"]) vi.stubEnv(key, "made-up");
}
/** Models that play the reviewers. `calls` holds what each was told. */
export function reviewers(script: Script): { resolver: ModelResolver; calls: { model: string; told: string; tools: number }[] } {
  madeUpKeys();
  const calls: { model: string; told: string; tools: number }[] = [];
  const modelOf = (modelId: string): GeneratorModel => {
    const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      const told = options.messages.map((one: { content?: unknown }) => (typeof one.content === "string" ? one.content : JSON.stringify(one.content))).join("\n");
      calls.push({ model: modelId, told, tools: (options.tools ?? []).length });
      const claims = [...(told.split("Your own findings:")[0]!.split("The files they are about:")[0]!.matchAll(/^([\da-f]{8}) \[.*$/gm))];
      const answer = told.includes("Sort pull requests")
        ? { sorted: script.sort?.(told) ?? [] }
        : told.includes("made the claims below")
          ? { checks: claims.map(([text, id]) => ({ id, why: "Followed it.", same: "", ...(script.check?.(modelId, text, told) ?? { says: "agrees" }) })) }
          : { findings: await script.find(modelId, told) };
      return { text: JSON.stringify(answer), finishReason: "stop" } as GeneratorModelResult;
    };
    return { modelId, generate: step, generateStep: step };
  };
  return { resolver: Object.assign((id: string) => modelOf(modelKey(id)), { resolveId: (id: string) => (id.startsWith("intent/") ? SOL : id) }) as ModelResolver, calls };
}

/** One with a hole in it, and one with nothing outstanding. */
export const JOIN: FakePull = { n: 12, title: "feat: join a team", body: "Lets people join.", files: { "src/join.ts": "export async function join(id) {\nawait add(id);\nreturn { ok: true, id };\n}" } };
export const FINE: FakePull = { n: 11, title: "fix: one receipt for each order", files: { "src/mail.ts": "send(receipt);" } };
