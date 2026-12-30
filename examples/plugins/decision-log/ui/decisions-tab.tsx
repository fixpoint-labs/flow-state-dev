/**
 * The right panel's Decisions tab (`workstation.slots.panelTabs` → `decisions`): every decision,
 * listed as the Tasks tab lists tasks. Sections by status, *Proposed* and *Accepted* open,
 * *Superseded* and *Rejected* closed, each with its count; each decision a card (Workstation's
 * `SheetItem`) that opens it in the `decision-log/decision` sheet beside the panel, or closes it
 * when it is the open one. *Open decision log* opens the full ledger. The log is the team's, so the
 * tab shows the same for every teammate.
 */
import { useState, type ComponentType, type ReactNode } from "react";
import "./decision-log.css";
import { useDecisionLogView, type DecisionEntry, type DecisionStatus } from "./api";

/** What Workstation draws a panel tab with (`WorkstationPanelTabProps`), the parts this tab uses. */
type PanelTabProps = {
  readonly openSheet: (key: string, item?: string) => void;
  readonly SheetItem: ComponentType<{ sheet: string; item: string; label?: string; children: ReactNode }>;
};

/** The sections, in order, and whether each starts open. */
const SECTIONS: readonly { status: DecisionStatus; label: string; open: boolean }[] = [
  { status: "proposed", label: "Proposed", open: true },
  { status: "accepted", label: "Accepted", open: true },
  { status: "superseded", label: "Superseded", open: false },
  { status: "rejected", label: "Rejected", open: false },
];

export default function DecisionsTab({ openSheet, SheetItem }: PanelTabProps) {
  const { value } = useDecisionLogView();
  const decisions = value?.decisions ?? [];
  const [open, setOpen] = useState<Record<string, boolean>>(() => Object.fromEntries(SECTIONS.map((s) => [s.status, s.open])));

  const card = (item: DecisionEntry) => (
    <li key={item.id}>
      <SheetItem sheet="decision-log/decision" item={item.id} label={`${item.id} ${item.title}`}>
        <span className="dl-card-line">
          <span className="dl-dot" data-status={item.status} aria-hidden="true" />
          <span className="dl-recent-id">{item.id}</span>
          <span className="dl-recent-title">{item.title}</span>
        </span>
        {item.tags.length > 0 ? <span className="dl-card-tags">{item.tags.map((tag) => `#${tag}`).join(" ")}</span> : null}
      </SheetItem>
    </li>
  );

  return (
    <div className="dl-tab">
      <button type="button" className="dl-item" onClick={() => openSheet("decision-log/ledger")}>
        <span className="dl-item-label">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
            <path d="M8 7h8" />
            <path d="M8 11h6" />
          </svg>
          <span>Open decision log</span>
        </span>
        <span className="dl-badge">{decisions.length}</span>
      </button>

      {value !== undefined && decisions.length === 0 ? <p className="dl-empty-hint">No decisions yet. Ask Archivist to log one, or open the log.</p> : null}

      {SECTIONS.map(({ status, label }) => {
        const inSection = decisions.filter((item) => item.status === status);
        if (inSection.length === 0) return null;
        const isOpen = open[status] === true;
        return (
          <section key={status} className="dl-panel-section" data-section={status}>
            <button type="button" className="dl-panel-section-head" aria-expanded={isOpen} onClick={() => setOpen((was) => ({ ...was, [status]: !isOpen }))}>
              <span>{label}</span>
              <span className="dl-badge" data-attention={status === "proposed" ? "true" : "false"}>
                {inSection.length}
              </span>
            </button>
            {isOpen ? (
              <ul className="dl-panel-list" aria-label={label}>
                {inSection.map(card)}
              </ul>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
