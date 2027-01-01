// FIX-2535; epic FIX-2471 ER-6, ER-8.
/**
 * GitHub's normalize: one GitHub event, as a webhook delivers it or as a poll
 * rebuilds it from the API objects, to zero or more normalized events.
 * Pure: no clock, no network, so a redelivery and a poll of the same change
 * name the same object at the same version.
 *
 * **The signature is pinned** ({@link normalizeGitHubEvent}): the webhook
 * route and the poll call the same function. A poll hands it the event
 * name and an object of the webhook payload's shape, built from the API
 * objects the payload embeds (a review, a comment, a check run, a pull
 * request or issue), so both read one field for each part.
 *
 * **Object and version (the one contract the poll consumes).**
 *
 * - A review, a comment and a check run are objects GitHub keeps under its own
 *   id: `review:<id>`, `review_comment:<id>`, `issue_comment:<id>`,
 *   `check_run:<id>`, versioned by their own last-changed time (`submitted_at`,
 *   `updated_at`, `completed_at`), in ms.
 * - A pull request or an issue is never the object (its `updated_at` moves
 *   with any activity). Its events are occurrences:
 *   `pull_request:<thread>:<action>:<subject>` (or `issue:…`), with `<thread>`
 *   the pinned thread key ({@link githubThreadKey}) and `<subject>` the
 *   assignee or reviewer named, lower-cased, empty for the other actions;
 *   versioned by the occurrence's own time (`created_at` for `opened`,
 *   `closed_at` for `closed`, otherwise the `updated_at` the change set).
 * - Never the delivery's id or time: those are provenance only.
 *
 * **Threads (pinned).** `github:<owner>/<repo>`, then `github:<owner>/<repo>#<n>`,
 * lower-cased as `pullRequestKey` lower-cases. A check run on two pull requests
 * is one event per pull request; one on none is the repository's alone.
 *
 * **The kinds (pinned).** `review` (submitted), `comment` (created or edited, on an
 * issue, a pull request, or a review line), `check` (a completed run, or a poll's word that the pull
 * request conflicts with its base branch),
 * `pull_request` / `issue` (opened, closed, reopened, assigned; for a pull request also review
 * requested, ready for review, and turned back into a draft), and `push` (a pull request's new head: the webhook's `synchronize`, or a
 * new head a poll reads). Anything else normalizes to nothing.
 *
 * **A push** is the object `push:<thread>:<head sha>`, versioned by the pull request's
 * `updated_at`, its text the line `head: <sha>`: one object per head, so a webhook's push
 * and a poll's report of the same head are seen once each subscription.
 *
 * **A conflict** is the object `mergeable:<thread>:<head sha>`, versioned by when the poll first saw
 * it, from GitHub itself. Its text is a check's lines, then what to do about it: our words, never
 * the pull request's. GitHub sends no webhook for one, so only a poll's event is read as one.
 *
 * **Sender (epic Q1).** From the acting object's `author_association`:
 * `OWNER`/`MEMBER` → `member`, `COLLABORATOR` → `collaborator`, any other →
 * `outsider`, none → `unknown`; a `Bot` sender → `bot`. Ids are lower-cased
 * logins, a bot's without `[bot]`. A check run is sent by the app that ran
 * it (`check_run.app.slug`, a `bot`), not by whoever pushed.
 *
 * **A check carries only what GitHub sets.** Its title is `Check <name>: <conclusion>` (the name
 * the workflow's job name, kept only when it matches `[A-Za-z0-9 ._()/:-]{1,64}`, else
 * `a CI check`), its
 * text the lines `status: completed`, `conclusion: <conclusion>` and `head: <sha>`, each value
 * checked against GitHub's form, and its url the run's page on the event's own repository
 * (`https://github.com/<owner>/<repo>/runs/<id>`, or `/actions/runs/<id>[/job/<id>]`), else empty. Never the run's `output` (title,
 * summary, text, annotations) or logs: the workflow writes those, and a pull request can change
 * the workflow, so no subscriber of any kind hears them. A check run is on a pull request only when
 * its entry in `pull_requests` is headed on this repository at the branch of the run's suite
 * (`check_suite.head_branch`), and, when the suite names a `head_repository`, that is this
 * repository too; otherwise it is on the repository's thread alone. GitHub sends a suite
 * headed on a fork with `head_branch: null` and an empty `pull_requests` ("When the check
 * suite's `head_branch` is in a forked repository it will be `null` and the `pull_requests`
 * array will be empty": the `check_run` webhook payload's `check_suite.pull_requests`,
 * https://docs.github.com/en/webhooks/webhook-events-and-payloads#check_run), so a fork's run
 * lands on no pull request by either rule.
 *
 * **Whose words.** `words.writers` names the author of what the event carries and whoever sent it: a
 * comment's or review's author and, when it was edited, its editor; for anything done to a pull request
 * or issue, its author and whoever did it. `words.heading` is the title without the pull request's or
 * issue's own title, which its author may not have written last; only an opening GitHub pushed, sent by
 * its author, keeps it. A polled text also carries `words.node`, its node id: the REST API doesn't say who
 * edited it. A check, or an object that names no author, has no `words`: it is nobody's.
 *
 * **`addressed`.** `true` when the event mentions one of the app's agent
 * handles (outside quoted lines and code), assigns one, or requests its review.
 * A mention of anyone else never asks the agent.
 */
import { MAX_SUBSCRIPTION_EVENT_TEXT, type SubscriptionEvent } from "@flow-state-dev/core/types";

/** The provider key GitHub's events and thread keys carry. */
export const GITHUB_PROVIDER = "github";

/** The conclusions GitHub gives a completed check run. A check's text carries one of these, or none. */
const CHECK_CONCLUSIONS = new Set(["success", "failure", "neutral", "cancelled", "skipped", "timed_out", "action_required", "stale", "startup_failure"]);

/**
 * A check name an event carries: an ordinary job name. The name is the workflow's job name, which a
 * pull request can change, so any other is left out and the check is called {@link UNNAMED_CHECK}.
 */
const CHECK_NAME = /^[A-Za-z0-9 ._()/:-]{1,64}$/;

/** What a check whose name is left out is called. */
const UNNAMED_CHECK = "a CI check";

/** The path of a check run's page on its repository: `runs/<id>`, or an Actions run, or one job of it. */
const CHECK_RUN_PATH = /^\/(?:runs\/\d+|actions\/runs\/\d+(?:\/job\/\d+)?)$/;

/**
 * Whether a pull-request entry GitHub lists on a check run or suite is headed on `repository`: its
 * head repository's id is the repository's, or its API url is `fullName`'s. GitHub's entry names no
 * `full_name`.
 */
export function githubHeadedOn(entry: Record<string, unknown> | undefined, fullName: string, repositoryId?: unknown): boolean {
  const repo = obj(obj(entry?.head)?.repo);
  if (repo === undefined) return false;
  if (typeof repositoryId === "number" && repo.id === repositoryId) return true;
  return typeof repo.url === "string" && repo.url.toLowerCase() === `https://api.github.com/repos/${fullName.toLowerCase()}`;
}

/** A check run's `html_url` when it is a run page on `fullName` (`owner/repo`, any case), else `""`. */
function checkRunUrl(value: string | undefined, fullName: string): string {
  if (value === undefined) return "";
  const prefix = `https://github.com/${fullName.toLowerCase()}`;
  if (!value.toLowerCase().startsWith(prefix)) return "";
  return CHECK_RUN_PATH.test(value.slice(prefix.length)) ? value : "";
}

/** The conclusions that mean the check went red: what a run has to act on. */
const FAILED_CHECK_CONCLUSIONS = new Set(["failure", "timed_out", "action_required", "startup_failure"]);

/**
 * Whether a normalized GitHub `check` event reports a failed check. It reads the `conclusion:` line
 * {@link normalizeGitHubEvent} writes into a check's text, which holds only GitHub's own values.
 */
export function githubCheckFailed(event: SubscriptionEvent): boolean {
  if (event.provider !== GITHUB_PROVIDER || event.kind !== "check") return false;
  const conclusion = /^conclusion: (\S+)$/m.exec(event.text)?.[1];
  return conclusion !== undefined && FAILED_CHECK_CONCLUSIONS.has(conclusion);
}

/** One GitHub event, as the webhook route or a poll hands it to {@link normalizeGitHubEvent}. **Pinned.** */
export interface GitHubEventInput {
  /** The event name: the webhook's `X-GitHub-Event` (`pull_request_review`, `check_run`, …). */
  readonly eventType: string;
  /** The webhook payload, or a poll's object of the same shape. */
  readonly payload: unknown;
  /** When the service received it, in ms. */
  readonly received: number;
  /** The webhook's delivery id: provenance only. */
  readonly deliveryId?: string;
  /** A poll rebuilt it from the API's objects, which don't say who edited a text last. */
  readonly polled?: true;
}

/** What normalize reads besides the event. */
export interface GitHubNormalizeOptions {
  /** The app's agent handles (logins, any case, `[bot]` or not): an event that mentions, assigns or asks one for review is `addressed`. */
  readonly agentHandles?: readonly string[];
}

/** A JSON object as GitHub sends it. */
export type Json = Record<string, unknown>;

/** `value` as a JSON object, or `undefined` for anything else (an array, `null`, a primitive). */
export const obj = (value: unknown): Json | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined);
const str = (value: unknown): string | undefined => (typeof value === "string" && value.length > 0 ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isInteger(value) ? value : undefined);

/** A GitHub login as an id: lower-cased, without a bot's `[bot]`. */
export function githubLoginId(login: string): string {
  return login.toLowerCase().replace(/\[bot\]$/, "");
}

/**
 * A GitHub thread key: `github:<owner>/<repo>`, or with `#<n>` for a pull
 * request or issue, lower-cased. **Pinned**: subscriptions and the index store it.
 */
export function githubThreadKey(repository: string, number?: number): string {
  const repo = `${GITHUB_PROVIDER}:${repository.toLowerCase()}`;
  return number === undefined ? repo : `${repo}#${number}`;
}

/** A GitHub timestamp in ms, or `undefined` when it isn't one. */
function msOf(value: unknown): number | undefined {
  const text = str(value);
  if (text === undefined) return undefined;
  const ms = Date.parse(text);
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined;
}

function roleOf(sender: Json | undefined, association: unknown): SubscriptionEvent["sender"]["role"] {
  if (sender?.type === "Bot") return "bot";
  const a = str(association);
  if (a === undefined) return "unknown";
  if (a === "OWNER" || a === "MEMBER") return "member";
  if (a === "COLLABORATOR") return "collaborator";
  return "outsider";
}

/** A fence's opening line: up to 3 spaces, then a run of 3 or more backticks or tildes, then its info string. */
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
/** A line that can close a fence: up to 3 spaces, a run, then nothing but spaces. */
const FENCE_CLOSE = /^ {0,3}(`+|~+)[ \t]*$/;

/**
 * A body with its code blanked, read by CommonMark's rules for the two
 * constructs a mention hides in, line by line. CRLF and a lone CR end a line
 * as LF does (GitHub's web editor writes CRLF):
 *
 * - **Fenced code blocks.** A line with up to 3 spaces of indent and a run of
 *   3 or more backticks or tildes opens one (a backtick fence's info string
 *   may not hold a backtick). It closes only on a line holding a run of the
 *   same character at least as long, with up to 3 spaces of indent and nothing
 *   after it but spaces. Unclosed, it runs to the end of the body. A fence ends
 *   the paragraph before it.
 * - **Code spans**, within a paragraph (the lines between blank lines and
 *   fences): a run of N backticks opens one, which closes only at the next run
 *   of exactly N. An unmatched run is literal text.
 *
 * Indented code blocks (4 or more spaces) are not read as code: a GitHub
 * comment rarely holds a mention in one, and telling one from a paragraph's
 * indented continuation line needs the full block structure. A mention there
 * still reads as a mention. Backslash escapes are not read either.
 */
function withoutCode(body: string): string {
  const out: string[] = [];
  let paragraph: string[] = [];
  let fence: { char: string; length: number } | undefined;
  const endParagraph = () => {
    if (paragraph.length > 0) out.push(withoutCodeSpans(paragraph.join("\n")));
    paragraph = [];
  };
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    if (fence !== undefined) {
      const close = FENCE_CLOSE.exec(line)?.[1];
      if (close !== undefined && close[0] === fence.char && close.length >= fence.length) fence = undefined;
      out.push("");
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open !== null && !(open[1]![0] === "`" && open[2]!.includes("`"))) {
      endParagraph();
      fence = { char: open[1]![0]!, length: open[1]!.length };
      out.push("");
    } else if (line.trim() === "") {
      endParagraph();
      out.push(line);
    } else {
      paragraph.push(line);
    }
  }
  endParagraph();
  return out.join("\n");
}

/** One paragraph with its code spans blanked: a run of N backticks pairs with the next run of exactly N. */
function withoutCodeSpans(text: string): string {
  const runs = [...text.matchAll(/`+/g)].map((run) => ({ start: run.index, length: run[0].length }));
  let result = "";
  let from = 0;
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i]!;
    const j = runs.findIndex((run, k) => k > i && run.length === open.length);
    if (j === -1) continue;
    result += `${text.slice(from, open.start)} `;
    from = runs[j]!.start + open.length;
    i = j;
  }
  return result + text.slice(from);
}

/**
 * The logins a body mentions, lower-cased, outside quoted lines and code
 * (fenced blocks and code spans, as {@link withoutCode} reads them): a quoted
 * reply or a pasted snippet asks no one. An `@` inside a word (an email
 * address) is no mention.
 */
export function githubMentions(body: string): string[] {
  const unquoted = withoutCode(body)
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join("\n");
  const found = new Set<string>();
  for (const match of unquoted.matchAll(/(^|[^A-Za-z0-9_@./-])@([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\[bot\])?)/g)) {
    found.add(githubLoginId(match[2]!));
  }
  return [...found];
}

/** A text as an event carries it: cut to {@link MAX_SUBSCRIPTION_EVENT_TEXT}. */
export const cutEventText = (text: string): string => (text.length > MAX_SUBSCRIPTION_EVENT_TEXT ? `${text.slice(0, MAX_SUBSCRIPTION_EVENT_TEXT - 1)}…` : text);

const labelsOf = (subject: Json | undefined): string[] =>
  (Array.isArray(subject?.labels) ? subject!.labels : []).flatMap((label) => {
    const name = str(obj(label)?.name);
    return name === undefined ? [] : [name];
  });

const PR_ACTIONS = new Set(["opened", "closed", "reopened", "assigned", "review_requested", "ready_for_review", "converted_to_draft"]);
/** What a title says of the actions that aren't words already. */
const SAID: Readonly<Record<string, string>> = { ready_for_review: "ready for review", converted_to_draft: "turned back into a draft" };
const ISSUE_ACTIONS = new Set(["opened", "closed", "reopened", "assigned"]);

/** A GitHub account as `words.writers` names one, or `undefined` for one that names no login. */
function writerOf(account: unknown): Writer | undefined {
  const login = str(obj(account)?.login);
  return login === undefined ? undefined : { id: githubLoginId(login), bot: obj(account)?.type === "Bot" };
}

type Words = NonNullable<SubscriptionEvent["words"]>;
type Writer = Words["writers"][number];

/**
 * One GitHub event as zero or more normalized events. **Pinned**: the webhook
 * route and the poll call this one function.
 */
export function normalizeGitHubEvent(input: GitHubEventInput, options: GitHubNormalizeOptions = {}): SubscriptionEvent[] {
  const payload = obj(input.payload);
  const repository = obj(payload?.repository);
  const fullName = str(repository?.full_name);
  if (payload === undefined || fullName === undefined) return [];
  const handles = new Set((options.agentHandles ?? []).map(githubLoginId));
  const asks = (...logins: Array<string | undefined>) => logins.some((login) => login !== undefined && handles.has(githubLoginId(login)));
  const mentionsAgent = (body: string) => handles.size > 0 && githubMentions(body).some((login) => handles.has(login));
  const action = str(payload.action) ?? "";
  const sender = obj(payload.sender);
  const senderLogin = str(sender?.login) ?? "";
  const repoThread = githubThreadKey(fullName);
  const audience: SubscriptionEvent["audience"] = repository?.private === true ? "private" : "public";

  /**
   * Whose words `written` holds, and whoever sent the event. `carriesText`: the event delivers `written`'s body,
   * so a poll, which can't name who edited it last, leaves its id to look them up by.
   */
  const wordsOf = (written: Json, heading: string, carriesText: boolean): Words | undefined => {
    const author = writerOf(written.user);
    const acted = writerOf(sender);
    if (author === undefined || acted === undefined) return undefined;
    const writers = author.id === acted.id && author.bot === acted.bot ? [author] : [author, acted];
    if (input.polled !== true || !carriesText) return { writers, heading };
    const node = str(written.node_id);
    return node === undefined ? undefined : { writers, heading, node };
  };

  const event = (parts: {
    number?: number;
    kind: string;
    id: string;
    version: number | undefined;
    association: unknown;
    title: string;
    text: string;
    labels: string[];
    url: string;
    closes?: boolean;
    /** With `closes`: `merged` or `closed`. */
    outcome?: "merged" | "closed";
    addressed?: boolean;
    /** Who sent it, when not the delivery's sender (a check run's app). */
    from?: SubscriptionEvent["sender"];
    words?: Words;
  }): SubscriptionEvent[] => {
    if (parts.version === undefined || (parts.from === undefined && senderLogin === "")) return [];
    return [
      {
        provider: GITHUB_PROVIDER,
        threads: parts.number === undefined ? [repoThread] : [repoThread, githubThreadKey(fullName, parts.number)],
        kind: parts.kind,
        object: { id: parts.id, version: parts.version },
        sender: parts.from ?? { id: githubLoginId(senderLogin), name: senderLogin, role: roleOf(sender, parts.association) },
        audience,
        title: parts.title,
        text: cutEventText(parts.text),
        labels: parts.labels,
        url: parts.url,
        received: input.received,
        at: parts.version,
        ...(input.deliveryId === undefined ? {} : { deliveryId: input.deliveryId }),
        ...(parts.closes === true ? { closes: true as const, ...(parts.outcome === undefined ? {} : { outcome: parts.outcome }) } : {}),
        ...(parts.addressed === true ? { addressed: true as const } : {}),
        ...(parts.words === undefined ? {} : { words: parts.words })
      }
    ];
  };

  switch (input.eventType) {
    case "pull_request_review": {
      const review = obj(payload.review);
      const pr = obj(payload.pull_request);
      const number = num(pr?.number);
      const reviewId = num(review?.id);
      if (action !== "submitted" || review === undefined || number === undefined || reviewId === undefined) return [];
      const body = str(review.body) ?? "";
      const state = (str(review.state) ?? "commented").toLowerCase();
      return event({
        number,
        kind: "review",
        id: `review:${reviewId}`,
        version: msOf(review.submitted_at),
        association: review.author_association,
        title: `Review (${state}) on #${number}: ${str(pr?.title) ?? ""}`,
        text: body,
        labels: labelsOf(pr),
        url: str(review.html_url) ?? str(pr?.html_url) ?? "",
        addressed: mentionsAgent(body),
        words: wordsOf(review, `Review (${state}) on #${number}`, true)
      });
    }
    case "pull_request_review_comment":
    case "issue_comment": {
      const comment = obj(payload.comment);
      const subject = obj(input.eventType === "issue_comment" ? payload.issue : payload.pull_request);
      const number = num(subject?.number);
      const commentId = num(comment?.id);
      if ((action !== "created" && action !== "edited") || comment === undefined || number === undefined || commentId === undefined) return [];
      const body = str(comment.body) ?? "";
      const prefix = input.eventType === "issue_comment" ? "issue_comment" : "review_comment";
      return event({
        number,
        kind: "comment",
        id: `${prefix}:${commentId}`,
        version: msOf(comment.updated_at) ?? msOf(comment.created_at),
        association: comment.author_association,
        title: `Comment on #${number}: ${str(subject?.title) ?? ""}`,
        text: body,
        labels: labelsOf(subject),
        url: str(comment.html_url) ?? "",
        addressed: mentionsAgent(body),
        words: wordsOf(comment, `Comment on #${number}`, true)
      });
    }
    case "check_run": {
      const run = obj(payload.check_run);
      const runId = num(run?.id);
      if (action !== "completed" || run === undefined || runId === undefined) return [];
      // A check run is the app's: it reports as the app that ran it (`github-actions`), a bot the service lists or not.
      const app = obj(run.app);
      const appSlug = str(app?.slug);
      const from = appSlug === undefined ? undefined : { id: githubLoginId(appSlug), name: str(app?.name) ?? appSlug, role: "bot" as const };
      // GitHub's own values, each checked against its form, so nothing else rides along in the text.
      const conclusion = CHECK_CONCLUSIONS.has(str(run.conclusion) ?? "") ? str(run.conclusion) : undefined;
      const head = /^[0-9a-f]{40}$/.test(str(run.head_sha) ?? "") ? str(run.head_sha) : undefined;
      // The job name and the link are the workflow's and the payload's: kept only in their ordinary form.
      const name = CHECK_NAME.test(str(run.name) ?? "") ? str(run.name)! : UNNAMED_CHECK;
      const base = {
        ...(from === undefined ? {} : { from }),
        kind: "check",
        id: `check_run:${runId}`,
        version: msOf(run.completed_at),
        association: undefined,
        title: `Check ${name}: ${conclusion ?? "completed"}`,
        // Only what GitHub sets: never the run's `output` (title, summary, text, annotations), which the workflow writes.
        text: [`status: completed`, ...(conclusion === undefined ? [] : [`conclusion: ${conclusion}`]), ...(head === undefined ? [] : [`head: ${head}`])].join("\n"),
        labels: [],
        url: checkRunUrl(str(run.html_url), fullName)
      };
      // A pull request the run is on only when its entry is headed on this repository at the branch the
      // run's suite ran for: a fork's pull request at the same commit stays off it, the run the repository's alone.
      const suite = obj(run.check_suite);
      // Undocumented on this payload, so read only when sent: a suite headed on another repository puts the run on no pull request.
      const suiteHead = obj(suite?.head_repository);
      const suiteHere =
        suiteHead === undefined ||
        (typeof repository?.id === "number" && suiteHead.id === repository.id) ||
        (typeof suiteHead.full_name === "string" && suiteHead.full_name.toLowerCase() === fullName.toLowerCase());
      const suiteBranch = suiteHere ? str(suite?.head_branch) : undefined;
      const numbers = [
        ...new Set(
          (Array.isArray(run.pull_requests) ? run.pull_requests : []).flatMap((pr) => {
            const entry = obj(pr);
            const n = num(entry?.number);
            const ours = suiteBranch !== undefined && str(obj(entry?.head)?.ref) === suiteBranch && githubHeadedOn(entry, fullName, repository?.id);
            return n === undefined || !ours ? [] : [n];
          })
        )
      ];
      // A check on two pull requests is one event per pull request; on none, the repository's alone.
      return numbers.length === 0 ? event(base) : numbers.flatMap((number) => event({ ...base, number }));
    }
    case "pull_request":
    case "issues": {
      const isPr = input.eventType === "pull_request";
      if (isPr && action === "synchronize") {
        const pr = obj(payload.pull_request);
        const number = num(pr?.number);
        // GitHub's own value, checked against its form, so nothing else rides along in the text.
        const head = str(obj(pr?.head)?.sha) ?? str(payload.after);
        if (pr === undefined || number === undefined || head === undefined || !/^[0-9a-f]{40}$/.test(head)) return [];
        return event({
          number,
          kind: "push",
          id: `push:${githubThreadKey(fullName, number)}:${head}`,
          version: msOf(pr.updated_at),
          association: undefined,
          title: `Pull request #${number} pushed: ${str(pr.title) ?? ""}`,
          text: `head: ${head}`,
          labels: labelsOf(pr),
          url: str(pr.html_url) ?? "",
          words: wordsOf(pr, `Pull request #${number} pushed`, false)
        });
      }
      if (isPr && action === "mergeable" && input.polled === true) {
        const pr = obj(payload.pull_request);
        const number = num(pr?.number);
        const head = str(obj(pr?.head)?.sha);
        if (number === undefined || head === undefined || !/^[0-9a-f]{40}$/.test(head)) return [];
        const conflicts = payload.conflicts === true;
        const conclusion = conflicts ? "failure" : "success";
        return event({
          from: { id: GITHUB_PROVIDER, name: "GitHub", role: "bot" },
          number,
          kind: "check",
          id: `mergeable:${githubThreadKey(fullName, number)}:${head}`,
          version: msOf(payload.seen_at),
          association: undefined,
          title: `Check merge conflicts: ${conclusion}`,
          text: [
            "status: completed",
            `conclusion: ${conclusion}`,
            `head: ${head}`,
            conflicts
              ? `Pull request #${number} conflicts with its base branch, so GitHub can't merge it. Merge the base branch into the pull request's branch, resolve the conflicts, check the work still holds, and push.`
              : `Pull request #${number} no longer conflicts with its base branch.`
          ].join("\n"),
          labels: [],
          url: str(pr?.html_url) ?? ""
        });
      }
      const subject = obj(isPr ? payload.pull_request : payload.issue);
      const number = num(subject?.number);
      if (subject === undefined || number === undefined || !(isPr ? PR_ACTIONS : ISSUE_ACTIONS).has(action)) return [];
      // An issue event about a pull request is the pull request's own event's to tell.
      if (!isPr && subject.pull_request !== undefined) return [];
      const assignee = action === "assigned" ? str(obj(payload.assignee)?.login) : undefined;
      const reviewer = action === "review_requested" ? (str(obj(payload.requested_reviewer)?.login) ?? str(obj(payload.requested_team)?.slug)) : undefined;
      const subjectLogin = assignee ?? reviewer;
      const thread = githubThreadKey(fullName, number);
      const version =
        action === "opened" ? msOf(subject.created_at) : action === "closed" ? (msOf(subject.closed_at) ?? msOf(subject.updated_at)) : msOf(subject.updated_at);
      const author = str(obj(subject.user)?.login);
      // A pull request read in full says `merged`; one from the issues list says `pull_request.merged_at`.
      const merged = action === "closed" && (subject.merged === true || typeof obj(subject.pull_request)?.merged_at === "string");
      const what = isPr ? "Pull request" : "Issue";
      const words =
        action === "assigned"
          ? `assigned to ${assignee ?? "someone"}`
          : action === "review_requested"
            ? `review requested from ${reviewer ?? "someone"}`
            : merged
              ? "merged"
              : (SAID[action] ?? action);
      const body = str(subject.body) ?? "";
      const heading = `${what} #${number} ${words}`;
      const title = `${heading}: ${str(subject.title) ?? ""}`;
      // As its author opened it, the title is theirs too. A poll reads the title as it is now.
      const own = action === "opened" && input.polled !== true && author !== undefined && author.toLowerCase() === senderLogin.toLowerCase();
      return event({
        number,
        kind: isPr ? "pull_request" : "issue",
        id: `${isPr ? "pull_request" : "issue"}:${thread}:${action}:${subjectLogin === undefined ? "" : githubLoginId(subjectLogin)}`,
        version,
        // The subject's association names its author: the sender's only when they wrote it.
        association: author !== undefined && author.toLowerCase() === senderLogin.toLowerCase() ? subject.author_association : undefined,
        title,
        text: action === "opened" ? body : "",
        labels: labelsOf(subject),
        url: str(subject.html_url) ?? "",
        closes: action === "closed",
        ...(action === "closed" && isPr ? { outcome: merged ? ("merged" as const) : ("closed" as const) } : {}),
        addressed: asks(assignee, reviewer) || (action === "opened" && mentionsAgent(body)),
        words: wordsOf(subject, own ? title : heading, action === "opened")
      });
    }
    default:
      return [];
  }
}
