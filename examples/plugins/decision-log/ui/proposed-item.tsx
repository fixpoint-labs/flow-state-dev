/**
 * Sidebar section item (`teammates.slots.sectionItems` → `decisions/proposed`).
 * Opens the `decision-log/proposed` triage sheet with a highlighted count
 * whenever proposals await sign-off.
 */
import "./decision-log.css";
import { useDecisionLogView } from "./api";

export default function ProposedItem() {
  const { value } = useDecisionLogView();
  const proposed = value?.counts.proposed ?? 0;

  return (
    <span className="dl-item">
      <span className="dl-item-label">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v4l2.5 2.5" />
        </svg>
        <span>Review proposed</span>
      </span>
      <span className="dl-badge" data-attention={proposed > 0 ? "true" : "false"}>
        {proposed}
      </span>
    </span>
  );
}
