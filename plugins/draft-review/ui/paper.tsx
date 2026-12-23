/** The document: its paragraphs as they read, with changes marked, words picked out, and whatever belongs beside them. */
import { Fragment, type KeyboardEvent, type ReactNode, type Ref } from "react";
import type { Marks, Parsed } from "./markdown";
import { draw, type Drawn, type Piece, sourceOf } from "./redline";
import { type Block, type Change, changesOf, isUnasked, textOf, type Version } from "./rules";

/** Words picked out in one paragraph, by the note they belong to. */
export interface Mark {
  readonly from: number;
  readonly to: number;
  readonly note: string;
  readonly tone: "comment" | "here";
}
interface Drawing {
  readonly marks: readonly Mark[];
  readonly active: string | undefined;
  readonly noteOf: (change: string) => string | undefined;
  readonly changes: ReadonlyMap<string, Change>;
  readonly calm: (change: Change) => boolean;
  readonly onPick: (note: string) => void;
}

const styled = (piece: Marks, words: ReactNode): ReactNode => {
  let out = words;
  if (piece.code) out = <code>{out}</code>;
  if (piece.strike) out = <s>{out}</s>;
  if (piece.italic) out = <em>{out}</em>;
  if (piece.bold) out = <strong>{out}</strong>;
  if (piece.href !== undefined)
    out = (
      <a href={piece.href} target="_blank" rel="noreferrer noopener">
        {out}
      </a>
    );
  return out;
};

/** A run of words, cut where a mark starts or ends. */
function Words({ piece, drawing }: { piece: Piece; drawing: Drawing }) {
  const { marks, active, noteOf, changes, calm, onPick } = drawing;
  const change = piece.change === undefined ? undefined : changes.get(piece.change);
  const note = piece.change === undefined ? undefined : noteOf(piece.change);
  const unasked = change !== undefined && isUnasked(change) && !change.kept ? "" : undefined;
  const settled = change !== undefined && calm(change) ? "" : undefined;
  if (piece.tone === "gone")
    return (
      <del data-unasked={unasked} data-calm={settled} data-active={note !== undefined && note === active ? "" : undefined} onClick={note === undefined ? undefined : () => onPick(note)}>
        {styled(piece, piece.text)}
      </del>
    );
  const end = piece.at + piece.text.length;
  const edges = [...new Set([piece.at, end, ...marks.flatMap((mark) => [mark.from, mark.to]).filter((at) => at > piece.at && at < end)])].sort((a, b) => a - b);
  return edges.slice(0, -1).map((from, index) => {
    const to = edges[index + 1]!;
    const over = marks.filter((mark) => mark.from <= from && mark.to >= to);
    const words = styled(piece, piece.text.slice(from - piece.at, to - piece.at));
    const top = over.find((mark) => mark.note === active) ?? over.at(-1);
    const marked =
      top === undefined ? (
        words
      ) : (
        <mark data-tone={top.tone} data-active={top.note === active ? "" : undefined} onClick={() => onPick(top.note)}>
          {words}
        </mark>
      );
    if (piece.tone === "same") return <Fragment key={from}>{marked}</Fragment>;
    return (
      <ins key={from} data-unasked={unasked} data-calm={settled} data-active={note !== undefined && note === active ? "" : undefined} onClick={note === undefined || top !== undefined ? undefined : () => onPick(note)}>
        {marked}
      </ins>
    );
  });
}

/** The words in their own element: a heading, a list item, a table. */
function Shape({ parsed, children, cellOf }: { parsed: Parsed; children: ReactNode; cellOf: (cell: string) => ReactNode }) {
  switch (parsed.kind) {
    case "heading": {
      // The review's own title is the page's first heading.
      const Tag = (["h3", "h4", "h5", "h6"] as const)[Math.min(parsed.level, 4) - 1]!;
      return <Tag data-words data-level={Math.min(parsed.level, 4)}>{children}</Tag>;
    }
    case "item":
      return (
        <div className="rv-item" style={{ paddingLeft: `${parsed.level * 20}px` }}>
          <span aria-hidden="true">{parsed.marker}</span>
          <div data-words>{children}</div>
        </div>
      );
    case "quote":
      return <blockquote data-words>{children}</blockquote>;
    case "code":
      return <pre data-words>{children}</pre>;
    case "rule":
      return <hr />;
    case "table":
      return (
        <div className="rv-table">
          <table data-words>
            <tbody>
              {Array.from({ length: parsed.rows }, (_, row) => (
                <tr key={row}>
                  {Array.from({ length: parsed.columns }, (_, column) => {
                    const Cell = row === 0 ? "th" : "td";
                    return <Cell key={column}>{cellOf(`${row}:${column}`)}</Cell>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return <p data-words>{children}</p>;
  }
}
const Pieces = ({ pieces, drawing }: { pieces: readonly Piece[]; drawing: Drawing }) => pieces.map((piece, at) => <Words key={at} piece={piece} drawing={drawing} />);
const asPieces = (parsed: Parsed): Piece[] => {
  let at = 0;
  return parsed.runs.map((run) => {
    const piece = { ...run, tone: "same" as const, at };
    at += run.text.length;
    return piece;
  });
};

/** A change that can't be seen in the words, as the Markdown it changed. */
function Source({ change, drawing }: { change: Change; drawing: Drawing }) {
  const { gone, put } = sourceOf(change);
  const note = drawing.noteOf(change.id);
  return (
    <p className="rv-source" data-calm={drawing.calm(change) ? "" : undefined} data-active={note !== undefined && note === drawing.active ? "" : undefined} onClick={note === undefined ? undefined : () => drawing.onPick(note)}>
      {gone === "" && put === "" ? "Only the spacing changed" : <>In the Markdown: {gone === "" ? null : <del>{gone}</del>} {put === "" ? null : <ins>{put}</ins>}</>}
    </p>
  );
}

function Body({ drawn, drawing }: { drawn: Drawn; drawing: Drawing }) {
  const { old, now, pieces, hidden } = drawn;
  const quiet: Drawing = { ...drawing, marks: [] };
  const oldPieces = old === undefined ? [] : asPieces(old.parsed);
  const note = old === undefined ? undefined : drawing.noteOf(old.change);
  const was = old === undefined ? undefined : drawing.changes.get(old.change);
  return (
    <>
      {old === undefined ? null : (
        <del className="rv-old" data-calm={was !== undefined && drawing.calm(was) ? "" : undefined} data-active={note !== undefined && note === drawing.active ? "" : undefined} onClick={note === undefined ? undefined : () => drawing.onPick(note)}>
          <Shape parsed={old.parsed} cellOf={(cell) => <Pieces pieces={oldPieces.filter((piece) => piece.cell === cell)} drawing={quiet} />}>
            <Pieces pieces={oldPieces} drawing={quiet} />
          </Shape>
        </del>
      )}
      {now.plain === "" && now.kind !== "rule" ? null : (
        <Shape parsed={now} cellOf={(cell) => <Pieces pieces={pieces.filter((piece) => piece.cell === cell)} drawing={drawing} />}>
          <Pieces pieces={pieces} drawing={drawing} />
        </Shape>
      )}
      {hidden.map((change) => <Source key={change.id} change={change} drawing={drawing} />)}
    </>
  );
}

/** A paragraph is compared once, not again at every key typed beside it. */
const drawn = new WeakMap<Block, Drawn>();
function drawnOf(block: Block, marked: boolean): Drawn {
  if (!marked) return draw(block, false);
  const known = drawn.get(block) ?? draw(block);
  drawn.set(block, known);
  return known;
}

export interface PaperProps {
  readonly version: Version;
  /** Changes are marked, not only made. */
  readonly marked: boolean;
  readonly marks?: ReadonlyMap<string, readonly Mark[]>;
  readonly active?: string;
  readonly noteOf?: (change: string) => string | undefined;
  readonly onPick?: (note: string) => void;
  /** The user said yes to it: drawn quietly. */
  readonly calm?: (change: Change) => boolean;
  /** What stands under a paragraph. */
  readonly under?: (block: Block) => ReactNode;
  /** What is drawn in a paragraph's place. */
  readonly instead?: (block: Block) => ReactNode | undefined;
  /** Comment on or edit the paragraph the keyboard is on. Missing when the document can only be read. */
  readonly onKey?: (block: Block, what: "comment" | "edit") => void;
  readonly paper?: Ref<HTMLDivElement>;
}

const NONE: readonly Mark[] = [];
export function Paper({ version, marked, marks, active, noteOf = () => undefined, onPick = () => {}, calm = () => false, under, instead, onKey, paper }: PaperProps) {
  const changes = new Map(changesOf(version).map((change) => [change.id, change]));
  const shown = version.blocks.filter((block) => textOf(block).trim() !== "" || (marked && block.parts.some((part) => typeof part !== "string" && !part.out)));
  const keys = (event: KeyboardEvent<HTMLDivElement>, block: Block) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
    const beside = event.key === "ArrowDown" ? "nextElementSibling" : event.key === "ArrowUp" ? "previousElementSibling" : undefined;
    if (beside !== undefined) {
      let next = event.currentTarget[beside] as HTMLElement | null;
      while (next !== null && next.dataset.block === undefined) next = next[beside] as HTMLElement | null;
      if (next !== null) {
        event.preventDefault();
        next.focus();
      }
    } else if (event.key === "Enter" || event.key === "c") {
      event.preventDefault();
      onKey!(block, "comment");
    } else if (event.key === "e") {
      event.preventDefault();
      onKey!(block, "edit");
    }
  };
  return (
    <div ref={paper} className="rv-paper">
      {shown.map((block, index) => {
        const drawing: Drawing = { marks: marks?.get(block.id) ?? NONE, active, noteOf, changes, calm, onPick };
        const other = instead?.(block);
        return (
          <Fragment key={block.id}>
            <div
              data-block={block.id}
              {...(onKey === undefined || other !== undefined ? {} : { tabIndex: index === 0 ? 0 : -1, role: "group", "aria-roledescription": "paragraph", "aria-label": `Paragraph ${index + 1} of ${shown.length}`, "aria-keyshortcuts": "Enter E ArrowDown ArrowUp", onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => keys(event, block) })}
            >
              {other ?? <Body drawn={drawnOf(block, marked)} drawing={drawing} />}
            </div>
            {under?.(block)}
          </Fragment>
        );
      })}
    </div>
  );
}
