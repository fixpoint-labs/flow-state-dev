/**
 * Whether a run's work already reached its base outside its review: the user
 * pushed the run's commit to the base, or merged it there some other way, with
 * no pull request the review could hear. The review reads it when it ends
 * unanswered and when it is accepted, never on a clock.
 */
import { existsSync } from "node:fs";
import { headInBase, type WorkspaceHost } from "@flow-state-dev/workspace";
import { errorText } from "@flow-state-dev/core/helpers";

/** How users read a base: its branch, never `refs/heads/…`; `the base` when there is none. */
export function baseNameOf(baseRef: string | null | undefined): string {
  return baseRef == null || baseRef === "HEAD" ? "the base" : baseRef.replace(/^refs\/heads\//, "");
}

/**
 * Where the run's work is on its base: the base's name and the run's head, when
 * the base's tip as `host` fetches it (`baseTip`) holds that head; `null` when
 * it doesn't, the checkout is gone, or the host can't fetch a base. A fetch
 * that fails is logged, so a check that never ends a review says why.
 */
export async function workOnBase(
  host: Pick<WorkspaceHost, "baseTip">,
  cwd: string,
  baseRef: string | null,
): Promise<{ readonly base: string; readonly commit: string } | null> {
  if (host.baseTip === undefined || !existsSync(cwd)) return null;
  const tip = await host.baseTip({ cwd, baseRef }).catch((error: unknown) => {
    console.warn(`[harness-manager] the base ${baseNameOf(baseRef)} couldn't be fetched in ${cwd}: ${errorText(error)}`);
    return undefined;
  });
  const commit = tip === undefined ? null : await headInBase(cwd, tip);
  return commit === null ? null : { base: baseNameOf(baseRef), commit };
}

/**
 * Whether `pr`, which `commit` landed on, still holds that commit and nothing the round now ending added: it isn't
 * closed, and its head is the commit, or it merged before the round began (`roundStartedAt`). The run can push and
 * merge, so a head that moved on since is a landing nobody accepted.
 */
export function stillLandedOn(
  pr: { readonly state: "open" | "merged" | "closed"; readonly head: string | null; readonly mergedAt: string | null },
  commit: string,
  roundStartedAt: number | null,
): boolean {
  if (pr.state === "closed") return false;
  if (pr.head === commit) return true;
  return pr.state === "merged" && pr.mergedAt !== null && roundStartedAt !== null && Date.parse(pr.mergedAt) < roundStartedAt;
}

/**
 * The reviewed work on its base, counted only when it wasn't there when the
 * review was asked (`atAsk.inBase`): the run held the credentials that push and
 * merge, so a landing from before may be its own. Only the commit the review
 * showed (`atAsk.reviewed`) counts: a checkout moved onto the base since is not
 * that work landing. `null` with no checkout to read, or no reviewed commit.
 */
export async function workLandedSince(
  host: Pick<WorkspaceHost, "baseTip">,
  cwd: string | null,
  baseRef: string | null,
  atAsk: { readonly inBase: boolean; readonly reviewed: string | null },
): Promise<{ readonly base: string; readonly commit: string } | null> {
  if (atAsk.inBase || cwd === null || atAsk.reviewed === null) return null;
  const onBase = await workOnBase(host, cwd, baseRef);
  return onBase?.commit === atAsk.reviewed ? onBase : null;
}
