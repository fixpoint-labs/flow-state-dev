/** Where comments and changes stand in the document as it is drawn. */
import { fresh, says, type Mark } from "./comments";
import type { Place } from "./rules";

/** Words to paint: `part` of the `nth` place where `words` stand. */
export interface Spot {
  readonly id: string;
  readonly words: string;
  readonly nth: number;
  readonly part?: string;
  readonly look: Look;
}
export const LOOKS = ["comment", "new", "unasked"] as const;
export type Look = (typeof LOOKS)[number];

// Not compared, so it doesn't matter where the drawing breaks a line, what stands between two cells, or a sign that only formats.
const GAP = /[\s·|*_`~]/u;
const close = (text: string) => [...text].filter((sign) => !GAP.test(sign)).join("");
const count = (text: string, part: string) => (part === "" ? 0 : text.split(part).length - 1);

export const quoted = (id: string, quote: string, place: Place | undefined): Spot => ({ id, words: quote.replace(/…$/, ""), nth: place?.nth ?? 1, look: "comment" });
/** Where the new words of `mark` stand in `content`. Nothing when it only took words out. */
export function newWords(id: string, mark: Mark, content: string): Spot | undefined {
  const words = says(mark.after);
  if (words === "") return undefined;
  return { id, words, nth: count(close(says(content.slice(0, mark.at))), close(words)) + 1, part: says(fresh(mark)), look: mark.comments.length === 0 ? "unasked" : "new" };
}

/** The signs drawn in `root`, and the range of a stretch of them. */
export function drawnIn(root: Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const at: { node: Text; offset: number }[] = [];
  let text = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    for (let offset = 0; offset < node.data.length; offset += 1) {
      if (GAP.test(node.data[offset]!)) continue;
      text += node.data[offset]!;
      at.push({ node, offset });
    }
  }
  return ({ words, nth, part }: Pick<Spot, "words" | "nth" | "part">): Range | undefined => {
    const whole = close(words);
    if (whole === "") return undefined;
    let start = -1;
    for (let left = nth; left > 0; left -= 1) {
      const next = text.indexOf(whole, start + 1);
      if (next < 0) break;
      start = next;
    }
    if (start < 0) return undefined;
    const own = close(part ?? "");
    const inside = own === "" ? -1 : whole.indexOf(own);
    const [from, length] = inside < 0 ? [start, whole.length] : [start + inside, own.length];
    const range = document.createRange();
    range.setStart(at[from]!.node, at[from]!.offset);
    const end = at[from + length - 1]!;
    range.setEnd(end.node, end.offset + 1);
    return range;
  };
}
