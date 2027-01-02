/** The top of the page: one box to say what you want to hear, with the kind of music it should be as a chip in it. */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button, Problem, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { MOST } from "./rules";

interface Kind {
  readonly id: string;
  readonly title: string;
  /** What Producer is told of it, after the user's words. */
  readonly says: string;
  /** A small drawing of it, in the theme's colours. */
  readonly drawn: ReactNode;
}
export const KINDS: readonly Kind[] = [
  {
    id: "song",
    title: "Song",
    says: "Make it a full song, with a singer and lyrics.",
    drawn: (
      <>
        <rect x="14" y="12" width="20" height="32" rx="10" fill="var(--team-coral-tile)" />
        <path d="M8 34a16 16 0 0 0 32 0M24 50v10" stroke="var(--line3)" />
        <path d="M54 20h44M54 32h30M54 44h40M54 56h22M54 68h36" stroke="var(--line3)" />
      </>
    ),
  },
  {
    id: "instrumental",
    title: "Instrumental",
    says: "Make it an instrumental: nobody sings.",
    drawn: (
      <>
        {[12, 30, 48, 66, 84].map((x) => (
          <rect key={x} x={x} y="14" width="16" height="70" rx="3" fill={x === 48 ? "var(--team-iris-tile)" : "var(--wash2)"} stroke="var(--line3)" strokeWidth="1.5" />
        ))}
        {[24, 42, 78].map((x) => (
          <rect key={x} x={x} y="13" width="10" height="36" rx="2" fill="var(--ink2)" />
        ))}
      </>
    ),
  },
  {
    id: "jingle",
    title: "Jingle",
    says: "Make it a jingle: 15 to 30 seconds, with a hook that sticks.",
    drawn: (
      <>
        <path d="M44 58V20l34-7v38" stroke="var(--line3)" />
        <circle cx="35" cy="59" r="10" fill="var(--team-amber-tile)" />
        <circle cx="69" cy="52" r="10" fill="var(--team-mint-tile)" />
        <path d="M92 20l6-5M94 32h8M14 26l-4-4" stroke="var(--line3)" />
      </>
    ),
  },
  {
    id: "ambience",
    title: "Ambience",
    says: "Make it background music: calm and even, with nothing that asks for attention. Nobody sings.",
    drawn: (
      <>
        <circle cx="82" cy="28" r="13" fill="var(--team-orchid-tile)" />
        <path d="M8 48c12-9 24-9 36 0s24 9 36 0 18-8 24-6" stroke="var(--team-teal-tile)" />
        <path d="M8 62c12-9 24-9 36 0s24 9 36 0 18-8 24-6M8 76c12-9 24-9 36 0s24 9 36 0 18-8 24-6" stroke="var(--line3)" />
      </>
    ),
  },
];
/** What Producer gets: the user's words, and what the chosen kind adds to them. */
export const briefOf = (text: string, kind: string): string => [text.trim(), KINDS.find((one) => one.id === kind)?.says ?? ""].filter((one) => one !== "").join("\n\n");

export interface MakeProps {
  /** The kind chosen, or "". */
  readonly kind: string;
  readonly onKind: (kind: string) => void;
  /** The words so far, kept by whoever draws this, so they outlive it. */
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly onSend: () => Promise<void>;
  readonly autoFocus: boolean;
  /** Each new number puts the keyboard at the end of the words. */
  readonly start: number;
}
export function Make({ kind: chosen, onKind, text, onText, onSend, autoFocus, start }: MakeProps) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (start === 0) return;
    box.current!.focus();
    box.current!.setSelectionRange(box.current!.value.length, box.current!.value.length);
  }, [start]);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const kind = KINDS.find((one) => one.id === chosen);
  const over = briefOf(text, chosen).length - MOST.brief;
  const ready = text.trim() !== "" && over <= 0 && !sending;
  const send = async () => {
    if (!ready) return;
    setSending(true);
    setProblem(undefined);
    try {
      await onSend();
    } catch (error) {
      setProblem(errorText(error));
      setSending(false);
    }
  };
  return (
    <div className="ms-make">
      <form
        className="ms-ask"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label htmlFor={id}>What do you want to hear?</label>
        <div className="ms-box">
          {kind === undefined ? null : (
            <span className="ms-chip">
              <span>{kind.title}</span>
              <button type="button" aria-label={`Remove ${kind.title}`} onClick={() => onKind("")}>
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M3 3l6 6M9 3l-6 6" />
                </svg>
              </button>
            </span>
          )}
          <textarea
            ref={box}
            id={id}
            className="wsp-field"
            rows={1}
            value={text}
            placeholder="A mood, a style, what it is about, how long"
            autoFocus={autoFocus}
            onChange={(event) => onText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void send();
            }}
          />
          <Button type="submit" look="primary" disabled={!ready} aria-label="Plan it with Producer" title="Plan it with Producer">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 13V3.5M3.8 7.5L8 3.3l4.2 4.2" />
            </svg>
          </Button>
        </div>
        {over > 0 ? <Problem>{`That is ${over.toLocaleString()} characters too long. Producer takes up to ${MOST.brief.toLocaleString()}.`}</Problem> : null}
        {problem === undefined ? null : <Problem>{problem}</Problem>}
      </form>
      <div className="ms-kinds" role="group" aria-label="Kind of music">
        {KINDS.map((one) => (
          <button key={one.id} type="button" aria-pressed={one.id === chosen} onClick={() => onKind(one.id === chosen ? "" : one.id)}>
            <span>{one.title}</span>
            <svg viewBox="0 0 112 84" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {one.drawn}
            </svg>
          </button>
        ))}
      </div>
    </div>
  );
}
