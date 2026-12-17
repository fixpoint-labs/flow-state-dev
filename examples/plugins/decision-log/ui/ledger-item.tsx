/**
 * Sidebar section item (`teammates.slots.sectionItems` → `decisions/ledger`).
 * Opens the full `decision-log/ledger` sheet.
 */
import "./decision-log.css";
import { useDecisionLogView } from "./api";

export default function LedgerItem() {
  const { value } = useDecisionLogView();
  const total = value?.counts.total ?? 0;

  return (
    <span className="dl-item">
      <span className="dl-item-label">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
          <path d="M8 7h8" />
          <path d="M8 11h6" />
        </svg>
        <span>Open decision log</span>
      </span>
      <span className="dl-badge">{total}</span>
    </span>
  );
}
