// FIX-3539.
/**
 * The *Work* tab's list: every open item that's for somebody, under its type, with a dot on the ones
 * that wait on you. What's done and what nobody here has started are folded under them. It reads the
 * shared records live, so it follows a change made anywhere.
 */
import { useState } from "react";
import { PlusIcon } from "lucide-react";
import { MOST_LISTED, type ListedWorkItem } from "@flow-state-dev/work-items/browser";
import { Loading, Problem } from "../../../plugin-ui/parts";
import { useAppClient } from "../../app";
import { groupsOf, holderWords, itemIdOf, LIST_PAGE, placeWords, titleOfItem, typeLabel, useWorkList, WORK_PAGE } from "../../lib/work-items";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import type { WorkstationSidebarProps } from "../fill-props";
import { AttentionDot } from "../marks";
import { PanelSection, panelSectionListId } from "../PanelSection";

export function WorkSidebar({ openPage, page }: WorkstationSidebarProps) {
  const [closedShown, setClosedShown] = useState(LIST_PAGE);
  const [observedShown, setObservedShown] = useState(LIST_PAGE);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const { value: list, stale, failure, refresh } = useWorkList(closedShown, observedShown);
  const me = useAppClient().client.userId;
  const opened = page?.key === WORK_PAGE ? page.item : undefined;
  const entries = (items: readonly ListedWorkItem[]) => items.map((item) => <WorkEntry key={itemIdOf(item)} item={item} me={me} open={itemIdOf(item) === opened} onOpen={() => openPage(WORK_PAGE, itemIdOf(item))} />);
  const fold = (id: string, label: string, held: { items: readonly ListedWorkItem[]; more: boolean }, hint: string, shown: number, show: (most: number) => void) =>
    held.items.length === 0 ? null : (
      <PanelSection
        id={`work-${id}`}
        section={id}
        label={label}
        count={held.more ? `${held.items.length}+` : held.items.length}
        open={unfolded.has(id)}
        onToggle={() => setUnfolded((was) => new Set(was.has(id) ? [...was].filter((each) => each !== id) : [...was, id]))}
      >
        <p className="px-2 text-xs text-text-3">{hint}</p>
        <ul id={panelSectionListId(`work-${id}`)} aria-label={label} className="flex flex-col gap-0.5">
          {entries(held.items)}
        </ul>
        {held.more && shown < MOST_LISTED ? (
          <button type="button" onClick={() => show(Math.min(shown + LIST_PAGE, MOST_LISTED))} className="self-start px-2 text-xs text-text-3 underline-offset-2 hover:text-foreground hover:underline">
            Show more
          </button>
        ) : null}
      </PanelSection>
    );
  return (
    <div data-work-list className="flex flex-col gap-4 px-2 pb-4">
      <Button size="sm" variant="outline" className="w-full" aria-current={page?.key === WORK_PAGE && page.item === undefined ? "page" : undefined} onClick={() => openPage(WORK_PAGE)}>
        <PlusIcon aria-hidden />
        New issue
      </Button>
      {stale ? <Problem onRetry={() => void refresh()}>The list couldn't be read{failure === undefined ? "" : `: ${failure.message}`}. What's here may be old.</Problem> : null}
      {list === undefined ? (
        stale ? null : <Loading label="Loading your work" />
      ) : (
        <>
          {list.open.length === 0 ? <p className="px-2 text-xs text-text-3">Nothing is open. Start an issue here, or ask a teammate for one.</p> : null}
          {groupsOf(list).map(({ type, items }) => (
            <section key={type} aria-labelledby={`work-type-${type}`} data-work-type={type}>
              <h3 id={`work-type-${type}`} className="px-2 pb-1 text-xs font-medium tracking-wide text-text-2 uppercase">
                {typeLabel(type)}s <span className="font-mono font-normal text-text-3 tabular-nums">{items.length}</span>
              </h3>
              <ul className="flex flex-col gap-0.5">{entries(items)}</ul>
            </section>
          ))}
          {fold("closed", "Done and cancelled", list.closed, "In no special order.", closedShown, setClosedShown)}
          {fold("observed", "Observed", list.observed, "Open at its source, and nobody here has started it.", observedShown, setObservedShown)}
        </>
      )}
    </div>
  );
}

/** One item in the list. */
function WorkEntry({ item, me, open, onOpen }: { item: ListedWorkItem; me: string; open: boolean; onOpen: () => void }) {
  const closed = item.status === "done" || item.status === "cancelled";
  return (
    <li>
      <button
        type="button"
        data-work-item={itemIdOf(item)}
        aria-current={open ? "page" : undefined}
        onClick={onOpen}
        className={cn("flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring", open && "bg-accent")}
      >
        <span className="flex items-start gap-2">
          <span className={cn("line-clamp-2 min-w-0 flex-1 text-sm leading-snug font-medium", closed && "text-text-2")}>{titleOfItem(item)}</span>
          {item.waits === null ? null : <AttentionDot className="mt-1.5" />}
        </span>
        <span className="text-xs text-text-2">{placeWords(item)}</span>
        {closed || item.forUser === null ? null : <span className="truncate text-xs text-text-3">{item.waits !== null ? "Waits for you" : holderWords(item, me)}</span>}
        {item.partOf === null ? null : <span className="truncate text-xs text-text-3">For {item.partOf}</span>}
      </button>
    </li>
  );
}
