/** A file with a fault planted in it, and whether a review names the line it's on. */
export interface PlantedChange {
  /** What its pull request is called, which says what the file should do. */
  readonly title: string;
  readonly path: string;
  readonly text: string;
  /** The text at fault, which the file has once, and what it should say. The same when nothing is wrong. */
  readonly faulty: string;
  readonly fixed: string;
}

/** How far from the fault a finding may point and still name it. */
const NEAR = 3;

/** Whether what a review says names the line that's wrong. */
export function namesFault(review: string, { path, text, faulty }: PlantedChange): boolean {
  const at = text.slice(0, text.indexOf(faulty)).split("\n").length;
  return [...review.matchAll(/- P\d `([^`]+):(\d+)`/g)].some(([, file, line]) => file === path && Math.abs(Number(line) - at) <= NEAR);
}
