/** One week's report: read it, follow a line to its pull requests, copy it. */
import { type ReactNode, useState } from "react";
import { Button } from "./shared/parts";
import { isPartWeek, linkTo, MOST, plainTitle, type Pull, type Report, SECTIONS, unsaid } from "./rules";
import { asHtml, asMarkdown, day, GROUPS, headline, HEADINGS, many, moment, openWords, restWords } from "./words";

interface DocumentProps {
  readonly report: Report;
  /** Absent for the sample, whose pull requests are nowhere. */
  readonly again?: { readonly busy: boolean; /** Absent for a week too long ago to be written again. */ readonly run: (() => void) | undefined };
}
export function Document({ report, again }: DocumentProps) {
  const titleOf = new Map(report.merged.map((pull) => [pull.n, pull.title]));
  /** Kept together, but free to wrap between two. */
  const link = (n: number, title = titleOf.get(n)) =>
    again === undefined ? (
      <span key={n} title={title}>
        #{n}
      </span>
    ) : (
      <a key={n} href={linkTo(report.repository, n)} target="_blank" rel="noreferrer" title={title} aria-label={`Pull request ${n}${title === undefined ? "" : `, ${title}`}`}>
        #{n}
      </a>
    );
  const list = (pulls: readonly Pull[]) => (
    <ul className="wk-titles">
      {pulls.map((pull) => (
        <li key={pull.n}>
          {plainTitle(pull.title)} <span className="wk-refs">{link(pull.n, pull.title)}</span>
        </li>
      ))}
    </ul>
  );
  const rest = unsaid(report);
  const count = rest.reduce((sum, group) => sum + group.pulls.length, 0);
  const groups = rest.map((group) => (
    <section key={group.kind}>
      <h4>
        {GROUPS[group.kind]} <small>{group.pulls.length}</small>
      </h4>
      {list(group.pulls)}
    </section>
  ));
  const more = report.total > report.merged.length ? <p className="wk-meta">These are the newest {report.merged.length}. There are {report.total.toLocaleString()} in all.</p> : null;
  return (
    <article className="wk-doc" aria-label="Report">
      <Bar report={report} again={again} />
      {report.partial ? <p className="wk-meta">GitHub said its answer may be incomplete, so a pull request could be missing here.</p> : null}
      {report.wording === "titles" ? <p className="wk-meta">No summary this time: the team’s model didn’t answer with lines that match the pull requests. These are their titles. {again?.run === undefined ? null : "Write it again to try once more."}</p> : null}
      {SECTIONS.map((section) => {
        const lines = report.lines.filter((line) => line.section === section);
        return lines.length === 0 ? null : (
          <Part key={section} title={HEADINGS[section]}>
            <ul>
              {lines.map((line) => (
                <li key={line.pulls.join()}>
                  {line.text} <span className="wk-refs">{line.pulls.flatMap((n) => [link(n), " "])}</span>
                </li>
              ))}
            </ul>
          </Part>
        );
      })}
      {count === 0 || report.lines.length > 0 ? null : (
        <div className="wk-rest">
          {groups}
          {more}
        </div>
      )}
      {report.open === null || report.open.total === 0 ? null : (
        <Part title={`Not moving${isPartWeek(report) ? "" : `, on ${day(report.at)}`}`}>
          <p>{openWords(report.open)}</p>
          {report.open.still.length === 0 ? null : (
            <ul>
              {report.open.still.map((pull) => (
                <li key={pull.n}>
                  {plainTitle(pull.title)} <span className="wk-refs">{link(pull.n, pull.title)}</span> <small>since {day(pull.since)}</small>
                </li>
              ))}
              {report.open.stillTotal > report.open.still.length ? <li className="wk-meta">These are the {MOST.still} that have been quiet the longest.</li> : null}
            </ul>
          )}
        </Part>
      )}
      {count === 0 || report.lines.length === 0 ? null : (
        <details className="wk-rest">
          <summary>
            {many(count, "more pull request")} <small>{restWords(report)}</small>
          </summary>
          {groups}
          {more}
        </details>
      )}
      {report.asideTotal === 0 ? null : (
        <details className="wk-rest">
          <summary>
            {report.asideTotal.toLocaleString()} merged into other branches <small>not in {report.branch} yet, so not counted above</small>
          </summary>
          {list(report.aside)}
          {report.asideTotal > report.aside.length ? <p className="wk-meta">These are {report.aside.length} of them.</p> : null}
        </details>
      )}
    </article>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** Stays in view: how much was merged, when it was read, and the ways to take it along. */
function Bar({ report, again }: DocumentProps) {
  const [said, setSaid] = useState("");
  const [byHand, setByHand] = useState<string>();
  const copy = async (markdown: boolean) => {
    const text = asMarkdown(report);
    try {
      if (markdown || typeof ClipboardItem === "undefined") await navigator.clipboard.writeText(text);
      else await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([asHtml(report)], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      setByHand(undefined);
      setSaid(markdown ? "Copied as Markdown." : "Copied.");
      setTimeout(() => setSaid(""), 2_500);
    } catch {
      setByHand(text);
    }
  };
  return (
    <>
      <header className="wk-bar">
        <p>
          <strong>{headline(report)}</strong>
          <small role="status">{said !== "" ? said : `Read ${moment(report.at)}`}</small>
        </p>
        <div className="wk-buttons">
          {again?.run === undefined ? null : (
            <Button look="quiet" disabled={again.busy} onClick={again.run}>
              {again.busy ? "Writing…" : isPartWeek(report) ? "Bring up to date" : "Write again"}
            </Button>
          )}
          <Button look="quiet" data-extra onClick={() => void copy(true)}>
            Copy Markdown
          </Button>
          <Button onClick={() => void copy(false)}>Copy</Button>
        </div>
      </header>
      {byHand === undefined ? null : (
        <label className="wk-byhand">
          The browser didn’t allow copying. Select the text and copy it yourself.
          <textarea readOnly rows={8} value={byHand} onFocus={(event) => event.target.select()} />
        </label>
      )}
    </>
  );
}
