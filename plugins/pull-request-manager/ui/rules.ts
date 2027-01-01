/** What a pull request is, and the rules that need no model: its category, what keeps it from merging, and how the findings of several models are put side by side. */

export const KINDS = ["spec", "fix", "feature", "docs", "tests", "upkeep", "other"] as const;
export type Kind = (typeof KINDS)[number];
/** What decided the category. */
export type KindBy = "you" | "title" | "label" | "files" | "branch" | "model" | "nothing";
export const WHOSE = ["ours", "outside", "bot"] as const;
export type Whose = (typeof WHOSE)[number];

/** An open pull request as GitHub had it at the last read. */
export interface Pull {
  readonly n: number;
  readonly title: string;
  readonly author: string;
  readonly whose: Whose;
  /** The author's first one in this repository. */
  readonly first: boolean;
  readonly fork: boolean;
  readonly draft: boolean;
  readonly base: string;
  readonly branch: string;
  readonly head: string;
  readonly created: number;
  readonly updated: number;
  readonly added: number;
  readonly removed: number;
  readonly files: number;
  readonly labels: readonly string[];
  /** Whether it can be merged into its base without a conflict. `unknown`: GitHub hasn't worked it out. */
  readonly fits: "yes" | "no" | "unknown";
  /** GitHub's own verdict, such as `CLEAN`, `BLOCKED` or `BEHIND`. */
  readonly verdict: string;
  readonly decision: "approved" | "changes" | "needed" | null;
  readonly approvedBy: readonly string[];
  readonly changesBy: readonly string[];
  /** Comments on the code that nobody marked as resolved. `threadsMore`: there are more than were read. */
  readonly threads: number;
  readonly threadsMore: boolean;
  /** The first few failing checks by name, how many fail, and how many still run. */
  readonly failing: readonly string[];
  readonly failed: number;
  readonly running: number;
  readonly kind: Kind;
  readonly kindBy: KindBy;
  /** Sensitive parts of the project it changes. */
  readonly touches: readonly string[];
  /** GitHub refused part of the answer for it, such as its checks. */
  readonly withheld: boolean;
}

export const MOST = { pulls: 300, models: 3, note: 2_000, findings: 60, runs: 10, chars: 480_000, part: 80_000, file: 60_000, whole: 40_000 } as const;
export const MINUTE = 60_000;

// --- Repository -----------------------------------------------------------------------------------

const REPOSITORY = /^(?:(?:https?:\/\/|git@|ssh:\/\/git@)?(?:www\.)?github\.com[/:])?([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/.*)?$/i;
/** `owner/name` out of what a user typed or a remote's address. */
export function repositoryIn(text: string): string | undefined {
  const found = REPOSITORY.exec(text.trim());
  return found === null || /^\.+$/.test(found[2]!) ? undefined : `${found[1]}/${found[2]}`;
}
const GITHUB = "https://github.com";
export const linkTo = (repository: string, n: number, page = ""): string => [GITHUB, repository, "pull", `${n}${page}`].join("/");
/** A line of a file as it was when it was read. */
export const lineLink = (repository: string, sha: string, path: string, line: number): string => [GITHUB, repository, "blob", sha, `${path.split("/").map(encodeURIComponent).join("/")}#L${line}`].join("/");

// --- Category -------------------------------------------------------------------------------------

const PREFIX: Readonly<Record<string, Kind>> = {
  feat: "feature", feature: "feature", fix: "fix", bugfix: "fix", hotfix: "fix", security: "fix", perf: "upkeep",
  spec: "spec", specs: "spec", rfc: "spec", design: "spec", proposal: "spec", adr: "spec", "project-spec": "spec", "project spec": "spec",
  test: "tests", tests: "tests", docs: "docs", doc: "docs",
  chore: "upkeep", ci: "upkeep", build: "upkeep", refactor: "upkeep", style: "upkeep", deps: "upkeep", release: "upkeep", revert: "upkeep",
};
const LABELS: readonly [RegExp, Kind][] = [
  [/^(spec|epic|rfc|proposal|design)$/i, "spec"],
  [/^(bug|bugfix|fix|regression)$/i, "fix"],
  [/^(feature|enhancement|new feature)$/i, "feature"],
  [/^(docs?|documentation)$/i, "docs"],
  [/^(tests?|testing)$/i, "tests"],
  [/^(dependencies|chore|maintenance|refactor|ci)$/i, "upkeep"],
];
const VERBS: Readonly<Record<string, Kind>> = {
  add: "feature", adds: "feature", introduce: "feature", support: "feature", build: "feature",
  fix: "fix", fixes: "fix", repair: "fix", correct: "fix",
  remove: "upkeep", rename: "upkeep", upgrade: "upkeep", bump: "upkeep", update: "upkeep", refactor: "upkeep", move: "upkeep", version: "upkeep", revert: "upkeep",
  document: "docs", test: "tests",
};
const isPlan = (path: string) => /(^|\/)(specs?|rfcs?|adrs?|proposals)\//i.test(path);
const isDoc = (path: string) => (/\.(mdx?|rst|adoc|txt)$/i.test(path) && !/(^|\/)requirements[\w.-]*\.txt$/i.test(path)) || /^docs?\//i.test(path);
const isTest = (path: string) => /(^|\/)(tests?|__tests__|e2e|spec)\//i.test(path) || /[._-](test|spec)\.\w+$/i.test(path);
const own = (map: Readonly<Record<string, Kind>>, word: string | undefined) => (word !== undefined && Object.hasOwn(map, word.toLowerCase()) ? map[word.toLowerCase()] : undefined);

export interface Sorted {
  readonly kind: Kind;
  readonly by: KindBy;
}
/** The category that the pull request itself gives away. `by: "nothing"` leaves it to a model. */
export function kindOf({ title, labels, branch, paths, allPaths }: { title: string; labels: readonly string[]; branch: string; paths: readonly string[]; allPaths: boolean }): Sorted {
  const typed = own(PREFIX, /^\s*\[?([a-z]+(?:[ -]spec)?)\]?(?:\([^)]*\))?!?:/i.exec(title)?.[1]);
  if (typed !== undefined) return { kind: typed, by: "title" };
  for (const label of labels) for (const [words, kind] of LABELS) if (words.test(label.trim())) return { kind, by: "label" };
  if (allPaths && paths.length > 0) {
    if (paths.every((path) => isPlan(path))) return { kind: "spec", by: "files" };
    if (paths.every((path) => isDoc(path))) return { kind: "docs", by: "files" };
    if (paths.every((path) => isTest(path))) return { kind: "tests", by: "files" };
  }
  const verb = own(VERBS, /^\s*(?:[\w -]+:\s+)?([a-z]+)\b/i.exec(title)?.[1]);
  if (verb !== undefined) return { kind: verb, by: "title" };
  const folder = own(PREFIX, /^([a-z]+)\//i.exec(branch)?.[1]);
  return folder === undefined ? { kind: "other", by: "nothing" } : { kind: folder, by: "branch" };
}

const SENSITIVE: readonly [string, RegExp][] = [
  ["Automation that runs on GitHub", /^\.github\/(workflows|actions)\//i],
  ["Dependencies", /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|requirements[\w.-]*\.txt|poetry\.lock|pyproject\.toml|go\.(mod|sum)|cargo\.(toml|lock)|gemfile(\.lock)?)$/i],
  ["Sign-in and secrets", /(^|[/._-])(o?auth(n|z|entication|enticator|ori[sz]ation|ori[sz]e)?\d?|login|signin|passwords?|credentials?|secrets?|permissions?|crypto)([/._-]|$)/i],
  ["Install and build scripts", /(^|\/)(dockerfile|\.npmrc|makefile|install\.(sh|ps1)|\.husky\/[^/]+)$/i],
];
/** The parts of a project where a small change can do great harm, named when `paths` has one. Tests, plans and docs don't count. */
export const touchesOf = (paths: readonly string[]): string[] => {
  const code = paths.filter((path) => !isDoc(path) && !isPlan(path) && !isTest(path));
  return SENSITIVE.filter(([, pattern]) => code.some((path) => pattern.test(path))).map(([name]) => name);
};
const isAboutSecurity = ({ title, labels }: Pull) => /\b(security|vulnerabilit(y|ies)|CVE-\d+)\b/i.test(title) || labels.some((label) => /security|vulnerab/i.test(label));

// --- Reviews --------------------------------------------------------------------------------------

export const SEVERITIES = ["must", "should", "minor"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const TOPICS = ["bug", "security", "tests", "design", "docs"] as const;
export type Topic = (typeof TOPICS)[number];

/** One model's own words for a finding. */
export interface Said {
  readonly model: string;
  readonly severity: Severity;
  readonly topic: Topic;
  readonly title: string;
  readonly why: string;
  readonly fix: string;
}
/** What a model said of a finding when it was asked to check it. */
export interface Vote {
  readonly model: string;
  readonly says: "agrees" | "disagrees" | "unsure";
  readonly why: string;
}
export interface Finding {
  readonly id: string;
  readonly path: string;
  /** The first line of `quote` in the file as reviewed. */
  readonly line: number;
  readonly quote: string;
  readonly said: readonly Said[];
  readonly votes: readonly Vote[];
  /** Only the user closes a finding. */
  readonly settled: { readonly as: "fixed" | "dismissed"; readonly at: number } | null;
  /** Where the user posted it on GitHub. */
  readonly posted?: { readonly at: number; readonly url: string };
}
export interface Run {
  readonly id: string;
  readonly at: number;
  readonly ended: number | null;
  /** The version that was read. */
  readonly head: string;
  readonly models: readonly string[];
  readonly note: string;
  readonly state: "reading" | "checking" | "done" | "stopped" | "failed";
  /** Requests to models, answered and in all. */
  readonly done: number;
  readonly total: number;
  readonly read: number;
  /** Files no model was given, and why. */
  readonly unread: readonly { readonly path: string; readonly why: string }[];
  /** Models that gave no answer to a part, and the reason. */
  readonly trouble: readonly { readonly model: string; readonly why: string }[];
  /** Findings thrown away because their quote isn't in the change. */
  readonly dropped: number;
  readonly findings: readonly Finding[];
}
export interface Reviewed {
  readonly repository: string;
  readonly n: number;
  readonly title: string;
  /** Oldest first. */
  readonly runs: readonly Run[];
}

export const severityOf = (finding: Finding): Severity => SEVERITIES[Math.min(...finding.said.map((one) => SEVERITIES.indexOf(one.severity)))] ?? "minor";
export const isSecurity = (finding: Finding) => finding.said.some((one) => one.topic === "security");
/** The words shown first: those of the model that takes it most seriously. */
export const leading = (finding: Finding): Said => finding.said.find((one) => one.severity === severityOf(finding))!;
export const isDisputed = (finding: Finding) => finding.votes.some((vote) => vote.says === "disagrees");
/** Open, and not on GitHub yet. */
export const canPost = (finding: Finding) => finding.settled === null && finding.posted === undefined;
export const isRunning = (run: Run | undefined) => run?.state === "reading" || run?.state === "checking";
const last = (text: string) => text.split("\n").length - 1;
const overlaps = (a: Pick<Finding, "path" | "line" | "quote">, b: Pick<Finding, "path" | "line" | "quote">) => a.path === b.path && a.line <= b.line + last(b.quote) && b.line <= a.line + last(a.quote);

export interface Claim extends Said {
  readonly path: string;
  readonly line: number;
  readonly quote: string;
}
/** Put one model's claims beside what is there. The same topic on the same lines is one finding, and each model keeps its own words. */
export function withClaims(findings: readonly Finding[], claims: readonly Claim[], newId: () => string): Finding[] {
  const out = [...findings];
  for (const { path, line, quote, ...said } of claims) {
    const at = out.findIndex((one) => overlaps(one, { path, line, quote }) && one.said.some((other) => other.topic === said.topic));
    if (at < 0) out.push({ id: newId(), path, line, quote, said: [said], votes: [], settled: null });
    // Said twice by one model, it stays as first said.
    else if (!out[at]!.said.some((other) => other.model === said.model)) out[at] = { ...out[at]!, said: [...out[at]!.said, said] };
  }
  return out;
}
/** `model` says that finding `other` is its own finding `id` in other words: one of the two is left, with the words of both. */
export function joined(findings: readonly Finding[], id: string, other: string, model: string): Finding[] {
  const [mine, theirs] = [findings.find((one) => one.id === id), findings.find((one) => one.id === other)];
  // Never across files, nor for a model that has words in both: those it told apart itself.
  if (mine === undefined || theirs === undefined || mine === theirs || mine.path !== theirs.path || !mine.said.some((one) => one.model === model) || theirs.said.some((one) => one.model === model)) return [...findings];
  const said = [...theirs.said, ...mine.said.filter((one) => !theirs.said.some((has) => has.model === one.model))];
  const votes = [...theirs.votes, ...mine.votes].filter((vote, at, all) => !said.some((one) => one.model === vote.model) && all.findIndex((one) => one.model === vote.model) === at);
  return findings.filter((one) => one !== mine).map((one) => (one === theirs ? { ...one, said, votes } : one));
}
/**
 * What `model` said of findings, put on them. `went`: which finding each one that was joined with another
 * is part of. Both come back new, so a write that has to be tried again starts from the same place.
 * `alone`: one model reviews and goes through its own findings, so none are joined.
 */
export function withChecks(findings: readonly Finding[], went: ReadonlyMap<string, string>, checks: readonly (Omit<Vote, "model"> & { readonly id: string; readonly same: string })[], model: string, alone: boolean): { findings: readonly Finding[]; went: ReadonlyMap<string, string> } {
  const to = new Map(went);
  const at = (id: string): string => (to.has(id) ? at(to.get(id)!) : id);
  let all = findings;
  for (const { id, says, why, same } of checks) {
    const [here, mine] = [at(id), at(same)];
    if (!alone && same !== "") {
      const next = joined(all, mine, here, model);
      if (next.length < all.length) {
        all = next;
        to.set(mine, here);
        continue;
      }
    }
    all = all.map((one) => (one.id !== here || (!alone && one.said.some((each) => each.model === model)) || one.votes.some((vote) => vote.model === model) ? one : { ...one, votes: [...one.votes, { model, says, why }] }));
  }
  return { findings: all, went: to };
}
const plain = (quote: string) => quote.replace(/\s+/g, " ").trim();
/** Findings of a new review that the user already said are no problem stay closed, and those already on GitHub aren't posted twice. */
export function keepKnown(findings: readonly Finding[], before: readonly Finding[]): Finding[] {
  return findings.map((one) => {
    const known = before.filter((old) => old.path === one.path && plain(old.quote) === plain(one.quote) && old.said.some((a) => one.said.some((b) => a.topic === b.topic)));
    const settled = one.settled ?? known.find((old) => old.settled?.as === "dismissed")?.settled ?? null;
    const posted = known.find((old) => old.posted !== undefined)?.posted;
    return { ...one, settled, ...(posted === undefined ? {} : { posted }) };
  });
}
/** Most serious first, those the models agree on before the disputed ones, then by place. */
export const inOrder = (findings: readonly Finding[]): Finding[] =>
  [...findings].sort(
    (a, b) =>
      Number(a.settled !== null) - Number(b.settled !== null) ||
      SEVERITIES.indexOf(severityOf(a)) - SEVERITIES.indexOf(severityOf(b)) ||
      Number(isDisputed(a)) - Number(isDisputed(b)) ||
      b.said.length - a.said.length ||
      a.path.localeCompare(b.path) ||
      a.line - b.line,
  );
/** The findings by who found them: all the models, only some, or one alone. */
export function compared(run: Pick<Run, "models" | "findings">): { readonly key: string; readonly models: readonly string[]; readonly findings: readonly Finding[] }[] {
  const groups = new Map<string, { models: string[]; findings: Finding[] }>();
  for (const finding of inOrder(run.findings)) {
    const models = run.models.filter((model) => finding.said.some((one) => one.model === model));
    const key = models.join(" ");
    groups.set(key, { models, findings: [...(groups.get(key)?.findings ?? []), finding] });
  }
  return [...groups].map(([key, group]) => ({ key, ...group })).sort((a, b) => b.models.length - a.models.length || run.models.indexOf(a.models[0]!) - run.models.indexOf(b.models[0]!));
}
/** What each model found, for the table above the findings. */
export const tally = (run: Pick<Run, "models" | "findings">) =>
  run.models.map((model) => {
    const found = run.findings.filter((one) => one.said.some((said) => said.model === model));
    const alone = found.filter((one) => one.said.length === 1);
    return { model, found: found.length, must: found.filter((one) => one.said.find((said) => said.model === model)!.severity === "must").length, alone: alone.length, disputed: alone.filter(isDisputed).length };
  });

/** What the lists need of a pull request's reviews. */
export interface Summary {
  readonly run: string;
  readonly at: number;
  readonly head: string;
  readonly models: readonly string[];
  readonly state: Run["state"];
  /** The pull request's, for when GitHub no longer lists it. Reviews from before 1.4.0 have none. */
  readonly title?: string;
  /** Findings still open, by how serious they are. */
  readonly must: number;
  readonly should: number;
  readonly minor: number;
  readonly security: number;
}
export function summaryOf(run: Run, title?: string): Summary {
  const open = run.findings.filter((one) => one.settled === null);
  const of = (severity: Severity) => open.filter((one) => severityOf(one) === severity).length;
  return { run: run.id, at: run.at, head: run.head, models: run.models, state: run.state, title, must: of("must"), should: of("should"), minor: of("minor"), security: open.filter(isSecurity).length };
}
/** The review that speaks for a pull request: the last that got to its end, or the last of all when none did. */
export const speaking = (runs: readonly Run[]): Run | undefined => [...runs].reverse().find((run) => run.state === "done") ?? runs.at(-1);

// --- Posting on GitHub ----------------------------------------------------------------------------

/** What would be posted, word for word. */
export interface Draft {
  /** The name it is posted under, when GitHub tells. */
  readonly as: string | null;
  /** Stands for this very text and these places: what is posted has to have the same. */
  readonly key: string;
  /** The review's own text. Empty: a single comment on a line. */
  readonly body: string;
  /** Comments on lines of the change. `before`: lines it takes out. */
  readonly comments: readonly { readonly path: string; readonly from: number; readonly to: number; readonly before: boolean; readonly body: string }[];
}

// --- Fixes ----------------------------------------------------------------------------------------

/** What was given to a coder. */
export interface Fix {
  readonly task: string;
  readonly session: string;
  readonly coder: string;
  readonly at: number;
  /** The findings it is about. None: the failing checks. */
  readonly ids: readonly string[];
}
/** What Workstation's coding board says of a task. */
export interface FixTask {
  readonly id: string;
  readonly status: string;
  readonly asks: readonly unknown[];
  /** The pull requests it waits on to be merged: its work is on them. */
  readonly pullRequests: readonly unknown[];
  readonly landed: { readonly kind: string } | null;
}
export type FixState = "working" | "asks" | "pushed" | "nothing" | "failed" | "gone";
export function fixState(task: FixTask | undefined): FixState {
  if (task === undefined) return "gone";
  if (task.landed !== null || task.pullRequests.length > 0) return "pushed";
  if (task.status === "done") return "nothing";
  if (task.status === "failed" || task.status === "errored" || task.status === "cancelled") return "failed";
  return task.asks.length > 0 ? "asks" : "working";
}

// --- Where it stands ------------------------------------------------------------------------------

export const STATES = ["ready", "needs", "waiting", "draft"] as const;
export type State = (typeof STATES)[number];
export interface Item {
  readonly id: string;
  readonly text: string;
  /** Where to see to it: a page of the pull request on GitHub, or another pull request. Empty: this plugin's own page. */
  readonly to: string;
}
export interface Standing {
  readonly state: State;
  /** What has to happen before it can merge. */
  readonly items: readonly Item[];
  /** What will pass by itself. */
  readonly waits: readonly Item[];
  /** What the user may want to know, and doesn't hold it up. */
  readonly notes: readonly string[];
}
const HOLD = /\b(do[ -]?not[ -]?merge|don['’]?t[ -]?merge|never[ -]merge|not[ -]for[ -]merge|on[ -]?hold|hold|wip|work[ -]in[ -]progress|blocked)\b/i;
const HOLD_TITLE = /\b(do not merge|don['’]?t merge|never merge|not for merge|wip|work in progress)\b/i;
const some = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const names = (all: readonly string[], most = 2) => (all.length > most ? `${all.slice(0, most).join(", ")} and ${all.length - most} more` : all.join(" and "));

/** Whether `pull` can be merged, and if not, everything that is missing. `main` is the default branch, `all` every open pull request. */
export function standing(pull: Pull, main: string, all: readonly Pick<Pull, "n" | "branch" | "fork">[], review: Summary | undefined): Standing {
  const items: Item[] = [];
  const waits: Item[] = [];
  const notes: string[] = [];
  const need = (id: string, text: string, to = "") => items.push({ id, text, to });
  const page = (at = "") => `${pull.n}${at}`;

  const hold = pull.labels.find((label) => HOLD.test(label)) ?? HOLD_TITLE.exec(pull.title)?.[0];
  if (hold !== undefined) need("hold", `Marked “${hold}”`, page());
  if (review !== undefined && review.must > 0) need("found", `${some(review.must, "must-fix finding")} to settle here`);
  if (pull.fits === "no") need("conflict", `Conflicts with ${pull.base}`, page());
  if (pull.failed > 0) need("checks", `${some(pull.failed, "failing check")}${pull.failing.length > 0 ? `: ${names(pull.failing)}` : ""}`, page("/checks"));
  if (pull.changesBy.length > 0 || pull.decision === "changes") need("changes", pull.changesBy.length > 0 ? `${names(pull.changesBy)} asked for changes` : "Changes were asked for", page("#partial-pull-merging"));
  if (pull.decision === "needed") need("approval", "Needs an approval", page("/files"));
  if (pull.threads > 0) need("threads", `${pull.threads}${pull.threadsMore ? "+" : ""} unresolved ${pull.threads === 1 && !pull.threadsMore ? "comment" : "comments"}`, page("/files"));
  else if (pull.threadsMore) need("threads", "Has more comments than could be read: check that all are resolved", page("/files"));
  if (pull.base !== main) {
    const under = all.find((one) => one.branch === pull.base && !one.fork && one.n !== pull.n);
    if (under === undefined) notes.push(`Merges into ${pull.base}, not ${main}.`);
    else need("stack", `Waits for #${under.n}, which it builds on`, `${under.n}`);
  }
  if (pull.withheld) need("withheld", "GitHub doesn’t show all of its state to this sign-in", page());
  if (pull.verdict === "BEHIND") need("behind", `Has to take in the newest ${pull.base} first`, page());
  if (pull.running > 0) waits.push({ id: "running", text: `${some(pull.running, "check")} still running`, to: page("/checks") });
  if (pull.fits === "unknown") waits.push({ id: "unknown", text: "GitHub is still working out whether it can merge", to: page() });
  // GitHub gives no reason of its own, so one is given only when nothing above explains it.
  if (pull.verdict === "BLOCKED" && !pull.draft && items.length === 0 && waits.length === 0) need("blocked", `A rule of ${pull.base} on GitHub blocks it`, page());

  if (pull.approvedBy.length > 0) notes.push(`Approved by ${names(pull.approvedBy)}.`);
  else if (pull.decision === null && pull.changesBy.length === 0) notes.push("Nobody has approved it on GitHub, and this repository doesn’t ask for it.");
  return { state: pull.draft ? "draft" : items.length > 0 ? "needs" : waits.length > 0 ? "waiting" : "ready", items, waits, notes };
}

// --- The lists ------------------------------------------------------------------------------------

/** Everything the lists draw. */
export interface Board {
  readonly repository: string | null;
  readonly main: string;
  /** When GitHub was last read, or null before the first time. */
  readonly at: number | null;
  readonly reading: boolean;
  readonly trouble: { readonly said: string; readonly at: number } | null;
  readonly pulls: readonly Pull[];
  /** Open ones on GitHub. More than are listed when there are very many. */
  readonly total: number;
  readonly reviews: Readonly<Record<string, Summary>>;
}
export interface Row {
  readonly pull: Pull;
  readonly stands: Standing;
  readonly review: Summary | undefined;
  readonly security: "found" | "about" | null;
}
export const rowsOf = (board: Pick<Board, "pulls" | "main" | "reviews">): Row[] =>
  board.pulls.map((pull) => {
    const review = board.reviews[pull.n];
    return { pull, review, stands: standing(pull, board.main, board.pulls, review), security: review !== undefined && review.security > 0 ? "found" : isAboutSecurity(pull) ? "about" : null };
  });
/** What was reviewed here, the newest review first. No `row`: it was merged or closed since, or GitHub has too many to list it. */
export interface ReviewedHere {
  readonly n: number;
  readonly title: string;
  readonly review: Summary;
  readonly row: Row | undefined;
}
export function reviewedHere(board: Pick<Board, "reviews">, rows: readonly Row[]): ReviewedHere[] {
  return Object.entries(board.reviews)
    .map(([key, review]) => {
      const row = rows.find((one) => one.pull.n === Number(key));
      return { n: Number(key), title: row?.pull.title ?? review.title ?? `Pull request ${key}`, review, row };
    })
    .sort((a, b) => b.review.at - a.review.at);
}
/** What the page has open, as its address says it: the whole list, the reviewed ones, or one pull request, reached from either. */
export interface Place {
  readonly n: number | undefined;
  readonly reviewed: boolean;
}
export const itemOf = ({ n, reviewed }: Place): string | undefined => [reviewed ? "reviewed" : "", n ?? ""].filter((one) => one !== "").join("-") || undefined;
export function placeIn(item: string | undefined): Place {
  const [, reviewed, n] = /^(reviewed)?-?(\d{1,9})?$/.exec(item ?? "") ?? [];
  return { n: n === undefined ? undefined : Number(n), reviewed: reviewed !== undefined };
}
export interface Filter {
  readonly state: State | "all";
  readonly kind: Kind | "security" | "all";
  readonly whose: Whose | "all";
}
export const EVERYTHING: Filter = { state: "all", kind: "all", whose: "all" };
export const passes = ({ pull, stands, security }: Row, { state, kind, whose }: Filter): boolean =>
  (state === "all" || stands.state === state) && (kind === "all" || (kind === "security" ? security !== null : pull.kind === kind)) && (whose === "all" || pull.whose === whose);

/** The page reads GitHub again by itself this often while it is in view. */
export const FRESH = 2 * MINUTE;
export const isDue = (board: Pick<Board, "repository" | "at" | "reading" | "trouble">, now: number) =>
  board.repository !== null && !board.reading && now - Math.max(board.at ?? 0, board.trouble?.at ?? 0) > FRESH;
