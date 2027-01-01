import { FolderIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import type { AppContext } from "../../flows/lab-context.mts";
import type { CoderChip } from "../lib/coders";
import { HARNESS_DOT, harnessState } from "../lib/harness";
import { titleOf } from "../lib/roster";
import { cn } from "../lib/utils";
import { shortModelName as shortModel } from "./TeammateForms";

/** A borderless control on the settings line. */
const ITEM = "inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-xs text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

/** The last two segments of a path, `flow-state-dev / implementation`; the whole path when it has fewer. */
function shortFolder(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts.slice(-2).join(" / ") || path;
}

/**
 * What the folder's tooltip says: the whole path, and what a coding worktree of it runs before and after its run;
 * with coding off, whether there is a folder, and why coding is off and what to do.
 */
function folderDetail(context: Pick<AppContext, "folder" | "coding" | "setup" | "checks">): string {
  if (!context.coding.on) return `${context.folder === null ? "No working folder." : `Working folder: ${context.folder}.`} Coding is off: ${context.coding.reason}. ${context.coding.remedy}`;
  const lines = [`Working folder: ${context.folder}`, "Every coding task works in a worktree of it."];
  lines.push(`Worktree setup: ${context.setup ?? "none"}`);
  lines.push(`Run checks: ${context.checks.length === 0 ? "none" : context.checks.join("; ")}`);
  return lines.join("\n");
}

// FIX-2403
/**
 * The notch's settings line, under the teammate's description: borderless
 * items between small dots, with no bar or divider of their own. The working
 * folder (its last two segments; the tooltip has the whole path and the setup
 * and checks a coding worktree runs, or, with coding off, why it is off), the teammate's model, and its preferred
 * coder when it has one, which shows a red dot and a small **How to fix** when it
 * can't run here, which opens what to do. It signs in to nothing, so it doesn't say so.
 * Every value is the server's, read through the lab's `lab-context` and
 * `harness-readiness` flows; the model is the teammate's own
 * when it sets one (Edit), else the lab's. {@link ContextProblems} draws
 * what would make a coding task fail, which the notch shows even closed.
 */
export function ContextStrip({
  context,
  onFix,
  model,
  coder,
}: {
  context: AppContext | undefined;
  /** Opens what to do about a preferred coder that can't run here. */
  onFix: () => void;
  /** The teammate's model. */
  model?: string;
  /** The teammate's preferred coder, while it can hand work to it. */
  coder?: CoderChip;
}) {
  const blocked = coder !== undefined && harnessState(coder) === "not-ready";
  const items: ReactNode[] = [
    context === undefined ? (
      <span key="reading" className="px-1.5 text-xs text-text-2">
        Reading the lab's settings…
      </span>
    ) : (
      <span key="folder" className={cn(ITEM, "hover:bg-transparent")} data-testid="context-folder" title={folderDetail(context)}>
        <FolderIcon aria-hidden className="size-3.5 shrink-0 text-text-3" />
        <span className="sr-only">Working folder </span>
        <span className="truncate font-mono">{context.folder === null ? "none" : shortFolder(context.folder)}</span>
        {context.coding.on ? null : <span className="shrink-0 text-text-3">{" "}· coding off</span>}
      </span>
    ),
    model === undefined ? null : (
      <span key="model" className={cn(ITEM, "hover:bg-transparent")} data-testid="context-model" title={`Model: ${model}`}>
        <span className="sr-only">Model </span>
        <span className="truncate font-mono">{shortModel(model)}</span>
      </span>
    ),
    coder === undefined ? null : (
      <span key="coder" className="inline-flex items-center gap-1" data-testid="context-coder">
        <span className={cn(ITEM, "hover:bg-transparent")} title={`Coding tasks go to ${coder.label} unless you name another`}>
          <span className="sr-only">Preferred coder </span>
          {blocked ? <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", HARNESS_DOT["not-ready"])} /> : null}
          <span className="truncate">{coder.label}</span>
          {blocked ? <span className="sr-only">, can't run here</span> : null}
        </span>
        {blocked ? (
          <button type="button" onClick={onFix} className="inline-flex items-center rounded-full bg-attention px-1.5 text-xs leading-[18px] font-semibold text-attention-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring">
            How to fix
          </button>
        ) : null}
      </span>
    ),
  ].filter((item) => item !== null);
  return (
    <section aria-label="Working context" className="-ml-1.5 flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1">
      {items.map((item, i) => (
        <Fragment key={i}>
          {i === 0 ? null : <span aria-hidden className="size-[3px] shrink-0 rounded-full bg-text-3" />}
          {item}
        </Fragment>
      ))}
    </section>
  );
}

/**
 * What would make a coding task fail here, as alerts: a folder whose checkout
 * a coding run would refuse, and GitHub's problem; and the plugins this start turned off. Nothing when there is none.
 */
export function ContextProblems({ context }: { context: AppContext | undefined }) {
  const off = context?.pluginsTurnedOff ?? [];
  if (context === undefined || (context.folderProblem === null && context.githubProblem === null && off.length === 0)) return null;
  return (
    <div className="flex flex-col gap-0.5 px-3 pb-2">
      {context.folderProblem == null ? null : (
        <p role="alert" className="text-xs text-danger" data-testid="context-folder-problem">
          Coding tasks will fail here: {context.folderProblem}
        </p>
      )}
      {context.githubProblem == null ? null : (
        <p role="alert" className="text-xs text-danger" data-testid="context-github-problem">
          {context.githubProblem}
        </p>
      )}
      {off.length === 0 ? null : (
        <p role="alert" className="text-xs text-danger" data-testid="context-plugins-off">
          Workstation couldn't start with {off.map(titleOf).join(", ")}, so {off.length === 1 ? "it was" : "they were"} turned off.{" "}
          <a href="/?screen=plugins" className="underline">See why in Plugins</a>
        </p>
      )}
    </div>
  );
}
