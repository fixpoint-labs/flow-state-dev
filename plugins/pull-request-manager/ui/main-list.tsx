/** The list beside the page (`workstation.sidebars`): every open pull request, by where it stands. */
import { useMemo } from "react";
import { Loading, Problem, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { PAGE, useBoard } from "./api";
import { rowsOf, STATES } from "./rules";
import { STATE_WORDS } from "./words";
import "./pull-request-manager.css";

export default function MainList({ page, openPage }: { page?: { readonly key: string; readonly item?: string }; openPage: (key: string, item?: string) => void }) {
  const here = page?.key === PAGE;
  // Workstation keeps this mounted while another list is shown.
  const { value: board, failed, refresh } = useBoard(here ? 5_000 : 60_000);
  const rows = useMemo(() => (board === undefined ? [] : rowsOf(board)), [board]);
  if (board === undefined) return <Screen accent="amber" className="prm-root prm-side">{failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem>}</Screen>;
  const current = (item: string | undefined) => (here && page.item === item ? "page" : undefined);
  return (
    <Screen accent="amber" role="navigation" className="prm-root prm-side" aria-label="Pull requests">
      {board.at === null ? (
        <p className="prm-quiet">{board.repository === null ? "Your open pull requests will be listed here." : board.trouble === null ? "Reading GitHub…" : "GitHub couldn’t be read."}</p>
      ) : (
        <button type="button" aria-current={current(undefined)} onClick={() => openPage(PAGE)}>
          <strong>All pull requests</strong>
          <small>{board.total === 0 ? "None open" : `${board.total} open`}</small>
        </button>
      )}
      {STATES.map((state) => {
        const mine = rows.filter((row) => row.stands.state === state);
        return mine.length === 0 ? null : (
          <details key={state} open={state !== "draft" || mine.some((row) => current(String(row.pull.n)) !== undefined) || undefined}>
            <summary>
              {STATE_WORDS[state]} <span>{mine.length}</span>
            </summary>
            <ul>
              {mine.map(({ pull, stands }) => {
                const next = stands.items[0] ?? stands.waits[0];
                return (
                  <li key={pull.n}>
                    <button type="button" aria-current={current(String(pull.n))} onClick={() => openPage(PAGE, String(pull.n))}>
                      <strong>{pull.title}</strong>
                      <small>
                        #{pull.n}
                        {next === undefined ? "" : ` · ${next.text}`}
                      </small>
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        );
      })}
    </Screen>
  );
}
