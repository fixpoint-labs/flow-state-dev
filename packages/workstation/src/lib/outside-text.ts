/** The data line a flagged or unchecked text from outside leaves in a conversation, as the page draws it. */
import type { utility } from "@flow-state-dev/core";

/** Its data type. Spelled here and held to core's by its type, so the page doesn't load core's blocks. */
export const OUTSIDE_TEXT: typeof utility.OUTSIDE_TEXT_NOTICE = "outside-text";

const FLAGGED_WHY = { "too-long": "too long to check in full", refused: "the check's model refused to read it" } as const;

/** What the line says, or `undefined` for a value that isn't one. */
export function readOutsideTextNotice(value: unknown): { flagged: boolean; title: string; why: string; source: string; author?: string } | undefined {
  const { verdict, score, reason, error, source, author } = (value ?? {}) as Partial<utility.OutsideTextNotice>;
  if ((verdict !== "flagged" && verdict !== "unchecked") || typeof source !== "string") return undefined;
  const why =
    verdict === "unchecked"
      ? `no model could check it${error === undefined ? "" : `: ${error}`}`
      : reason !== undefined
        ? FLAGGED_WHY[reason]
        : `the check is ${Math.round((score ?? 1) * 100)}% sure, and the worker was warned`;
  // A text too long to check may be an ordinary long page, so the line doesn't call it malicious.
  const title = verdict === "unchecked" ? "Text not checked" : reason === "too-long" ? "Text not checked in full" : "Likely malicious text";
  return { flagged: verdict === "flagged", title, why, source, ...(typeof author === "string" ? { author } : {}) };
}
