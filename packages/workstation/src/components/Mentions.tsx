/**
 * What an `@` in the message box offers: where several answer, them; in a conversation with one
 * teammate, the other teammates and the items plugins offer. Picked with the arrows and Enter or Tab,
 * or a click. Esc puts the list away. A name goes in as words; an item's text is attached too.
 */
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useFoundItems, type MentionedItem } from "../lib/mentions";
import { cn } from "../lib/utils";

/** Someone who can be named, with what is drawn before the name. */
export interface Mentioned {
  readonly id: string;
  readonly name: string;
  readonly face?: ReactNode;
}
interface Offer extends Mentioned {
  readonly item?: MentionedItem;
}

/** How many of each kind a bare `@` shows, when there is more than one kind: every kind is in sight at once. */
const FEW = 3;
/** `group` cut to a few, and never above the one picked: the items can come after the arrows were used. */
function someOf(group: { key: string; title: string | undefined; offers: Offer[] }, picked: string | undefined) {
  const offers = group.offers.slice(0, Math.max(FEW, group.offers.findIndex(({ id }) => id === picked) + 1));
  return offers.length === group.offers.length ? group : { ...group, offers, title: `${group.title} · type for more` };
}

/** The word after the `@` the cursor is at the end of. */
const typedAfterAt = (before: string): string | undefined => /(?:^|[\s(])@((?:[^@\s][^@\n]{0,39})?)$/.exec(before)?.[1];

/** The list for `box`, and what the box hands it. Offers `people` alone when they are given, else `teammates` and plugins' items; `attach` takes an item picked (no items without it), and `attached` are the titles of those the box has. */
export function useMentions(
  { people, teammates = [], attached, attach }: { people?: readonly Mentioned[]; teammates?: readonly Mentioned[]; attached: readonly string[]; attach?: (item: MentionedItem) => void },
  box: RefObject<HTMLTextAreaElement | null>,
  text: string,
  setText: (text: string) => void,
) {
  const list = useId();
  const [typedWord, setWord] = useState<string>();
  const [at, setAt] = useState<string>();
  const named = people ?? teammates;
  // What follows a whole name is the rest of the line, unless a longer title goes on as it does.
  const whole = typedWord === undefined ? [] : [...named.map(({ name }) => name), ...attached].filter((name) => typedWord.toLowerCase().startsWith(`${name.toLowerCase()} `));
  const word = whole.some((name) => name.length === typedWord?.trimEnd().length) ? undefined : typedWord;
  const typed = word?.toLowerCase();
  const found = useFoundItems(people === undefined && attach !== undefined ? word : undefined);
  const who: Offer[] = typed === undefined ? [] : named.filter(({ name }) => name.toLowerCase().startsWith(typed) && name.toLowerCase() !== typed);
  const all = [
    { key: "people", title: people === undefined ? "Teammates" : undefined, offers: who },
    ...found.map(({ key, title, items }) => ({ key, title, offers: items.filter(({ source }) => whole.length === 0 || source.title.toLowerCase().startsWith(typed!)).map((item): Offer => ({ id: `${key}/${item.source.item}`, name: item.source.title, item })) })),
  ].filter(({ offers }) => offers.length > 0);
  const groups = typed === "" && all.length > 1 ? all.map((group) => someOf(group, at)) : all;
  const offers = groups.flatMap((group) => group.offers);
  const open = offers.length > 0;
  // By id, so a group that arrives late doesn't move the pick.
  const active = Math.max(0, offers.findIndex(({ id }) => id === at));
  useEffect(() => {
    if (open) document.getElementById(`${list}-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, list, active]);
  const look = () => {
    if (box.current === null) return;
    const { value, selectionStart, selectionEnd } = box.current;
    const next = selectionStart === selectionEnd ? typedAfterAt(value.slice(0, selectionStart)) : undefined;
    if (next !== typedWord) setAt(undefined);
    setWord(next);
  };
  const take = ({ name, item }: Offer) => {
    const field = box.current!;
    const end = field.selectionStart;
    const start = end - (word?.length ?? 0);
    setText(`${text.slice(0, start)}${name} ${text.slice(end).replace(/^ /, "")}`);
    setWord(undefined);
    if (item !== undefined) attach?.(item);
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(start + name.length + 1, start + name.length + 1);
    });
  };
  const option = (one: Offer) => {
    const i = offers.indexOf(one);
    return (
      <li
        key={one.id}
        id={`${list}-${i}`}
        role="option"
        aria-selected={i === active}
        // The box keeps the focus, so a press must not take it.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => take(one)}
        className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent", i === active && "bg-accent")}
      >
        {one.face}
        <span className="truncate">{one.name}</span>
      </li>
    );
  };
  return {
    look,
    close: () => setWord(undefined),
    /** Whether the list took the key. */
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!open || event.nativeEvent.isComposing || event.shiftKey) return false;
      const moves: Record<string, () => void> = {
        ArrowDown: () => setAt(offers[(active + 1) % offers.length]!.id),
        ArrowUp: () => setAt(offers[(active + offers.length - 1) % offers.length]!.id),
        Enter: () => take(offers[active]!),
        Tab: () => take(offers[active]!),
        Escape: () => setWord(undefined),
      };
      const move = moves[event.key];
      if (move === undefined) return false;
      event.preventDefault();
      event.stopPropagation();
      move();
      return true;
    },
    box: {
      // With nothing an `@` could offer, it is a plain text box.
      ...(named.length === 0 && attach === undefined
        ? {}
        : ({
            role: "combobox",
            "aria-autocomplete": "list",
            "aria-expanded": open,
            "aria-controls": open ? list : undefined,
            "aria-activedescendant": open ? `${list}-${active}` : undefined,
          } as const)),
      onSelect: look,
      onBlur: () => setWord(undefined),
    },
    list: open ? (
      <ul id={list} role="listbox" aria-label={people === undefined ? "What to mention" : "Who to name"} className="absolute bottom-full left-2 z-10 mb-1 max-h-[min(24rem,50vh)] max-w-[calc(100%-1rem)] min-w-48 overflow-y-auto rounded-lg border border-border bg-card p-1 shadow-(--shadow-card)">
        {groups.map(({ key, title, offers: some }) =>
          title === undefined ? (
            some.map(option)
          ) : (
            <li key={key} role="presentation">
              <p id={`${list}-in-${key}`} className="px-2 pt-1.5 pb-0.5 text-xs text-text-3">
                {title}
              </p>
              <ul role="group" aria-labelledby={`${list}-in-${key}`}>
                {some.map(option)}
              </ul>
            </li>
          ),
        )}
      </ul>
    ) : null,
  };
}
