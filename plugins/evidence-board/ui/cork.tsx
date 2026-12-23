/** The board you touch: cards you drag, string you pull from a pin, and strings you cut. */
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Held } from "./api";
import { before, type Board, type Card, type Edit, forecast, freshId, SIZE, signed, standings, TALL, type Tie, WIDE } from "./rules";
import { useReducedMotion } from "./shared/page";
import { along, crossing, endsOf, looseEnd, middle, near, pathOf, type Point, tagSide } from "./strings";

export type Chosen = { readonly kind: "card" | "tie"; readonly id: string } | undefined;

type Gesture =
  | { readonly type: "drag"; readonly id: string; readonly from: Point; readonly at: Point; readonly now: Point; readonly moved: boolean }
  | { readonly type: "tie"; readonly id: string; readonly now: Point; readonly onto: string | undefined }
  | { readonly type: "slash"; readonly trail: readonly Point[]; readonly from: Point; readonly tapped: string | undefined };

/** The edits that put a cut string back, and nothing else. */
export const retie = (tie: Tie): Edit => ({ do: "tie", tie });

const inside = (card: Card, p: Point) => p.x >= card.x && p.x <= card.x + SIZE[card.kind].w && p.y >= card.y - 6 && p.y <= card.y + SIZE[card.kind].h;

export function Cork({ held, chosen, onChoose }: { held: Held; chosen: Chosen; onChoose: (chosen: Chosen) => void }) {
  const { edit } = held;
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [gesture, setGesture] = useState<Gesture>();
  const live = useRef<Gesture>(undefined);
  const [hovered, setHovered] = useState<string>();
  const cuts = useRef(new Map<string, number>());
  const slashed = useRef<Tie[]>([]);
  const uncut = useRef(held.board);
  const set = useCallback((next: Gesture | undefined) => {
    live.current = next;
    setGesture(next);
  }, []);

  useLayoutEffect(() => {
    const node = frame.current!;
    const fit = () => setScale(Math.min(node.clientWidth / WIDE, node.clientHeight / TALL));
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(node);
    return () => watch.disconnect();
  }, []);

  // A card pushed with the arrow keys is saved once, when the keys rest.
  const [pushed, setPushed] = useState<{ id: string; x: number; y: number }>();
  const rest = useRef<() => void>(undefined);
  rest.current = () => {
    if (pushed === undefined) return;
    edit([{ do: "move", ...pushed }]);
    setPushed(undefined);
  };
  useEffect(() => {
    if (pushed === undefined) return;
    const timer = setTimeout(() => rest.current?.(), 350);
    return () => clearTimeout(timer);
  }, [pushed]);
  useEffect(() => () => rest.current?.(), []);

  // A card in the hand is drawn where the hand is, whatever a read says meanwhile.
  const board: Board = useMemo(
    () => {
      const moving = gesture?.type === "drag" && gesture.moved ? { id: gesture.id, ...gesture.now } : pushed;
      return moving === undefined ? held.board : { ...held.board, cards: held.board.cards.map((card) => (card.id === moving.id ? { ...card, ...moving } : card)) };
    },
    [held.board, gesture, pushed],
  );
  const byId = useMemo(() => new Map(board.cards.map((card) => [card.id, card])), [board.cards]);
  const { ranked, leader } = useMemo(() => standings(held.board), [held.board]);
  const standing = useMemo(() => new Map(ranked.map((one) => [one.theory.id, one])), [ranked]);
  // Cards keep one order in the page, so moving one never moves the keyboard's place; the last moved lies on top.
  const inOrder = useMemo(() => board.cards.map((card, at) => ({ card, layer: at + 1 })).sort((a, b) => (a.card.kind === b.card.kind ? (a.card.id < b.card.id ? -1 : 1) : a.card.kind === "theory" ? -1 : 1)), [board.cards]);

  const pointOf = (event: { clientX: number; clientY: number }): Point => {
    const box = frame.current!.firstElementChild!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale };
  };
  const cardAt = (p: Point) => board.cards.findLast((card) => inside(card, p));
  const pinAt = (p: Point) => board.cards.findLast((card) => Math.hypot(card.x + SIZE[card.kind].w / 2 - p.x, card.y + 7 - p.y) < 20);
  const tieAt = (p: Point, reach: number) => {
    let best: { id: string; away: number } | undefined;
    for (const tie of board.ties) {
      const ends = endsOf(byId, tie);
      if (ends === undefined) continue;
      const { away } = near(...ends, p);
      if (away < reach && away < (best?.away ?? Infinity)) best = { id: tie.id, away };
    }
    return best?.id;
  };

  const cut = useCallback(
    (tie: Tie, t = 0.5) => {
      cuts.current.set(tie.id, t);
      slashed.current = [...slashed.current, tie];
      const said = slashed.current.length === 1 ? "String cut." : `${slashed.current.length} strings cut.`;
      edit([{ do: "cut", id: tie.id }], { said, edits: slashed.current.map(retie), since: uncut.current });
      onChoose(undefined);
      setHovered(undefined);
    },
    [edit, onChoose],
  );

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || (event.target as Element).closest("[data-press]") !== null) return;
    // Held through the whole gesture: let go outside the sheet, and the sheet must not take it as a press on its backdrop.
    event.currentTarget.setPointerCapture(event.pointerId);
    slashed.current = [];
    uncut.current = held.board;
    const p = pointOf(event);
    const pin = pinAt(p);
    const card = cardAt(p);
    if (pin !== undefined) return set({ type: "tie", id: pin.id, now: p, onto: undefined });
    if (card !== undefined) return set({ type: "drag", id: card.id, from: p, at: { x: card.x, y: card.y }, now: { x: card.x, y: card.y }, moved: false });
    set({ type: "slash", trail: [p], from: p, tapped: tieAt(p, 14) });
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const p = pointOf(event);
    const now = live.current;
    if (now === undefined) {
      if (event.pointerType === "mouse") setHovered(pinAt(p) === undefined && cardAt(p) === undefined ? tieAt(p, 14) : undefined);
      return;
    }
    if (now.type === "drag") {
      const moved = now.moved || Math.hypot(p.x - now.from.x, p.y - now.from.y) > 4;
      return set({ ...now, moved, now: { x: now.at.x + p.x - now.from.x, y: now.at.y + p.y - now.from.y } });
    }
    if (now.type === "tie") {
      const kind = byId.get(now.id)?.kind;
      return set({ ...now, now: p, onto: board.cards.findLast((card) => card.kind !== kind && inside(card, p))?.id });
    }
    const last = now.trail.at(-1)!;
    for (const tie of held.board.ties) {
      if (slashed.current.some((one) => one.id === tie.id)) continue;
      const ends = endsOf(byId, tie);
      const t = ends === undefined ? undefined : crossing(...ends, last, p);
      // Only where the string shows: it runs behind the cards.
      if (t !== undefined && cardAt(along(...ends!, t)) === undefined) cut(tie, t);
    }
    set({ ...now, trail: [...now.trail.slice(-14), p] });
  };
  const up = () => {
    const now = live.current;
    set(undefined);
    if (now === undefined) return;
    if (now.type === "drag") {
      if (now.moved) edit([{ do: "move", id: now.id, ...now.now }]);
      else onChoose({ kind: "card", id: now.id });
    } else if (now.type === "tie") {
      const [from, onto] = [byId.get(now.id), byId.get(now.onto ?? "")];
      if (from === undefined) return;
      if (onto === undefined) return void (inside(from, now.now) && onChoose({ kind: "card", id: from.id }));
      const [clue, theory] = from.kind === "clue" ? [from, onto] : [onto, from];
      const old = held.board.ties.find((tie) => tie.clue === clue.id && tie.theory === theory.id);
      if (old !== undefined) return onChoose({ kind: "tie", id: old.id });
      const id = freshId("s");
      edit([{ do: "tie", tie: { id, clue: clue.id, theory: theory.id, side: "for" } }], { said: "Clue linked.", edits: [{ do: "cut", id, ...before(theory) }] });
      onChoose({ kind: "tie", id });
    } else if (slashed.current.length === 0 && Math.hypot(now.trail.at(-1)!.x - now.from.x, now.trail.at(-1)!.y - now.from.y) < 6) {
      onChoose(now.tapped === undefined ? undefined : { kind: "tie", id: now.tapped });
    }
  };

  // Esc lets go of what is in the hand. Taken on the window, before Teammates' sheet would close on it.
  const busy = gesture !== undefined;
  useEffect(() => {
    if (!busy) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      set(undefined);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, set]);

  const nudge = (event: KeyboardEvent, card: Card) => {
    const by = event.shiftKey ? 60 : 12;
    const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[event.key] ?? [0, 0];
    if (dx === 0 && dy === 0) return;
    event.preventDefault();
    const { w, h } = SIZE[card.kind];
    setPushed({ id: card.id, x: Math.min(WIDE - w - 8, Math.max(8, card.x + dx!)), y: Math.min(TALL - h - 8, Math.max(8, card.y + dy!)) });
  };

  const pulling = gesture?.type === "tie" ? byId.get(gesture.id) : undefined;
  return (
    <div ref={frame} className="eb-cork" data-busy={gesture?.type} role="group" aria-label="The board" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => set(undefined)} onPointerLeave={() => setHovered(undefined)}>
      <div className="eb-plane" style={{ width: WIDE, height: TALL, transform: `translate(-50%, -50%) scale(${scale})`, visibility: scale === 0 ? "hidden" : undefined }}>
        <span id="eb-moves" hidden>
          Arrow keys move this card. Enter opens it.
        </span>
        <svg className="eb-strings" viewBox={`0 0 ${WIDE} ${TALL}`} aria-hidden="true">
          {board.ties.map((tie) => {
            const ends = endsOf(byId, tie);
            if (ends === undefined) return null;
            const lit = hovered === tie.id || (chosen?.kind === "tie" && chosen.id === tie.id);
            return (
              <g key={tie.id} className="eb-string" data-side={tie.side} data-doubt={tie.doubt !== null || undefined} data-lit={lit || undefined} data-solid={byId.get(tie.clue)!.weight === "solid" || undefined}>
                <path className="eb-shade" d={pathOf(...ends)} />
                <path className="eb-thread" d={pathOf(...ends)} />
                {tie.doubt === null ? null : <Fray ends={ends} />}
              </g>
            );
          })}
        </svg>
        {inOrder.map(({ card, layer }) => {
          const stands = standing.get(card.id);
          return (
            <button
              key={card.id}
              type="button"
              className="eb-card"
              data-kind={card.kind}
              // It falls to the side with room for it.
              data-left={card.x < 130 || undefined}
              data-fallen={stands?.fallen || undefined}
              data-leads={leader?.id === card.id || undefined}
              data-held={(gesture?.type === "drag" && gesture.moved && gesture.id === card.id) || undefined}
              data-chosen={(chosen?.kind === "card" && chosen.id === card.id) || undefined}
              data-target={(gesture?.type === "tie" && gesture.onto === card.id) || undefined}
              aria-pressed={chosen?.kind === "card" && chosen.id === card.id}
              aria-label={stands === undefined ? `Clue: ${card.text}. ${card.weight === "solid" ? "Solid" : "Shaky"}.` : `Theory: ${card.text}. Strength ${signed(stands.strength)}${stands.fallen ? ", fallen" : leader?.id === card.id ? ", leads" : ""}.`}
              style={{ left: card.x, top: card.y, width: SIZE[card.kind].w, height: SIZE[card.kind].h, zIndex: layer, ["--tilt" as string]: `${((card.id.charCodeAt(card.id.length - 1) % 5) - 2) * 0.6}deg` }}
              // A pointer's press is the board's to read, above; this is the keyboard's.
              onClick={(event) => event.detail === 0 && onChoose({ kind: "card", id: card.id })}
              onKeyDown={(event) => nudge(event, card)}
              onBlur={() => rest.current?.()}
              aria-describedby="eb-moves"
            >
              <span className="eb-paper">
                {stands === undefined ? null : (
                  <span className="eb-strength">
                    <b key={stands.strength}>{signed(stands.strength)}</b>
                    <i>{stands.fallen ? "Fallen" : leader?.id === card.id ? "Leads" : stands.ties.length === 0 ? "No clues yet" : ""}</i>
                  </span>
                )}
                <span className="eb-words">{card.text}</span>
                {card.kind === "theory" ? null : (
                  <span className="eb-from">
                    <span>{card.source === "" ? "No source" : sourceName(card.source)}</span>
                    <Weight weight={card.weight} />
                  </span>
                )}
              </span>
              <span className="eb-pin" />
            </button>
          );
        })}
        <svg className="eb-strings" data-over viewBox={`0 0 ${WIDE} ${TALL}`} aria-hidden="true">
          <LooseEnds board={held.board} cuts={cuts.current} />
          {pulling === undefined || gesture?.type !== "tie" ? null : (
            <g className="eb-string" data-side="for" data-lit>
              <path className="eb-thread" d={pathOf({ x: pulling.x + SIZE[pulling.kind].w / 2, y: pulling.y + 7 }, gesture.now)} />
            </g>
          )}
          {gesture?.type !== "slash" || gesture.trail.length < 2 ? null : <polyline className="eb-slash" points={gesture.trail.map((p) => `${p.x},${p.y}`).join(" ")} />}
        </svg>
        {held.board.ties.map((tie) => {
          const ends = endsOf(byId, tie);
          if (ends === undefined) return null;
          const at = middle(board.cards, ...ends);
          const clue = byId.get(tie.clue)!;
          const said = forecast(held.board, tie.id);
          return (
            <div key={tie.id} className="eb-mid" data-doubt={tie.doubt !== null || undefined} data-shown={hovered === tie.id || (chosen?.kind === "tie" && chosen.id === tie.id) || undefined} data-tag={tagSide(board.cards, at)} style={{ left: at.x, top: at.y }}>
              <button type="button" data-press className="eb-scissors" aria-label={`Cut the string from “${clue.text}” to “${byId.get(tie.theory)!.text}”. ${said}`} onClick={() => ((slashed.current = []), (uncut.current = held.board), cut(tie))} onPointerEnter={() => setHovered(tie.id)}>
                <Scissors />
              </button>
              <span className="eb-would" aria-hidden="true">
                {tie.doubt === null ? null : (
                  <span className="eb-why">
                    {tie.doubt.by}: {tie.doubt.why}
                  </span>
                )}
                <span className="eb-forecast">Cut: {said}</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A source as a few words: an address by its site. */
export function sourceName(source: string): string {
  try {
    const url = new URL(source);
    return url.protocol === "https:" || url.protocol === "http:" ? url.hostname.replace(/^www\./, "") : source;
  } catch {
    return source;
  }
}

/** Solid or shaky, in a word and a mark. */
export function Weight({ weight }: { weight: Card["weight"] }) {
  return (
    <span className="eb-weight" data-weight={weight}>
      {weight === "solid" ? "Solid" : "Shaky"}
    </span>
  );
}

export function Scissors() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12" />
    </svg>
  );
}

/** The loose fibres of a doubted string, either side of its middle. */
function Fray({ ends }: { ends: [Point, Point] }) {
  const fibres = [0.36, 0.41, 0.46, 0.54, 0.59, 0.64].map((t, i) => {
    const p = along(...ends, t);
    const q = along(...ends, t + (i < 3 ? 0.045 : -0.045));
    const up = i % 2 === 0 ? -9 : 9;
    return `M${p.x} ${p.y}Q${(p.x + q.x) / 2} ${(p.y + q.y) / 2 + up / 2} ${q.x + up / 3} ${q.y + up}`;
  });
  return <path className="eb-fray" d={fibres.join("")} />;
}

/** The two ends of every string that has just gone, whoever cut it, springing back and dropping. */
function LooseEnds({ board, cuts }: { board: Board; cuts: Map<string, number> }) {
  const still = useReducedMotion();
  const group = useRef<SVGGElement>(null);
  const before = useRef(board);
  useEffect(() => {
    const was = before.current;
    before.current = board;
    const gone = was.ties.filter((tie) => !board.ties.some((one) => one.id === tie.id));
    // Not for a new question, nor a side changed by tying the same pair again.
    if (still || was.question !== board.question || gone.length === 0) return;
    const cards = new Map([...was.cards, ...board.cards].map((card) => [card.id, card]));
    for (const tie of gone) {
      if (board.ties.some((one) => one.clue === tie.clue && one.theory === tie.theory)) continue;
      const ends = endsOf(cards, tie);
      if (ends === undefined) continue;
      const t = cuts.get(tie.id) ?? 0.5;
      cuts.delete(tie.id);
      for (const end of [looseEnd(ends[0], (part) => along(...ends, part * t)), looseEnd(ends[1], (part) => along(...ends, 1 - part * (1 - t)))]) {
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("class", "eb-thread eb-loose");
        path.dataset.side = tie.side;
        group.current!.append(path);
        const start = performance.now();
        let last = start;
        const draw = (time: number) => {
          // Steps of a sixtieth of a second, however often the screen draws, and none for time spent in a hidden tab.
          last = Math.max(last, time - 100);
          for (; time - last >= 16; last += 16) end.step();
          path.setAttribute("d", end.path());
          const age = (time - start) / 1000;
          path.style.opacity = String(Math.min(1, (1.3 - age) * 2));
          if (age < 1.3) requestAnimationFrame(draw);
          else path.remove();
        };
        path.setAttribute("d", end.path());
        requestAnimationFrame(draw);
      }
    }
  }, [board, cuts, still]);
  return <g ref={group} />;
}
