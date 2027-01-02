// FIX-3539.
/**
 * What your work items wait on you for, at the end of the lead's main conversation, beside what its
 * tasks elsewhere wait for. Each card reads its item, so an answer here, on the item's page or in
 * another tab clears it everywhere.
 */
import { useView } from "@flow-state-dev/react";
import { workItemView, type WorkItemRef } from "@flow-state-dev/work-items/browser";
import { useAppClient } from "../../app";
import { useNeeds } from "../../lib/status";
import { isOpenItem, itemIdOf, nameOfItem, refOf, WORK_PAGE } from "../../lib/work-items";
import { useFillLinks } from "../fill-links";
import { Button } from "../ui/button";
import { ItemQuestion, ProposedGoal } from "./ItemQuestion";

const anyItemView = workItemView();

/** The cards, under one quiet label; nothing while nothing waits. */
export function ItemWaits() {
  const items = (useNeeds() ?? []).flatMap(({ item }) => (item === undefined ? [] : [refOf(item)!]));
  if (items.length === 0) return null;
  return (
    <section aria-label="Work that waits for you" data-item-waits className="mt-4 flex flex-col gap-2">
      <p className="text-xs text-text-3">Work that waits for you</p>
      {items.map((item) => (
        <ItemCard key={itemIdOf(item)} of={item} />
      ))}
    </section>
  );
}

function ItemCard({ of }: { of: WorkItemRef }) {
  const { client, pollIntervalMs } = useAppClient();
  const { openPage } = useFillLinks();
  const item = useView(anyItemView, of, { client, pollIntervalMs }).value;
  if (item == null || !isOpenItem(item)) return null;
  // As the list of what waits has it: a stopped item's question waits with it, and its proposed goal doesn't.
  const questioned = item.question !== null && item.holder !== null;
  if (!questioned && item.proposedGoal === null) return null;
  return (
    <section aria-label={`${nameOfItem(item)} waits for you`} data-waiting="open" data-waiting-item={itemIdOf(item)} className="flex flex-col gap-2 rounded-lg border border-border bg-card px-3.5 py-3 text-base shadow-(--shadow-card)">
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 rounded-full bg-attention px-1.5 font-mono text-xs leading-4 font-semibold text-attention-foreground">Needs you</span>
        <Button size="xs" variant="ghost" className="ml-auto" onClick={() => openPage(WORK_PAGE, itemIdOf(item))}>
          Open
        </Button>
      </div>
      <p className="font-semibold">{nameOfItem(item)}</p>
      {questioned ? <ItemQuestion item={item} me={client.userId} /> : <ProposedGoal item={item} me={client.userId} />}
    </section>
  );
}
