/**
 * One decision, in full: its context, decision, alternatives and consequences, who decided it and
 * when, its tags, and Accept / Reject / Reopen / Copy ADR / Delete. The Decision Log sheet lists
 * one per decision; the Decision sheet shows the one a panel tab's item opened.
 */
import { shortDate, type DecisionEntry, type DecisionStatus } from "./api";

export function DecisionCard({ item, busy, copied, activeTag, onTag, onStatus, onCopy, onDelete }: {
  item: DecisionEntry;
  busy: boolean;
  copied: boolean;
  /** The tag the list is filtered by, marked; none outside the ledger. */
  activeTag?: string | null;
  /** Filter by a tag; without it a tag is still a button that does nothing. */
  onTag?: (tag: string) => void;
  onStatus: (next: DecisionStatus) => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  return (
    <article className="dl-card" data-decision-id={item.id}>
      <header className="dl-card-head">
        <div className="dl-card-title-row">
          <span className="dl-id">{item.id}</span>
          <h3 className="dl-title">{item.title}</h3>
        </div>
        <span className="dl-status" data-status={item.status}>
          <span className="dl-dot" data-status={item.status} aria-hidden="true" />
          {item.status}
        </span>
      </header>

      {item.context ? (
        <div>
          <p className="dl-section-label">Context</p>
          <p className="dl-prose">{item.context}</p>
        </div>
      ) : null}

      <div>
        <p className="dl-section-label">Decision</p>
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
        <span>By {item.decidedBy}</span>
        <span>·</span>
        <span>Updated {shortDate(item.updatedAt)}</span>
        {item.supersedesId ? (
          <>
            <span>·</span>
            <span>Supersedes {item.supersedesId}</span>
          </>
        ) : null}
        {item.supersededById ? (
          <>
            <span>·</span>
            <span>Superseded by {item.supersededById}</span>
          </>
        ) : null}
        {item.tags.map((tag) => (
          <button
            key={tag}
            type="button"
            className="dl-tag"
            data-active={activeTag === tag ? "true" : "false"}
            onClick={() => onTag?.(tag)}
          >
            #{tag}
          </button>
        ))}
      </div>

      <div className="dl-card-actions">
        {item.status !== "accepted" ? (
          <button
            type="button"
            className="dl-btn"
            data-variant="accept"
            disabled={busy}
            onClick={() => onStatus("accepted")}
          >
            Accept
          </button>
        ) : null}
        {item.status === "proposed" ? (
          <button
            type="button"
            className="dl-btn"
            data-variant="danger"
            disabled={busy}
            onClick={() => onStatus("rejected")}
          >
            Reject
          </button>
        ) : null}
        {item.status !== "proposed" ? (
          <button
            type="button"
            className="dl-btn"
            disabled={busy}
            onClick={() => onStatus("proposed")}
          >
            Reopen
          </button>
        ) : null}
        <button type="button" className="dl-btn" onClick={onCopy}>
          {copied ? "Copied ADR" : "Copy ADR"}
        </button>
        <span className="dl-card-actions-spacer" />
        <button
          type="button"
          className="dl-btn"
          disabled={busy}
          onClick={onDelete}
        >
          Delete
        </button>
      </div>
    </article>  );
}
