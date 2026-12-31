/** The list beside the page (`workstation.sidebars`): all findings, then each review, the newest first. */
import { useMemo } from "react";
import { Loading, Problem, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { useShown } from "./api";
import { type Finding, foundIn, groupOf, type Past, reviewsOf, stand } from "./rules";
import { placeAt } from "./place";
import { count, readersOf, readWords, since } from "./words";
import "./security-review.css";

const PAGE = "security-review";

export default function MainList({ page, openPage }: { page?: { key: string; item?: string }; openPage: (key: string, item?: string) => void }) {
  // Workstation keeps this mounted while another list is shown, and a file that changed can wait a little.
  const { value, failed, refresh } = useShown(15_000);
  const rows = useMemo(() => {
    if (value === undefined) return undefined;
    const { register, seen, running } = value;
    const open = new Set(register.findings.filter((finding) => ["open", "again"].includes(groupOf(stand(finding, seen[finding.id])))).map((finding) => finding.id));
    const left = (findings: readonly Finding[]) => findings.filter((finding) => open.has(finding.id)).length;
    return {
      open: open.size,
      reviews: reviewsOf(register).map((review) => {
        const { fresh, back, known } = foundIn(register, review.run);
        return { review, line: lineOf(review, [fresh.length, back.length, known.length], left([...fresh, ...back, ...known]), running && review.run === register.review?.run) };
      }),
    };
  }, [value]);
  if (rows === undefined) return <Screen accent="teal" className="sr-root sr-side">{failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem>}</Screen>;
  const here = page?.key === PAGE ? placeAt(page.item) : undefined;
  const shown = rows.reviews.find(({ review }) => review.run === here?.review)?.review.run;
  const row = (item: string | undefined, name: string, ...lines: string[]) => (
    <button type="button" aria-current={here !== undefined && shown === item ? "page" : undefined} onClick={() => openPage(PAGE, item)}>
      <strong>{name}</strong>
      {lines.map((line) => (
        <small key={line}>{line}</small>
      ))}
    </button>
  );
  return (
    <Screen accent="teal" role="navigation" className="sr-root sr-side" aria-label="Security Review">
      {row(undefined, "All findings", rows.reviews.length === 0 ? "Nothing reviewed yet" : rows.open === 0 ? "Nothing open" : `${rows.open} open`)}
      <section>
        <h3>Reviews</h3>
        {rows.reviews.length === 0 ? (
          <p>Each review you run is listed here, with what it found.</p>
        ) : (
          <ul>
            {rows.reviews.map(({ review, line }) => (
              <li key={review.run}>{row(review.run, since(review.at, Date.now()), line, readersOf(review))}</li>
            ))}
          </ul>
        )}
      </section>
    </Screen>
  );
}

function lineOf(review: Past, [fresh, back, known]: readonly [number, number, number], open: number, running: boolean): string {
  if (running) return review.done < review.files ? `Reading, ${review.done} of ${count(review.files, "file")}` : "Checking what it found";
  const found = [fresh > 0 ? `${fresh} new` : "", back > 0 ? `${back} came back` : "", known > 0 ? `${known} known` : ""].filter(Boolean).join(", ");
  return `${readWords(review)}, ${found === "" ? "nothing new" : `${found}, ${open === 0 ? "none" : open} open`}`;
}
