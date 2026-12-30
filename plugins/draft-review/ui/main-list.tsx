/** The drafts, beside the page (`workstation.sidebars`): what waits for the user first, then what is under review, then what was approved. */
import { Button, Loading, Problem, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { NEW, useList } from "./api";
import { count } from "./out";
import { type Line, looksOf, wantsYou } from "./rules";
import "./draft-review.css";

/** Where a review stands, in a few words. */
function standing(line: Line): string {
  if (line.waiting) return `Writing version ${line.version + 1}`;
  if (line.approved === line.version) return `Version ${line.version} approved`;
  if (line.trouble) return "The last round failed";
  if (looksOf(line) > 0) return `${looksOf(line)} to look at`;
  if (line.drafts > 0) return `${count(line.drafts, "comment")} not sent`;
  return line.version === 1 ? "Not reviewed yet" : "All looked at";
}

export default function MainList({ page, openPage }: { page?: { key: string; item?: string }; openPage: (key: string, item?: string) => void }) {
  const { reviews, failed, refresh } = useList();
  const newest = [...(reviews ?? [])].sort((a, b) => b.at - a.at);
  const approved = (line: Line) => line.approved === line.version;
  const group = (name: string, lines: readonly Line[]) =>
    lines.length === 0 ? null : (
      <section aria-label={name}>
        <h3>{name}</h3>
        <ul>
          {lines.map((line) => (
            <li key={line.id}>
              <button type="button" title={line.title} aria-current={page?.key === "draft-review" && page.item === line.id ? "page" : undefined} onClick={() => openPage("draft-review", line.id)}>
                <strong>{line.title}</strong>
                <small data-look={line.trouble ? "problem" : undefined}>{[standing(line), line.by].filter((one) => one !== "").join(", ")}</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <Screen accent="iris" className="rv-side">
      <Button onClick={() => openPage("draft-review", NEW)}>New draft</Button>
      {failed === undefined ? null : <Problem onRetry={refresh}>{reviews === undefined ? "Your drafts didn't load." : "This may be out of date. Workstation isn't answering."}</Problem>}
      {reviews === undefined && failed === undefined ? <Loading /> : null}
      {reviews?.length === 0 ? <p className="rv-hint">No drafts yet.</p> : null}
      {group("Waiting for you", newest.filter(wantsYou))}
      {group("In review", newest.filter((line) => !wantsYou(line) && !approved(line)))}
      {group("Approved", newest.filter(approved))}
    </Screen>
  );
}
