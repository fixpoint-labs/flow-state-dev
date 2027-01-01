/** The plugin's data as its screens read it. Written again here: a screen can't import `kit/`. */
import { useLive } from "@flow-state-dev/workstation/plugin-ui";
import { useLast } from "./use-ask";

export interface Change {
  readonly id: string;
  readonly tool: "notion-create-pages" | "notion-update-page" | "notion-create-comment";
  readonly title: string;
  readonly url: string | null;
  readonly lines: readonly string[];
  readonly by: string | null;
  readonly at: number;
  readonly approved: boolean;
  readonly outcome: "done" | "refused" | "unsure";
}
export interface Page {
  readonly id: string;
  readonly title: string;
  readonly icon: string | null;
  readonly database: boolean;
}
export interface Shown {
  readonly signedIn: boolean;
  readonly changes: readonly Change[];
  readonly pins: readonly Page[];
}
export interface Listed {
  readonly pages: readonly Page[];
  /** Notion has others that weren't read. */
  readonly more: boolean;
}
export interface Opened extends Page {
  readonly url: string;
  readonly path: string | null;
  readonly edited: string | null;
  readonly properties: readonly (readonly [string, string])[];
  readonly text: string;
  readonly cut: boolean;
  readonly rows: readonly { readonly title: string; readonly url: string; readonly values: readonly string[] }[];
  readonly moreRows: boolean;
}

/** The plugin's own record, live. A tab opened again shows the last one until the first read is in. */
export function useShown() {
  const live = useLive<Shown>("notion", "show");
  return { ...live, value: useLast("notion show", live.value) };
}
