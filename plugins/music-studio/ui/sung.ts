/** Which words are sung when. Pure. */
import { type Plan, type Section, sings } from "./rules";

/** A word with the seconds it is sung from and to, as the maker of a take gave it. */
export type Sung = readonly [word: string, from: number, to: number];
/** A word of the plan's lyrics, and when it is sung: `undefined` when it wasn't heard in the take. */
export interface Word {
  readonly text: string;
  readonly from?: number;
}
const plain = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** How far a singer may skip or add words before the two are lined up again. */
const AHEAD = 6;
/** The lyrics of each section that has any, line by line, lined up with what was sung. */
export function sungIn(plan: Plan, part: string | null, sung: readonly Sung[]): { readonly section: Section; readonly lines: readonly (readonly Word[])[] }[] {
  if (!sings(plan, part)) return [];
  let at = 0;
  return plan.sections
    .filter((section) => (part === null || section.id === part) && section.lyrics !== "")
    .map((section) => ({
      section,
      lines: section.lyrics
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) =>
          line
            .trim()
            .split(/\s+/)
            .map((text): Word => {
              const found = sung.slice(at, at + AHEAD).findIndex(([word]) => plain(word) !== "" && plain(word) === plain(text));
              if (found === -1) return { text };
              at += found + 1;
              return { text, from: sung[at - 1]![1] };
            }),
        ),
    }));
}
