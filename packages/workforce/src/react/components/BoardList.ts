// FIX-1622 S1.
/**
 * `BoardList` — one board's rows as a single list, newest first, each with
 * its status word.
 *
 * The same read as `BoardColumns` (`reads.ts`), the same card guard and
 * legacy-status mapping, the same chrome; only the drawing differs. It mints
 * no status vocabulary: the word shown is the task status as written, so a
 * status this version does not know still shows, as its own word, and no row
 * is hidden whatever its status.
 *
 * With `live`, the list reads the board again whenever it changes: a board
 * notice on the session's topic, narrowed to the board, which a task settled
 * in any session or process sends. Wherever push can miss a change it reads on
 * a timer. The rows drawn are always the read's, never a notice's.
 *
 * Loading, empty and a failed read are three different renders.
 */
import { createElement, useMemo, type ReactNode } from "react";
import { cardRows, type BoardCard, type BoardCardRow } from "./cards";
import { usePanelRows, type PanelLiveSource, type PanelRowSource } from "./reads";
import { usePanelSource } from "./usePanelSource";
import { bareList, labelStyle, note, panelStyle, retryLine, rowStyle } from "./chrome";
import { taskTitle } from "@flow-state-dev/orchestration/tasks";

/** The parts of a board list that belong to the host rather than to the component. */
export type BoardListSlots = {
  /**
   * A row's body, when a host wants its own.
   *
   * **The body, not the row.** The list renders the `<li>` and puts the task's
   * id on it; return what goes inside one.
   */
  readonly row?: (row: BoardCardRow) => ReactNode;
  /** What a board holding no rows at all says. */
  readonly empty?: () => ReactNode;
};

type BoardListCommonProps = {
  /** The session the read is addressed to, and, with `live`, the one whose board notices it hears. */
  readonly sessionId: string;
  /**
   * The key the session's flow declares this board's ledger under. One path
   * segment, so it carries no slash.
   */
  readonly boardRef: string;
  /**
   * Rows to request per page: the size of each fetch, not a cap on what
   * renders. The list follows the cursor for up to 1,000 pages; a collection
   * with pages left after that shows the error line and Retry, never the
   * rows read so far. See `usePanelRows`.
   */
  readonly limit?: number;
  readonly slots?: BoardListSlots;
};

/**
 * What reads the board, and what the live subscription is sent with: one client.
 *
 * - `client`: the host's own client, so the read and the subscription carry
 *   the host's transport and its credential. Pass a STABLE reference. Without
 *   one, the panel uses the nearest `FlowProvider`'s user, `baseUrl` and
 *   `fetcher`.
 * - `live`: read the board again whenever it changes.
 *
 * A live list's client must be able to subscribe (`subscribe`): the
 * subscription goes through the same client as the read, so it carries the
 * read's credential to the read's origin. A client that only reads takes no
 * `live`.
 */
type BoardListTransportProps =
  | { readonly client?: PanelLiveSource; readonly live?: boolean }
  | { readonly client: PanelRowSource; readonly live?: false };

export type BoardListProps = BoardListCommonProps & BoardListTransportProps;

/**
 * The published prop names, as a value. Asserted against the type by the
 * type test beside it, so a new prop cannot go unlisted.
 */
export const boardListPropNames = [
  "boardRef",
  "client",
  "limit",
  "live",
  "sessionId",
  "slots"
] as const;

/** When a card was created, if the board published it. */
function createdAtOf(card: BoardCard): number | undefined {
  const createdAt = (card as { createdAt?: unknown }).createdAt;
  return typeof createdAt === "number" && Number.isFinite(createdAt) ? createdAt : undefined;
}

/**
 * The cards newest first by `createdAt`; a row without one follows the dated
 * rows, in the order the read returned it.
 */
function newestFirst(rows: readonly BoardCardRow[]): BoardCardRow[] {
  const dated: Array<{ createdAt: number; row: BoardCardRow }> = [];
  const undated: BoardCardRow[] = [];
  for (const row of rows) {
    const createdAt = createdAtOf(row.card);
    if (createdAt === undefined) undated.push(row);
    else dated.push({ createdAt, row });
  }
  dated.sort((a, b) => b.createdAt - a.createdAt);
  return [...dated.map(({ row }) => row), ...undated];
}

const mutedStyle = { flexShrink: 0, color: "var(--fsd-panel-muted-fg, inherit)" } as const;

/** A row's default body: the columns' label, the status word, and the assignee when there is one. */
function defaultRowBody({ card }: BoardCardRow): ReactNode {
  return createElement(
    "div",
    { style: rowStyle },
    createElement("span", { style: labelStyle }, taskTitle(card) ?? card.id),
    createElement("span", { style: mutedStyle, "data-task-status": card.status }, card.status),
    card.assignee == null ? null : createElement("span", { style: mutedStyle }, card.assignee)
  );
}

export function BoardList(props: BoardListProps): ReactNode {
  const { sessionId, boardRef, client, limit, live = false, slots = {} } = props;

  const source = usePanelSource(client);

  const state = usePanelRows<unknown>(
    source,
    sessionId,
    boardRef,
    limit,
    "Failed to load this board",
    live ? { board: source as PanelLiveSource } : undefined
  );
  const rows = useMemo(() => newestFirst(cardRows(state.rows)), [state.rows]);

  if (state.error !== null) {
    return createElement(
      "div",
      { style: panelStyle, "data-panel": "board" },
      retryLine(state.error, state.refresh)
    );
  }
  if (state.isLoading && state.rows.length === 0) {
    return createElement(
      "div",
      { style: panelStyle, "data-panel": "board" },
      note("loading", "Loading this board…")
    );
  }
  if (rows.length === 0) {
    return createElement(
      "div",
      { style: panelStyle, "data-panel": "board" },
      slots.empty?.() ?? note("empty", "This board has no tasks.")
    );
  }

  return createElement(
    "div",
    { style: panelStyle, "data-panel": "board", "data-board-list": String(rows.length) },
    createElement(
      "ul",
      { style: bareList },
      // One `<li>` per row, whether the body is ours or the host's, with the
      // task's id on it either way.
      ...rows.map((row) =>
        createElement(
          "li",
          { key: row.topic, "data-task-id": row.card.id },
          slots.row === undefined ? defaultRowBody(row) : slots.row(row)
        )
      )
    )
  );
}
