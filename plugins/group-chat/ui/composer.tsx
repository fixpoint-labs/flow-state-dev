/** The message box: Enter sends, and @ offers the people in the chat. */
import { isSendKey, useDraftSend } from "@flow-state-dev/react";
import { Button, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import type { Person } from "./api";
import { Face } from "./parts";
import { LONGEST } from "./rules";

const EVERYONE = { id: "everyone", name: "everyone" };
/** The @word the cursor is at the end of. */
const typing = (before: string): string | undefined => /(?:^|[\s(])@([^@\n]{0,40})$/.exec(before)?.[1];

export function Composer({ draft: draftId, people, placeholder, sendWord, onSend, children, disabled }: {
  /** What the box's draft is kept under. */
  draft: string;
  people: readonly Person[];
  placeholder: string;
  sendWord: string;
  onSend: (text: string) => Promise<unknown>;
  /** What stands beside the send button. */
  children?: ReactNode;
  disabled?: boolean;
}) {
  const draft = useDraftSend(DRAFTS, draftId);
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useId();
  const [word, setWord] = useState<string>();
  const [at, setAt] = useState(0);

  const offers = word === undefined ? [] : [...people, ...(people.length > 1 ? [EVERYONE] : [])].filter(({ name }) => name.toLowerCase().startsWith(word.toLowerCase()) && name.toLowerCase() !== word.toLowerCase());
  const open = offers.length > 0;
  const active = Math.min(at, offers.length - 1);
  const look = () => {
    const { value, selectionStart, selectionEnd } = box.current!;
    const next = selectionStart === selectionEnd ? typing(value.slice(0, selectionStart)) : undefined;
    if (next !== word) setAt(0);
    setWord(next);
  };
  const take = (name: string) => {
    const el = box.current!;
    const end = el.selectionStart;
    const start = end - (word?.length ?? 0);
    const text = `${draft.text.slice(0, start)}${name} ${draft.text.slice(end).replace(/^ /, "")}`;
    draft.setText(text);
    setWord(undefined);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + name.length + 1, start + name.length + 1);
    });
  };
  const long = draft.text.trim().length - LONGEST;
  const send = () => {
    if (disabled || long > 0) return;
    setWord(undefined);
    void draft.submit(onSend);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open && !event.nativeEvent.isComposing) {
      const moves: Record<string, () => void> = {
        ArrowDown: () => setAt((active + 1) % offers.length),
        ArrowUp: () => setAt((active + offers.length - 1) % offers.length),
        Enter: () => take(offers[active]!.name),
        Tab: () => take(offers[active]!.name),
        Escape: () => setWord(undefined),
      };
      const move = event.shiftKey ? undefined : moves[event.key];
      if (move !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        return move();
      }
    }
    if (!isSendKey(event, { enterSends: true })) return;
    event.preventDefault();
    send();
  };
  return (
    <div className="gc-composer">
      {draft.failure === undefined ? null : <Problem onRetry={send}>That wasn't sent. {draft.failure}</Problem>}
      <div className="gc-box">
        {open ? (
          <ul id={list} role="listbox" aria-label="People in this chat" className="gc-offers">
            {offers.map((one, i) => (
              // The box keeps the focus, so a press must not take it.
              <li key={one.id} id={`${list}-${i}`} role="option" aria-selected={i === active} onMouseDown={(event) => event.preventDefault()} onClick={() => take(one.name)}>
                {"color" in one ? <Face who={one} small /> : <span className="gc-face" data-small aria-hidden="true">@</span>}
                {one.name}
              </li>
            ))}
          </ul>
        ) : null}
        <textarea
          ref={box}
          rows={1}
          role="combobox"
          aria-label={placeholder}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? list : undefined}
          aria-activedescendant={open ? `${list}-${active}` : undefined}
          placeholder={placeholder}
          value={draft.text}
          onChange={(event) => {
            draft.setText(event.target.value);
            look();
          }}
          onSelect={look}
          onBlur={() => setWord(undefined)}
          onKeyDown={onKeyDown}
        />
        <div className="gc-send">
          {long > 0 ? <span className="gc-long">{long.toLocaleString("en-US")} characters too many</span> : null}
          {children}
          <Button look="primary" disabled={disabled || !draft.canSend || draft.sending || long > 0} onClick={send}>
            {sendWord}
          </Button>
        </div>
      </div>
    </div>
  );
}
const DRAFTS = "group-chat";
