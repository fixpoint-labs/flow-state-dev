/** Budget Keeper's screen (`teammates.sheets`): what the team costs, and the blind try. A labelled sample while nobody has worked yet. */
import { useState } from "react";
import { type Books, type Trying, useBooks, useKept, useSampleBooks } from "./api";
import { Blind } from "./blind";
import { Overview } from "./overview";
import { PluginIcon } from "./shared/icon";
import { type Links, useStartAtTop } from "./shared/page";
import { Button, Loading, Problem, Welcome } from "./shared/parts";
import "./budget-keeper.css";

export default function MainSheet({ openTask }: Links) {
  const { books, failed, refresh } = useBooks();
  const [hidden, setHidden] = useKept("budget-keeper.sample", "shown");
  const [peek, setPeek] = useState(false);
  const top = useStartAtTop();
  const fresh = books !== undefined && books.usage.month.length === 0 && books.usage.week.length === 0;
  const sample = peek || (fresh && hidden === "shown");
  return (
    <div className="bk-root" ref={top}>
      {failed === undefined ? null : <Problem onRetry={refresh}>{books === undefined ? "The numbers didn't load." : "This may be out of date. Teammates isn't answering."}</Problem>}
      {books === undefined ? (
        failed === undefined ? (
          <Loading label="Loading what your team costs" />
        ) : null
      ) : sample ? (
        <Sample onHide={() => (peek ? setPeek(false) : setHidden("hidden"))} back={peek} />
      ) : fresh ? (
        <Welcome title="See what each teammate costs" actions={<Button onClick={() => setPeek(true)}>Show me a sample</Button>}>
          Nobody has worked in the last days. Give a teammate something to do, and its cost shows up here by itself.
        </Welcome>
      ) : (
        <Screens books={books} openTask={openTask} onSample={() => setPeek(true)} />
      )}
    </div>
  );
}

function Sample({ onHide, back }: { onHide: () => void; back: boolean }) {
  const books = useSampleBooks();
  return (
    <>
      <p className="bk-sample">
        <PluginIcon size={28} />
        <span>
          <strong>Sample.</strong> A made-up team<span className="bk-wide">, real prices</span>.
        </span>
        <Button look="quiet" onClick={onHide}>
          {back ? "Back to your team" : "Hide sample"}
        </Button>
      </p>
      <Screens books={books} />
    </>
  );
}

/** The overview, or the blind try over it. */
function Screens({ books, openTask, onSample }: { books: Books; openTask?: Links["openTask"]; onSample?: () => void }) {
  const [trying, setTrying] = useState<Trying>();
  // Coming back puts the keyboard on the headline, not at the top of the page.
  const [back, setBack] = useState(false);
  const onTry = (next: Trying) => {
    setBack(true);
    setTrying(next);
  };
  return trying === undefined ? <Overview books={books} openTask={openTask} onTry={onTry} onSample={onSample} back={back} /> : <Blind key={trying.worker} books={books} trying={trying} onClose={() => setTrying(undefined)} />;
}
