/** Check any text against the rules: each passage that breaks one, with what to put there, to take or leave. */
import { type FormEvent, useEffect, useRef } from "react";
import { Button, Problem, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { Copy, lostFocus } from "./buttons";
import { keep } from "./kept";
import { Change } from "./marked";
import { applied, beside, LONGEST, MOST, type Suggestion, tooLong } from "./rules";

/** The text under check. */
interface Checking {
  readonly text: string;
  readonly found?: { readonly suggestions: readonly Suggestion[]; readonly rules: number; readonly more?: boolean; readonly left?: number };
  readonly busy?: boolean;
  readonly problem?: string;
  /** What was decided on each suggestion. */
  readonly taken: Readonly<Record<number, boolean>>;
  /** The check left for another, until the next one. */
  readonly last?: Checking;
}
const NOTHING: Checking = { text: "", taken: {} };
const held = keep<Checking>("check", NOTHING, ({ text, found, taken, last }) => ({ text, taken, ...(found === undefined ? {} : { found }), ...(last === undefined ? {} : { last }) }));
const { set } = held;
type Run = (text: string) => Promise<NonNullable<Checking["found"]>>;
const rulesOf = (count: number) => (count === 1 ? "your rule" : `your ${count} rules`);

export function Check({ rules, run }: { rules: number; run: Run }) {
  const now = held.use();
  if (rules === 0 && now.found === undefined) return <p className="vp-hint">There are no rules in use yet. Add some, or say yes to learned ones, under Rules.</p>;
  return now.found === undefined ? <Paste rules={rules} now={now} run={run} /> : <Found now={now} found={now.found} />;
}

function Paste({ rules, now, run }: { rules: number; now: Checking; run: Run }) {
  const { text, busy = false } = now;
  const problem = tooLong(text, LONGEST.check) ?? now.problem;
  const check = async (event: FormEvent) => {
    event.preventDefault();
    const last = now.last === undefined ? {} : { last: now.last };
    set({ text, busy: true, taken: {}, ...last });
    try {
      set({ text, found: await run(text), taken: {} });
    } catch (error) {
      set({ text, problem: errorText(error), taken: {}, ...last });
    }
  };
  return (
    <form className="vp-ask" onSubmit={(event) => void check(event)}>
      <label htmlFor="vp-check">Paste a text to check</label>
      <textarea id="vp-check" className="wsp-field vp-paste" rows={10} disabled={busy} placeholder="Anything about to go out: yours, a colleague’s or a teammate’s." value={text} onChange={(event) => set({ text: event.target.value, taken: {}, ...(now.last === undefined ? {} : { last: now.last }) })} />
      <div className="vp-acts">
        <Button type="submit" look="primary" disabled={busy || text.trim() === "" || text.length > LONGEST.check}>
          {busy ? "Checking" : `Check against ${rulesOf(rules)}`}
        </Button>
        {now.last === undefined || text !== "" ? null : (
          <Button look="quiet" onClick={() => set(now.last!)}>
            Back to the last check
          </Button>
        )}
        <span className="vp-hint" role="status">
          {busy ? "This can take up to half a minute." : "Nothing changes until you accept it."}
        </span>
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </form>
  );
}

/** A suggestion with the words around it. */
function InPlace({ text, one }: { text: string; one: Suggestion }) {
  const [left, right] = beside(text, one);
  return (
    <>
      {left}
      <Change edit={{ ...one, gap: "" }} />
      {right}
    </>
  );
}

function Found({ now, found }: { now: Checking; found: NonNullable<Checking["found"]> }) {
  const { suggestions } = found;
  const { text, taken } = now;
  const open = suggestions.filter((_, at) => taken[at] === undefined).length;
  const result = applied(text, suggestions, (at) => taken[at] === true);
  const decide = (at: number, yes: boolean | undefined) => {
    const { [at]: _was, ...rest } = taken;
    set({ ...now, taken: yes === undefined ? rest : { ...rest, [at]: yes } });
  };
  const heading = useRef<HTMLHeadingElement>(null);
  const over = open === 0;
  useEffect(() => {
    // The button that brought this took the keyboard with it.
    if (!lostFocus()) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "nearest" });
  }, [over]);
  const all = () => set({ ...now, taken: Object.fromEntries(suggestions.map((_, at) => [at, taken[at] ?? true])) });
  return (
    <section className="vp-found" aria-label="What the check found">
      <h3 ref={heading} tabIndex={-1} role="status">
        {suggestions.length === 0 ? found.left !== undefined ? "Nothing it could place for certain." : `Nothing found against ${rulesOf(found.rules)}.` : open === 0 ? "All decided." : `${open === 1 ? "1 place" : `${open} places`} to look at`}
      </h3>
      {found.left === undefined ? null : <p className="vp-hint">{found.left === 1 ? "1 suggestion was left out: it wasn’t clear which words it meant." : `${found.left} suggestions were left out: it wasn’t clear which words they meant.`} Read the text once more yourself, or check it again.</p>}
      {found.more === true ? <p className="vp-hint">It points at {MOST.suggestions} places at most. There may be more: decide on these, then press “Edit and check again”.</p> : null}
      <div className="vp-acts">
        {open === 0 ? null : (
          <Button look="primary" onClick={all}>
            {open === 1 ? "Accept it" : `Accept all ${open}`}
          </Button>
        )}
        <Copy text={result} look={open === 0 ? "primary" : undefined}>
          Copy the text
        </Copy>
        <Button look="quiet" onClick={() => set({ text: result, taken: {} })}>
          Edit and check again
        </Button>
        <Button look="quiet" onClick={() => set({ ...NOTHING, last: now })}>
          Check another
        </Button>
      </div>
      <p className="vp-marked">
        {open === 0 ? (
          result
        ) : (
          <>
            {suggestions.map((one, at) => {
              const before = text.slice(at === 0 ? 0 : suggestions[at - 1]!.at + suggestions[at - 1]!.before.length, one.at);
              return (
                <span key={one.at}>
                  {before}
                  {taken[at] === undefined ? <Change edit={{ ...one, gap: "" }} /> : taken[at] ? one.after : one.before}
                </span>
              );
            })}
            {text.slice(suggestions.length === 0 ? 0 : suggestions.at(-1)!.at + suggestions.at(-1)!.before.length)}
          </>
        )}
      </p>
      {suggestions.length === 0 ? null : (
        <ul className="vp-suggestions">
          {suggestions.map((one, at) => (
            <li key={one.at} data-decided={taken[at] !== undefined || undefined}>
              <div>
                <p className="vp-suggestion">
                  <InPlace text={text} one={one} />
                </p>
                <p className="vp-from">{one.rule}</p>
              </div>
              <span className="vp-acts">
                {taken[at] === undefined ? (
                  <>
                    <Button aria-label={`Accept “${one.after === "" ? `cut ${one.before}` : one.after}”`} onClick={() => decide(at, true)}>
                      Accept
                    </Button>
                    <Button look="quiet" aria-label={`Skip “${one.before}”`} onClick={() => decide(at, false)}>
                      Skip
                    </Button>
                  </>
                ) : (
                  <Button look="quiet" aria-label={`${taken[at] ? "Accepted" : "Skipped"} “${one.before}”. Undo`} onClick={() => decide(at, undefined)}>
                    {taken[at] ? "Accepted" : "Skipped"} · Undo
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
