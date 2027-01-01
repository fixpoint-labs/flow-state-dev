/** What was checked, what was read, and what never is. */
import type { Held } from "./api";
import { narrowedWords, NOT_COVERED, perCheck } from "./report";
import { areaName, leftOut } from "./rules";
import { count, readersOf } from "./words";
import { useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";

export function Coverage({ held }: { held: Held }) {
  const { project, register } = held;
  const read = project.files - project.changedCount - project.unreadCount;
  const { review } = register;
  const left = leftOut(project.areas, register.areas);
  return (
    <div className="sr-coverage">
      <section className="sr-part">
        <h3>Checks</h3>
        <table>
          <thead>
            <tr>
              <th scope="col">Check</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {perCheck(register, held.standing, read).map(({ check, open, words }) => (
              <tr key={check.id}>
                <th scope="row">{check.name}</th>
                <td data-open={open > 0 || undefined}>{words}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="sr-quiet">Nothing found doesn’t mean nothing is there.</p>
      </section>
      <section className="sr-part">
        <h3>Files</h3>
        <p>
          {read.toLocaleString("en-US")} of {count(project.files, "source file")} read as they are now
          {review === null ? "" : `, last by ${readersOf(review)}`}. {project.tests > 0 ? `${count(project.tests, "test file")} left out.` : ""}
          {review !== null && review.dropped > 0 ? ` ${count(review.dropped, "claim")} in the last review quoted code that isn’t in the file, and ${review.dropped === 1 ? "was" : "were"} thrown away.` : ""}
          {review !== null && review.full > 0 ? ` The list holds 150 findings and is full, so ${count(review.full, "finding")} had no room. Their files stay unread.` : ""}
          {project.more ? " This project has more files than Security Review lists, so some are missing here." : ""}
        </p>
        {project.narrowed > 0 ? <p>{narrowedWords(project.narrowed)}</p> : null}
        <Files title="Areas you left out" paths={left.map((one) => `${areaName(one.path)}: ${count(one.files, "file")}`)} all={left.length} />
        <Files title="Changed since they were read" paths={project.changed} all={project.changedCount} />
        <Files title="Not read yet" paths={project.unread} all={project.unreadCount} />
        <Files title="The model didn’t answer for these" paths={review?.failed.map((one) => one.path) ?? []} all={review?.failed.length ?? 0} />
        <Files title="Folders left out, because a tool makes them" paths={project.folders} all={project.folders.length} />
        <Files title="Can’t be read" paths={project.skipped.map((one) => `${one.path}: ${one.why}`)} all={project.skipped.length} />
      </section>
      <section className="sr-part">
        <h3>Never covered</h3>
        <ul>
          {NOT_COVERED.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </section>
      {held.sample || held.running ? null : (
        <section className="sr-part">
          <h3>Start over</h3>
          <StartOver held={held} />
        </section>
      )}
    </div>
  );
}
function StartOver({ held }: { held: Held }) {
  const [sure, setSure] = useState(false);
  if (!sure)
    return (
      <span>
        <Button onClick={() => setSure(true)}>Delete all findings</Button>
      </span>
    );
  return (
    <span className="sr-sure">
      This deletes the findings, their history and the list of reviews. It can’t be undone.
      <Button autoFocus onClick={() => setSure(false)}>
        Keep them
      </Button>
      <Button look="danger" onClick={() => void held.edit({ do: "clear" })}>
        Delete {count(held.register.findings.length, "finding")}
      </Button>
    </span>
  );
}

function Files({ title, paths, all }: { title: string; paths: readonly string[]; all: number }) {
  if (all === 0) return null;
  return (
    <details className="sr-files" open={all <= 8}>
      <summary>
        {title} <span>{all.toLocaleString("en-US")}</span>
      </summary>
      <ul>
        {paths.map((path) => (
          <li key={path}>{path}</li>
        ))}
        {all > paths.length ? <li>and {(all - paths.length).toLocaleString("en-US")} more</li> : null}
      </ul>
    </details>
  );
}
