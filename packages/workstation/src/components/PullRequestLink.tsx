/**
 * How Workstation links a pull request. The shared landed line (`LandedOutcome`) draws a
 * link of its own, so the popup hands it only an address this file would link.
 */
import type { HTMLAttributes } from "react";
import { ArrowUpRightIcon } from "lucide-react";
import { safePullRequestUrl } from "../lib/pull-requests";
import { cn } from "../lib/utils";

/**
 * `children` linked to a pull request, in a new tab, when `url` is a github.com
 * address ({@link safePullRequestUrl}), else as plain text. `linkClassName`,
 * `arrow` (the mark of a link that leaves the app) and `aria-label` are the
 * link's alone; everything else goes on either.
 */
export function PullRequestLink({ url, linkClassName, arrow = false, className, "aria-label": label, children, ...rest }: HTMLAttributes<HTMLElement> & { url: string | null; linkClassName: string; arrow?: boolean }) {
  const href = url === null ? null : safePullRequestUrl(url);
  return href === null ? (
    <span {...rest} className={className}>
      {children}
    </span>
  ) : (
    <a {...rest} href={href} target="_blank" rel="noreferrer" aria-label={label} className={cn(className, linkClassName)}>
      {children}
      {arrow ? <ArrowUpRightIcon aria-hidden className="size-3" /> : null}
    </a>
  );
}
