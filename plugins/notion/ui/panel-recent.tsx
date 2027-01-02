/** The pages the user has in their Notion sidebar, the recent ones first, in Notion Assistant's panel (`workstation.panelTabs`). */
import { useState } from "react";
import { Loading, type WorkstationPanelTabProps } from "@flow-state-dev/workstation/plugin-ui";
import type { Listed, Shown } from "./api";
import { Pages, Panel, settled, useAsked } from "./panel";

const SOURCES = {
  recent: ["Viewed lately", "You haven't opened a page in Notion lately."],
  favorites: ["Favorites", "You have no favorites in Notion."],
  private: ["Private", "You have no private pages in Notion."],
  shared: ["Shared with you", "Nobody has shared a page with you in Notion."],
} as const;
type Source = keyof typeof SOURCES;
/** Which of them was last chosen in this browser. */
const CHOSEN = "notion:recent";

export default function RecentPanel({ SheetItem }: WorkstationPanelTabProps) {
  return <Panel>{(shown) => <Recent shown={shown} SheetItem={SheetItem} />}</Panel>;
}

function Recent({ shown, SheetItem }: { shown: Shown; SheetItem: WorkstationPanelTabProps["SheetItem"] }) {
  const [source, setSource] = useState<Source>(() => {
    const chosen = localStorage.getItem(CHOSEN) ?? "";
    return Object.hasOwn(SOURCES, chosen) ? (chosen as Source) : "recent";
  });
  const { value, waiting, problem, foot } = useAsked<Listed>("list", { source }, settled(shown));
  return (
    <>
      <select
        aria-label="Which pages"
        value={source}
        onChange={(event) => {
          localStorage.setItem(CHOSEN, event.target.value);
          setSource(event.target.value as Source);
        }}
      >
        {Object.entries(SOURCES).map(([name, [title]]) => (
          <option key={name} value={name}>
            {title}
          </option>
        ))}
      </select>
      {problem}
      {waiting ? <Loading label="Reading your pages" /> : null}
      {value?.pages.length === 0 ? <p className="ntn-soft">{SOURCES[source][1]}</p> : null}
      <Pages pages={value?.pages ?? []} SheetItem={SheetItem} />
      {value?.more === true ? <p className="ntn-soft">Notion has more. Ask Notion Assistant to find one.</p> : null}
      {foot}
    </>
  );
}
