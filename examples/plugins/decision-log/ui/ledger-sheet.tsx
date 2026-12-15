/**
 * Full interactive Decision Log sheet (`teammates.slots.sheets` → `decision-log/ledger`).
 * Lets you search, filter by status or tag, record a new decision inline,
 * accept/reject/reopen decisions, copy ADR markdown, or remove entries.
 */
import { useMemo, useState, type FormEvent } from "react";
import "./decision-log.css";
import {
  errorMessage,
  formatDecisionMarkdown,
  shortDate,
  useDecisionLogActions,
  useDecisionLogView,
  type DecisionEntry,
  type DecisionStatus,
} from "./api";

const STATUS_FILTERS: readonly { key: "all" | DecisionStatus; label: string }[] = [
  { key: "all", label: "All" },
  { key: "proposed", label: "Proposed" },
  { key: "accepted", label: "Accepted" },
  { key: "superseded", label: "Superseded" },
  { key: "rejected", label: "Rejected" },
];

export default function LedgerSheet() {
  const { value, refresh } = useDecisionLogView();
  const { record, update, remove, busy } = useDecisionLogActions(refresh);

  const [statusFilter, setStatusFilter] = useState<"all" | DecisionStatus>("all");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [composing, setComposing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // New-decision composer fields
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<DecisionStatus>("proposed");
  const [context, setContext] = useState("");
  const [decision, setDecision] = useState("");
  const [alternatives, setAlternatives] = useState("");
  const [consequences, setConsequences] = useState("");
  const [tags, setTags] = useState("");
  const [supersedesId, setSupersedesId] = useState("");

  const decisions = useMemo(() => value?.decisions ?? [], [value?.decisions]);
  const counts = value?.counts ?? { total: 0, proposed: 0, accepted: 0, superseded: 0, rejected: 0 };

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const item of decisions) {
      for (const tag of item.tags) set.add(tag);
    }
    return [...set].sort();
  }, [decisions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return decisions.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (activeTag !== null && !item.tags.includes(activeTag)) return false;
      if (q !== "") {
        const hay = [item.id, item.title, item.context, item.decision, item.consequences, item.decidedBy, ...item.tags]
          .join("\n")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [decisions, statusFilter, activeTag, query]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (title.trim() === "" || decision.trim() === "") {
      setError("Title and decision are required.");
      return;
    }
    setError(null);
    try {
      await record({
        title: title.trim(),
        status,
        context: context.trim(),
        decision: decision.trim(),
        alternatives: alternatives
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
        consequences: consequences.trim(),
        tags: tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        supersedesId: supersedesId.trim() || null,
      });
      setTitle("");
      setStatus("proposed");
      setContext("");
      setDecision("");
      setAlternatives("");
      setConsequences("");
      setTags("");
      setSupersedesId("");
      setComposing(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleStatusChange(item: DecisionEntry, nextStatus: DecisionStatus) {
    setError(null);
    try {
      await update({ id: item.id, status: nextStatus });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      await remove(id);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleCopy(entry: DecisionEntry) {
    try {
      await navigator.clipboard.writeText(formatDecisionMarkdown(entry));
      setCopiedId(entry.id);
      setTimeout(() => setCopiedId((prev) => (prev === entry.id ? null : prev)), 1_500);
    } catch {
      setError("Clipboard access was unavailable in this browser context.");
    }
  }

  return (
    <div className="dl-sheet">
      <div className="dl-toolbar">
        <input
          type="search"
          className="dl-search"
          placeholder="Filter by ID, title, tag, or rationale…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search decisions"
        />
        <button
          type="button"
          className="dl-btn"
          data-variant="primary"
          onClick={() => setComposing((open) => !open)}
        >
          {composing ? "Cancel" : "+ New decision"}
        </button>
      </div>

      <div className="dl-pills" role="tablist" aria-label="Filter by status">
        {STATUS_FILTERS.map((filter) => {
          const count = filter.key === "all" ? counts.total : counts[filter.key];
          return (
            <button
              key={filter.key}
              type="button"
              role="tab"
              aria-selected={statusFilter === filter.key}
              className="dl-pill"
              data-active={statusFilter === filter.key ? "true" : "false"}
              onClick={() => setStatusFilter(filter.key)}
            >
              <span>{filter.label}</span>
              <span>{count}</span>
            </button>
          );
        })}
      </div>

      {allTags.length > 0 ? (
        <div className="dl-pills" aria-label="Filter by tag">
          {allTags.map((tag) => (
            <button
              key={tag}
              type="button"
              className="dl-tag"
              data-active={activeTag === tag ? "true" : "false"}
              onClick={() => setActiveTag((current) => (current === tag ? null : tag))}
            >
              #{tag}
            </button>
          ))}
        </div>
      ) : null}

      {error !== null ? <p role="alert" className="dl-error">{error}</p> : null}

      {composing ? (
        <form className="dl-form" onSubmit={handleSubmit}>
          <div className="dl-form-grid">
            <div className="dl-field">
              <label htmlFor="dl-title">Title</label>
              <input
                id="dl-title"
                className="dl-input"
                placeholder="e.g. Use SQLite for local session storage"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>
            <div className="dl-field">
              <label htmlFor="dl-status">Status</label>
              <select
                id="dl-status"
                className="dl-select"
                value={status}
                onChange={(e) => setStatus(e.target.value as DecisionStatus)}
              >
                <option value="proposed">Proposed</option>
                <option value="accepted">Accepted</option>
              </select>
            </div>
          </div>

          <div className="dl-field">
            <label htmlFor="dl-context">Context</label>
            <textarea
              id="dl-context"
              className="dl-textarea"
              placeholder="What problem or constraint makes this decision necessary?"
              value={context}
              onChange={(e) => setContext(e.target.value)}
            />
          </div>

          <div className="dl-field">
            <label htmlFor="dl-decision">Decision</label>
            <textarea
              id="dl-decision"
              className="dl-textarea"
              placeholder="What are we doing?"
              value={decision}
              onChange={(e) => setDecision(e.target.value)}
              required
            />
          </div>

          <div className="dl-field">
            <label htmlFor="dl-alternatives">Alternatives considered (one per line)</label>
            <textarea
              id="dl-alternatives"
              className="dl-textarea"
              placeholder={"Postgres — requires external daemon\nJSON files — poor concurrent writes"}
              value={alternatives}
              onChange={(e) => setAlternatives(e.target.value)}
            />
          </div>

          <div className="dl-field">
            <label htmlFor="dl-consequences">Consequences</label>
            <textarea
              id="dl-consequences"
              className="dl-textarea"
              placeholder="Tradeoffs, follow-ups, or costs accepted."
              value={consequences}
              onChange={(e) => setConsequences(e.target.value)}
            />
          </div>

          <div className="dl-form-grid">
            <div className="dl-field">
              <label htmlFor="dl-tags">Tags (comma-separated)</label>
              <input
                id="dl-tags"
                className="dl-input"
                placeholder="architecture, storage"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
              />
            </div>
            <div className="dl-field">
              <label htmlFor="dl-supersedes">Supersedes ID</label>
              <input
                id="dl-supersedes"
                className="dl-input"
                placeholder={`${value?.prefix ?? "DEC"}-001`}
                value={supersedesId}
                onChange={(e) => setSupersedesId(e.target.value)}
              />
            </div>
          </div>

          <div className="dl-form-actions">
            <button type="button" className="dl-btn" onClick={() => setComposing(false)}>
              Cancel
            </button>
            <button type="submit" className="dl-btn" data-variant="primary" disabled={busy}>
              {busy ? "Saving…" : "Save decision"}
            </button>
          </div>
        </form>
      ) : null}

      {filtered.length === 0 ? (
        <div className="dl-empty-sheet">
          <strong>{decisions.length === 0 ? "No decisions recorded yet" : "No matching decisions"}</strong>
          <p>
            {decisions.length === 0
              ? "Click “+ New decision” above or ask Archivist in the Contributors list to record your first architectural or product decision."
              : "Try clearing the search query or switching the status filter."}
          </p>
        </div>
      ) : (
        <div className="dl-list">
          {filtered.map((item) => (
            <article key={item.id} className="dl-card" data-decision-id={item.id}>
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
                    onClick={() => setActiveTag((current) => (current === tag ? null : tag))}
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
                    onClick={() => void handleStatusChange(item, "accepted")}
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
                    onClick={() => void handleStatusChange(item, "rejected")}
                  >
                    Reject
                  </button>
                ) : null}
                {item.status !== "proposed" ? (
                  <button
                    type="button"
                    className="dl-btn"
                    disabled={busy}
                    onClick={() => void handleStatusChange(item, "proposed")}
                  >
                    Reopen
                  </button>
                ) : null}
                <button type="button" className="dl-btn" onClick={() => void handleCopy(item)}>
                  {copiedId === item.id ? "Copied ADR" : "Copy ADR"}
                </button>
                <span className="dl-card-actions-spacer" />
                <button
                  type="button"
                  className="dl-btn"
                  disabled={busy}
                  onClick={() => void handleDelete(item.id)}
                >
                  Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
