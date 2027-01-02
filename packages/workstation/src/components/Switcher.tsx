import { Fragment, type ReactNode } from "react";
import { useCommandState } from "cmdk";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import type { FileSource } from "@flow-state-dev/core/attachments";
import { useFoundItems } from "../lib/mentions";
import { displayName } from "../lib/roster";
import { tabId, type RailTab } from "./rail-tabs";
import { TabIcon } from "./TabIcon";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ownEscape, useFocusReturn } from "@flow-state-dev/ui/components/dialog-focus.ts";

/**
 * A result matches when its value or a keyword holds the query, ignoring case; no fuzzy match, so
 * "hire" finds Hire and no one else. The name you see (the first keyword, else the value) counts for
 * more than a role or an id, and the whole name for most: Enter on a page's name opens that page, not
 * a teammate whose role mentions it.
 */
const match = (value: string, search: string, keywords: string[] = []) => {
  const sought = search.trim().toLowerCase();
  const name = (keywords[0] ?? value).toLowerCase();
  if (name === sought) return 1;
  if (name.includes(sought)) return 0.75;
  return [value, ...keywords].some((word) => word.toLowerCase().includes(sought)) ? 0.5 : 0;
};

const best = (scores: readonly number[]) => Math.max(0, ...scores);

/** A group of results, and the best any of them does for a search. */
interface Results {
  readonly name: string;
  readonly best: (search: string) => number;
  readonly list: ReactNode;
}

/** The groups, with one for each plugin whose items match, the best match first, as Enter takes the first result; ties keep their order. cmdk orders results only within a group. */
function BestFirst({ groups, onPickItem }: { groups: readonly Results[]; onPickItem: (item: FileSource) => void }) {
  const search = useCommandState((state) => state.search);
  const items = useFoundItems(search.trim() === "" ? undefined : search).map(({ key, title, items: some }): Results => {
    // The plugin found them for what was typed, in their titles or not: the words are theirs too.
    const keywords = ({ title: called }: FileSource) => [called, search];
    return {
      name: `mentions/${key}`,
      best: () => best(some.map(({ source }) => match(source.item, search, keywords(source)))),
      list: (
        <CommandGroup heading={title}>
          {some.map(({ source }) => (
            <CommandItem key={source.item} value={`${key}/${source.item}`} keywords={keywords(source)} onSelect={() => onPickItem(source)}>
              <span className="truncate">{source.title}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      ),
    };
  });
  const ordered = search === "" ? groups : [...groups, ...items].sort((a, b) => b.best(search) - a.best(search));
  return ordered.map(({ name, list }) => <Fragment key={name}>{list}</Fragment>);
}
const HIRE = "Hire a teammate";
const wordsOf = (w: RosterEntry) => [displayName(w), w.description ?? ""];

/** One session in the switcher: a teammate's beside its main one, which its name opens. */
export interface SwitcherSession {
  readonly id: string;
  readonly name: string;
  readonly worker: RosterEntry;
  readonly closed: boolean;
}

/**
 * ⌘K: every teammate, found by its name, its role or its id, each plugin's tab
 * on the rail by its title, *Hire a teammate*, and every session, closed ones too, by its name or its teammate's. Once something is typed, the items plugins offer to mention too. Focus goes back where it was when it closes without a pick.
 */
export function Switcher({
  open,
  onOpenChange,
  teammates,
  sessions = [],
  onPickSession,
  tabs = [],
  onPickTab,
  onPickItem,
  onPick,
  onHire,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teammates: RosterEntry[];
  sessions?: readonly SwitcherSession[];
  onPickSession?: (session: SwitcherSession) => void;
  /** The rail's tabs; the built-in lists are left out, as their teammates are listed. */
  tabs?: readonly RailTab[];
  onPickTab?: (tab: RailTab) => void;
  /** Open one of a plugin's items. */
  onPickItem: (item: FileSource) => void;
  onPick: (worker: string) => void;
  onHire: () => void;
}) {
  const focus = useFocusReturn(open);
  const plugins = tabs.filter((tab) => tab.list === undefined);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        onEscapeKeyDown={ownEscape}
        className="top-24 translate-y-0 gap-0 overflow-hidden p-0"
      >
        <DialogTitle className="sr-only">Switch to a teammate</DialogTitle>
        <DialogDescription className="sr-only">Find a teammate by name or role, or a session by name, or hire a teammate.</DialogDescription>
        <Command label="Switch to a teammate" filter={match}>
          <CommandInput placeholder={plugins.length === 0 ? "A teammate…" : "A teammate or a page…"} />
          <CommandList>
            <CommandEmpty>{plugins.length === 0 ? "No teammate matches." : "Nothing matches."}</CommandEmpty>
            <BestFirst
              onPickItem={(item) => {
                focus.picked();
                onPickItem(item);
              }}
              groups={[
                {
                  name: "Teammates",
                  best: (search) => best(teammates.map((w) => match(w.id, search, wordsOf(w)))),
                  list: (
                    <CommandGroup heading="Teammates">
                      {teammates.map((w) => (
                        <CommandItem
                          key={w.id}
                          value={w.id}
                          keywords={wordsOf(w)}
                          onSelect={() => {
                            focus.picked();
                            onPick(w.id);
                          }}
                        >
                          <span className="truncate">{displayName(w)}</span>
                          {w.description ? <span className="ml-auto truncate text-xs text-muted-foreground">{w.description}</span> : null}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  ),
                },
                {
                  name: "Pages",
                  best: (search) => best(plugins.map((tab) => match(tabId(tab), search, [tab.title]))),
                  list: plugins.length === 0 ? null : (
                    <CommandGroup heading="Pages">
                      {plugins.map((tab) => (
                        <CommandItem
                          key={tabId(tab)}
                          value={tabId(tab)}
                          keywords={[tab.title]}
                          onSelect={() => {
                            focus.picked();
                            onPickTab?.(tab);
                          }}
                        >
                          <TabIcon icon={tab.icon} title={tab.title} />
                          <span className="truncate">{tab.title}</span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  ),
                },
                {
                  name: "Actions",
                  best: (search) => match(HIRE, search),
                  list: (
                    <CommandGroup heading="Actions">
                      <CommandItem
                        value={HIRE}
                        onSelect={() => {
                          focus.picked();
                          onHire();
                        }}
                      >
                        {HIRE}
                      </CommandItem>
                    </CommandGroup>
                  ),
                },
                {
                  name: "Sessions",
                  best: (search) => best(sessions.map((each) => match(each.id, search, [each.name, displayName(each.worker)]))),
                  list: sessions.length === 0 ? null : (
                    <CommandGroup heading="Sessions">
                      {sessions.map((each) => (
                        <CommandItem
                          key={each.id}
                          value={each.id}
                          keywords={[each.name, displayName(each.worker)]}
                          onSelect={() => {
                            focus.picked();
                            onPickSession?.(each);
                          }}
                        >
                          <span className="truncate">{each.name}</span>
                          <span className="ml-auto shrink-0 text-xs text-muted-foreground">{each.closed ? `${displayName(each.worker)} · closed` : displayName(each.worker)}</span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  ),
                },
              ]}
            />
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
