/** The approved answers: find one, fix one, renew one. */
import { useMemo, useState } from "react";
import { TurnedDown, useAct } from "./api";
import type { Home } from "./shapes";
import { Asked, Chips, Choices, dayText, download, Field, plural, Twice, useDoing, Words } from "./bits";
import type { Go } from "./places";
import { type Choice, isBlank, isDay, type Known, later, LONGEST, needsReview, plain } from "./rules";
import { Button } from "./shared/parts";
import { errorText, newId } from "./shared/page";
import { joined, toCsv } from "./table";

export function LibraryPlace({ home, refresh, go, start }: { home: Home; refresh: () => void; go: Go; start?: string }) {
  const act = useAct();
  const { doing, run, said } = useDoing();
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState<"all" | "review">("all");
  const [open, setOpen] = useState<string | undefined>(start);
  const { library, today } = home;
  const review = library.answers.filter((one) => needsReview(one, today) !== null);
  const found = useMemo(() => {
    const wanted = plain(search).split(" ").filter(Boolean);
    return library.answers.filter((one) => {
      const words = plain([...one.wordings.map((wording) => wording.says), one.answer, one.owner, one.source?.name ?? ""].join(" "));
      return one.id === open || (wanted.every((word) => words.includes(word)) && (shown === "all" || needsReview(one, today) !== null));
    });
  }, [library.answers, search, shown, open, today]);

  const save = () =>
    download(
      "Answer library",
      toCsv([["Question", "Other wordings", "Yes/No", "Answer", "Owner", "Source", "Source words", "Review by", "Approved"], ...library.answers.map((one) => [one.wordings[0]!.says, one.wordings.slice(1).map((wording) => wording.says).join("\n"), one.choice ?? "", one.answer, one.owner, one.source?.name ?? "", one.source?.words ?? "", one.reviewBy, new Date(one.at).toISOString().slice(0, 10)])]),
    );
  return (
    <>
      <div className="qn-head">
        <h2 className="qn-quiet">{plural(library.answers.length, "approved answer")}</h2>
        <div className="qn-actions">
          <Button onClick={() => go({ at: "load", into: "library" })}>Load finished answers</Button>
          <Button look="primary" onClick={() => setOpen("new")}>
            Add an answer
          </Button>
        </div>
      </div>
      {said}
      {open === "new" ? <Entry home={home} refresh={refresh} go={go} onClose={() => setOpen(undefined)} /> : null}
      {library.answers.length === 0 ? (
        <p className="qn-empty">Nothing approved yet. The quickest start is a questionnaire you already answered: load it, and its answers fill the next one.</p>
      ) : (
        <>
          <div className="qn-find">
            <input type="search" aria-label="Search the library" placeholder="Search" className="qn-field" value={search} onChange={(event) => setSearch(event.target.value)} />
            <Chips
              label="Show"
              value={shown}
              onChange={(value) => setShown(value)}
              options={[
                { value: "all", label: "All", count: library.answers.length },
                { value: "review", label: "Due for review", count: review.length },
              ]}
            />
            <Button look="quiet" onClick={save}>
              Download CSV
            </Button>
          </div>
          {found.length === 0 ? <p className="qn-empty">{shown === "review" && search === "" ? "Nothing is due for review." : "No answer matches."}</p> : null}
          <ul className="qn-plain qn-items">
            {found.map((one) => {
              const why = needsReview(one, today);
              return (
                <li key={one.id}>
                  <button type="button" className="qn-item" aria-expanded={open === one.id} onClick={() => setOpen(open === one.id ? undefined : one.id)}>
                    <span className="qn-question"><Asked one={one.wordings[0]!} /></span>
                    <span className="qn-preview">{joined(one)}</span>
                    <span className="qn-mark" data-standing={why === null ? "none" : "match"}>
                      {why === "source" ? "Source gone" : why === "date" ? "Review due" : one.owner}
                    </span>
                  </button>
                  {why !== null && open !== one.id ? (
                    <div className="qn-actions qn-renew">
                      <Button disabled={doing !== undefined} onClick={() => void run("renew", async () => (await act("renew", { ids: [one.id] }), refresh()))}>
                        Still right
                      </Button>
                      <small>{why === "source" ? `Its words are no longer in ${one.source?.name ?? "the document"}.` : `Was due by ${dayText(one.reviewBy)}. It isn’t used until you say so.`}</small>
                    </div>
                  ) : null}
                  {open === one.id ? <Entry key={one.id} known={one} home={home} refresh={refresh} go={go} onClose={() => setOpen(undefined)} /> : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}

function Entry({ known, home, refresh, go, onClose }: { known?: Known; home: Home; refresh: () => void; go: Go; onClose: () => void }) {
  const act = useAct();
  const { doing, run, setProblem, said } = useDoing();
  const { library, today } = home;
  // As it was when it was opened: a change made elsewhere is refused by the server, not silently written over.
  const [from] = useState(known);
  const [question, setQuestion] = useState(from?.wordings[0]!.says ?? "");
  const [others, setOthers] = useState(from?.wordings.slice(1) ?? []);
  const [choice, setChoice] = useState<Choice>(from?.choice ?? null);
  const [answer, setAnswer] = useState(from?.answer ?? "");
  const [owner, setOwner] = useState(from?.owner ?? library.owner);
  const [source, setSource] = useState(from?.source?.name ?? "");
  const [reviewBy, setReviewBy] = useState(from !== undefined && needsReview(from, today) === null ? from.reviewBy : later(today, library.months));
  const uses = from === undefined ? [] : (home.uses[from.id] ?? []);
  const sentIn = uses.filter((one) => one.sent).length;
  const changed = from !== undefined && (from.answer.trim() !== answer.trim() || from.choice !== choice);
  const save = () =>
    void run("save", async () => {
      try {
        await act("saveAnswer", {
          id: from?.id ?? newId("a"),
          wordings: [{ says: question.trim(), after: from?.wordings[0]!.after ?? null, under: from?.wordings[0]!.under ?? "" }, ...others],
          choice,
          answer,
          owner,
          source: source.trim() === "" ? null : source === from?.source?.name ? (from.lost ? { doc: null, name: source, words: null } : from.source) : { doc: null, name: source.trim(), words: null },
          reviewBy,
          version: from?.version ?? null,
        });
        refresh();
        onClose();
      } catch (error) {
        if (!(error instanceof TurnedDown)) throw error;
        setProblem(errorText(error));
        refresh();
        throw error;
      }
    });
  return (
    <section className="qn-answer" aria-label={from === undefined ? "A new answer" : "This answer"}>
      <Field label="Question">{(id) => <Words id={id} rows={1} value={question} onChange={(value) => setQuestion(value.slice(0, LONGEST.question))} />}</Field>
      {others.length === 0 ? null : (
        <div className="qn-labelled">
          <span>Also asked as</span>
          <ul className="qn-plain">
            {others.map((one) => (
              <li key={`${one.says} ${one.after} ${one.under}`} className="qn-wording">
                <span>
                  <Asked one={one} />
                  {one.after ? <small> after “{one.after}”</small> : null}
                </span>
                <Button look="quiet" aria-label={`Remove the wording ${one.says}`} onClick={() => setOthers(others.filter((other) => other !== one))}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Choices value={choice} onChange={setChoice} />
      <Field label="Answer">{(id) => <Words id={id} value={answer} onChange={(value) => setAnswer(value.slice(0, LONGEST.answer))} />}</Field>
      {from?.source?.words ? (
        <figure className="qn-quote" data-lost={from.lost ? "" : undefined}>
          <blockquote>
            <mark>{from.source.words}</mark>
          </blockquote>
          <figcaption>{from.lost ? `No longer in ${from.source.name}` : from.source.name}</figcaption>
        </figure>
      ) : null}
      <div className="qn-grid">
        <Field label="Who owns it">{(id) => <input id={id} className="qn-field" maxLength={LONGEST.name} placeholder="Priya, Security" value={owner} onChange={(event) => setOwner(event.target.value)} />}</Field>
        <Field label="Where it comes from">{(id) => <input id={id} className="qn-field" maxLength={300} value={source} onChange={(event) => setSource(event.target.value)} />}</Field>
        <Field label="Review by">{(id) => <input id={id} type="date" className="qn-field" value={reviewBy} onChange={(event) => setReviewBy(event.target.value)} />}</Field>
      </div>
      {changed && sentIn > 0 ? <p className="qn-warn">{plural(sentIn, "sent questionnaire")} used this. {sentIn === 1 ? "It" : "They"} will be listed as changed since.</p> : null}
      {said}
      <div className="qn-actions">
        <Button look="primary" disabled={doing !== undefined || question.trim() === "" || isBlank({ choice, answer }) || !isDay(reviewBy)} onClick={save}>
          {from === undefined ? "Approve and add" : "Save"}
        </Button>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
        {from === undefined ? null : (
          <Twice disabled={doing !== undefined} sure="Remove it for good" onSure={() => void run("remove", async () => (await act("removeAnswer", { id: from.id }), refresh(), onClose()))}>
            Remove
          </Twice>
        )}
      </div>
      {uses.length === 0 ? null : (
        <div className="qn-labelled">
          <span>Used in</span>
          <ul className="qn-plain">
            {uses.map((one) => (
              <li key={one.id}>
                <button type="button" className="qn-link" onClick={() => go({ at: "form", id: one.id })}>
                  {one.customer === "" ? one.name : `${one.customer}, ${one.name}`}
                </button>
                {one.sent ? <small> sent</small> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {from === undefined || from.past.length === 0 ? null : (
        <details>
          <summary>{plural(from.past.length, "earlier answer")}</summary>
          <ul className="qn-plain qn-past">
            {from.past.map((one) => (
              <li key={one.version}>
                <small>{dayText(one.at)}</small>
                <p>{joined(one)}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
