/**
 * Focused sign-off queue sheet (`teammates.slots.sheets` → `decision-log/proposed`).
 * Shows only `proposed` decisions with one-click Accept / Reject buttons.
 */
import { useMemo, useState } from "react";
import "./decision-log.css";
import { errorMessage, shortDate, useDecisionLogActions, useDecisionLogView, type DecisionStatus } from "./api";

export default function ProposedSheet() {
  const { value, refresh } = useDecisionLogView();
  const { update, busy } = useDecisionLogActions(refresh);
  const [error, setError] = useState<string | null>(null);

  const proposed = useMemo(
    () => (value?.decisions ?? []).filter((item) => item.status === "proposed"),
    [value?.decisions],
  );

  async function decide(id: string, status: DecisionStatus) {
    setError(null);
    try {
      await update({ id, status });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="dl-sheet">
      {error !== null ? <p role="alert" className="dl-error">{error}</p> : null}

      {proposed.length === 0 ? (
        <div className="dl-empty-sheet">
          <strong>All caught up</strong>
          <p>
            No decisions are waiting for sign-off. Ask Archivist to draft a proposal when an architectural or product
            fork comes up, and it will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="dl-list">
          {proposed.map((item) => (
            <article key={item.id} className="dl-card" data-decision-id={item.id}>
              <header className="dl-card-head">
                <div className="dl-card-title-row">
                  <span className="dl-id">{item.id}</span>
                  <h3 className="dl-title">{item.title}</h3>
                </div>
                <span className="dl-status" data-status="proposed">
                  <span className="dl-dot" data-status="proposed" aria-hidden="true" />
                  Proposed
                </span>
              </header>

              {item.context ? (
                <div>
                  <p className="dl-section-label">Context</p>
                  <p className="dl-prose">{item.context}</p>
                </div>
              ) : null}

              <div>
                <p className="dl-section-label">Proposal</p>
                <p className="dl-prose">{item.decision}</p>
              </div>

              {item.alternatives.length > 0 ? (
                <div>
                  <p className="dl-section-label">Alternatives considered</p>
                  <ul className="dl-alt-list">
                    {item.alternatives.map((alt, idx) => (
                      <li key={idx}>{alt}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {item.consequences ? (
                <div>
                  <p className="dl-section-label">Consequences</p>
                  <p className="dl-prose">{item.consequences}</p>
                </div>
              ) : null}

              <div className="dl-meta">
                <span>Proposed by {item.decidedBy}</span>
                <span>·</span>
                <span>{shortDate(item.updatedAt)}</span>
                {item.supersedesId ? (
                  <>
                    <span>·</span>
                    <span>Supersedes {item.supersedesId}</span>
                  </>
                ) : null}
              </div>

              <div className="dl-card-actions">
                <button
                  type="button"
                  className="dl-btn"
                  data-variant="accept"
                  disabled={busy}
                  onClick={() => void decide(item.id, "accepted")}
                >
                  Accept decision
                </button>
                <button
                  type="button"
                  className="dl-btn"
                  data-variant="danger"
                  disabled={busy}
                  onClick={() => void decide(item.id, "rejected")}
                >
                  Reject
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
