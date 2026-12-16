/**
 * Worker right-hand panel tab (`teammates.slots.panelTabs` -> `code-reviewer/reviews`,
 * scoped to `worker: "review-manager"`).
 *
 * Renders inside Review Manager's `TeammatePanel` alongside Tasks / PRs / Routines
 * (never touching the left nav bar). Lists every per-review resource stored in
 * `codeReviews/*` over time, with stats, search, verdict/status filtering,
 * expandable changed files / aspect sub-tasks / findings, Copy MD, and Delete.
 */
import { useMemo, useState } from "react";
import "./code-reviewer.css";
import {
  errorMessage,
  formatReviewMarkdown,
  reviewerEngineLabel,
  reviewStateLabel,
  shortDate,
  useCodeReviewActions,
  useCodeReviewsView,
  type ReviewRecord,
} from "./api";

type FilterKind = "all" | "active" | "request_changes" | "comment" | "approve";

function pillTone(review: ReviewRecord): string {
  if (review.status === "pending" || review.status === "in_progress") return "active";
  if (review.status === "failed") return "failed";
  return review.verdict ?? "comment";
}

function matchesFilter(review: ReviewRecord, filter: FilterKind, query: string): boolean {
  if (filter === "active" && review.status !== "pending" && review.status !== "in_progress") return false;
  if (filter === "request_changes" && review.verdict !== "request_changes") return false;
  if (filter === "comment" && review.verdict !== "comment") return false;
  if (filter === "approve" && review.verdict !== "approve") return false;

  const q = query.trim().toLowerCase();
  if (q === "") return true;

  const haystack = [
    review.id,
    review.sourceTaskId,
    review.sourceTaskTitle,
    review.codedHarness ?? "",
    review.reviewerHarness ?? "",
    review.reviewerModel ?? "",
    review.summary,
    ...review.changedFiles,
    ...review.aspectReports.map((a) => `${a.aspect} ${a.summary}`),
    ...review.findings.map((f) => `${f.aspect} ${f.title} ${f.detail} ${f.file ?? ""}`),
  ]
    .join("\n")
    .toLowerCase();

  return haystack.includes(q);
}

export default function ReviewsPanel() {
  const { value, refresh } = useCodeReviewsView();
  const { remove, busy } = useCodeReviewActions(() => void refresh());
  const [filter, setFilter] = useState<FilterKind>("all");
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [alert, setAlert] = useState<string | null>(null);

  const reviews = value?.reviews ?? [];
  const counts = value?.counts ?? {
    total: 0,
    pending: 0,
    inProgress: 0,
    completed: 0,
    failed: 0,
    approve: 0,
    comment: 0,
    requestChanges: 0,
    delivered: 0,
    harnessReviews: 0,
    modelReviews: 0,
  };
  const active = counts.pending + counts.inProgress;

  const filtered = useMemo(
    () => reviews.filter((review) => matchesFilter(review, filter, query)),
    [reviews, filter, query],
  );

  const handleCopy = async (review: ReviewRecord) => {
    try {
      const md = formatReviewMarkdown(review);
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(md);
      }
      setCopiedId(review.id);
      setTimeout(() => setCopiedId((prev) => (prev === review.id ? null : prev)), 1_500);
    } catch (error) {
      setAlert(errorMessage(error));
    }
  };

  const handleRemove = async (reviewId: string) => {
    setAlert(null);
    try {
      await remove(reviewId);
      setExpandedId((prev) => (prev === reviewId ? null : prev));
    } catch (error) {
      setAlert(errorMessage(error));
    }
  };

  return (
    <div className="cr-panel">
      <div className="cr-stats">
        <div className="cr-stat" data-tone={counts.requestChanges > 0 ? "attention" : undefined}>
          <span className="cr-stat-value">{counts.requestChanges}</span>
          <span className="cr-stat-label">Changes</span>
        </div>
        <div className="cr-stat">
          <span className="cr-stat-value">{active}</span>
          <span className="cr-stat-label">Active</span>
        </div>
        <div className="cr-stat">
          <span className="cr-stat-value">{counts.total}</span>
          <span className="cr-stat-label">Total</span>
        </div>
      </div>

      <p className="cr-panel-subtitle">
        {counts.total} review{counts.total === 1 ? "" : "s"} · {counts.harnessReviews} cross-harness ·{" "}
        {counts.modelReviews} model fallback
      </p>

      <div className="cr-toolbar">
        <input
          type="search"
          className="cr-search"
          placeholder="Search reviews by task, file, harness, or finding…"
          aria-label="Search reviews"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="cr-filters" role="group" aria-label="Filter reviews">
          {(
            [
              ["all", `All (${counts.total})`],
              ["active", `Active (${active})`],
              ["request_changes", `Changes (${counts.requestChanges})`],
              ["comment", `Comments (${counts.comment})`],
              ["approve", `Approved (${counts.approve})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className="cr-filter"
              data-active={filter === key ? "true" : "false"}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {alert !== null ? (
        <div className="cr-alert" role="alert">
          {alert}
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <div className="cr-empty">
          {reviews.length === 0
            ? "No code reviews yet. Coding tasks with changed code files are automatically reviewed when they enter review."
            : "No reviews match your current search or filter."}
        </div>
      ) : (
        <ul className="cr-list" aria-label="Code reviews">
          {filtered.map((review) => {
            const expanded = expandedId === review.id;
            const tone = pillTone(review);
            const roundLabel = (review.sourceRound ?? 0) > 0 ? ` · Round ${(review.sourceRound ?? 0) + 1}` : "";
            return (
              <li key={review.id} className="cr-card" data-review-id={review.id}>
                <div className="cr-card-top">
                  <div className="cr-card-title-row">
                    <div className="cr-card-heading">
                      <span className="cr-pill" data-tone={tone}>
                        {reviewStateLabel(review)}
                      </span>
                      <h3 className="cr-card-title">{review.sourceTaskTitle}</h3>
                    </div>
                    <div className="cr-card-meta">
                      <span>
                        <strong className="cr-mono">{review.codedHarness ?? "unknown"}</strong> →{" "}
                        <strong className="cr-mono">{reviewerEngineLabel(review)}</strong>
                      </span>
                      <span>·</span>
                      <span>
                        {review.changedFiles.length} file{review.changedFiles.length === 1 ? "" : "s"}
                        {roundLabel}
                      </span>
                      <span>·</span>
                      <span>{shortDate(review.completedAt ?? review.updatedAt)}</span>
                    </div>
                  </div>
                </div>

                {review.summary ? <p className="cr-summary">{review.summary}</p> : null}

                <div className="cr-card-actions">
                  <button
                    type="button"
                    className="cr-btn"
                    aria-expanded={expanded}
                    onClick={() => setExpandedId(expanded ? null : review.id)}
                  >
                    {expanded ? "Hide details" : "Inspect"}
                  </button>
                  <button type="button" className="cr-btn" onClick={() => void handleCopy(review)}>
                    {copiedId === review.id ? "Copied" : "Copy MD"}
                  </button>
                  <button
                    type="button"
                    className="cr-btn"
                    data-tone="danger"
                    disabled={busy}
                    onClick={() => void handleRemove(review.id)}
                  >
                    Delete
                  </button>
                </div>

                {expanded ? (
                  <>
                    {review.changedFiles.length > 0 ? (
                      <section className="cr-section" aria-label="Changed code files">
                        <h4 className="cr-section-label">Changed code files</h4>
                        <ul className="cr-files">
                          {review.changedFiles.map((file) => (
                            <li key={file} className="cr-file-chip">
                              {file}
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}

                    {review.aspectReports.length > 0 ? (
                      <section className="cr-section" aria-label="Aspect sub-tasks">
                        <h4 className="cr-section-label">
                          Aspect sub-tasks ({review.aspectReports.length})
                        </h4>
                        <ul className="cr-aspects">
                          {review.aspectReports.map((aspect) => (
                            <li key={aspect.aspect} className="cr-aspect-row">
                              <div className="cr-aspect-head">
                                <span>{aspect.aspect}</span>
                                <span className="cr-mono">
                                  {aspect.status} ·{" "}
                                  {aspect.reviewerMode === "harness" && aspect.reviewerHarness !== null
                                    ? aspect.reviewerHarness
                                    : aspect.reviewerModel ?? "fallback model"}
                                </span>
                              </div>
                              {aspect.summary ? <p className="cr-aspect-summary">{aspect.summary}</p> : null}
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}

                    <section className="cr-section" aria-label="Review findings">
                      <h4 className="cr-section-label">Findings ({review.findings.length})</h4>
                      {review.findings.length === 0 ? (
                        <p className="cr-empty-hint">No findings recorded for this review.</p>
                      ) : (
                        <ul className="cr-findings">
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
                              </div>
                              <p className="cr-finding-detail">{finding.detail}</p>
                              {finding.suggestion !== null ? (
                                <p className="cr-finding-suggestion">Suggestion: {finding.suggestion}</p>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
