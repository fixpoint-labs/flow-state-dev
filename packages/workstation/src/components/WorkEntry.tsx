/**
 * A task or a message between workers as one line of a conversation,
 * or the same line in a box (`small`): whose it is, what it is, how it stands,
 * an arrow that opens the rest in place, and an icon that opens its popup
 * without that. The full-width card is each
 * entry's own (`TaskCard`, the report card). Where the state stands on a line,
 * and whether it has an icon, is the viewer's choice (`lib/conversation-look`).
 */
import { ArrowLeftIcon, ArrowLeftRightIcon, ArrowRightIcon, BanIcon, CheckIcon, CircleAlertIcon, CircleDashedIcon, CircleIcon, CircleQuestionMarkIcon, GitMergeIcon, GitPullRequestIcon, Maximize2Icon, PauseIcon, XIcon, type LucideIcon } from "lucide-react";
import { useState, type HTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { FoldTrigger } from "@flow-state-dev/ui/components/workforce-lines.tsx";
import { useConversationLook, type EntrySize } from "../lib/conversation-look";
import type { TaskPresentation, TaskWord } from "../lib/task-presentation";
import { cn } from "../lib/utils";
import { Collapsible, CollapsibleContent } from "./ui/collapsible";
import { WorkingDots } from "./WorkingDots";

/** How a message between workers stands, in the conversation's words. */
type MessageWord = "told" | "asking" | "replied" | "wrote" | "answered" | "no answer yet" | "not answered" | "not sent" | "paused";

/** How an entry stands: its word, and the class that colours it. `pill`, when it has one, is the word's on a filled ground. */
export interface EntryState extends Pick<TaskPresentation, "tone"> {
  word: TaskWord | "merged" | MessageWord;
  pill?: string;
}

/** Each state's icon, the same in every size. Work under way has the small dots. */
const ICONS: Readonly<Record<EntryState["word"], LucideIcon | "dots">> = {
  queued: CircleDashedIcon,
  idle: CircleIcon,
  running: "dots",
  "waiting on you": CircleQuestionMarkIcon,
  "Waiting on PR": GitPullRequestIcon,
  merged: GitMergeIcon,
  done: CheckIcon,
  quiet: CircleAlertIcon,
  failed: XIcon,
  cancelled: BanIcon,
  told: ArrowRightIcon,
  asking: "dots",
  replied: ArrowLeftRightIcon,
  answered: ArrowLeftRightIcon,
  wrote: ArrowLeftIcon,
  "no answer yet": CircleDashedIcon,
  "not answered": XIcon,
  "not sent": XIcon,
  paused: PauseIcon,
};

/**
 * How an entry stands: its icon, its word and, while it runs, for how long. As a filled `pill` it is a card's;
 * on a line it is coloured text, but for one that waits on you: the highlighter is only ever a ground.
 */
export function EntryStateMark({ state, time, icon = true, pill = false }: { state: EntryState; time?: string; icon?: boolean; pill?: boolean }) {
  const Icon = ICONS[state.word];
  const filled = pill || state.word === "waiting on you";
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 text-xs whitespace-nowrap", filled ? cn("rounded-full px-2 py-0.5 font-medium", state.pill) : state.tone)} data-task-pill>
      {!icon ? null : Icon === "dots" ? <WorkingDots className="[zoom:0.72]" /> : <Icon aria-hidden className="size-3.5 shrink-0" />}
      <span className={cn("inline-block", pill && "first-letter:uppercase")} data-task-status>
        {state.word}
      </span>
      {time === undefined ? null : (
        <span className="font-mono max-sm:hidden" data-task-since>
          · {time}
        </span>
      )}
    </span>
  );
}

/** A fold's chevron, alone at its header's end: padded so the control is more than its glyph. */
export const CHEVRON = "shrink-0 rounded-sm p-1 text-text-3 hover:bg-surface-raised hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

/**
 * A header that holds controls of its own as its fold's toggle: a click
 * anywhere on it opens or folds it, except on a control inside it (the
 * words that open the task, a pull request's link, the chevron, which
 * toggles by itself).
 */
export function toggleOnHeader(setOpen: (update: (open: boolean) => boolean) => void) {
  return (event: MouseEvent<HTMLElement>) => {
    if ((event.target as Element).closest("a, button, input, [role=button]") !== null) return;
    setOpen((open) => !open);
  };
}

/** In a narrow window the words have the entry's first row to themselves, after the picture. */
const NARROW_WORDS = "max-sm:grow max-sm:basis-[calc(100%-3rem)]";

/** Work you are likely to look in on: its open icon always shows. */
const LIVE: readonly EntryState["word"][] = ["running", "asking", "quiet", "waiting on you"];

/**
 * One entry, as a line or in a small box. Its words open its popup when it has one (`onOpen`), and so does the icon
 * after its arrow: a line keeps it in sight while the work is under way or waits on you, and shows it on the rest when
 * pointed at. Anywhere else on it, and its arrow, open `children` in place under it. In a narrow window how it stands
 * goes under the words, which would have no space beside it.
 */
export function WorkEntry({
  size,
  face,
  who,
  title,
  said = false,
  state,
  time,
  label,
  onOpen,
  children,
  ...rest
}: {
  size: Exclude<EntrySize, "large">;
  /** The worker's picture, or its harness's mark, at a line's size. */
  face: ReactNode;
  /** Whose it is, by name; none for a line that is nobody's. */
  who?: string;
  title: string;
  /** Its words were said, not a task's title: they read lighter. */
  said?: boolean;
  state: EntryState;
  /** How long it has run, or how many messages it holds. */
  time?: string;
  /** Its accessible name: whose it is and what, in a sentence. */
  label: string;
  onOpen?: () => void;
  /** What it opens to. */
  children?: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, "title">) {
  const { line } = useConversationLook();
  const [open, setOpen] = useState(false);
  const small = size === "small";
  // The two that put the title first name the worker after it, quietly: the picture usually says whose it is.
  const titleFirst = small || line === "end";
  const words = titleFirst ? (
    <span className={cn(!said && "font-medium")}>{title}</span>
  ) : (
    <>
      {who === undefined ? null : <span className="font-medium text-foreground">{who} </span>}
      {who === undefined ? null : "· "}
      {title}
    </>
  );
  // On what cuts the words short, whose colour its "…" takes.
  const cut = cn("min-w-0 truncate", titleFirst && !said ? "text-foreground" : "text-text-2", NARROW_WORDS);
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section {...rest} data-entry-size={size} className={cn("text-sm", small ? "w-fit max-w-full rounded-lg border border-border bg-card px-2.5" : "w-full")}>
        <div className={cn("group/entry flex min-h-8 cursor-pointer items-center gap-2 max-sm:flex-wrap max-sm:gap-y-0 max-sm:py-1", !small && "-mx-2 rounded-md px-2 hover:bg-accent")} data-part="label" onClick={toggleOnHeader(setOpen)}>
          {face}
          {onOpen === undefined ? (
            <span className={cut}>{words}</span>
          ) : (
            <button type="button" aria-label={label} title={title} onClick={onOpen} className={cn(cut, "rounded-sm text-left hover:underline focus-visible:outline-2 focus-visible:outline-ring")}>
              {words}
            </button>
          )}
          {!titleFirst || who === undefined ? null : (
            <span className={cn("shrink-0 text-xs text-text-3 max-sm:hidden", !small && "rounded-[5px] bg-muted px-1.5 leading-[18px]")} data-entry-who>
              {who}
            </span>
          )}
          {!small && line === "end" ? <span className="flex-1 max-sm:hidden" /> : null}
          {/* Under the words, not under the picture. */}
          <span className="hidden w-5 shrink-0 max-sm:block" />
          <EntryStateMark state={state} time={time} icon={small || line !== "text"} />
          <FoldTrigger aria-label={`${open ? "Hide" : "Show"} details: ${label}`} className={cn(CHEVRON, "-ml-1")} />
          {onOpen === undefined ? (
            // Keeps the ends of a stack's lines under each other.
            !small && line === "end" ? <span className="-ml-2 size-6 shrink-0" /> : null
          ) : (
            // The words are the same button, and have the tab stop.
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Open: ${label}`}
              title="Open"
              data-entry-open
              onClick={onOpen}
              className={cn(
                "-ml-2 grid size-6 shrink-0 place-items-center rounded-sm text-text-3 hover:bg-surface-raised hover:text-foreground",
                !small && !open && !LIVE.includes(state.word) && "opacity-0 group-focus-within/entry:opacity-100 group-hover/entry:opacity-100 pointer-coarse:opacity-100",
              )}
            >
              <Maximize2Icon aria-hidden className="size-3.5" />
            </button>
          )}
        </div>
        <CollapsibleContent data-part="body" className="flex flex-col items-start gap-2 pt-0.5 pb-2.5 pl-7">
          {/* Where a narrow window leaves no space for the name beside the title. */}
          {titleFirst && who !== undefined ? <span className="text-xs text-text-3 sm:hidden">{who}</span> : null}
          {children}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
