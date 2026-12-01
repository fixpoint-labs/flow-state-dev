// FIX-1477 S5, S6; FIX-1622 S1.
/**
 * The standing right-panel regions.
 *
 * `Roster` lists an organization's workers; `BoardColumns` groups one board's
 * rows by status, and `BoardList` draws them as one list with each row's
 * status. They share a read (`reads.ts`) and a theming contract
 * (`chrome.ts`), neither of which leaves the package: a shared read exported
 * would let a host mount it twice and pay for it twice.
 */
export {
  Roster,
  type RosterProps,
  type RosterWorkerRow,
  type RosterSlots
} from "./Roster";

export { WorkerDetail, type WorkerDetailProps } from "./WorkerDetail";

export {
  BoardColumns,
  groupIntoColumns,
  BOARD_STATUS_COLUMNS,
  type BoardColumn,
  type BoardColumnsProps,
  type BoardColumnsSlots,
  type BoardStatus
} from "./BoardColumns";

export type { BoardCard, BoardCardRow } from "./cards";

export {
  BoardList,
  type BoardListProps,
  type BoardListSlots
} from "./BoardList";

export type { PanelRowSource, PanelItemSource, PanelLiveSource } from "./reads";

export { PullRequestCheckLine, type PullRequestCheckLineProps } from "./PullRequestCheckLine";
