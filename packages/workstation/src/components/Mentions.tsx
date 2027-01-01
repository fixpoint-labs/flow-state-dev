/**
 * Who an `@` in the message box offers, where several answer: the names that start with what is typed
 * after it, picked with the arrows and Enter or Tab, or a click. Esc puts the list away.
 */
import { useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { cn } from "../lib/utils";

/** Someone who can be named, with what is drawn before the name. */
export interface Mentioned {
  readonly id: string;
  readonly name: string;
  readonly face?: ReactNode;
}

/** The word after the `@` the cursor is at the end of. */
export const typedAfterAt = (before: string): string | undefined => /(?:^|[\s(])@([^@\n]{0,40})$/.exec(before)?.[1];

/** The list for `box`, and what the box hands it. Offers nobody while `people` is absent. */
export function useMentions(people: readonly Mentioned[] | undefined, box: RefObject<HTMLTextAreaElement | null>, text: string, setText: (text: string) => void) {
  const list = useId();
  const [word, setWord] = useState<string>();
  const [at, setAt] = useState(0);
  const typed = word?.toLowerCase();
  const offers = typed === undefined ? [] : (people ?? []).filter(({ name }) => name.toLowerCase().startsWith(typed) && name.toLowerCase() !== typed);
  const open = offers.length > 0;
  const active = Math.min(at, offers.length - 1);
  const look = () => {
    if (people === undefined || box.current === null) return;
    const { value, selectionStart, selectionEnd } = box.current;
    const next = selectionStart === selectionEnd ? typedAfterAt(value.slice(0, selectionStart)) : undefined;
    if (next !== word) setAt(0);
    setWord(next);
  };
  const take = (name: string) => {
    const field = box.current!;
    const end = field.selectionStart;
    const start = end - (word?.length ?? 0);
    setText(`${text.slice(0, start)}${name} ${text.slice(end).replace(/^ /, "")}`);
    setWord(undefined);
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(start + name.length + 1, start + name.length + 1);
    });
  };
  return {
    look,
    close: () => setWord(undefined),
    /** Whether the list took the key. */
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!open || event.nativeEvent.isComposing || event.shiftKey) return false;
      const moves: Record<string, () => void> = {
        ArrowDown: () => setAt((active + 1) % offers.length),
        ArrowUp: () => setAt((active + offers.length - 1) % offers.length),
        Enter: () => take(offers[active]!.name),
        Tab: () => take(offers[active]!.name),
        Escape: () => setWord(undefined),
      };
      const move = moves[event.key];
      if (move === undefined) return false;
      event.preventDefault();
      event.stopPropagation();
      move();
      return true;
    },
    box:
      people === undefined
        ? {}
        : ({
            role: "combobox",
            "aria-autocomplete": "list",
            "aria-expanded": open,
            "aria-controls": open ? list : undefined,
            "aria-activedescendant": open ? `${list}-${active}` : undefined,
            onSelect: look,
            onBlur: () => setWord(undefined),
          } as const),
    list: open ? (
      <ul id={list} role="listbox" aria-label="Who to name" className="absolute bottom-full left-2 z-10 mb-1 max-h-60 min-w-48 overflow-y-auto rounded-lg border border-border bg-card p-1 shadow-(--shadow-card)">
        {offers.map((one, i) => (
          <li
            key={one.id}
            id={`${list}-${i}`}
            role="option"
            aria-selected={i === active}
            // The box keeps the focus, so a press must not take it.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => take(one.name)}
            className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent", i === active && "bg-accent")}
          >
            {one.face}
            {one.name}
          </li>
        ))}
      </ul>
    ) : null,
  };
}
