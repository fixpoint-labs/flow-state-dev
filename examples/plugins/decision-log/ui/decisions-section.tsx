/**
 * Default sidebar section body (`teammates.slots.sections` → `decisions`).
 * Shows live counts and the latest 3 decisions.
 */
import "./decision-log.css";
import { useDecisionLogView } from "./api";

export default function DecisionsSection() {
  const { value } = useDecisionLogView();
  const counts = value?.counts ?? { total: 0, proposed: 0, accepted: 0, superseded: 0, rejected: 0 };
  const recent = (value?.decisions ?? []).slice(0, 3);

  return (
    <div className="dl-tab">
      <div className="dl-stats">
        <div className="dl-stat" data-tone={counts.proposed > 0 ? "attention" : undefined}>
          <span className="dl-stat-value">{counts.proposed}</span>
          <span className="dl-stat-label">Proposed</span>
        </div>
        <div className="dl-stat">
          <span className="dl-stat-value">{counts.accepted}</span>
          <span className="dl-stat-label">Accepted</span>
        </div>
        <div className="dl-stat">
          <span className="dl-stat-value">{counts.total}</span>
          <span className="dl-stat-label">Total</span>
        </div>
      </div>

      {recent.length === 0 ? (
        <p className="dl-empty-hint">No decisions yet. Ask Archivist to log one or open the ledger below.</p>
      ) : (
        <ul className="dl-recent" aria-label="Recent decisions">
          {recent.map((item) => (
            <li key={item.id} className="dl-recent-row" title={`${item.id} (${item.status}): ${item.title}`}>
              <span className="dl-dot" data-status={item.status} aria-hidden="true" />
              <span className="dl-recent-id">{item.id}</span>
              <span className="dl-recent-title">{item.title}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
