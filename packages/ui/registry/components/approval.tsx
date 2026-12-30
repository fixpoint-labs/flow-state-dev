"use client";

import type {
  SuspensionItem,
  SuspensionResumeItem,
} from "@flow-state-dev/core/items";
import type { SuspensionStatus } from "@flow-state-dev/core/types";
import { approveOptionsOf, useApproval } from "@flow-state-dev/react";
import { CheckIcon, MinusIcon, XIcon } from "lucide-react";
import { MarkdownText } from "./message-response";
import { useSessionItems } from "./session-items-context";

/**
 * Polished approval card for `type === "suspension"` items — the themeable
 * counterpart to the minimal built-in `ApprovalRenderer` in `@flow-state-dev/react`.
 * All logic (resume transport, in-flight state, duplicate-resume guard, resolved
 * outcome) comes from `useApproval`; this component is presentation only.
 *
 * Wire it as a renderer type: it's included in `chatAssistantRenderers` as
 * `suspension: Approval`. Resolved state is derived from the session item stream
 * (via `useSessionItems`), so wrap your item list in `<SessionItemsProvider>` for
 * the card to collapse to a receipt on reload — the same requirement as `TaskPlan`.
 *
 * A stop that offers more than one yes lists them under `data.approveOptions`
 * (`{ label, data }` each, read by `approveOptionsOf`): each is drawn as its own
 * button beside Approve, and sends its data with the approve.
 *
 * A caller that already knows the answer (a conversation line's `resolution`)
 * passes `isResolved` and `resolution`, and the stream isn't read. Pass
 * `canAnswer={false}` where the screen can't answer (a popup): the card then
 * says it waits instead of drawing Approve and Reject.
 */
export function Approval({
  item,
  isResolved: givenResolved,
  resolution: givenResolution,
  canAnswer = true,
}: {
  item: SuspensionItem;
  isResolved?: boolean;
  resolution?: SuspensionStatus;
  canAnswer?: boolean;
}) {
  // Find the matching resume in the stream to know if (and how) this resolved, unless the caller said.
  const sessionItems = useSessionItems();
  let isResolved = givenResolved ?? false;
  let resolution: SuspensionStatus | undefined = givenResolution;
  for (const it of givenResolved === undefined ? sessionItems : []) {
    if (
      it.type === "suspension_resume" &&
      (it as SuspensionResumeItem).suspensionId === item.suspensionId
    ) {
      isResolved = true;
      resolution = (it as SuspensionResumeItem).resolution;
      break;
    }
  }

  const approval = useApproval(item, { isResolved, resolution });
  const options = approveOptionsOf(item);
  // The options are the card's controls, not details to show.
  const { approveOptions: _options, ...details } = item.data ?? {};
  const hasDetails = item.data !== undefined && Object.keys(details).length > 0;

  if (approval.resolved) {
    const status = approval.resolvedStatus;
    const tone =
      status === "approved"
        ? "border-success/30 bg-success/10 text-success"
        : status === "rejected"
          ? "border-destructive/30 bg-destructive/10 text-destructive"
          : "border-border bg-muted text-muted-foreground";
    const Icon =
      status === "approved" ? CheckIcon : status === "rejected" ? XIcon : MinusIcon;
    return (
      <div
        data-suspension={item.suspensionId}
        data-resolved="true"
        className={`my-1.5 flex flex-col gap-1 rounded-lg border px-3 py-2 text-sm ${tone}`}
      >
        <span className="inline-flex items-center gap-2 font-semibold">
          <Icon className="size-3.5" aria-hidden />
          {approval.outcome.label}
        </span>
        {item.message ? (
          <span className="font-normal opacity-75">{item.message}</span>
        ) : null}
      </div>
    );
  }

  return (
    <div
      data-suspension={item.suspensionId}
      className="my-1.5 rounded-xl border bg-card p-4 text-card-foreground"
    >
      {item.message ? <MarkdownText text={item.message} className="mb-2.5 text-sm font-semibold" /> : null}

      {hasDetails ? (
        <details className="mb-2.5 text-xs">
          <summary className="cursor-pointer text-muted-foreground">Details</summary>
          <pre className="mt-1.5 overflow-x-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap">
            {JSON.stringify(details, null, 2)}
          </pre>
        </details>
      ) : null}

      {approval.error !== null ? (
        <p className="mb-2.5 text-xs text-destructive">{approval.error}</p>
      ) : null}

      {canAnswer ? (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!approval.canApprove || approval.isResolving}
            onClick={approval.approve}
            className="rounded-lg bg-success px-4 py-1.5 text-sm font-semibold text-success-foreground transition-colors hover:bg-success/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            {approval.pendingAction === "approve" ? "Approving…" : "Approve"}
          </button>
          {options.map((option) => (
            <button
              key={option.label}
              type="button"
              disabled={!approval.canApprove || approval.isResolving}
              onClick={() => approval.approveWith(option.data)}
              className="rounded-lg border border-success/40 px-4 py-1.5 text-sm font-semibold text-success transition-colors hover:bg-success/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              {option.label}
            </button>
          ))}
          <button
            type="button"
            disabled={!approval.canReject || approval.isResolving}
            onClick={approval.reject}
            className="rounded-lg bg-destructive px-4 py-1.5 text-sm font-semibold text-destructive-foreground transition-colors hover:bg-[color-mix(in_srgb,var(--color-destructive),var(--color-foreground)_10%)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            {approval.pendingAction === "reject" ? "Rejecting…" : "Reject"}
          </button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Waiting for you</p>
      )}
    </div>
  );
}
