/**
 * The conversation's chapters: a small stack of ticks in its top left corner, one for each line you
 * sent, the one you are reading drawn longer. Pointing at the stack, focusing it or pressing it opens
 * the list of those lines by their first words, and picking one takes you to it.
 */
import { useEffect, useRef, useState } from "react";
import type { ItemLine } from "@flow-state-dev/react";
import type { MessageItem } from "@flow-state-dev/core/items";
import { textOf } from "./lines";
import { cn } from "../lib/utils";

/** One part of the conversation: the line that starts it, and its first words. */
export type Chapter = { id: string; title: string };

/** The most ticks drawn: a longer conversation shows the ones around where you are, and the list holds them all. */
export const TICKS_MAX = 12;

/** How far past its resting place a line still counts as reached, so one just picked is the one marked. */
const REACHED_WITHIN = 8;

/** A line of yours each starts one: named by its first line of words, or by its files when it has none. */
export function chaptersOf(lines: readonly ItemLine[]): Chapter[] {
  return lines.flatMap((line) => {
    if (line.kind !== "user") return [];
    return [{ id: line.id, title: textOf(line.item as MessageItem).split("\n").find((l) => l.trim() !== "")?.trim() ?? "Attached files" }];
  });
}

/** The ticks to draw around `at`: all of them, or {@link TICKS_MAX} with `at` as near the middle as the ends allow. */
export function ticksAround(count: number, at: number): { from: number; to: number } {
  if (count <= TICKS_MAX) return { from: 0, to: count };
  const from = Math.min(Math.max(0, at - Math.floor(TICKS_MAX / 2)), count - TICKS_MAX);
  return { from, to: from + TICKS_MAX };
}

/**
 * The chapter on screen: the last whose line has reached the top of `scroller`, `gap` below its edge, or the
 * last of all once the reader is at the end. `count`: how many there are.
 */
function useChapterAt(scroller: HTMLElement | null, count: number, gap: number, atEnd: boolean): number {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (scroller === null) return;
    let frame: number | undefined;
    const read = () => {
      frame = undefined;
      const edge = scroller.getBoundingClientRect().top + gap + REACHED_WITHIN;
      const tops = Array.from(scroller.querySelectorAll<HTMLElement>("[data-sent-line]"), (el) => el.getBoundingClientRect().top);
      setAt(Math.max(0, tops.filter((top) => top <= edge).length - 1));
    };
    const later = () => {
      frame ??= requestAnimationFrame(read);
    };
    later();
    scroller.addEventListener("scroll", later, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", later);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [scroller, count, gap]);
  return atEnd ? count - 1 : Math.min(at, count - 1);
}

/** The ticks and their list; nothing for a conversation with fewer than two chapters. */
export function Chapters({ chapters, scroller, gap, atEnd, onPick }: {
  chapters: readonly Chapter[];
  /** The conversation's scrolling element, whose lines of yours carry `data-sent-line`. */
  scroller: HTMLElement | null;
  /** How far below its top edge a picked line rests. */
  gap: number;
  /** The reader is at the conversation's end. */
  atEnd: boolean;
  onPick: (id: string) => void;
}) {
  const at = useChapterAt(scroller, chapters.length, gap, atEnd);
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) current.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  if (chapters.length < 2) return null;
  const { from, to } = ticksAround(chapters.length, at);
  return (
    <nav
      aria-label="Chapters"
      data-chapters
      className="absolute top-3 left-0 z-30 max-md:top-14"
      // A finger has no hover: its press on the ticks opens the list.
      onPointerEnter={(event) => event.pointerType === "mouse" && setOpen(true)}
      onPointerLeave={(event) => event.pointerType === "mouse" && setOpen(false)}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOpen(false)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        setOpen(false);
        toggle.current?.focus();
      }}
    >
      <button
        ref={toggle}
        type="button"
        aria-label="Chapters"
        aria-expanded={open}
        // A mouse opened it by pointing, so its click keeps it open.
        onPointerUp={(event) => event.pointerType !== "mouse" && setOpen((was) => !was)}
        onClick={(event) => event.detail === 0 && setOpen((was) => !was)}
        className="group/ticks flex w-7 flex-col items-start gap-1.5 rounded-r-md py-2 pl-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        {chapters.slice(from, to).map((chapter, i) => (
          <span
            key={chapter.id}
            aria-hidden
            data-tick
            data-current={from + i === at ? "true" : undefined}
            className={cn("h-0.5 rounded-full transition-[width,background-color] duration-200 motion-reduce:transition-none", from + i === at ? "w-4 bg-foreground" : "w-2.5 bg-(--line3) group-hover/ticks:bg-text-3")}
          />
        ))}
      </button>
      {open ? (
        // The padding joins it to the ticks, so a pointer on its way over never leaves.
        <div className="absolute top-0 left-6 pl-1">
          <ol data-chapter-list className="max-h-[min(22rem,60vh)] w-72 max-w-[calc(100vw-4rem)] overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-(--shadow-card)">
            {chapters.map((chapter, i) => (
              <li key={chapter.id}>
                <button
                  ref={i === at ? current : undefined}
                  type="button"
                  aria-current={i === at ? "true" : undefined}
                  title={chapter.title}
                  onClick={() => {
                    onPick(chapter.id);
                    setOpen(false);
                  }}
                  className={cn(
                    "block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                    i === at ? "text-foreground" : "text-text-2",
                  )}
                >
                  {chapter.title}
                </button>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </nav>
  );
}
