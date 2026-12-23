/** The strings' geometry and physics: how one hangs, where a hand crosses it, and how a cut end falls. */
import { type Card, SIZE, TALL, type Tie, WIDE } from "./rules";

/** A place on the board, in its own units. */
export type Point = { readonly x: number; readonly y: number };

/** Where a card's pin is. */
export const pinOf = (card: Pick<Card, "kind" | "x" | "y">): Point => ({ x: card.x + SIZE[card.kind].w / 2, y: card.y + 7 });

/** Whether `p` is on a card as it is drawn. A fallen one hangs from its pin, by the turn and shift `evidence-board.css` gives it. */
export function onCard(card: Pick<Card, "kind" | "x" | "y">, p: Point, fallen: boolean): boolean {
  const { w, h } = SIZE[card.kind];
  let { x, y } = p;
  if (fallen) {
    const pin = pinOf(card);
    const way = fallsRight(card) ? 1 : -1;
    const turn = (-31 * way * Math.PI) / 180;
    const [dx, dy] = [x - pin.x, y - pin.y];
    x = pin.x + dx * Math.cos(turn) - dy * Math.sin(turn) - way * 0.27 * w;
    y = pin.y + dx * Math.sin(turn) + dy * Math.cos(turn);
  }
  return x >= card.x && x <= card.x + w && y >= card.y - 6 && y <= card.y + h;
}
/** A card near the left edge falls to the right, where there is space for it. */
export const fallsRight = (card: Pick<Card, "x">): boolean => card.x < 130;

/** The low point a string is drawn through: the longer it is, the more it sags. */
const sag = (a: Point, b: Point): Point => {
  const long = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 10 + long * 0.1 };
};
/** The string from `a` to `b`, as an SVG path. */
export const pathOf = (a: Point, b: Point): string => {
  const low = sag(a, b);
  return `M${a.x} ${a.y}Q${low.x} ${low.y} ${b.x} ${b.y}`;
};
/** The point `t` of the way along the string, 0 to 1. */
export const along = (a: Point, b: Point, t: number): Point => {
  const low = sag(a, b);
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * low.x + t * t * b.x, y: u * u * a.y + 2 * u * t * low.y + t * t * b.y };
};

/** Where a string is taken hold of: the middle, or the nearest place to it that no card covers. */
export function middle(cards: readonly Card[], a: Point, b: Point): Point {
  const free = (at: Point) => !cards.some((card) => at.x > card.x - 12 && at.x < card.x + SIZE[card.kind].w + 12 && at.y > card.y - 12 && at.y < card.y + SIZE[card.kind].h + 12);
  for (let off = 0; off <= 0.4; off += 0.04) {
    for (const t of [0.5 - off, 0.5 + off]) if (free(along(a, b, t))) return along(a, b, t);
  }
  return along(a, b, 0.5);
}

const PARTS = 18;
/** How far `p` is from the string, and the nearest place along it. */
export function near(a: Point, b: Point, p: Point): { away: number; t: number } {
  let best = { away: Infinity, t: 0.5 };
  for (let i = 0; i <= PARTS * 2; i += 1) {
    const t = i / (PARTS * 2);
    const at = along(a, b, t);
    const away = Math.hypot(at.x - p.x, at.y - p.y);
    if (away < best.away) best = { away, t };
  }
  return best;
}
const side = (a: Point, b: Point, p: Point) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
/** Where a stroke from `p` to `q` crosses the string, along it, or `undefined`. */
export function crossing(a: Point, b: Point, p: Point, q: Point): number | undefined {
  for (let i = 0; i < PARTS; i += 1) {
    const from = along(a, b, i / PARTS);
    const to = along(a, b, (i + 1) / PARTS);
    if (side(from, to, p) !== side(from, to, q) && side(p, q, from) !== side(p, q, to)) return (i + 0.5) / PARTS;
  }
  return undefined;
}

type Bead = { x: number; y: number; px: number; py: number };
/** One end of a cut string, still on its pin: a chain of beads that recoils, swings and drops. */
export function looseEnd(pin: Point, tip: (t: number) => Point): { step: () => void; path: () => string } {
  const beads: Bead[] = Array.from({ length: 9 }, (_, i) => {
    const at = tip(i / 8);
    // The nearer the cut, the harder it springs back to its pin.
    const kick = (i / 8) ** 2 * 0.09;
    return { ...at, px: at.x + (at.x - pin.x) * kick, py: at.y + (at.y - pin.y) * kick };
  });
  const link = Math.hypot(beads[1]!.x - beads[0]!.x, beads[1]!.y - beads[0]!.y) * 0.92;
  return {
    step: () => {
      for (const bead of beads.slice(1)) {
        const vx = (bead.x - bead.px) * 0.965;
        const vy = (bead.y - bead.py) * 0.965;
        Object.assign(bead, { px: bead.x, py: bead.y, x: bead.x + vx, y: bead.y + vy + 0.9 });
      }
      for (let pass = 0; pass < 6; pass += 1) {
        for (let i = 1; i < beads.length; i += 1) {
          const [a, b] = [beads[i - 1]!, beads[i]!];
          const long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          const pull = (long - link) / long / (i === 1 ? 1 : 2);
          const [dx, dy] = [(b.x - a.x) * pull, (b.y - a.y) * pull];
          b.x -= dx;
          b.y -= dy;
          if (i > 1) {
            a.x += dx;
            a.y += dy;
          }
        }
      }
    },
    // Through the middles between beads, so a chain of straight links looks like string.
    path: () => {
      const at = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
      const bends = beads.slice(1, -1).map((bead, i) => `Q${at(bead.x, bead.y)} ${at((bead.x + beads[i + 2]!.x) / 2, (bead.y + beads[i + 2]!.y) / 2)}`);
      return `M${at(beads[0]!.x, beads[0]!.y)}${bends.join("")}L${at(beads.at(-1)!.x, beads.at(-1)!.y)}`;
    },
  };
}

const TAG = { w: 264, h: 78 };
/** Where the words about a string go, beside its middle: the side that covers the least of the cards. */
export function tagSide(cards: readonly Card[], at: Point): "above" | "below" | "left" | "right" {
  const boxes = {
    above: { x: at.x - TAG.w / 2, y: at.y - 26 - TAG.h },
    below: { x: at.x - TAG.w / 2, y: at.y + 26 },
    left: { x: at.x - 26 - TAG.w, y: at.y - TAG.h / 2 },
    right: { x: at.x + 26, y: at.y - TAG.h / 2 },
  };
  const covered = ({ x, y }: Point) =>
    cards.reduce((sum, card) => {
      const { w, h } = SIZE[card.kind];
      return sum + Math.max(0, Math.min(x + TAG.w, card.x + w) - Math.max(x, card.x)) * Math.max(0, Math.min(y + TAG.h, card.y + h) - Math.max(y, card.y));
    }, 0) +
    // Off the board is worse than over a card.
    (Math.max(0, -x) + Math.max(0, x + TAG.w - WIDE) + Math.max(0, -y) + Math.max(0, y + TAG.h - TALL)) * 1000;
  return (Object.keys(boxes) as (keyof typeof boxes)[]).reduce((best, side) => (covered(boxes[side]) < covered(boxes[best]) ? side : best));
}

/** The two pins a string hangs between, or `undefined` when a card is gone. */
export function endsOf(cards: ReadonlyMap<string, Card>, tie: Pick<Tie, "clue" | "theory">): [Point, Point] | undefined {
  const clue = cards.get(tie.clue);
  const theory = cards.get(tie.theory);
  return clue === undefined || theory === undefined ? undefined : [pinOf(clue), pinOf(theory)];
}
