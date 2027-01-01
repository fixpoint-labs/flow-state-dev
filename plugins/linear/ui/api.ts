/** The plugin's data as its screens read it. Written again here: a screen can't import `kit/`. */
import { useLive } from "@flow-state-dev/workstation/plugin-ui";
import { useLast } from "./use-ask";

export interface Change {
  readonly id: string;
  readonly tool: "CreateIssue" | "UpdateIssue" | "PostComment";
  readonly issue: string | null;
  readonly title: string;
  readonly url: string | null;
  readonly lines: readonly string[];
  readonly by: string | null;
  readonly at: number;
  readonly approved: boolean;
  readonly outcome: "done" | "refused" | "unsure";
}
export interface Shown {
  readonly hasKey: boolean;
  readonly changes: readonly Change[];
  readonly pins: readonly { readonly id: string; readonly title: string }[];
}

export const DID = { CreateIssue: "Created", UpdateIssue: "Changed", PostComment: "Commented on" } as const;
export const OUTCOME = {
  done: undefined,
  refused: "Linear refused this. Nothing was changed.",
  unsure: "Linear didn't confirm this. Look at the issue to see if it was made.",
} as const;

/** The plugin's own record, live. A tab opened again shows the last one until the first read is in. */
export function useShown() {
  const live = useLive<Shown>("linear", "show");
  return { ...live, value: useLast("linear show", live.value) };
}

/** One issue in a list. */
export interface Row {
  readonly id: string;
  readonly title: string;
  readonly url: string | null;
  readonly status: string;
  /** Linear's kind of status: triage, backlog, unstarted, started, completed, canceled or duplicate. */
  readonly type: string;
  readonly priority: string;
  readonly assignee: string | null;
  readonly due: string | null;
  readonly project: string | null;
  readonly cycle: string | null;
  readonly labels: readonly string[];
  readonly updated: string | null;
}
export type GroupBy = "status" | "priority" | "assignee" | "project" | "cycle" | "label" | "due" | "none";
export interface Listed {
  readonly issues: readonly Row[];
  /** Linear has others that weren't read. */
  readonly more: boolean;
  readonly at: number;
}
/** The pinned issues as they are now; null for one Linear no longer has. */
export interface PinnedValue {
  readonly issues: readonly { readonly id: string; readonly issue: Row | null }[];
  readonly at: number;
}
export interface IssuesValue extends Listed {
  readonly title: string;
  /** What Linear was asked, to ask again. */
  readonly query: Record<string, unknown>;
  readonly first: number | null;
  readonly groupBy: GroupBy;
  readonly layout: "list" | "board";
  readonly groups?: readonly { readonly title: string; readonly issues: readonly string[] }[];
}
export interface Entry {
  readonly issue: string;
  readonly at: string;
  readonly type: string;
  readonly actor: string;
  readonly text: string;
}
export interface IssueValue extends Row {
  readonly description: string;
  readonly cut: boolean;
  readonly estimate: number | null;
  readonly parent: { readonly id: string; readonly title: string } | null;
  readonly created: string | null;
  readonly subs: readonly Row[];
  readonly moreSubs: boolean;
  readonly relations: readonly { readonly kind: string; readonly id: string; readonly title: string }[];
  readonly pulls: readonly { readonly number: number; readonly title: string; readonly url: string; readonly status: string }[];
  readonly history: readonly Entry[];
  readonly at: number;
}
export interface ProgressValue {
  readonly type: "Project" | "Cycle" | "ProjectMilestone";
  readonly id: string;
  readonly name: string;
  readonly url: string | null;
  readonly status: string | null;
  readonly health: string | null;
  readonly lead: string | null;
  readonly start: string | null;
  readonly end: string | null;
  readonly update: { readonly text: string; readonly by: string | null; readonly at: string | null } | null;
  readonly milestones: readonly { readonly name: string; readonly due: string | null; readonly done: number }[];
  readonly done: number;
  readonly total: number;
  readonly dropped: number;
  readonly statuses: readonly { readonly status: string; readonly type: string; readonly count: number }[];
  readonly people: readonly { readonly name: string; readonly count: number }[];
  readonly looks: readonly (Row & { readonly why: string })[];
  readonly moreLooks: number;
  readonly more: boolean;
  readonly at: number;
}
