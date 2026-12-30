/**
 * What a task's sheet shares with the conversation's cards: the folded block,
 * a run's report drawn compact, its checks counted, and the box you type to a
 * task in, with the requests a click adds to it.
 */
import type { KeyboardEvent, ReactNode } from "react";
import type { ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { ChevronRightIcon } from "lucide-react";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { isOpenCheck, reportCheckLines, RunReportView, type ReportCheckLine, type ReportCheckState } from "@flow-state-dev/ui/components/run-report.tsx";

/** How a check ended, in the words and order its counts are told: a failure first. */
const CHECK_WORDS: readonly (readonly [ReportCheckState, string])[] = [
  ["failed", "failed"],
  ["passed", "passed"],
  ["pre-existing", "pre-existing"],
  ["not done", "not done"],
  ["skipped", "skipped"],
  ["reported", "reported"],
];

/**
 * The check lines counted by how they ended, failure first, as `[state, "2 passed"]`; a state with none is
 * left out. The feed card tells the checks from it.
 */
export function checkCounts(lines: readonly Pick<ReportCheckLine, "state">[]): [ReportCheckState, string][] {
  return CHECK_WORDS.map(([state, words]): [ReportCheckState, number, string] => [state, lines.filter((line) => line.state === state).length, words])
    .filter(([, n]) => n > 0)
    .map(([state, n, words]) => [state, `${n} ${words}`]);
}

/** A folded block: a chevron that turns as it opens, the same look as the Files block's. */
export function Fold({ label, children, open, ...data }: { label: ReactNode; children: ReactNode; /** Drawn open; a press still folds it. */ open?: boolean } & Record<`data-${string}`, boolean | undefined>) {
  return (
    <details {...data} open={open} className="group rounded-lg border border-border bg-card">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-sm text-text-2 hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        {label}
      </summary>
      <div className="border-t border-border px-3.5 py-3">{children}</div>
    </details>
  );
}

/** A suggested change: `label` on its chip, `text` the request a click puts in the compose box. */
export interface SuggestedRequest {
  /** Short plain words: no Markdown, no parentheticals, at most {@link LABEL_MAX} characters. */
  label: string;
  /** The whole request, the check's details included. */
  text: string;
}

const LABEL_MAX = 40;

/**
 * A check's title as a chip's few plain words: Markdown marks and links dropped, parentheticals cut (unless that
 * leaves nothing), one line, cut at a word to fit {@link LABEL_MAX} with the verb in front. A run writes its check titles; a chip shows
 * none of what the title carries beyond the check's name.
 */
const chipLabel = (verb: string, title: string) => {
  const plain = title
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|~~)(.+?)\1/g, "$2")
    .replace(/[`*]/g, "");
  let name = plain;
  // Inner asides first, until none is left, so a nested one leaves no stray bracket.
  for (let cut = ""; cut !== name; ) [cut, name] = [name, name.replace(/\s*[(\[][^()[\]]*[)\]]/g, "")];
  name = name.replace(/\s+/g, " ").trim();
  // A title that was all aside keeps its words rather than leave a bare verb.
  if (name === "") name = plain.replace(/\s+/g, " ").trim();
  const label = `${verb} ${name}`.trim();
  if (label.length <= LABEL_MAX) return label;
  const cut = label.slice(0, LABEL_MAX - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > verb.length ? cut.slice(0, at) : cut).trimEnd()}…`;
};

/**
 * A failed or not-done check's suggested change: a short label for its chip, the whole request for the compose box.
 * Only the label is stripped; `text` keeps the check's words as the run wrote them, for the run to read back.
 */
export const checkRequest = (line: ReportCheckLine): SuggestedRequest => {
  const words = (line.detail === null ? line.title : `${line.title} (${line.detail})`).replace(/`/g, "");
  const failed = line.state === "failed";
  return { label: chipLabel(failed ? "Fix" : "Do", line.title), text: failed ? `Fix the failing check: ${words}` : `Do this check: ${words}` };
};

/** Whether the note already asks for `request`, as a line of its own (a longer request holding it doesn't count; an edited line no longer does). Chips hide on it, appendRequest skips on it. */
const holdsRequest = (words: string, request: string) => words.split("\n").some((line) => line.trim() === request);

/** A request added to the compose box, once: on its own line under what is there, or alone in an empty box. Chips and the body's Request fix both add this way. */
export const appendRequest = (words: string, request: string) => (holdsRequest(words, request) ? words : words.trim() === "" ? request : `${words.trimEnd()}\n${request}`);

/** Each open check of a run's result as a request, a failure first, for the box's chips. */
export function openCheckRequests(result: Pick<ReviewDetail, "report" | "checks"> | undefined): SuggestedRequest[] {
  if (result === undefined) return [];
  return reportCheckLines(result.report ?? null, result.checks)
    .filter(isOpenCheck)
    .sort((a, b) => Number(b.state === "failed") - Number(a.state === "failed"))
    .map(checkRequest);
}

/**
 * A run's report in a card, compact: the registry's `RunReportView` over the `report` harness-manager read
 * (the board's task, a review), the checks the harness ran first in it; with no report, the answer as compact
 * Markdown. Nothing for neither.
 */
export function CompactReport({ report, checks, answer }: { report: ReviewDetail["report"]; checks?: ReviewDetail["checks"]; answer: string | null | undefined }) {
  if (report != null) return <RunReportView report={report} checks={checks ?? null} density="compact" />;
  return answer ? <MarkdownText compact text={answer} /> : null;
}

/**
 * The box you type to a task in, a chip per suggestion (a click adds its whole request to the box, and a chip whose
 * request is in the box hides; the box never starts filled), and under them `children`, the buttons. Cmd or Ctrl with
 * Enter sends; with `enterSends`, Enter alone does, and Shift with Enter starts a line.
 */
export function NoteBox({ words, setWords, label, placeholder, suggestions = [], pending, error, send, enterSends = false, children }: {
  words: string;
  setWords: (words: string) => void;
  label: string;
  placeholder?: string;
  suggestions?: readonly SuggestedRequest[];
  pending: boolean;
  error: string | null;
  /** What the keys do; called only with words in the box. */
  send: () => void;
  enterSends?: boolean;
  children: ReactNode;
}) {
  const chips = suggestions.filter((suggestion) => !holdsRequest(words, suggestion.text));
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || !(event.metaKey || event.ctrlKey || (enterSends && !event.shiftKey))) return;
    event.preventDefault();
    if (words.trim() !== "") send();
  };
  return (
    <div data-note-box className="flex flex-col gap-2">
      <textarea
        aria-label={label}
        value={words}
        rows={2}
        disabled={pending}
        onChange={(e) => setWords(e.target.value)}
        onKeyDown={onKeyDown}
        {...(placeholder ? { placeholder } : {})}
        className="field-sizing-content max-h-40 min-h-16 w-full resize-none rounded-xl border border-border-strong bg-card px-3.5 py-3 text-sm placeholder:text-text-3 focus-visible:border-ring focus-visible:outline-none"
      />
      {chips.length === 0 ? null : (
        <div role="group" aria-label="Suggested changes" className="flex flex-wrap gap-1.5">
          {chips.map(({ label, text }, i) => (
            <button
              key={`${i}:${text}`}
              type="button"
              data-suggestion
              disabled={pending}
              title={text}
              onClick={() => setWords(appendRequest(words, text))}
              className="max-w-full truncate rounded-full border border-border-strong px-2.5 py-0.5 text-xs text-text-2 hover:bg-accent hover:text-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">{children}</div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
