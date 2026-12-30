/** Every questionnaire, and what changed in the library after one was sent. */
import { Button, Welcome } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { useAct } from "./api";
import type { Home, Line, Moved } from "./shapes";
import { dayText, plural, useDoing } from "./bits";
import type { Go } from "./places";
import { joined } from "./table";

export function Forms({ home, refresh, go, first }: { home: Home; refresh: () => void; go: Go; first: boolean }) {
  const act = useAct();
  const { doing, run, said } = useDoing();
  if (first)
    return (
      <>
        {said}
        <Welcome
          icon={<PluginIcon size={64} />}
          title="Answer a questionnaire from what you already approved"
          actions={
            <>
              <Button look="primary" onClick={() => go({ at: "load", into: "form" })}>
                Load a questionnaire
              </Button>
              <Button look="quiet" disabled={doing !== undefined} onClick={() => void run("sample", async () => (await act("loadSample"), refresh()))}>
                Show me a sample
              </Button>
            </>
          }
        >
          For security reviews, tenders and grant forms. Questions you’ve approved an answer to before fill themselves. The rest are drafted from your documents, for you to approve.
        </Welcome>
      </>
    );
  const open = home.questionnaires.filter((one) => one.sentAt === null);
  const sent = home.questionnaires.filter((one) => one.sentAt !== null);
  return (
    <>
      <div className="qn-head qn-head-end">
        <h2 className="wsp-hidden">Questionnaires</h2>
        <Button look="primary" onClick={() => go({ at: "load", into: "form" })}>
          Load a questionnaire
        </Button>
      </div>
      {said}
      {home.moved.length === 0 ? null : (
        <section className="qn-card" aria-labelledby="qn-moved">
          <h3 id="qn-moved">
            <span className="qn-need">{home.moved.length}</span> Changed after you sent {home.moved.length === 1 ? "it" : "them"}
          </h3>
          <ul className="qn-plain">
            {home.moved.map((one) => (
              <MovedLine key={`${one.questionnaire} ${one.item}`} one={one} busy={doing !== undefined} onDone={() => void run("dealt", async () => (await act("dealtWith", { questionnaire: one.questionnaire, item: one.item, version: one.version }), refresh()))} go={go} />
            ))}
          </ul>
        </section>
      )}
      {home.questionnaires.length === 0 ? <p className="qn-quiet">Nothing loaded yet. Your library already has {plural(home.library.answers.length, "answer")} to fill the first one from.</p> : null}
      {open.length === 0 ? null : <Table title="Open" lines={open} go={go} today={home.today} />}
      {sent.length === 0 ? null : <Table title="Sent" lines={sent} go={go} today={home.today} />}
    </>
  );
}

function MovedLine({ one, busy, onDone, go }: { one: Moved; busy: boolean; onDone: () => void; go: Go }) {
  return (
    <li className="qn-moved">
      <div>
        <button type="button" className="qn-link" onClick={() => go({ at: "form", id: one.questionnaire, item: one.item })}>
          {one.customer === "" ? one.name : `${one.customer}, ${one.name}`}
        </button>
        <p>{one.question}</p>
      </div>
      <dl className="qn-was">
        <dt>Sent</dt>
        <dd>{joined(one.was)}</dd>
        <dt>Now</dt>
        <dd>{one.now === null ? "Removed from the library" : joined(one.now)}</dd>
      </dl>
      <Button disabled={busy} onClick={onDone}>
        Dealt with
      </Button>
    </li>
  );
}

function Table({ title, lines, go, today }: { title: string; lines: readonly Line[]; go: Go; today: string }) {
  return (
    <section aria-label={title}>
      <h3 className="qn-label">{title}</h3>
      <ul className="qn-plain qn-rows">
        {lines.map((one) => (
          <li key={one.id}>
            <button type="button" className="qn-form-line" onClick={() => go({ at: "form", id: one.id })}>
              <span className="qn-form-name">
                <strong>{one.name}</strong>
                <span>{one.customer}</span>
              </span>
              <span className="qn-form-when" data-late={one.sentAt === null && one.due !== null && one.due < today ? "" : undefined}>
                {one.sentAt !== null ? `Sent ${dayText(one.sentAt)}` : one.due === null ? "" : `${one.due < today ? "Was due" : "Due"} ${dayText(one.due)}`}
              </span>
              <span className="qn-form-count">
                {one.sentAt === null ? <Bar ready={one.ready} total={one.total} /> : null}
                <span>{one.running ? "Looking for answers" : one.sentAt !== null ? plural(one.total, "question") : `${one.ready} of ${one.total} approved`}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
/** How much is approved. The words beside it say the same. */
export const Bar = ({ ready, total }: { ready: number; total: number }) => (
  <span aria-hidden="true" className="qn-bar">
    <i style={{ width: `${total === 0 ? 0 : (100 * ready) / total}%` }} />
  </span>
);
