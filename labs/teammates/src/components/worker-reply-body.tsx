"use client";

/**
 * Worker-originated text in the conversation: two-line preview when long,
 * collapsed by default; short text is fully visible with no control. A
 * finished task's line uses only the expand trigger: its fold holds the
 * task's reply, not a preview.
 */
import { ChevronRightIcon } from "lucide-react";
import { cn } from "../lib/utils";
import { MarkdownText } from "./flow-state/message-response";
import { CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible";

/** Plain-text length above which a single-line reply gets a collapse control. */
export const WORKER_REPLY_PREVIEW_MAX_CHARS = 120;
/** Plain-text length above which a two-line reply gets a collapse control. */
export const WORKER_REPLY_PREVIEW_TWO_LINE_MAX_CHARS = 80;
const WORKER_REPLY_PREVIEW_MAX_LINES = 2;

const PREVIEW_CLAMP = "line-clamp-2 text-sm leading-[1.6]";
const PREVIEW_FADE_BASE =
  "relative after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-8 after:bg-gradient-to-t after:to-transparent";

function workerReplyPreviewClasses(fadeFromClass: string) {
  return cn(PREVIEW_CLAMP, PREVIEW_FADE_BASE, fadeFromClass);
}

/** Bottom fade colours that match each worker-reply card shell. */
export const WORKER_REPLY_PREVIEW_FADE = {
  received: "after:from-card",
} as const;

/** Plain-text body for a worker reply; tolerates legacy non-string values. */
export function workerReplyTextOf(text: unknown): string {
  return typeof text === "string" ? text : "";
}

/** Whether the plain-text body fits in the two-line preview without a control. */
export function fitsWorkerReplyPreview(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "") return true;
  if (/^[\s]*[-*+]\s|```|^#+\s|\|.+\|/m.test(trimmed)) return false;
  const lines = trimmed.split("\n");
  if (lines.length > WORKER_REPLY_PREVIEW_MAX_LINES) return false;
  if (trimmed.length > WORKER_REPLY_PREVIEW_MAX_CHARS) return false;
  if (lines.length === WORKER_REPLY_PREVIEW_MAX_LINES && trimmed.length > WORKER_REPLY_PREVIEW_TWO_LINE_MAX_CHARS) return false;
  return true;
}

/** One markdown subtree: inline clamp while closed, block body while open. */
export function WorkerReplyCollapsibleBody({
  text,
  open,
  fadeFromClass,
}: {
  text: string;
  open: boolean;
  fadeFromClass: string;
}) {
  return (
    <CollapsibleContent forceMount className="px-4 py-3 outline-none">
      <div data-part={open ? "body" : "preview"} className={open ? undefined : workerReplyPreviewClasses(fadeFromClass)}>
        {open ? (
          <MarkdownText compact text={text} />
        ) : (
          <MarkdownText inline className="text-base leading-relaxed" text={text} />
        )}
      </div>
    </CollapsibleContent>
  );
}

/** Full body when the text fits the preview — no expand control. */
export function WorkerReplyStaticBody({ text }: { text: string }) {
  return (
    <div className="px-4 py-3">
      <MarkdownText compact text={text} />
    </div>
  );
}

/** The chevron's turn once its group is open, written out whole so Tailwind sees each class. */
const OPEN_TURN = {
  report: "group-data-[state=open]/report:rotate-90",
  result: "group-data-[state=open]/result:rotate-90",
} as const;

/** Chevron expand/collapse with labels that match open state: it points down while open, as the lab's other folds do. */
export function WorkerReplyExpandTrigger({
  open,
  expandLabel,
  collapseLabel,
  group,
}: {
  open: boolean;
  expandLabel: string;
  collapseLabel: string;
  group: "report" | "result";
}) {
  return (
    <CollapsibleTrigger
      aria-label={open ? collapseLabel : expandLabel}
      className="shrink-0 rounded-sm p-1 text-text-3 hover:bg-surface-raised hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
    >
      <ChevronRightIcon
        aria-hidden
        className={cn("size-3.5 transition-transform", OPEN_TURN[group])}
      />
    </CollapsibleTrigger>
  );
}