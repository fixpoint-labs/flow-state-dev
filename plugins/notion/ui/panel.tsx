/** What the tabs in Notion Assistant's panel and the sheet share: their frame, how to sign in, a page's line and its star. */
import { useState, type ReactNode } from "react";
import { errorText, Loading, Problem, Screen, useRun, type WorkstationPanelTabProps } from "@flow-state-dev/workstation/plugin-ui";
import { useShown, type Page, type Shown } from "./api";
import { useAsk } from "./use-ask";
import "./notion.css";

/** A tab, once the plugin's own record is read. `needsNotion`: it has nothing to show without a sign-in. */
export function Panel({ needsNotion = true, children }: { needsNotion?: boolean; children: (shown: Shown) => ReactNode }) {
  const { value, failed, refresh } = useShown();
  return (
    <Screen accent="slate" className="ntn-panel">
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "This didn't load." : "This may be out of date."}</Problem>}
      {value === undefined ? failed === undefined ? <Loading /> : null : needsNotion && !value.signedIn ? <SignIn /> : children(value)}
    </Screen>
  );
}

function SignIn() {
  return (
    <div className="ntn-start">
      <p>Notion Assistant works in Notion as you, and sees what you see there. Sign in once to start.</p>
      <p>
        Open <b>Plugins</b> at the bottom of the left bar, then <b>Notion</b>, and press <b>Sign in to Notion</b>.
      </p>
    </div>
  );
}

/** A change made here settles first as unsure, then as done: what was read is read again at each. */
export const settled = ({ changes }: Shown) => changes.map((one) => one.id + one.outcome).join();

const Svg = ({ children }: { children: ReactNode }) => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

/** What the plugin's action answers, with how it is told: nothing read yet, a read that failed, and a foot that says when it was read. */
export function useAsked<T>(action: string, input: Record<string, unknown>, when: string) {
  const { value, failed, busy, at, again } = useAsk<T>("notion", action, input, { when });
  return {
    value,
    waiting: value === undefined && failed === undefined,
    problem: failed === undefined ? null : <Problem onRetry={again}>{failed}</Problem>,
    foot: (
      <footer>
        {at === undefined ? null : `Read from Notion at ${new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`}
        <button type="button" className="ntn-tool" data-busy={busy} disabled={busy} onClick={again} aria-label="Read it from Notion again" title="Read it from Notion again">
          <Svg>
            <path d="M11.5 7a4.5 4.5 0 1 1-1.4-3.3M11.5 1.8v2.4H9.1" />
          </Svg>
        </button>
      </footer>
    ),
  };
}

/** An address in Notion, or plain text for any other. */
export const InNotion = ({ url, children }: { url: string | null; children: ReactNode }) =>
  /^https:\/\/(app\.|www\.)?notion\.(com|so)\//.test(url ?? "") ? (
    <a href={url!} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <>{children}</>
  );

/** A page's own emoji, or a drawing of what it is. */
export const Mark = ({ page: { icon, database } }: { page: Page }) => (
  <span className="ntn-mark" aria-hidden="true">
    {icon ?? <Svg>{database ? <path d="M1.8 2.5h10.4v9H1.8zM1.8 5.5h10.4M5.3 5.5v6" /> : <path d="M3 1.5h5.2L11 4.3v8.2H3zM8 1.7v2.8h2.8M5 7h4M5 9.5h4" />}</Svg>}
  </span>
);

/** Keeps a page under Pinned pages, or takes it from there. */
export function Pin({ page: { id, title, icon, database } }: { page: Page }) {
  const run = useRun("notion");
  const { value, refresh } = useShown();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const on = value?.pins.some((one) => one.id === id) === true;
  const press = async () => {
    setBusy(true);
    setProblem(undefined);
    await run("pin", { id, title, icon, database, on: !on }).catch((error: unknown) => setProblem(errorText(error)));
    refresh();
    setBusy(false);
  };
  return (
    <>
      <button type="button" className="ntn-tool ntn-pin" aria-pressed={on} disabled={busy || value === undefined} onClick={() => void press()} aria-label={`Pin ${title}`} title={on ? "Unpin" : "Pin to Notion Assistant's panel"}>
        <Svg>
          <path d="M7 1.6 8.6 5l3.8.5-2.8 2.6.7 3.7L7 10l-3.3 1.8.7-3.7L1.6 5.5 5.4 5z" fill={on ? "currentColor" : "none"} />
        </Svg>
      </button>
      {problem === undefined ? null : <Problem onClose={() => setProblem(undefined)}>{problem}</Problem>}
    </>
  );
}

/** Pages, each a card that opens in the sheet, with its star over the card's corner. */
export function Pages({ pages, SheetItem }: { pages: readonly Page[]; SheetItem: WorkstationPanelTabProps["SheetItem"] }) {
  return (
    <ul className="ntn-items">
      {pages.map((page) => (
        <li key={page.id}>
          <SheetItem sheet="notion-page" item={page.id}>
            <Mark page={page} />
            <span className="ntn-title">{page.title}</span>
          </SheetItem>
          <Pin page={page} />
        </li>
      ))}
    </ul>
  );
}
