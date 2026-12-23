/** From what is selected in the page to words in the document. Words taken out by a change don't count: they aren't in it any more. */
import type { Span } from "./rules";

/** The paragraph's words as they read now. A paragraph drawn anew has its old words above them. */
const wordsIn = (block: Element): Element | undefined => [...block.querySelectorAll("[data-words]")].find((one) => one.closest("del") === null);
/** The characters of `root` before the boundary, leaving out words that are gone. */
function offsetIn(root: Element, node: Node, offset: number): number {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* text */);
  const boundary = root.ownerDocument.createRange();
  boundary.setStart(node, offset);
  let count = 0;
  for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
    const gone = text.parentElement?.closest("del") != null;
    if (text === node) return count + (gone ? 0 : offset);
    // Past the boundary: this text starts at or after it.
    if (boundary.comparePoint(text, 0) >= 0) return count;
    if (!gone) count += text.textContent!.length;
  }
  return count;
}
/** A paragraph's words, without those that are gone. */
function plainOf(root: Element): string {
  const walker = root.ownerDocument.createTreeWalker(root, 4);
  let out = "";
  for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) if (text.parentElement?.closest("del") == null) out += text.textContent!;
  return out;
}

/** The words `range` covers in `paper`, without the spaces at its ends, or undefined when it covers none. */
export function spanOf(paper: Element, range: Range): Span | undefined {
  const ends: { block: string; from: number; to: number }[] = [];
  for (const block of paper.querySelectorAll<HTMLElement>("[data-block]")) {
    const words = wordsIn(block);
    if (words === undefined || !range.intersectsNode(words)) continue;
    const plain = plainOf(words);
    let from = words.contains(range.startContainer) ? offsetIn(words, range.startContainer, range.startOffset) : 0;
    let to = words.contains(range.endContainer) ? offsetIn(words, range.endContainer, range.endOffset) : plain.length;
    while (from < to && /\s/.test(plain[from]!)) from += 1;
    while (to > from && /\s/.test(plain[to - 1]!)) to -= 1;
    // A triple click ends at the start of the next paragraph, which isn't meant.
    if (to > from) ends.push({ block: block.dataset.block!, from, to });
  }
  const first = ends[0];
  const last = ends.at(-1);
  return first === undefined || last === undefined ? undefined : { block: first.block, from: first.from, last: last.block, to: last.to };
}
