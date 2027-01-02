/** The list beside the page (`workstation.sidebars`): this week, last week and every report made, then the weeks without one. */
import { Loading, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { useNow, useShelfBeside } from "./api";
import { isMaking, openWeeks, type Shelf, shift, shownWeek, weekOf } from "./rules";
import { pulls, shortDates, weekName } from "./words";
import "./weekly-report.css";

const PAGE = "weekly-report";
interface Props {
  readonly page?: { readonly key: string; readonly item?: string };
  readonly openPage: (key: string, item?: string) => void;
}
export default function MainList({ page, openPage }: Props) {
  const { value, failed } = useShelfBeside(page?.key === PAGE);
  const current = weekOf(useNow());
  return (
    <Screen accent="slate" className="wk-root wk-side">
      {value === undefined ? (
        failed ? <p className="wk-meta">Your reports didn’t load.</p> : <Loading label="Loading your reports" />
      ) : value.repository === null ? (
        <p className="wk-meta">Your reports will be listed here.</p>
      ) : (
        <Weeks shelf={value} current={current} open={page?.key === PAGE ? shownWeek(page.item, value, current) : undefined} onOpen={(week) => openPage(PAGE, week)} />
      )}
    </Screen>
  );
}

function Weeks({ shelf, current, open, onOpen }: { shelf: Shelf; current: string; open: string | undefined; onOpen: (week: string) => void }) {
  const now = useNow();
  const last = shift(current, -1);
  const made = new Map(shelf.made.filter((one) => one.repository === shelf.repository).map((one) => [one.week, one]));
  // The two that are read most are always there, with a report or without.
  const listed = [...new Set([current, last, ...made.keys()])].sort().reverse();
  const others = openWeeks(current).filter((week) => !listed.includes(week));
  /** Under a week's name. The weeks without a report have a heading that says so. */
  const standing = (week: string): string => {
    if (isMaking(shelf, now) && shelf.making!.week === week) return "Being written";
    const one = made.get(week);
    if (one !== undefined) return one.total === null ? "" : pulls(one.total);
    return shelf.trouble?.week === week ? "Couldn’t be written" : listed.includes(week) ? "Not written yet" : "";
  };
  const drawn = (weeks: readonly string[]) => (
    <ul>
      {weeks.map((week) => {
        const under = standing(week);
        return (
          <li key={week}>
            <button type="button" aria-current={week === open ? "page" : undefined} onClick={() => onOpen(week)}>
              <strong>{week === current || week === last ? weekName(week, current) : shortDates(week, current)}</strong>
              {under === "" ? null : <small>{under}</small>}
            </button>
          </li>
        );
      })}
    </ul>
  );
  return (
    <>
      {drawn(listed)}
      {others.length === 0 ? null : (
        <details open={open !== undefined && others.includes(open) ? true : undefined}>
          <summary>Weeks without a report</summary>
          {drawn(others)}
        </details>
      )}
    </>
  );
}
