/** How the sidebar on the right draws its tasks: one choice for the whole app, this viewer's own (`stored-choice`). */
import { oneOf, storedChoice } from "./stored-choice";

/** What a task's card shows: everything, or its title and an icon, with the rest when pointed at. The first is the default. */
export const TASK_CARDS = ["full", "compact"] as const;

export interface SidebarLook {
  readonly tasks: (typeof TASK_CARDS)[number];
}

/** This viewer's choice, live, and how it is changed. */
export const { use: useSidebarLook, set: setSidebarLook } = storedChoice<SidebarLook>("workstation.sidebarLook", (kept) => ({ tasks: oneOf(TASK_CARDS, kept.tasks) }));
