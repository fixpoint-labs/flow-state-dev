/** Where everything on the map is drawn. The same notes always land in the same place. */
export const WIDE = 812;
/** A topic with at most this many notes names each. In a bigger one a name shows when it is pressed. */
const NAMED = 7;
const GAP = 36;
/** Room above a topic for its name. */
const NAME = 24;

export interface Circle {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}
export interface Dot {
  readonly x: number;
  readonly y: number;
  readonly named: boolean;
}
/** How wide a topic is: room for the names while it has them, and for the dots alone after. */
const radius = (count: number): number => (count === 1 ? 72 : count <= NAMED ? 84 + count * 9 : Math.min(190, 40 + 21 * Math.sqrt(count)));

/** A line from one dot to another, bent a little so that it doesn't run through those between them. */
export function bent(from: Dot, to: Dot): string {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  return `M${from.x} ${from.y}Q${(from.x + to.x) / 2 - dy * 0.14} ${(from.y + to.y) / 2 + dx * 0.14} ${to.x} ${to.y}`;
}

/** Topics side by side in rows, each a circle, with its notes around the middle. */
export function laidOut(groups: readonly { readonly id: string; readonly notes: readonly string[] }[]): { readonly circles: readonly Circle[]; readonly dots: ReadonlyMap<string, Dot>; readonly high: number } {
  const circles: Circle[] = [];
  const dots = new Map<string, Dot>();
  let top = 8;
  let row: { id: string; r: number }[] = [];
  const wide = (all: readonly { r: number }[]) => all.reduce((sum, one) => sum + one.r * 2, 0) + GAP * (all.length + 1);
  const endRow = () => {
    if (row.length === 0) return;
    const most = Math.max(...row.map((one) => one.r));
    const spare = (WIDE - row.reduce((sum, one) => sum + one.r * 2, 0)) / (row.length + 1);
    let x = spare;
    for (const one of row) {
      circles.push({ id: one.id, r: one.r, x: x + one.r, y: top + NAME + most });
      x += one.r * 2 + spare;
    }
    top += NAME + most * 2 + GAP;
    row = [];
  };
  for (const one of groups) {
    const next = { id: one.id, r: radius(one.notes.length) };
    if (wide([...row, next]) > WIDE) endRow();
    row.push(next);
  }
  endRow();
  for (const [nth, { id, x, y, r }] of circles.entries()) {
    const notes = groups.find((one) => one.id === id)!.notes;
    notes.forEach((note, i) => {
      if (notes.length <= NAMED) {
        const ring = notes.length === 1 ? 0 : r * 0.56;
        const turn = (i / notes.length) * Math.PI * 2 - Math.PI / 2 + (nth % 2) * (Math.PI / notes.length);
        dots.set(note, { x: x + ring * Math.cos(turn), y: y - 6 + ring * Math.sin(turn), named: true });
      } else {
        // The sunflower's pattern fills a circle evenly for any number.
        const out = (r - 18) * Math.sqrt((i + 0.5) / notes.length);
        const turn = i * 2.39996;
        dots.set(note, { x: x + out * Math.cos(turn), y: y + out * Math.sin(turn), named: false });
      }
    });
  }
  return { circles, dots, high: top };
}
