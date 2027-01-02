import { useState, type KeyboardEvent, type ReactNode } from "react";
import { useCommandState } from "cmdk";
import { MessageSquareTextIcon, UserPlusIcon } from "lucide-react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import type { FileSource } from "@flow-state-dev/core/attachments";
import type { Look } from "../lib/looks";
import { useFoundItems } from "../lib/mentions";
import { displayName } from "../lib/roster";
import { age } from "../lib/use-watch";
import { cn } from "../lib/utils";
import { Avatar } from "./Avatar";
import { QuickMessage, type QuickMessageTo } from "./QuickMessage";
import { tabId, type RailTab } from "./rail-tabs";
import { TabIcon } from "./TabIcon";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ownEscape, useFocusReturn } from "@flow-state-dev/ui/components/dialog-focus.ts";

/**
 * A result matches when its value and keywords hold every word of the query, ignoring case; no fuzzy
 * match, so "hire" finds Hire and no one else. The name you see (the first keyword, else the value)
 * counts for more than a role or an id, more still when it starts with the query, and the whole name
 * for most: Enter on a page's name opens that page, not a teammate whose role mentions it.
 */
const match = (value: string, search: string, keywords: string[] = []) => {
  const sought = search.trim().toLowerCase();
  const name = (keywords[0] ?? value).toLowerCase();
  if (name === sought) return 1;
  if (name.startsWith(sought)) return 0.9;
  if (name.includes(sought)) return 0.75;
  const all = [value, ...keywords].join("\n").toLowerCase();
  return sought.split(/\s+/).every((word) => all.includes(word)) ? 0.5 : 0;
};

/** What the results can be narrowed to, in the order Tab goes through them. */
type Scope = "All" | "Teammates" | "Sessions" | "Pages";

/** A group of results, and the best any of them does for a search. */
interface Results {
  /** Its heading too, unless `title` is given. */
  readonly name: string;
  readonly title?: string;
  readonly best: (search: string) => number;
  readonly list: ReactNode;
}

/** The groups, with one for each plugin whose items match when `onPickItem` takes them, the best match first, as Enter takes the first result; ties keep their order. cmdk orders results only within a group. */
function BestFirst({ groups, onPickItem }: { groups: readonly Results[]; onPickItem?: (item: FileSource) => void }) {
  const search = useCommandState((state) => state.search);
  const items = useFoundItems(search.trim() === "" || onPickItem === undefined ? undefined : search).map(({ key, title, items: some }): Results => {
    // The plugin found them for what was typed, in their titles or not: the words are theirs too.
    const keywords = ({ title: called }: FileSource) => [called, search];
    return {
      name: `mentions/${key}`,
      title,
      best: () => best(some.map(({ source }) => match(source.item, search, keywords(source)))),
      list: some.map(({ source }) => (
        <CommandItem key={source.item} value={`${key}/${source.item}`} keywords={keywords(source)} onSelect={() => onPickItem?.(source)}>
          <span className="truncate font-medium">{source.title}</span>
        </CommandItem>
      )),
    };
  });
  const ordered = search === "" ? groups : [...groups, ...items].sort((a, b) => b.best(search) - a.best(search));
  return ordered.map(({ name, title = name, list }) => <CommandGroup key={name} heading={title}>{list}</CommandGroup>);
}
const HIRE = "Hire a teammate";
const wordsOf = (w: RosterEntry) => [displayName(w), w.description ?? ""];
const best = (scores: readonly number[]) => Math.max(0, ...scores);

/** A result's name: it is drawn in full, and what is beside it gives way. */
const NAME = "max-w-[65%] shrink-0 truncate font-medium";
const BESIDE = "min-w-0 flex-1 truncate text-xs text-muted-foreground";

/** One session in the switcher: a teammate's beside its main one, which its name opens. */
export interface SwitcherSession {
  readonly id: string;
  readonly name: string;
  readonly worker: RosterEntry;
  readonly closed: boolean;
  /** When it last changed, in ms. */
  readonly updatedAt: number;
}

/** One of Workstation's own screens in the switcher, such as Settings. */
export interface SwitcherScreen {
  readonly key: string;
  readonly title: string;
  readonly icon: ReactNode;
}

/**
 * ⌘K: every teammate, found by its name, its role or its id, every session, closed ones too, by its
 * name or its teammate's, every page by its title, plugins' tabs on the rail
 * and then Workstation's own screens, and *Hire a teammate*, each in its
 * group. Once something is typed, the items plugins offer to mention too. Tab narrows the results to one group and comes round to all of them. A `>` typed first turns the
 * box into a line to `message`'s teammate. Focus goes back where it was when it closes without a pick.
 */
export function Switcher({
  open,
  onOpenChange,
  teammates,
  lookOf,
  sessions = [],
  onPickSession,
  tabs = [],
  onPickTab,
  screens = [],
  onPickScreen,
  onPickItem,
  onPick,
  onHire,
  message,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teammates: RosterEntry[];
  lookOf: (worker: string) => Look;
  /** In the order to list them. */
  sessions?: readonly SwitcherSession[];
  onPickSession?: (session: SwitcherSession) => void;
  /** The rail's tabs; the built-in lists are left out, as their teammates are listed. */
  tabs?: readonly RailTab[];
  onPickTab?: (tab: RailTab) => void;
  screens?: readonly SwitcherScreen[];
  onPickScreen?: (key: string) => void;
  /** Open one of a plugin's items. */
  onPickItem: (item: FileSource) => void;
  onPick: (worker: string) => void;
  onHire: () => void;
  /** Who `>` writes to; with none, `>` is searched for like anything else. */
  message?: QuickMessageTo;
}) {
  const focus = useFocusReturn(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        onEscapeKeyDown={ownEscape}
        className="top-24 translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        <DialogTitle className="sr-only">Switch to a teammate</DialogTitle>
        <DialogDescription className="sr-only">Find a teammate, a session or a page by name, or hire a teammate.</DialogDescription>
        {/* Drawn only while open, so each opening starts on everything. */}
        <Palette {...{ teammates, lookOf, sessions, onPickSession, tabs, onPickTab, screens, onPickScreen, onPickItem, onPick, onHire, message }} onPicked={focus.picked} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function Palette({ teammates, lookOf, sessions, onPickSession, tabs, onPickTab, screens, onPickScreen, onPickItem, onPick, onHire, message, onPicked, onClose }: {
  teammates: RosterEntry[];
  lookOf: (worker: string) => Look;
  sessions: readonly SwitcherSession[];
  onPickSession?: (session: SwitcherSession) => void;
  tabs: readonly RailTab[];
  onPickTab?: (tab: RailTab) => void;
  screens: readonly SwitcherScreen[];
  onPickScreen?: (key: string) => void;
  /** Open one of a plugin's items. */
  onPickItem: (item: FileSource) => void;
  onPick: (worker: string) => void;
  onHire: () => void;
  message?: QuickMessageTo;
  /** A pick sends focus somewhere else. */
  onPicked: () => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<Scope>("All");
  // The result Enter takes. cmdk keeps one that narrowing took away, so each scope starts with none and it takes the first.
  const [marked, setMarked] = useState("");
  // What follows the `>`, while a line is being written.
  const [line, setLine] = useState<string>();
  const pages = [
    ...tabs.filter((tab) => tab.list === undefined).map((tab) => ({ id: tabId(tab), title: tab.title, icon: <TabIcon icon={tab.icon} title={tab.title} />, pick: () => onPickTab?.(tab) })),
    ...screens.map(({ key, title, icon }) => ({ id: `screen:${key}`, title, icon, pick: () => onPickScreen?.(key) })),
  ];
  const scopes: Scope[] = ["All", "Teammates", ...(sessions.length === 0 ? [] : ["Sessions" as const]), ...(pages.length === 0 ? [] : ["Pages" as const])];
  if (message !== undefined && line !== undefined) {
    return (
      <QuickMessage
        to={message}
        start={line}
        onBack={() => setLine(undefined)}
        onClose={(opens) => {
          if (opens) onPicked();
          onClose();
        }}
      />
    );
  }
  const type = (typed: string) => {
    if (message === undefined || !typed.trimStart().startsWith(">")) return setSearch(typed);
    setSearch("");
    setLine(typed.trimStart().slice(1).trimStart());
  };
  const narrow = (to: Scope) => {
    if (to === scope) return;
    setMarked("");
    setScope(to);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    narrow(scopes[(scopes.indexOf(scope) + (event.shiftKey ? scopes.length - 1 : 1)) % scopes.length]!);
  };
  const now = Date.now();
  const groups: Results[] = [
    {
      name: "Teammates",
      best: (sought) => best(teammates.map((w) => match(w.id, sought, wordsOf(w)))),
      list: teammates.map((w) => (
        <CommandItem
          key={w.id}
          value={w.id}
          keywords={wordsOf(w)}
          onSelect={() => {
            onPicked();
            onPick(w.id);
          }}
        >
          <Avatar look={lookOf(w.id)} size="sm" />
          <span className={NAME}>{displayName(w)}</span>
          {w.description ? <span className={BESIDE}>{w.description}</span> : null}
        </CommandItem>
      )),
    },
    {
      name: "Sessions",
      best: (sought) => best(sessions.map((each) => match(each.id, sought, [each.name, displayName(each.worker)]))),
      list: sessions.map((each) => (
        <CommandItem
          key={each.id}
          value={each.id}
          keywords={[each.name, displayName(each.worker)]}
          onSelect={() => {
            onPicked();
            onPickSession?.(each);
          }}
        >
          <Avatar look={lookOf(each.worker.id)} size="sm" />
          <span className={NAME}>{each.name}</span>
          <span className={BESIDE}>{each.closed ? `${displayName(each.worker)} · closed` : displayName(each.worker)}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{age(each.updatedAt, now)}</span>
        </CommandItem>
      )),
    },
    {
      name: "Pages",
      best: (sought) => best(pages.map((page) => match(page.id, sought, [page.title]))),
      list: pages.map((page) => (
        <CommandItem
          key={page.id}
          value={page.id}
          keywords={[page.title]}
          onSelect={() => {
            onPicked();
            page.pick();
          }}
        >
          {page.icon}
          <span className="truncate font-medium">{page.title}</span>
        </CommandItem>
      )),
    },
    {
      name: "Actions",
      best: (sought) => best([HIRE, ...(message === undefined ? [] : [`Message ${message.name}`])].map((action) => match(action, sought))),
      list: (
        <>
          {message === undefined ? null : (
            <CommandItem value={`Message ${message.name}`} onSelect={() => setLine("")}>
              <MessageSquareTextIcon aria-hidden />
              <span className="truncate font-medium">Message {message.name}</span>
              <CommandShortcut>&gt;</CommandShortcut>
            </CommandItem>
          )}
          <CommandItem
            value={HIRE}
            onSelect={() => {
              onPicked();
              onHire();
            }}
          >
            <UserPlusIcon aria-hidden />
            <span className="truncate font-medium">{HIRE}</span>
          </CommandItem>
        </>
      ),
    },
  ];
  const shown = groups.filter(({ name }) => (scope === "All" ? name === "Actions" || (scopes as string[]).includes(name) : name === scope));
  return (
    <Command label="Switch to a teammate" filter={match} value={marked} onValueChange={setMarked} className="min-w-0">
      <CommandInput autoFocus value={search} onValueChange={type} onKeyDown={onKeyDown} placeholder={scope === "All" ? "Search teammates, sessions and pages…" : `Search ${scope.toLowerCase()}…`} />
      <div role="group" aria-label="Show" className="flex gap-1 border-b px-2 py-1.5">
        {scopes.map((each) => (
          <button
            key={each}
            type="button"
            tabIndex={-1}
            aria-pressed={scope === each}
            // The cursor stays in the search.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => narrow(each)}
            className={cn("rounded-md px-2.5 py-1 text-xs", scope === each ? "bg-primary font-semibold text-primary-foreground" : "text-text-2 hover:bg-accent hover:text-foreground")}
          >
            {each}
          </button>
        ))}
      </div>
      <CommandList key={scope} className="max-h-[min(26rem,55vh)]">
        <CommandEmpty>{scope === "All" ? "Nothing matches." : `Nothing in ${scope} matches. Press Tab for the others.`}</CommandEmpty>
        <BestFirst
          groups={shown}
          onPickItem={
            scope === "All"
              ? (item) => {
                  onPicked();
                  onPickItem(item);
                }
              : undefined
          }
        />
      </CommandList>
      <p className="flex gap-4 border-t px-3 py-2 text-xs text-muted-foreground">
        <span><kbd className="font-mono">Tab</kbd> filter by group</span>
        {message === undefined ? null : <span className="min-w-0 truncate"><kbd className="font-mono">&gt;</kbd> message {message.name}</span>}
      </p>
    </Command>
  );
}
