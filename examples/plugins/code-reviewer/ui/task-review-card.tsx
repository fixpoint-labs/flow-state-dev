/**
 * Task Review dialog fill (`teammates.slots.taskReview` -> `code-reviewer/task-review`).
 *
 * Renders directly inside a coding task's Review dialog (and completed task
 * popup) whenever an automated Code Review exists for `taskId`. Surfaces live
 * review progress before the user merges, and lets the user send individual
 * findings (or the full packaged review) straight into the "Request changes"
 * compose box via `onDraft`.
 */
import "./code-reviewer.css";
import {
  formatReviewMarkdown,
  reviewerEngineLabel,
  reviewStateLabel,
  useCodeReviewsView,
  type ReviewFinding,
  type ReviewRecord,
} from "./api";

function pillTone(review: ReviewRecord): string {
  if (review.status === "pending" || review.status === "in_progress") return "active";
  if (review.status === "failed") return "failed";
  return review.verdict ?? "comment";
}

function formatFindingRequest(finding: ReviewFinding): string {
  const loc =
    finding.file !== null
      ? finding.line !== null
        ? ` (${finding.file}:${finding.line})`
        : ` (${finding.file})`
      : "";
  const suggestion = finding.suggestion ? ` Suggestion: ${finding.suggestion}` : "";
  return `[${finding.aspect} · ${finding.severity}] ${finding.title}${loc}: ${finding.detail}${suggestion}`;
}

export default function TaskReviewCard({
  taskId,
  onDraft,
}: {
  taskId: string;
  sessionId: string;
  onDraft?: (request: string) => void;
}) {
  const { value } = useCodeReviewsView();
  const matching = (value?.reviews ?? []).filter((review) => review.sourceTaskId === taskId);
  if (matching.length === 0) return null;

  // Reviews are sorted newest-first; the head is the latest round for this task.
  const review = matching[0]!;
  const tone = pillTone(review);
  const active = review.status === "pending" || review.status === "in_progress";
  const roundLabel = (review.sourceRound ?? 0) > 0 ? ` · Round ${(review.sourceRound ?? 0) + 1}` : "";

  return (
    <section
      aria-label="Automated Code Review"
      className="cr-card cr-task-review"
      data-code-review-id={review.id}
      data-review-status={review.status}
    >
      <div className="cr-card-top">
        <div className="cr-card-title-row">
          <div className="cr-card-heading">
            <span className="cr-pill" data-tone={tone}>
              {reviewStateLabel(review)}
            </span>
            <h3 className="cr-card-title">Automated Code Review</h3>
          </div>
          <div className="cr-card-meta">
            <span>
              Coded: <strong className="cr-mono">{review.codedHarness ?? "unknown"}</strong> → Reviewed:{" "}
              <strong className="cr-mono">{reviewerEngineLabel(review)}</strong>
            </span>
            <span>·</span>
            <span>
              {review.aspectReports.length} aspect{review.aspectReports.length === 1 ? "" : "s"}
              {roundLabel}
            </span>
          </div>
        </div>
        {onDraft !== undefined && !active && review.findings.length > 0 ? (
          <div className="cr-card-actions">
            <button
              type="button"
              className="cr-btn"
              onClick={() => onDraft(formatReviewMarkdown(review))}
            >
              Add review to changes
            </button>
          </div>
        ) : null}
      </div>

      {active ? (
        <p className="cr-summary">
          Code Reviewer is analyzing {review.changedFiles.length} changed code file
          {review.changedFiles.length === 1 ? "" : "s"} across independent review aspects…
        </p>
      ) : review.summary ? (
        <p className="cr-summary">{review.summary}</p>
      ) : null}

      {review.findings.length > 0 ? (
        <ul className="cr-findings" aria-label="Automated review findings">
          {review.findings.map((finding) => (
            <li key={finding.id} className="cr-finding">
              <div className="cr-finding-head">
                <span className="cr-sev" data-sev={finding.severity}>
                  {finding.severity}
                </span>
                <span className="cr-pill">{finding.aspect}</span>
                <strong>{finding.title}</strong>
                {finding.file !== null ? (
                  <span className="cr-mono">
                    {finding.file}
                    {finding.line !== null ? `:${finding.line}` : ""}
                  </span>
                ) : null}
                {onDraft !== undefined ? (
                  <button
                    type="button"
                    className="cr-btn cr-btn-inline"
                    onClick={() => onDraft(formatFindingRequest(finding))}
                  >
                    Add to changes
                  </button>
                ) : null}
              </div>
              <p className="cr-finding-detail">{finding.detail}</p>
              {finding.suggestion !== null ? (
                <p className="cr-finding-suggestion">Suggestion: {finding.suggestion}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
