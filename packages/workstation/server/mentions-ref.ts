/**
 * The page's handle on what plugins offer to mention (`mentions.ts`). A leaf with no block, so the
 * page bundles it without the server's code.
 */
import { viewRef } from "@flow-state-dev/client";
import type { MentionsView } from "./mentions.ts";

/** The flow whose `offered` view answers the `mentions` slot's fills. */
export const MENTIONS_FLOW = "workstation-mentions";

/** Each fill of the `mentions` slot, by key: `useView(mentionsView, {})`. */
export const mentionsView = viewRef<MentionsView>(MENTIONS_FLOW, "offered");
