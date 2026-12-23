/** Notes in the margin, each level with the words it is about, and none over another. */
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";

const GAP = 10;
export interface Beside {
  readonly id: string;
  /** Its paragraph, and where in it. */
  readonly block: string;
  readonly at: number;
  readonly card: ReactNode;
}

/** Where a note's words start on the page: its mark or its change, else its paragraph. */
function topOf(paper: HTMLElement, note: Beside): number {
  const block = paper.querySelector<HTMLElement>(`[data-block="${CSS.escape(note.block)}"]`);
  if (block === null) return 0;
  const all = block.getBoundingClientRect();
  // The line `at` is on, from how far into the words it stands.
  const words = [...block.querySelectorAll("[data-words]")].find((one) => one.closest("del") === null) ?? block;
  const walker = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  let left = note.at;
  for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
    if (text.parentElement?.closest("del")) continue;
    const { length } = text.textContent!;
    if (left < length) {
      const range = document.createRange();
      range.setStart(text, left);
      range.setEnd(text, left + 1);
      const rect = range.getClientRects()[0];
      return (rect ?? all).top - paper.getBoundingClientRect().top;
    }
    left -= length;
  }
  return all.top - paper.getBoundingClientRect().top;
}

export function Margin({ notes, active, paper }: { notes: readonly Beside[]; active: string | undefined; paper: RefObject<HTMLDivElement | null> }) {
  const margin = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState<{ tops: ReadonlyMap<string, number>; height: number; /** Those that had a place before: only they move, a new one appears. */ before: ReadonlySet<string> }>({ tops: new Map(), height: 0, before: new Set() });
  const latest = useRef({ notes, active });
  latest.current = { notes, active };
  const place = useRef(() => {
    const { notes: all, active: on } = latest.current;
    if (paper.current === null || margin.current === null) return;
    const sizes = new Map([...margin.current.children].map((child) => [(child as HTMLElement).dataset.for!, (child as HTMLElement).offsetHeight]));
    const wish = all.map((note) => topOf(paper.current!, note));
    const height = (at: number) => sizes.get(all[at]!.id) ?? 0;
    const down = (from: number, tops: number[]) => {
      for (let at = from; at < all.length; at += 1) tops[at] = Math.max(wish[at]!, at === 0 ? 0 : tops[at - 1]! + height(at - 1) + GAP);
      return tops;
    };
    let tops = down(0, []);
    const pick = all.findIndex((note) => note.id === on);
    if (pick > 0 && tops[pick]! > wish[pick]!) {
      // The one picked stands level with its words, and those before it make room as far as they can.
      const moved = [...tops];
      moved[pick] = wish[pick]!;
      for (let at = pick - 1; at >= 0; at -= 1) moved[at] = Math.min(moved[at]!, moved[at + 1]! - height(at) - GAP);
      const short = Math.min(0, moved[0]!);
      tops = down(pick + 1, moved.map((top) => top - short).slice(0, pick + 1));
    }
    const end = all.length === 0 ? 0 : tops.at(-1)! + height(all.length - 1);
    setPlaced((now) => (now.height === end && all.every((note, at) => now.tops.get(note.id) === tops[at]) && now.tops.size === all.length ? now : { tops: new Map(all.map((note, at) => [note.id, tops[at]!])), height: end, before: new Set(now.tops.keys()) }));
  });
  // Every draw can move the words or resize a note, so look again after each. It settles: the same places change nothing.
  useLayoutEffect(() => place.current());
  useLayoutEffect(() => {
    const watch = new ResizeObserver(() => place.current());
    if (paper.current !== null) watch.observe(paper.current);
    if (margin.current !== null) watch.observe(margin.current);
    void document.fonts?.ready.then(() => place.current());
    return () => watch.disconnect();
  }, [paper]);
  return (
    <div ref={margin} className="rv-margin" style={{ minHeight: placed.height }}>
      {notes.map((note) => {
        const top = placed.tops.get(note.id);
        // Not `visibility`: a box to write in takes the keyboard before its place is known.
        return (
          <div key={note.id} data-for={note.id} className="rv-beside" data-moves={placed.before.has(note.id) ? "" : undefined} style={{ transform: `translateY(${top ?? 0}px)`, opacity: top === undefined ? 0 : undefined }}>
            {note.card}
          </div>
        );
      })}
    </div>
  );
}
