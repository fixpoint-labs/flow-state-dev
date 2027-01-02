/** Budget Keeper's screen: what the team costs, its models, and comparisons. A labelled sample while nobody has worked yet. */
import { useState } from "react";
import { Button, Loading, Problem, Screen, Welcome, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { type Books, type Trying, useBooks, useKept, useSampleBooks } from "./api";
import { Blind } from "./blind";
import { Models } from "./models";
import { Overview } from "./overview";
import "./budget-keeper.css";

/** What is open: `MODELS`, a comparison by its id, a teammate to start one for, or nothing for the costs. */
const MODELS = "models";
type Opened = { readonly item?: string; readonly onOpen: (item?: string) => void };

export function BudgetKeeper({ openTask, ...opened }: Pick<WorkstationLinks, "openTask"> & Opened) {
  const { books, answered, failed, refresh } = useBooks();
  const [hidden, setHidden] = useKept("budget-keeper.sample", "shown");
  const [peek, setPeek] = useState(false);
  const fresh = books !== undefined && books.usage.month.length === 0 && books.usage.week.length === 0;
  // The models are worth reading before anybody has worked, so there the sample waits to be asked for.
  // Neither does a comparison opened from them, which the record may not have yet.
  const { item } = opened;
  const [begun, setBegun] = useState<string>();
  const early = fresh && !peek && item !== undefined && (item === MODELS || item === begun || books.here(item) || books.shown.tries.some((one) => one.id === item));
  const onOpen = (next?: string) => {
    if (early) setBegun(next);
    opened.onOpen(next);
  };
  const sample = !early && (peek || (fresh && hidden === "shown"));
  // That nobody has worked is only said once it was read anew: an old answer could take a press meant for the real page.
  const waiting = fresh && !early && !peek && !answered;
  return (
    <Screen accent="mint" className="bk-root">
      {failed === undefined ? null : <Problem onRetry={refresh}>{books === undefined ? "The numbers didn't load." : "This may be out of date. Workstation isn't answering."}</Problem>}
      {books === undefined ? (
        failed === undefined ? (
          <Loading label="Loading what your team costs" />
        ) : null
      ) : waiting ? (
        <Loading label="Loading what your team costs" />
      ) : sample ? (
        <Sample onHide={() => (peek ? setPeek(false) : setHidden("hidden"))} back={peek} {...opened} />
      ) : fresh && !early ? (
        <>
          <Views item={opened.item} onOpen={opened.onOpen} />
          <Welcome icon={<PluginIcon size={64} />} title="See what each teammate costs" actions={<Button onClick={() => setPeek(true)}>Show me a sample</Button>}>
            Nobody has worked in the last days. Give a teammate something to do, and its cost shows up here by itself.
          </Welcome>
        </>
      ) : (
        <Screens books={books} openTask={openTask} onSample={() => setPeek(true)} item={item} onOpen={onOpen} />
      )}
    </Screen>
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

/** The two sides of the page. */
function Views({ item, onOpen }: Opened) {
  return (
    <nav className="bk-views" aria-label="Budget Keeper">
      <button type="button" aria-current={item === MODELS ? undefined : "page"} onClick={() => onOpen(undefined)}>
        Costs
      </button>
      <button type="button" aria-current={item === MODELS ? "page" : undefined} onClick={() => onOpen(MODELS)}>
        Models
      </button>
    </nav>
  );
}

/** The costs or the models, or a comparison over them. An `item` that isn't known here, such as an old link's, shows the costs. */
function Screens({ books, openTask, onSample, item, onOpen }: { books: Books; openTask?: WorkstationLinks["openTask"]; onSample?: () => void } & Opened) {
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
  if (trying === undefined) {
    return (
      <>
        <Views item={item} onOpen={onOpen} />
        {item === MODELS ? <Models books={books} onTry={onTry} /> : <Overview books={books} openTask={openTask} onTry={onTry} onSample={onSample} back={back} />}
      </>
    );
  }
  return <Blind key={trying.worker} books={books} trying={trying} onTry={onTry} onClose={() => onOpen(trying.back)} />;
}
