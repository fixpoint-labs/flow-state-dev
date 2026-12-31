/** The plugin's data as its page reads it. Written again here: a screen can't import `kit/`. */
import { useLive } from "@flow-state-dev/workstation/plugin-ui";

export interface Change {
  readonly id: string;
  readonly kind: "create" | "update" | "comment";
  readonly issue: string | null;
  readonly title: string;
  readonly url: string | null;
  readonly lines: readonly string[];
  readonly by: string | null;
  readonly at: number;
  readonly outcome: "done" | "refused" | "unsure";
}
export interface Shown {
  readonly hasKey: boolean;
  /** Where the key is sent. */
  readonly host: string;
  readonly changes: readonly Change[];
}

export const useShown = () => useLive<Shown>("linear", "show");
