/** The plugin's data as its screens read it. Written again here: a screen can't import `kit/`. */
import { useLive } from "@flow-state-dev/workstation/plugin-ui";

export interface Message {
  readonly id: string;
  readonly text: string;
  readonly handle: string;
  readonly at: number;
  readonly task: string | null;
}
export interface Thread {
  readonly root: Message;
  readonly replies: number;
  readonly last: Message | null;
}
export interface Connection {
  readonly team: { readonly id: string; readonly name: string };
  readonly board: string | null;
  readonly channel: string;
  readonly me: { readonly actor: string; readonly handle: string } | null;
}
export interface Shown {
  readonly signedIn: boolean;
  readonly connection: Connection | null;
  readonly trustOwn: boolean;
  readonly checkedAt: number | null;
  readonly problem: string | null;
}

export const FLOW = "vercel-board";
/** The plugin's own record, live. A tab opened again shows the last one until the first read is in. */
export const useShown = () => useLive<Shown>(FLOW, "show");
