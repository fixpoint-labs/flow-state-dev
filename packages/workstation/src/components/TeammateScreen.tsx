/**
 * A teammate in the main area: its conversation, and beside it the screens plugins add for that
 * teammate (the `contentTabs` slot), each a tab over the area. A fill says which teammates it is
 * for, by the `flow` they run on or by one `worker`; one that says `first` stands before the
 * conversation, and is what the teammate opens on. That is how a flow draws its own main content.
 * With no fill for the teammate there are no tabs, only the conversation.
 */
import { createContext, useContext, useMemo, type KeyboardEvent, type ReactNode } from "react";
import { UiFill, type UiSlotFill } from "@flow-state-dev/app/react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { WORKSTATION_KIT, usePluginFills } from "../lib/plugin-fills";
import { displayName } from "../lib/roster";
import { useStatus } from "../lib/status";
import { cn } from "../lib/utils";
import { useFillLinks } from "./fill-links";
import type { WorkstationContentTabProps } from "./fill-props";
import { useItemScroll } from "./use-item-scroll";
import { Loading } from "../../plugin-ui/parts";

/** The conversation's own tab. */
export const CONVERSATION = "conversation";
const RESERVED = [CONVERSATION];

/** One tab over the main area; the conversation's has no fill. */
interface ContentTab {
  readonly key: string;
  readonly title: string;
  readonly fill?: UiSlotFill;
}

/** Whether a fill is for `worker`: every condition it gives holds, and one that gives none is for everyone. */
const isFor = (fill: UiSlotFill, worker: RosterEntry) =>
  (fill.fields?.worker === undefined || fill.fields.worker === worker.id) && (fill.fields?.flow === undefined || fill.fields.flow === worker.flow);

/** `first` counts only on a fill for some teammates: no plugin puts its screen before everyone's conversation. */
const isFirst = (fill: UiSlotFill) => fill.fields?.first === true && (fill.fields.worker !== undefined || fill.fields.flow !== undefined);

/** `worker`'s tabs, in order, and whether the plugins' have been read. */
export function useContentTabs(worker: RosterEntry | undefined): { settled: boolean; tabs: readonly ContentTab[] } {
  const { settled, fills } = usePluginFills("contentTabs", RESERVED, "content tab", "the conversation's own key");
  const tabs = useMemo(() => {
    const own = worker === undefined ? [] : fills.filter((fill) => isFor(fill, worker));
    const tabOf = (fill: UiSlotFill): ContentTab => ({ key: fill.key, title: fill.title ?? fill.key, fill });
    return [...own.filter(isFirst).map(tabOf), { key: CONVERSATION, title: "Conversation" }, ...own.filter((fill) => !isFirst(fill)).map(tabOf)];
  }, [fills, worker]);
  return { settled, tabs };
}

/** The conversation on screen, for a plugin's screen to draw inside itself ({@link WorkstationContentTabProps.Conversation}). */
const ConversationOnScreen = createContext<ReactNode>(null);
const DockedConversation = () => <>{useContext(ConversationOnScreen)}</>;

/** The dot on the conversation's tab while it is behind another and waits on you; on screen, the conversation says so itself. */
function NeedsYou({ worker, sessionId, nameOf, isCoding }: { worker: string; sessionId: string; nameOf: (id: string) => string; isCoding: (id: string) => boolean }) {
  if (!useStatus(worker, sessionId, nameOf, isCoding).needsYou) return null;
  return <span aria-label="needs you" data-needs-you className="block size-2 rounded-full bg-attention" />;
}

export function TeammateScreen({ worker, sessionId, tabs, open, item, onPick, nameOf, isCoding, children }: {
  worker: RosterEntry;
  sessionId: string;
  tabs: readonly ContentTab[];
  /** The open tab's key; one that isn't among `tabs` is still being read, and draws nothing. */
  open: string;
  /** What the open tab was opened for. */
  item?: string;
  onPick: (tab: string) => void;
  nameOf: (id: string) => string;
  isCoding: (id: string) => boolean;
  /** The conversation, whole. */
  children: ReactNode;
}) {
  const links = useFillLinks();
  const props = useMemo(
    () => ({ ...links, workerId: worker.id, sessionId, Conversation: DockedConversation, ...(item === undefined ? {} : { item }) }) satisfies WorkstationContentTabProps,
    [links, worker.id, sessionId, item],
  );
  const shown = tabs.find((tab) => tab.key === open);
  const scroll = useItemScroll(`${sessionId} ${open}`, item);
  // Arrow keys walk the tabs, as the right panel's do; the ends hold.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const next = by === 0 ? undefined : tabs[tabs.findIndex((tab) => tab.key === open) + by];
    if (next === undefined) return;
    event.preventDefault();
    onPick(next.key);
    event.currentTarget.querySelector<HTMLElement>(`#${CSS.escape(`content-tab-${next.key}`)}`)?.focus();
  };
  const tabbed = tabs.length > 1;
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {tabbed ? (
        <header className="flex h-10 shrink-0 items-stretch gap-4 border-b border-border bg-background px-4">
          <div role="tablist" aria-label={`${displayName(worker)}'s screens`} onKeyDown={onKeyDown} className="flex min-w-0 flex-1 items-stretch gap-1 overflow-x-auto">
            {tabs.map((tab) => {
              const selected = tab.key === open;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  id={`content-tab-${tab.key}`}
                  aria-selected={selected}
                  aria-controls="content-tabpanel"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => onPick(tab.key)}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-2 text-sm font-medium text-text-2 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                    selected && "border-foreground text-foreground",
                  )}
                >
                  {tab.title}
                  {tab.key === CONVERSATION && !selected ? <NeedsYou worker={worker.id} sessionId={sessionId} nameOf={nameOf} isCoding={isCoding} /> : null}
                </button>
              );
            })}
          </div>
          {/* The conversation says whose it is itself, over its top edge. */}
          {open === CONVERSATION ? null : (
            <span className="flex max-w-48 shrink-0 items-center text-sm text-text-2">
              <span className="truncate">{displayName(worker)}</span>
            </span>
          )}
        </header>
      ) : null}
      <div {...(tabbed ? { id: "content-tabpanel", role: "tabpanel", "aria-labelledby": `content-tab-${open}` } : {})} className="min-h-0 min-w-0 flex-1">
        {open === CONVERSATION ? (
          children
        ) : shown?.fill === undefined ? null : (
          <section aria-label={shown.title} data-content-tab={shown.key} {...scroll} tabIndex={-1} className="h-full overflow-auto bg-background outline-none">
            <ConversationOnScreen.Provider value={children}>
              <UiFill key={`${sessionId} ${shown.key}`} fill={shown.fill} where={`${WORKSTATION_KIT}.contentTabs`} props={props} placeholder={<div className="px-6 py-5"><Loading /></div>} />
            </ConversationOnScreen.Provider>
          </section>
        )}
      </div>
    </div>
  );
}
