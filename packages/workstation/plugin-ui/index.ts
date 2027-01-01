/**
 * `@flow-state-dev/workstation/plugin-ui`: what every plugin's screen needs and none should carry a
 * copy of. The parts it draws with (`parts.tsx`), a dialog over the whole window (`full-window.tsx`),
 * and its live reads, actions and messages (`data.ts`).
 *
 * The page supplies it to plugins' screens as a host library (`src/main.tsx`) and carries its styles
 * (`plugin-ui.css`, through `src/styles.css`), so a fix here reaches every installed plugin, with no
 * plugin packed again. For the same reason a name or a prop here is public: add, don't change.
 */
export { Announce, Button, Icon, Loading, Problem, SampleNote, Screen, Welcome } from "./parts";
export { FullWindow } from "./full-window";
export { errorText, messageTeammate, newId, useAnswer, useLive, useReducedMotion, useRun, useTeam } from "./data";
export type {
  WorkstationCardProps,
  WorkstationContentTabProps,
  WorkstationLinks,
  WorkstationPageProps,
  WorkstationPanelTabProps,
  WorkstationReplyButtonProps,
  WorkstationSheetProps,
  WorkstationSidebarProps,
  WorkstationWorkerSettingsProps,
} from "../src/components/fill-props";
