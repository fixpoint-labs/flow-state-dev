/** What the Weekly Report tests stand in for: GitHub's API, and a model that writes a week up. */
import { vi } from "vitest";
import { z } from "zod";
import { defineFlow, defineKit, defineView, handler } from "@flow-state-dev/core";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { endOf, shift, startOf, weekOf } from "../../../plugins/weekly-report/ui/rules";

export const LAST = shift(weekOf(Date.now()), -1);
/** A moment in last week, `hours` after it began. */
export const inLast = (hours: number) => startOf(LAST) + hours * 3_600_000;

export interface FakePull {
  readonly number: number;
  readonly title: string;
  readonly body?: string;
  readonly merged?: number;
  readonly base?: string;
  /** The branch it came from. */
  readonly head?: string;
  /** Its merge commit is in these: a branch, or the head of a pull request as `h<number>`. */
  readonly within?: readonly string[];
  /** GitHub answers a question about its merge commit with this status instead. */
  readonly refused?: number;
  readonly draft?: boolean;
  readonly updated?: number;
  /** What it changed, by path. */
  readonly files?: Readonly<Record<string, number>>;
}
/** GitHub with these pull requests in `acme/shop`. Change `pulls` or `fail` between calls. */
export function fakeGitHub(pulls: FakePull[]) {
  const world = { pulls, fail: undefined as { status: number; headers?: Record<string, string> } | undefined, asked: [] as { path: string; authorization: string | null }[], hold: undefined as Promise<void> | undefined };
  vi.stubEnv("GITHUB_TOKEN", "a-made-up-token");
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== "https://api.github.com") throw new Error(`A test asked ${url.origin}.`);
    world.asked.push({ path: decodeURIComponent(url.pathname + url.search), authorization: new Headers(init?.headers).get("authorization") });
    await world.hold;
    if (world.fail !== undefined) return new Response("{}", world.fail);
    if (url.pathname.toLowerCase() === "/repos/acme/shop") return Response.json({ full_name: "Acme/shop", default_branch: "main" });
    const listed = (pull: FakePull) => ({ number: pull.number, base: { ref: pull.base ?? "main" }, head: { sha: `h${pull.number}` }, merge_commit_sha: `c${pull.number}`, merged_at: pull.merged === undefined ? null : new Date(pull.merged).toISOString() });
    const one = /^\/repos\/Acme\/shop\/pulls\/(\d+)$/.exec(url.pathname);
    if (one !== null) return Response.json(listed(world.pulls.find((pull) => pull.number === Number(one[1]))!));
    const commit = /^\/repos\/Acme\/shop\/compare\/(\w+)\.\.\.c(\d+)$/.exec(url.pathname);
    const files = /^\/repos\/Acme\/shop\/pulls\/(\d+)\/files$/.exec(url.pathname);
    if (files !== null) {
      const changed = world.pulls.find((pull) => pull.number === Number(files[1]))!.files;
      return changed === undefined ? new Response("{}", { status: 500 }) : Response.json(Object.entries(changed).map(([filename, changes]) => ({ filename, changes })));
    }
    if (commit !== null) {
      const pull = world.pulls.find((each) => each.number === Number(commit[2]))!;
      if (pull.refused !== undefined) return new Response("{}", { status: pull.refused });
      return Response.json({ status: (pull.within ?? [pull.base ?? "main"]).includes(commit[1]!) ? "behind" : "diverged" });
    }
    if (url.pathname === "/repos/Acme/shop/pulls") return Response.json(world.pulls.filter((pull) => pull.head !== undefined && url.searchParams.get("head") === `Acme:${pull.head}`).map(listed));
    if (url.pathname !== "/search/issues") return new Response("{}", { status: 404 });
    const query = url.searchParams.get("q")!;
    const [, from, to] = /merged:(\S+Z)\.\.(\S+Z)/.exec(query) ?? [];
    const before = /updated:<(\S+)/.exec(query)?.[1];
    const found = world.pulls.filter(
      (pull) =>
        query.includes("is:merged") === (pull.merged !== undefined) &&
        (from === undefined || (pull.merged! >= Date.parse(from) && pull.merged! <= Date.parse(to!))) &&
        (!query.includes(' base:"main"') || (pull.base ?? "main") === "main") &&
        (!query.includes('-base:"main"') || (pull.base ?? "main") !== "main") &&
        (!query.includes("draft:true") || pull.draft === true) &&
        (!query.includes("draft:false") || pull.draft !== true) &&
        (before === undefined || (pull.updated ?? 0) < Date.parse(before)),
    );
    const size = Number(url.searchParams.get("per_page"));
    const page = Number(url.searchParams.get("page") ?? 1);
    const items = found.slice((page - 1) * size, page * size).map((pull) => ({
      number: pull.number,
      title: pull.title,
      body: pull.body ?? null,
      updated_at: new Date(pull.updated ?? pull.merged ?? Date.now()).toISOString(),
      closed_at: pull.merged === undefined ? null : new Date(pull.merged).toISOString(),
    }));
    return Response.json({ total_count: found.length, incomplete_results: false, items });
  });
  return world;
}

type Lines = { text: string; pulls: number[] }[];
export type Written = { can?: Lines; fixed?: Lines; careful?: Lines };
/** Answers the report's own call with what `write` gives for the pull requests in it; "fail" fails the call. */
export function writingModel(write: (prompt: string) => Written | "fail") {
  const prompts: string[] = [];
  const tools: number[] = [];
  /** The models asked for by name. */
  const asked: string[] = [];
  const step: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const said = options.messages.map((one: { content?: unknown }) => (typeof one.content === "string" ? one.content : JSON.stringify(one.content))).join("\n");
    if (!said.includes("weekly report of a software project")) return { text: '{"items":[]}', finishReason: "stop" } as GeneratorModelResult;
    prompts.push(said);
    tools.push((options.tools ?? []).length);
    const written = write(said);
    if (written === "fail") throw new Error("The model is out.");
    return { text: JSON.stringify({ can: [], fixed: [], careful: [], ...written }), finishReason: "stop" } as GeneratorModelResult;
  };
  const model: GeneratorModel = { modelId: "scripted/weekly-report", generate: step, generateStep: step };
  return { resolver: Object.assign((id: string) => (asked.push(id), model), { resolveId: (id: string) => id }) as ModelResolver, prompts, tools, asked };
}

/** A week with a bit of everything. */
export const WEEK: FakePull[] = [
  { number: 12, title: "feat(cart): save a cart for later", body: "A shopper can keep up to 20 carts.", merged: inLast(100), files: { "packages/cart/save.ts": 90, "pnpm-lock.yaml": 4000 } },
  { number: 11, title: "fix(mail): one receipt for each order", body: "Some shoppers got 3 receipts.", merged: inLast(90), files: { "apps/mail/send.ts": 12, "docs/mail.md": 3 } },
  { number: 10, title: "Remove the old checkout", body: "The page `/checkout-old` is gone.", merged: inLast(80), files: { "packages/cart/old.ts": 300 } },
  { number: 9, title: "spec: gift cards", body: "A shopper can buy a gift card.", merged: inLast(70), files: { "specs/gifts.md": 80 } },
  { number: 8, title: "test(cart): an empty cart", merged: inLast(60), files: { "packages/cart/save.test.ts": 40 } },
  { number: 7, title: "feat(cart): half of something", merged: inLast(50), base: "gift-cards" },
  { number: 6, title: "feat: the week before", merged: inLast(-2) },
  { number: 5, title: "feat: this week", merged: endOf(LAST) + 1_000 },
  { number: 4, title: "Pay by invoice", updated: Date.now() - 20 * 86_400_000 },
  { number: 3, title: "A new logo", updated: Date.now() - 3_600_000 },
  { number: 2, title: "Try another database", draft: true, updated: Date.now() - 40 * 86_400_000 },
];
export const WRITTEN: Written = {
  can: [{ text: "Keep up to 20 carts for later", pulls: [12] }],
  fixed: [{ text: "Some shoppers got 3 receipts for one order", pulls: [11] }],
  careful: [{ text: "The old checkout page is gone", pulls: [10] }],
};

/** The Artifacts plugin as far as Weekly Report knows it: a list, and `save` for another plugin's server. */
export function fakeArtifacts() {
  const kept: { id: string; title: string; note: string; versions: string[] }[] = [];
  const answer = z.object({ ok: z.boolean(), id: z.string().optional(), version: z.number().optional(), said: z.string().optional(), code: z.string().optional() });
  const save = handler({
    name: "save",
    inputSchema: z.object({ artifact: z.string().optional(), title: z.string().min(1), kind: z.literal("app"), content: z.string(), note: z.string(), by: z.string() }).strict(),
    outputSchema: answer,
    execute: ({ artifact, title, note, content }) => {
      const found = kept.find((one) => one.id === artifact);
      if (artifact !== undefined && found === undefined) return { ok: false, code: "gone", said: "That artifact isn't there any more." };
      const one = found ?? { id: `a-${kept.length + 1}-${Math.random()}`, title, note, versions: [] };
      if (found === undefined) kept.push(one);
      one.versions.push(content);
      return { ok: true, id: one.id, version: one.versions.length };
    },
  });
  const one = defineView({
    scope: "user",
    block: handler({ name: "one", inputSchema: z.object({ id: z.string() }), outputSchema: z.object({ artifact: z.object({ id: z.string() }).nullable() }), execute: ({ id }) => ({ artifact: kept.find((each) => each.id === id) ?? null }) }),
  });
  const flow = defineFlow({ kind: "artifacts", actions: {}, internal: { actions: { save: { inputSchema: save.inputSchema, block: save } } }, views: { one } } as never);
  return { kept, kit: defineKit({ name: "artifacts", install: () => ({ flows: [flow({ id: "artifacts" })] }) })({}) };
}
