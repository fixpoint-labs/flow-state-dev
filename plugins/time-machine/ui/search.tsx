/** What a search of the last 30 days found. */
import { Entry, Few, type Names } from "./list";
import { type Found, short } from "./rules";
import { capital, contextOf, fateOf, quoteOf } from "./words";

export function Results({ found, nameOf, onDay }: { found: readonly Found[]; nameOf: Names; onDay: (at: number) => void }) {
  if (found.length === 0) return <p className="tm-nothing">Nothing in the last 30 days has those words. Try fewer.</p>;
  return (
    <section className="tm-part" aria-label="Found">
      <p className="tm-quiet">{found.length === 1 ? "1 match" : `${found.length} matches`}, newest first. Press a date to see how things stood then.</p>
      <Few of={found} few={12}>
        {({ key, at, said, question, task }) => {
          if (said !== undefined) return <Entry key={key} at={at} onDay={onDay} main={quoteOf(said)} side={contextOf(said, nameOf)} />;
          if (question !== undefined) return <Entry key={key} at={at} onDay={onDay} main={short(question.prompt)} side={`${nameOf(question.who) ?? "A teammate"} asked, ${question.end === undefined ? "still open" : question.end.loose ? "closed since" : "closed without an answer"}`} />;
          return <Entry key={key} at={at} onDay={onDay} main={task!.title} side={["Task", nameOf(task!.who), fateOf(task!)].filter(Boolean).map((words) => capital(words!)).join(" · ")} />;
        }}
      </Few>
    </section>
  );
}
