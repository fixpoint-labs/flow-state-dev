// FIX-3484.
/**
 * A pull request on a task's sheet: its badge, which says how it stands on GitHub, and the panel the
 * badge opens under it. Both read the one shared record of that pull request, live, so every task on
 * it says the same, cancelled or not. One with no record keeps its plain link to GitHub.
 */
import { useCallback, useRef, useState, type ReactNode } from "react";
import { ChevronDownIcon, CircleXIcon, GitMergeConflictIcon, GitPullRequestIcon, MessageSquareWarningIcon, RefreshCwIcon } from "lucide-react";
import { errorText } from "@flow-state-dev/core/helpers";
import type { PullRequestFacts, PullRequestReviewer } from "@flow-state-dev/github/browser";
import { useView } from "@flow-state-dev/react";
import { lookAtWorkItem, workItemView, type WorkItem, type WorkItemRef } from "@flow-state-dev/work-items/browser";
import { ageInWords, PULL_REQUEST_CHECK_TICK_MS } from "@flow-state-dev/workforce/browser";
import { useAppClient } from "../app";
import { pullRequestLabel, pullRequestStanding, recordKeyOf, type PullRequestStanding } from "../lib/pull-requests";
import { useNow } from "../lib/use-watch";
import { cn } from "../lib/utils";
import { PullRequestLink } from "./PullRequestLink";
import { PULL_REQUEST_LOOKS } from "./PullRequestsList";

/** One of a task's pull requests. */
interface PullRequest {
  number: number;
  url: string | null;
}
type PullRequestRecord = WorkItem<PullRequestFacts>;

/** Which of a task's pull requests it is: a number is only its own within one repository. */
export const pullRequestIn = ({ number, url }: PullRequest): string => `${number}:${url}`;

const recordRef = (url: string | null): WorkItemRef => ({ type: "pull-request", key: recordKeyOf(url) ?? "" });
const recordView = workItemView<PullRequestFacts>();

/** The shared record of the pull request at `url`, live: `null` when it has none, `undefined` until that's known. */
export function usePullRequestRecord(url: string | null) {
  const { client, pollIntervalMs } = useAppClient();
  return useView(recordView, recordRef(url), { client, pollIntervalMs, enabled: recordKeyOf(url) !== undefined });
}

/** How each standing reads: its word, icon and colour. */
const STANDINGS: Record<PullRequestStanding, { word: string; icon: typeof GitPullRequestIcon; tone: string }> = {
  open: { word: "Open", ...PULL_REQUEST_LOOKS.open },
  draft: { word: "Draft", ...PULL_REQUEST_LOOKS.draft },
  merged: { word: "Merged", ...PULL_REQUEST_LOOKS.merged },
  closed: { word: "Closed", ...PULL_REQUEST_LOOKS.closed },
  conflicts: { word: "Merge conflicts", icon: GitMergeConflictIcon, tone: "text-destructive" },
  "checks-failing": { word: "Checks failing", icon: CircleXIcon, tone: "text-destructive" },
  "changes-requested": { word: "Changes requested", icon: MessageSquareWarningIcon, tone: "text-destructive" },
};

const BADGE = "inline-flex items-center gap-1 rounded-md border border-border-strong px-2 py-0.5 text-xs font-semibold";

/** The badge: *PR #N* and the one state that needs you first. Pressing it folds its panel open or shut (`onToggle`). */
export function TaskPullRequestBadge({ pr, open, onToggle }: { pr: PullRequest; open: boolean; onToggle: (record: PullRequestRecord) => void }) {
  const record = usePullRequestRecord(pr.url).value;
  if (record == null) {
    return (
      <PullRequestLink url={pr.url} arrow data-place-pull-request className={BADGE} linkClassName="text-brand hover:bg-accent">
        {pullRequestLabel(pr.number, null)}
      </PullRequestLink>
    );
  }
  const standing = record.facts === null ? undefined : pullRequestStanding(record.facts);
  const look = standing === undefined ? undefined : STANDINGS[standing];
  const Icon = look?.icon ?? GitPullRequestIcon;
  return (
    <button
      type="button"
      data-place-pull-request={standing ?? "unread"}
      aria-expanded={open}
      aria-label={`Pull request #${pr.number}${look === undefined ? "" : `, ${look.word.toLowerCase()}`}`}
      onClick={() => onToggle(record)}
      className={cn(BADGE, "text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring")}
    >
      <Icon aria-hidden className={cn("size-3.5", look?.tone ?? "text-text-3")} />
      <span>{pullRequestLabel(pr.number, look?.word)}</span>
      <ChevronDownIcon aria-hidden className={cn("size-3.5 text-text-3 transition-transform", open && "rotate-180")} />
    </button>
  );
}

/** Your last look at one pull request: still running, or why it failed and what the record was read at then. */
type Look = { running: true } | { why: string; lookedAt: string | null };

/**
 * Your looks at GitHub from this sheet, by the record's key. `look` sends none while one for the same
 * pull request runs. `said` is what a screen reader hears once one lands or fails.
 */
export function usePullRequestLooks() {
  const { client } = useAppClient();
  const running = useRef(new Set<string>());
  const [looks, setLooks] = useState<Readonly<Record<string, Look | undefined>>>({});
  const [said, setSaid] = useState("");
  const look = useCallback(
    ({ type, key, lookedAt }: PullRequestRecord) => {
      if (running.current.has(key)) return;
      running.current.add(key);
      setSaid("");
      const settle = (next: Look | undefined) => {
        running.current.delete(key);
        setLooks((all) => ({ ...all, [key]: next }));
        setSaid(next !== undefined && "why" in next ? `Couldn't read GitHub. ${next.why}` : "Read from GitHub.");
      };
      setLooks((all) => ({ ...all, [key]: { running: true } }));
      lookAtWorkItem<PullRequestFacts>(client, { type, key }).then(
        (now) => settle(now?.lookFailed == null ? undefined : { why: now.lookFailed.why, lookedAt }),
        (error: unknown) => settle({ why: errorText(error), lookedAt }),
      );
    },
    [client],
  );
  return { looks, look, said };
}

const STATE_WORDS: Record<PullRequestFacts["state"], string> = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed without merging" };
const CHECKS_WORDS: Record<NonNullable<PullRequestFacts["checks"]>, string> = { green: "Passed", red: "Failing", running: "Running", none: "None reported", unknown: "Couldn't be read" };
const REVIEW_WORDS: Record<PullRequestReviewer["said"], string> = { "changes-requested": "asked for changes", approved: "approved", commented: "commented" };

/** One fact; its name and what it says stack on a phone. */
function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:gap-3">
      <dt className="shrink-0 text-text-2 sm:w-28">{name}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/** What GitHub said of the pull request, how old that is, and *Refresh*. A read that failed keeps the facts and says why. */
export function PullRequestPanel({ pr, looks, look }: { pr: PullRequest; looks: Readonly<Record<string, Look | undefined>>; look: (record: PullRequestRecord) => void }) {
  const record = usePullRequestRecord(pr.url).value;
  const now = useNow(PULL_REQUEST_CHECK_TICK_MS);
  if (record == null) return null;
  const { facts } = record;
  const mine = looks[record.key];
  const looking = mine !== undefined && "running" in mine;
  const why = whyUnread(record, mine);
  const age = record.lookedAt === null ? null : ageInWords(now - Date.parse(record.lookedAt));
  return (
    <section aria-label={`Pull request #${pr.number}`} data-pull-request-panel={pr.number} className="flex flex-col gap-2 rounded-md border border-border bg-background px-3 py-2.5">
      <h4 className="flex flex-wrap items-baseline gap-x-2 font-semibold">
        <span className="text-text-2">{pullRequestLabel(pr.number, null)}</span>
        <PullRequestLink url={pr.url} arrow data-pull-request-title className="inline-flex min-w-0 items-center gap-0.5" linkClassName="text-brand underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
          <span className="min-w-0">{facts?.title ?? "Open on GitHub"}</span>
        </PullRequestLink>
      </h4>
      {facts === null ? null : (
        <dl className="flex flex-col gap-1">
          <Fact name="State">{STATE_WORDS[facts.state]}</Fact>
          {facts.conflicts === true ? (
            <Fact name="Merging">
              <span className="font-semibold text-destructive">Conflicts with its base branch</span>
            </Fact>
          ) : null}
          {facts.checks === null ? null : (
            <Fact name="GitHub checks">
              <span className={cn(facts.checks === "red" && "font-semibold text-destructive")}>{CHECKS_WORDS[facts.checks]}</span>
            </Fact>
          )}
          <Fact name="Reviews">
            {facts.reviews.said === "unknown" ? (
              "Couldn't be read"
            ) : facts.reviews.by.length === 0 ? (
              "No reviews yet"
            ) : (
              <ul>
                {facts.reviews.by.map((by) => (
                  <li key={by.login}>
                    {by.login} {REVIEW_WORDS[by.said]}
                    {by.onHead ? "" : ", on an earlier commit"}
                  </li>
                ))}
              </ul>
            )}
          </Fact>
        </dl>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div data-pull-request-read className="min-w-0 flex-1 text-xs text-text-2">
          {why === undefined ? null : <p className="text-destructive">{why}</p>}
          <p>{age === null ? "GitHub hasn't been read yet" : why === undefined ? `Read from GitHub ${age}` : `This is from ${age}`}</p>
        </div>
        {/* Never `disabled` while it reads: that would drop the focus. */}
        <button
          type="button"
          aria-disabled={looking}
          onClick={() => look(record)}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border-strong px-3 text-xs font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring aria-disabled:opacity-60 sm:h-7"
        >
          <RefreshCwIcon aria-hidden className={cn("size-3", looking && "animate-spin")} />
          {looking ? "Reading GitHub…" : "Refresh"}
        </button>
      </div>
    </section>
  );
}

/** Why the facts aren't fresh: what your own look just said, until a newer read lands, else what the record kept. */
function whyUnread(record: PullRequestRecord, mine: Look | undefined): string | undefined {
  if (mine !== undefined && "why" in mine && mine.lookedAt === record.lookedAt) return mine.why;
  return record.lookFailed?.why;
}
