"use client";

import { createElement } from "react";
import type { SuspensionItem } from "@flow-state-dev/core/items";
import type { SuspensionStatus } from "@flow-state-dev/core/types";
import { suspensionShape, useFlowContext } from "@flow-state-dev/react";
import { Approval } from "./approval";
import { Question } from "./question";
import { Selection } from "./selection";
import { Form } from "./form";
import { ReviewSuspension, takesReviewVerdict } from "./review-hold";
import { useSuspensionResolution } from "./suspension-resolution";

/**
 * Polished dispatcher for `type === "suspension"` items. Registered as
 * the single `suspension` renderer; it picks the right card by `reason` and
 * `resumeSchema` shape — the binary approval card, a clarifying-question card, a
 * selection card, or a flat-form card. Mirrors the built-in `ItemRenderer`
 * dispatch so the polished and minimal surfaces stay aligned. A `kind:
 * "review"` stop whose resume schema takes the review verdict (`accepted`, or
 * `revise` with words) is drawn by the `ReviewSuspension` card instead.
 *
 * Because registering this as the `suspension` slot bypasses the built-in
 * `ItemRenderer`'s `render.component` check, the escape hatch is honored here
 * too: a suspension that names a registered `render.component` renders that
 * author-supplied component (for schemas richer than the bounded defaults)
 * before any shape dispatch.
 *
 * `user_approval` keeps the existing `Approval` card (which derives its own
 * resolved state). For `user_input`, this derives resolved state once from the
 * session stream and passes it to the chosen non-binary card, unless the screen
 * passes `isResolved` (and `resolution`) itself, as one that reads its
 * conversation's lines does.
 */
export function SuspensionCard({
  item,
  isResolved: givenResolved,
  resolution: givenResolution,
}: {
  item: SuspensionItem;
  /** Whether it resolved, when the screen knows (its conversation's lines); else read from the session stream. */
  isResolved?: boolean;
  /** How it resolved, with `isResolved`. */
  resolution?: SuspensionStatus;
}) {
  // Called unconditionally (rules of hooks); what the screen passes wins.
  const streamed = useSuspensionResolution(item.suspensionId);
  const isResolved = givenResolved ?? streamed.isResolved;
  const resolution = givenResolved === undefined ? streamed.resolution : givenResolution;
  const { renderers } = useFlowContext();

  // Escape hatch: an author-supplied component named via `render.component`
  // wins over the bounded default cards (matches ItemRenderer's precedence).
  const componentKey = item.render?.component;
  if (componentKey !== undefined) {
    const custom = renderers?.component?.[componentKey];
    if (custom !== undefined && custom !== false) {
      return createElement(custom, { item });
    }
  }

  // A review that takes a verdict (Accept, or Ask for changes with words) is
  // not free text: its own card builds the only answers it accepts. It draws
  // the stop's prompt, never `item.data`: reading a coding run's review is
  // harness-manager's browser reader, called by the app, which passes it in.
  if (item.kind === "review" && takesReviewVerdict(item.resumeSchema)) {
    return <ReviewSuspension item={item} isResolved={isResolved} resolution={resolution} />;
  }

  switch (suspensionShape(item)) {
    case "form":
      return <Form item={item} isResolved={isResolved} resolution={resolution} />;
    case "selection":
      return <Selection item={item} isResolved={isResolved} resolution={resolution} />;
    case "question":
      return <Question item={item} isResolved={isResolved} resolution={resolution} />;
    case "approval":
    default:
      return givenResolved === undefined ? <Approval item={item} /> : <Approval item={item} isResolved={givenResolved} resolution={givenResolution} />;
  }
}
