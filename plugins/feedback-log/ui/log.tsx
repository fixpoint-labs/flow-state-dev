/** The log's whole screen, five lists, a page for each thing in them, and adding feedback. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Announce, Button, Loading, Problem, SampleNote, Screen, Welcome, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { AddFeedback } from "./add";
import { itemOf, Log, type LogContext, type Place, placeOf, useActs, useSample, useShown } from "./api";
import { CustomerPageView, Customers } from "./customers";
import { CheckRelease, ReleasePageView, Releases } from "./releases";
import { Review } from "./review";
import { SourcePageView, Sources } from "./sources";
import { ThemePageView } from "./theme";
import { Themes } from "./themes";
import "./feedback-log.css";

const TABS = [["themes", "Themes"], ["review", "Review"], ["customers", "Customers"], ["releases", "Releases"], ["sources", "Sources"]] as const;
type Tab = (typeof TABS)[number][0];
/** The list a page belongs to. */
const tabOf = (place: Place): Tab | undefined => ("tab" in place ? place.tab : "theme" in place ? "themes" : "customer" in place ? "customers" : "source" in place ? "sources" : "release" in place || "check" in place ? "releases" : undefined);

/** Which way `item` was reached: a page with none, from a link say, came from its own list. */
function wayTo(trail: readonly string[], item: string): readonly string[] {
  const at = trail.lastIndexOf(item);
  if (at !== -1) return trail.slice(0, at + 1);
  const list = itemOf({ tab: tabOf(placeOf(item)) ?? "themes" });
  return list === item ? [item] : [list, item];
}

/** `item` names what is open, and `onOpen` asks for something else: whoever draws this keeps it. */
export function FeedbackLog({ item, onOpen }: { item: string | undefined; onOpen: (item: string) => void }) {
  const { value: shown, failed, refresh } = useShown();
  const { act, busy, notice, setNotice } = useActs(refresh);
  const sample = useSample(refresh);
  const open = item ?? itemOf({ tab: "themes" });
  const place = useMemo(() => placeOf(open), [open]);
  const [walked, setWalked] = useState<readonly string[]>([]);
  const trail = wayTo(walked, open);
  const body = useRef<HTMLDivElement>(null);

  // A page of its own starts at its beginning, with the keyboard on it.
  const last = useRef(open);
  useEffect(() => {
    if (last.current === open) return;
    last.current = open;
    body.current?.focus({ preventScroll: true });
    for (let up = body.current?.parentElement; up; up = up.parentElement) up.scrollTop = 0;
  }, [open]);
  // A press that takes its own button away, as Accept does, leaves the keyboard nowhere: keep it here.
  useEffect(() => {
    if (notice !== undefined && document.activeElement === document.body) body.current?.focus({ preventScroll: true });
  }, [notice, shown]);
  // `go` keeps one identity for every screen below, and reads the way here when it is pressed.
  const way = useRef(trail);
  useEffect(() => {
    way.current = trail;
  });
  const go = useCallback(
    (next: Place) => {
      setNotice(undefined);
      setWalked("tab" in next ? [itemOf(next)] : [...way.current, itemOf(next)]);
      onOpen(itemOf(next));
    },
    [setNotice, onOpen],
  );
  const leave = () => {
    const back = trail.slice(0, -1);
    setWalked(back);
    onOpen(back.at(-1) ?? itemOf({ tab: "themes" }));
  };
  const back = () => {
    setNotice(undefined);
    leave();
  };
  const say = useCallback((words: string) => setNotice({ words }), [setNotice]);
  const context = useMemo<LogContext | null>(() => (shown === undefined ? null : { shown, act, busy, go, notice: say }), [shown, act, busy, go, say]);
  const onSample = (action: "loadSample" | "clearSample") => void sample(action).then(() => go({ tab: "themes" }), (error) => setNotice({ words: errorText(error), failed: true }));

  if (context === null || shown === undefined)
    return (
      <Screen accent="teal" className="fl-root">
        {failed === undefined ? <Loading /> : <Problem onRetry={refresh}>The log didn’t load.</Problem>}
      </Screen>
    );
  const adding = "add" in place;
  const empty = shown.sources.length === 0 && shown.themes.length === 0 && shown.releases.length === 0;
  const tab = tabOf(place);
  const before = placeOf(trail.at(-2) ?? open);
  const nameOf = (one: Place): string =>
    ("theme" in one ? shown.themes.find((each) => each.id === one.theme)?.title : "customer" in one ? shown.customers.find((each) => each.id === one.customer)?.name : "source" in one ? shown.sources.find((each) => each.id === one.source)?.title : "release" in one ? shown.releases.find((each) => each.id === one.release)?.title : undefined) ??
    TABS.find(([key]) => key === tabOf(one))?.[1] ??
    "Add feedback";
  return (
    <Log.Provider value={context}>
      <Screen accent="teal" className="fl-root fl-log">
        {failed === undefined ? null : <Problem onRetry={refresh}>Workstation isn’t answering. What you see may be out of date.</Problem>}
        {empty && !adding ? (
          <Welcome
            icon={<PluginIcon size={64} />}
            title="Know what customers ask for, and how many"
            actions={
              <>
                <Button look="primary" onClick={() => go({ add: true })}>
                  Add feedback
                </Button>
                <Button look="quiet" onClick={() => onSample("loadSample")}>
                  Show me a sample
                </Button>
              </>
            }
          >
            Paste call notes or load a CSV of tickets. Each request keeps the exact words of your notes and joins a theme, and each customer counts once.
          </Welcome>
        ) : (
          <>
            {shown.sample && !adding ? <SampleNote onRemove={() => onSample("clearSample")}>An invented invoicing product. Your own feedback replaces it.</SampleNote> : null}
            {adding ? null : (
              <nav className="fl-bar" aria-label="Feedback Log">
                <div className="fl-tabs">
                  {TABS.map(([key, name]) => (
                    <button key={key} type="button" className="fl-tab" aria-current={tab === key ? "page" : undefined} onClick={() => go({ tab: key })}>
                      {name}
                      {key === "review" && shown.review.count > 0 ? <span className="fl-badge">{shown.review.count}</span> : key === "releases" && shown.toTell > 0 ? <span className="fl-count" >{shown.toTell} to tell</span> : null}
                    </button>
                  ))}
                </div>
                <Button onClick={() => go({ add: true })}>Add feedback</Button>
              </nav>
            )}
            <div ref={body} tabIndex={-1} className="fl-body" role="region" aria-label={nameOf(place)}>
              {"tab" in place ? null : (
                <button type="button" className="fl-back" onClick={back}>
                  <span aria-hidden="true">←</span> {adding ? "Cancel" : nameOf(before)}
                </button>
              )}
              {adding ? (
                <AddFeedback onDone={() => go({ tab: "review" })} />
              ) : "theme" in place ? (
                <ThemePageView key={place.theme} id={place.theme} onGone={leave} />
              ) : "customer" in place ? (
                <CustomerPageView key={place.customer} id={place.customer} />
              ) : "source" in place ? (
                <SourcePageView key={place.source} id={place.source} at={place.at} onGone={leave} />
              ) : "release" in place ? (
                <ReleasePageView key={place.release} id={place.release} onGone={leave} />
              ) : "check" in place ? (
                <CheckRelease />
              ) : "tab" in place && place.tab === "releases" ? (
                <Releases />
              ) : "tab" in place && place.tab === "review" ? (
                <Review />
              ) : "tab" in place && place.tab === "customers" ? (
                <Customers />
              ) : "tab" in place && place.tab === "sources" ? (
                <Sources />
              ) : (
                <Themes />
              )}
            </div>
          </>
        )}
        <Announce>{notice?.failed ? "" : (notice?.words ?? "")}</Announce>
        {notice === undefined ? null : (
          <div className="fl-notice" data-failed={notice.failed || undefined} role={notice.failed ? "alert" : undefined}>
            <span>{notice.words}</span>
            {notice.undo === undefined ? null : (
              <Button disabled={busy} onClick={() => void act(notice.undo!, "Undone.")}>
                Undo
              </Button>
            )}
            <button type="button" className="fl-close" aria-label="Dismiss" onClick={() => setNotice(undefined)}>
              ×
            </button>
          </div>
        )}
      </Screen>
    </Log.Provider>
  );
}
