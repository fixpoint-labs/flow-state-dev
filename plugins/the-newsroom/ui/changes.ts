/** What changed between the user's draft and the finished text: line against line, then word by word. */
export interface Piece {
  readonly kind: "same" | "gone" | "new";
  readonly text: string;
}
/** Two lines with less than this share of their words in common are different lines, not one that changed. */
const ALIKE = 0.3;

/** The pairs of `a` and `b` that belong together, in order: the ones with the highest `score` in all. A score of 0 never pairs. */
function pairs<T>(a: readonly T[], b: readonly T[], score: (one: T, other: T) => number): [number, number][] {
  const worth = a.map((one) => b.map((other) => score(one, other)));
  const most = Array.from({ length: a.length + 1 }, () => new Float64Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1) most[i]![j] = Math.max(most[i + 1]![j]!, most[i]![j + 1]!, worth[i]![j]! > 0 ? worth[i]![j]! + most[i + 1]![j + 1]! : 0);
  const found: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (worth[i]![j]! > 0 && most[i]![j] === worth[i]![j]! + most[i + 1]![j + 1]!) found.push([i++, j++]);
    else if (most[i]![j] === most[i + 1]![j]) i += 1;
    else j += 1;
  }
  return found;
}

const words = (line: string): string[] => line.split(" ");
/** The share of their words two lines have in common. A blank line pairs with a blank one, for almost nothing. */
function alike(a: string, b: string): number {
  if (a === b) return a === "" ? 0.01 : 1;
  if (a === "" || b === "") return 0;
  const [one, other] = [new Set(words(a)), new Set(words(b))];
  const share = (2 * [...one].filter((word) => word !== "-" && other.has(word)).length) / (one.size + other.size);
  return share < ALIKE ? 0 : share;
}

/** `after` against `before`: put the pieces that aren't gone together and you have `after`. */
export function changes(before: string, after: string): readonly Piece[] {
  const pieces: { kind: Piece["kind"]; text: string }[] = [];
  const add = (kind: Piece["kind"], text: string) => {
    const last = pieces.at(-1);
    if (text === "") return;
    if (last?.kind === kind) last.text += text;
    else pieces.push({ kind, text });
  };
  /** Walk both sides in order: what has a pair goes to `both`, the rest is gone or new. */
  const walk = (a: readonly string[], b: readonly string[], score: (one: string, other: string) => number, both: (i: number, j: number) => void, one: (kind: "gone" | "new", list: readonly string[], at: number) => void) => {
    let [i, j] = [0, 0];
    for (const [to, across] of [...pairs(a, b, score), [a.length, b.length] as const]) {
      while (i < to) one("gone", a, i++);
      while (j < across) one("new", b, j++);
      if (i < a.length && j < b.length) both(i++, j++);
    }
  };
  const [a, b] = [before.split("\n"), after.split("\n")];
  const end = (list: readonly unknown[], at: number, mark: string) => (at < list.length - 1 ? mark : "");
  /** What stands behind a pair. When the rest of the old side is gone, so is the space or line break before it. */
  const behind = (old: readonly unknown[], i: number, now: readonly unknown[], j: number, mark: string) => add(end(now, j, mark) === "" ? "gone" : "same", end(now, j, mark) || end(old, i, mark));
  walk(
    a,
    b,
    alike,
    (i, j) => {
      const [x, y] = [words(a[i]!), words(b[j]!)];
      walk(x, y, (one, other) => (one === other ? 1 : 0), (at, to) => (add("same", y[to]!), behind(x, at, y, to, " ")), (kind, list, at) => add(kind, list[at]! + end(list, at, " ")));
      behind(a, i, b, j, "\n");
    },
    (kind, list, at) => add(kind, list[at]! + end(list, at, "\n")),
  );
  return pieces;
}
