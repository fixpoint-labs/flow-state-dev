/**
 * Full interactive Decision Log sheet (`workstation.slots.sheets` → `decision-log/ledger`).
 * Lets you search, filter by status or tag, record a new decision inline,
 * accept/reject/reopen decisions, copy ADR markdown, or remove entries.
 */
import { useMemo, useState, type FormEvent } from "react";
import "./decision-log.css";
import { DecisionCard } from "./decision-card";
import {
  errorMessage,
  formatDecisionMarkdown,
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
              ? "Click “+ New decision” above or ask Archivist in the Experts list to record your first architectural or product decision."
              : "Try clearing the search query or switching the status filter."}
          </p>
        </div>
      ) : (
        <div className="dl-list">
          {filtered.map((item) => (
            <DecisionCard
              key={item.id}
              item={item}
              busy={busy}
              copied={copiedId === item.id}
              activeTag={activeTag}
              onTag={(tag) => setActiveTag((current) => (current === tag ? null : tag))}
              onStatus={(next) => void handleStatusChange(item, next)}
              onCopy={() => void handleCopy(item)}
              onDelete={() => void handleDelete(item.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
