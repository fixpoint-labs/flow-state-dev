/** Budget Keeper's screen, the same on its page and in its sheet: what the team costs, and comparisons. A labelled sample while nobody has worked yet. */
import { useState } from "react";
import { type Books, type Trying, useBooks, useKept, useSampleBooks } from "./api";
import { Blind } from "./blind";
import { Overview } from "./overview";
import type { Links } from "./shared/page";
import { Button, Loading, Problem, Welcome } from "./shared/parts";
import "./budget-keeper.css";

/** What is open over the costs: a comparison by its id, a teammate to start one for, or nothing. */
type Opened = { readonly item?: string; readonly onOpen: (item?: string) => void };

export function BudgetKeeper({ openTask, ...opened }: Pick<Links, "openTask"> & Opened) {
  const { books, failed, refresh } = useBooks();
  const [hidden, setHidden] = useKept("budget-keeper.sample", "shown");
  const [peek, setPeek] = useState(false);
  const fresh = books !== undefined && books.usage.month.length === 0 && books.usage.week.length === 0;
  const sample = peek || (fresh && hidden === "shown");
  return (
    <div className="bk-root">
      {failed === undefined ? null : <Problem onRetry={refresh}>{books === undefined ? "The numbers didn't load." : "This may be out of date. Teammates isn't answering."}</Problem>}
      {books === undefined ? (
        failed === undefined ? (
          <Loading label="Loading what your team costs" />
        ) : null
      ) : sample ? (
        <Sample onHide={() => (peek ? setPeek(false) : setHidden("hidden"))} back={peek} {...opened} />
      ) : fresh ? (
        <Welcome title="See what each teammate costs" actions={<Button onClick={() => setPeek(true)}>Show me a sample</Button>}>
          Nobody has worked in the last days. Give a teammate something to do, and its cost shows up here by itself.
        </Welcome>
      ) : (
        <Screens books={books} openTask={openTask} onSample={() => setPeek(true)} {...opened} />
      )}
    </div>
  );
}

function Sample({ onHide, back, ...opened }: { onHide: () => void; back: boolean } & Opened) {
  const books = useSampleBooks();
  return (
    <>
      <p className="bk-sample">
        <span>
          <strong>Sample.</strong> A made-up team<span className="bk-wide">, real prices</span>.
        </span>
        <Button look="quiet" onClick={onHide}>
          {back ? "Back to your team" : "Hide sample"}
        </Button>
      </p>
      <Screens books={books} {...opened} />
    </>
  );
}

/** The overview, or a comparison over it. An `item` that isn't known here, such as an old link's, shows the overview. */
function Screens({ books, openTask, onSample, item, onOpen }: { books: Books; openTask?: Links["openTask"]; onSample?: () => void } & Opened) {
  // What was pressed to open `item`: more than the item says, and known before the record has it.
  const [pressed, setPressed] = useState<Trying>();
  // Coming back puts the keyboard on the total, not at the top of the page.
  const [back, setBack] = useState(false);
  const onTry = (next: Trying) => {
    setBack(true);
    setPressed(next);
    onOpen(next.id ?? next.worker);
  };
  const trying = ((): Trying | undefined => {
    if (item === undefined) return undefined;
    if (pressed !== undefined && item === (pressed.id ?? pressed.worker)) return pressed;
    const period = pressed?.period ?? (books.usage.month.length === 0 ? "week" : "month");
    const one = books.shown.tries.find((each) => each.id === item);
    return one !== undefined ? { worker: one.worker, id: one.id, period } : books.here(item) ? { worker: item, period } : undefined;
  })();
  if (trying === undefined) return <Overview books={books} openTask={openTask} onTry={onTry} onSample={onSample} back={back} />;
  return <Blind key={trying.worker} books={books} trying={trying} onTry={onTry} onClose={() => onOpen(undefined)} />;
}
