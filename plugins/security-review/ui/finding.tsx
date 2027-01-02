/** One finding: what state it is in and why, the one next step, its evidence, and its history. */
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Announce, Button, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import type { Held } from "./api";
import { appAddress, checkOf, type Finding, groupOf, guardOf, type Is, liveFor, LOOKS_FIXED_NOTE, MOST, Refused, requestFor, SEVERITIES, type Severity, soundsRisky, STATE_WORDS, taskFor } from "./rules";
import { Copy } from "./copy";
import { Said } from "./said";
import { entryWords, foundWords, modelName, moment, SEVERITY_WORDS } from "./words";
import { giveToCoder, useCoder, useTasks } from "./work";

export function FindingPage({ held, finding, links, onBack, backTo = "All findings", onOpen }: { held: Held; finding: Finding; links: WorkstationLinks; onBack: (() => void) | undefined; backTo?: string; onOpen: (id: string) => void }) {
  const { state, because, again } = held.standing.get(finding.id)!;
  const check = checkOf(finding.check);
  const seen = held.seen[finding.id];
  const title = useRef<HTMLHeadingElement>(null);
  // Where there is little space the list went away with the press, so the keyboard moves here.
  useEffect(() => {
    if (onBack !== undefined) title.current?.focus();
    // Only as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const open = state === "confirmed" || state === "unconfirmed" || state === "looksFixed";
  const live = liveFor(finding) !== null && (open || state === "fixed");
  // Exactly one filled button: what moves this finding on.
  const last = finding.log.findLast((entry) => entry.do === "tested" && entry.sent !== null);
  const sent = last !== undefined;
  const next = state === "unconfirmed" && again === null && last?.do === "tested" && last.sent?.result === "yes" ? "real" : state === "looksFixed" && again === null ? "mark" : (again !== null && !(live && sent)) || (state === "looksFixed" && !live) ? "test" : live && (finding.probe !== null || sent) && (again !== null || state === "unconfirmed" || state === "looksFixed") ? "live" : state === "confirmed" ? "fix" : null;
  const guard = guardOf(finding);
  const alike = held.register.findings.filter((one) => one.id !== finding.id && one.check === finding.check && ["open", "again"].includes(groupOf(held.standing.get(one.id)!)));
  const gone = seen !== undefined && seen.line === null;
  const say = useNews(finding, STATE_WORDS[state], because);
  const back = () => title.current?.focus();
  const request = live ? <Live key="live" held={held} finding={finding} main={next === "live"} /> : null;
  const fix = open || state === "fixed" ? <Fix key="fix" held={held} finding={finding} links={links} main={next === "fix"} /> : null;
  return (
    <article className="sr-finding" aria-labelledby={`${finding.id}-title`}>
      {onBack === undefined ? null : (
        <Button look="quiet" className="sr-back" onClick={onBack}>
          {backTo}
        </Button>
      )}
      <header>
        <div className="sr-tags">
          <span className="sr-state" data-state={state}>
            {again !== null && state === "fixed" ? "Was fixed" : again !== null && state === "looksFixed" ? "Looked fixed" : STATE_WORDS[state]}
          </span>
          {state === "looksFixed" && again === null ? <span className="sr-quiet">{LOOKS_FIXED_NOTE}</span> : null}
          <label className="sr-pick">
            <span className="wsp-hidden">Severity</span>
            <select value={finding.severity} onChange={(event) => void held.edit({ do: "severity", id: finding.id, severity: event.target.value as Severity })}>
              {SEVERITIES.map((one) => (
                <option key={one} value={one}>
                  {SEVERITY_WORDS[one]} severity
                </option>
              ))}
            </select>
          </label>
          <span className="sr-quiet">SR-{finding.n}</span>
        </div>
        <h2 id={`${finding.id}-title`} ref={title} tabIndex={-1}>
          {finding.title}
        </h2>
        <p className="sr-because">
          <Said>{because}</Said>
        </p>
        {again === null ? null : (
          <p className="sr-again">
            {again} {next === "live" ? "Send the request again." : finding.quote === "" ? "Look for the file again." : "Read the code again."}
          </p>
        )}
        <Announce>{say}</Announce>
      </header>

      {finding.quote === "" ? (
        <Part title="The file">
          <p>
            <code>{finding.path}</code>
          </p>
        </Part>
      ) : (
        <Part title={gone ? "The code when it was found" : "The code"}>
          {gone ? <p className="sr-quiet">These lines aren’t in the file any more.</p> : null}
          <Code path={finding.path} line={seen?.line ?? null} text={finding.quote} />
        </Part>
      )}
      {guard !== null && (state === "fixed" || state === "looksFixed") ? (
        <Part title="What closed it">
          <Code path={guard.path} line={null} text={guard.quote} />
        </Part>
      ) : null}
      <Part title="Why it matters">
        <p>
          <Said>{finding.why}</Said>
        </p>
      </Part>
      <Steps held={held} finding={finding} next={next} onDone={back} />
      {next === "fix" ? [fix, request] : [request, fix]}
      {finding.steps.length === 0 ? null : (
        <Part title="See it yourself">
          <ol>
            {finding.steps.map((step, at) => (
              <li key={at}>
                <Said>{step}</Said>
              </li>
            ))}
          </ol>
        </Part>
      )}
      {alike.length === 0 ? null : (
        <Part title="Open findings of the same kind">
          <p className="sr-quiet">Some may be the same hole seen from another file. After a fix, look at these too.</p>
          <ul className="sr-alike">
            {alike.map((one) => (
              <li key={one.id}>
                <button type="button" className="sr-link" onClick={() => onOpen(one.id)}>
                  {one.title}
                </button>{" "}
                <span className="sr-quiet">{one.path}</span>
              </li>
            ))}
          </ul>
        </Part>
      )}
      <Part title="Where this comes from">
        <p>
          {foundWords(finding)}, under “{check.name}” (
          <a href={`https://cwe.mitre.org/data/definitions/${check.cwe}.html`} target="_blank" rel="noreferrer">
            CWE-{check.cwe}
          </a>
          ).
          <Said>{finding.second === null ? "" : ` ${modelName(finding.second.by)} tried to knock it down and ${{ holds: "couldn’t", wrong: "did", unsure: "couldn’t tell" }[finding.second.says]}: ${finding.second.why}`}</Said>
        </p>
        {finding.second?.guard ? <Code path={finding.second.guard.path} line={null} text={finding.second.guard.quote} /> : null}
      </Part>
      <History finding={finding} />
    </article>
  );
}

/** What changed about a finding while it is open, for a screen reader. */
function useNews(finding: Finding, state: string, because: string): string {
  const first = useRef(finding.log.length);
  return finding.log.length > first.current ? `${state}. ${because}` : "";
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="sr-part">
      <h3>{title}</h3>
      {children}
    </section>
  );
}
/** The first line came without its indent, so take what the others share off them too. */
function level(text: string): string {
  const [first, ...rest] = text.split("\n");
  const shared = Math.min(...rest.filter((line) => line.trim() !== "").map((line) => line.length - line.trimStart().length));
  return Number.isFinite(shared) ? [first, ...rest.map((line) => line.slice(shared))].join("\n") : text;
}
function Code({ path, line, text }: { path: string; line: number | null; text: string }) {
  return (
    <figure className="sr-code">
      <figcaption>
        <span>
          {path}
          {line === null ? "" : `, line ${line}`}
        </span>
        <Copy look="quiet" text={() => `${path}${line === null ? "" : `:${line}`}`}>
          Copy path
        </Copy>
      </figcaption>
      <pre tabIndex={0}>
        {level(text).split("\n").map((one, at) => (
          <span key={at}>
            {line === null ? null : <i aria-hidden="true">{line + at}</i>}
            {one}
            {"\n"}
          </span>
        ))}
      </pre>
    </figure>
  );
}

/** The user's own decisions, and the test. */
function Steps({ held, finding, next, onDone }: { held: Held; finding: Finding; next: string | null; /** The pressed button went away: a place for the keyboard. */ onDone: () => void }) {
  const { state, again } = held.standing.get(finding.id)!;
  const [saying, setSaying] = useState<"not" | "accepted">();
  const [why, setWhy] = useState("");
  const decide = async (is: Is, words = "") => {
    const done = await held.edit({ do: "decide", id: finding.id, is, why: words, hash: held.seen[finding.id]?.hash ?? "" });
    if (done) onDone();
    return done;
  };
  // The question is about the address the review read, not one the user typed in.
  const asked = finding.log.findLast((entry) => entry.do === "tested" && entry.sent !== null);
  const testing = held.testing === finding.id;
  const closed = state === "not" || state === "accepted";
  if (saying !== undefined)
    return (
      <form
        className="sr-why"
        onSubmit={(event) => {
          event.preventDefault();
          void decide(saying, why).then((done) => done && (setSaying(undefined), setWhy("")));
        }}
      >
        <label htmlFor={`${finding.id}-why`}>{saying === "not" ? "Why isn’t it a problem? The report shows this, and later reviews won’t raise it again." : "Why is the risk acceptable? The report shows this."}</label>
        <textarea id={`${finding.id}-why`} className="wsp-field" rows={2} maxLength={MOST.why} autoFocus value={why} onChange={(event) => setWhy(event.target.value)} />
        <div>
          <Button type="submit" look="primary" disabled={why.trim() === ""}>
            {saying === "not" ? "Not a problem" : "Accept the risk"}
          </Button>
          <Button
            look="quiet"
            onClick={() => {
              setSaying(undefined);
              onDone();
            }}
          >
            Cancel
          </Button>
        </div>
      </form>
    );
  return (
    <div className="sr-steps">
      {closed || held.sample || (state === "aside" && again === null) ? null : (
        <Button look={next === "test" ? "primary" : undefined} aria-disabled={held.testing !== undefined || undefined} onClick={() => held.testing === undefined && held.test(finding.id, null)}>
          {finding.quote === "" ? "Look for the file again" : testing ? "Reading the code…" : "Read the code again"}
        </Button>
      )}
      {state === "unconfirmed" || state === "aside" ? <Button look={next === "real" ? "primary" : undefined} onClick={() => void decide("real")}>{next === "real" && finding.check === "signin" && asked?.do === "tested" && asked.sent?.chosen === false ? "Yes, it should be private" : "It’s real"}</Button> : null}
      {state === "looksFixed" || ((state === "confirmed" || state === "unconfirmed") && held.seen[finding.id]?.hash !== finding.hash) ? <Button look={next === "mark" ? "primary" : undefined} onClick={() => void decide("fixed")}>Mark fixed</Button> : null}
      {state === "unconfirmed" || state === "confirmed" || state === "aside" ? (
        <Button look="quiet" onClick={() => setSaying("not")}>
          Not a problem
        </Button>
      ) : null}
      {state === "confirmed" || state === "unconfirmed" ? (
        <Button look="quiet" onClick={() => setSaying("accepted")}>
          Accept the risk
        </Button>
      ) : null}
      {closed || state === "fixed" || state === "looksFixed" ? (
        <Button look={closed ? undefined : "quiet"} onClick={() => void decide("open")}>
          Open it again
        </Button>
      ) : null}
      {held.sample ? <span className="sr-quiet">In your own project, a model can read the code again here.</span> : null}
    </div>
  );
}

/** The live request: where the app answers, the exact request, and a press that sends it once. */
function Live({ held, finding, main }: { held: Held; finding: Finding; main: boolean }) {
  const kind = liveFor(finding)!;
  const { app } = held.register;
  const [address, setAddress] = useState("");
  const [mine, setMine] = useState(false);
  const [refused, setRefused] = useState<string>();
  const [path, setPath] = useState(finding.probe?.path ?? "/");
  const [param, setParam] = useState(finding.probe?.param ?? "");
  const needsParam = kind === "unescaped" || kind === "redirect";
  const [known, setKnown] = useState(finding.probe !== null);
  if (!known)
    return (
      <Part title="Show it with a live request">
        <p>The review saw no address that a plain GET request, sent without signing in, can use to show this. If you know one, you can try it.</p>
        <div className="sr-steps">
          <Button onClick={() => setKnown(true)}>Enter an address</Button>
        </div>
      </Part>
    );
  if (app === null)
    return (
      <Part title="Show it with a live request">
        <p>A harmless GET request to your own app may show whether this is real. It is sent without signing in, and you see it first.</p>
        <form
          className="sr-app"
          onSubmit={(event) => {
            event.preventDefault();
            try {
              const origin = appAddress(address);
              if (new URL(origin).port === location.port && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) throw new Refused("That’s Workstation itself. Give the address of your own app.");
              setRefused(undefined);
              void held.edit({ do: "app", app: origin });
            } catch (error) {
              if (!(error instanceof Refused)) throw error;
              setRefused(error.message);
            }
          }}
        >
          <label htmlFor={`${finding.id}-app`}>Where does your app answer on this computer?</label>
          <input id={`${finding.id}-app`} className="wsp-field" placeholder="localhost:3000" autoComplete="off" spellCheck={false} value={address} onChange={(event) => setAddress(event.target.value)} aria-describedby={refused === undefined ? undefined : `${finding.id}-app-no`} aria-invalid={refused !== undefined || undefined} />
          <label className="sr-check">
            <input type="checkbox" checked={mine} onChange={(event) => setMine(event.target.checked)} />
            This is my own app, running here for testing
          </label>
          {refused === undefined ? null : (
            <p role="alert" id={`${finding.id}-app-no`} className="sr-no">
              {refused}
            </p>
          )}
          <Button type="submit" look={main ? "primary" : undefined} disabled={!mine || address.trim() === ""}>
            Use this address
          </Button>
        </form>
      </Part>
    );
  const probe = { path: path.trim(), param: param.trim() };
  let request: ReturnType<typeof requestFor> | undefined;
  let why: string | undefined;
  try {
    request = requestFor(kind, app, probe);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    why = error.message;
  }
  const last = finding.log.reduce<Extract<Finding["log"][number], { do: "tested" }>[]>((all, entry) => (entry.do === "tested" && entry.sent !== null ? [...all, entry] : all), []);
  const before = last.length > 1 ? last.findLast((entry, at) => at < last.length - 1 && entry.sent!.result !== last.at(-1)!.sent!.result) : undefined;
  const send = async () => {
    if (finding.probe?.path !== probe.path || finding.probe.param !== probe.param) if (!(await held.edit({ do: "probe", id: finding.id, probe }))) return;
    held.test(finding.id, request!.url);
  };
  const testing = held.testing === finding.id;
  // An answer that doesn't show the hole is good news only when it closed it.
  const closed = ["fixed", "looksFixed"].includes(held.standing.get(finding.id)!.state);
  return (
    <Part title="Show it with a live request">
      <div className="sr-request">
        <div className="sr-request-fields">
          <label>
            <span>Path</span>
            <input className="wsp-field" spellCheck={false} autoComplete="off" value={path} onChange={(event) => setPath(event.target.value)} />
          </label>
          {needsParam ? (
            <label className="sr-param">
              <span>Parameter</span>
              <input className="wsp-field" spellCheck={false} autoComplete="off" value={param} onChange={(event) => setParam(event.target.value)} />
            </label>
          ) : null}
        </div>
        {request === undefined ? (
          <p className="sr-no">{why}</p>
        ) : (
          <>
            <code className="sr-url">
              GET {request.url}
              {request.origin === null ? null : (
                <>
                  <br />
                  Origin: {request.origin}
                </>
              )}
              {request.then === null ? null : (
                <>
                  <br />
                  Then, if that answers: GET {request.then}
                </>
              )}
              {request.also.map((other) => (
                <Fragment key={other}>
                  <br />
                  Then, if that is refused: GET {other}
                </Fragment>
              ))}
            </code>
            <p className="sr-quiet">
              {request.expects}
              {kind === "signin" ? "" : " An address that needs a sign-in shows nothing here."}
            </p>
            {soundsRisky(path) ? <p className="sr-no">This address sounds like it changes something. Send it only if that is fine on your test app.</p> : null}
          </>
        )}
        <div className="sr-steps">
          <Button look={main ? "primary" : undefined} disabled={request === undefined} aria-disabled={held.testing !== undefined || undefined} onClick={() => held.testing === undefined && void send()}>
            {testing ? "Sending…" : last.length === 0 ? "Send request" : "Send request again"}
          </Button>
          <Button look="quiet" onClick={() => void held.edit({ do: "app", app: null })}>
            Change the address
          </Button>
        </div>
      </div>
      {last.length === 0 ? null : (
        <dl className="sr-answers">
          {before === undefined ? null : <AnswerOf name="Before" entry={before} closed={false} />}
          <AnswerOf name={before === undefined ? "Last answer" : "Now"} entry={last.at(-1)!} closed={closed} />
        </dl>
      )}
    </Part>
  );
}
function AnswerOf({ name, entry, closed }: { name: string; closed: boolean; entry: Extract<Finding["log"][number], { do: "tested" }> }) {
  const { answer, says, result } = entry.sent!;
  return (
    <div data-result={result === "no" && !closed ? undefined : result}>
      <dt>
        {name} <span>{moment(entry.at)}</span>
      </dt>
      <dd>
        <code>{answer}</code>
        <span>{says}</span>
      </dd>
    </div>
  );
}

/** What to change, and somebody to change it. */
function Fix({ held, finding, links, main }: { held: Held; finding: Finding; links: WorkstationLinks; main: boolean }) {
  const client = useClient();
  const coder = useCoder();
  const handed = finding.log.findLast((entry) => entry.do === "handed");
  const { tasks, read } = useTasks(handed !== undefined);
  const task = handed?.do === "handed" ? tasks.get(handed.task) : undefined;
  const [looking, setLooking] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string>();
  const { state } = held.standing.get(finding.id)!;
  let work: ReturnType<typeof taskFor> | undefined;
  try {
    work = taskFor(finding, held.seen[finding.id]?.line ?? null);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
  }
  const give = async () => {
    if (coder?.ready !== true || work === undefined) return;
    setSending(true);
    setFailed(undefined);
    try {
      const id = await giveToCoder(client, coder, work);
      await held.edit({ do: "handed", id: finding.id, task: id });
      setLooking(false);
    } catch (error) {
      setFailed(`${coder.name} didn’t get it. ${errorText(error)}`);
    }
    setSending(false);
  };
  const busy = task !== undefined && !["done", "failed", "cancelled"].includes(task.status);
  return (
    <Part title="Suggested fix">
      <p>
        <Said>{finding.fix}</Said>
      </p>
      {task === undefined ? null : (
        <p className="sr-task">
          {busy ? (task.waits ? "The coder is waiting for you. " : "A coder has this. ") : task.status === "done" ? "The coder finished. Bring the change into your folder, restart your app, then come back and test it. " : "The coder’s task ended without finishing. "}
          <button type="button" className="sr-link" onClick={() => links.openTask({ sessionId: task.ownerSessionId, taskId: task.id })}>
            Open the task
          </button>
        </p>
      )}
      {failed === undefined ? null : (
        <p role="alert" className="sr-no">
          {failed}
        </p>
      )}
      {state === "fixed" || busy ? null : held.sample ? (
        <p className="sr-quiet">In your own project, you can give this to a coder from here.</p>
      ) : coder === undefined ? null : work === undefined ? (
        <p className="sr-quiet">This file’s name can’t go into instructions safely. Change it yourself, then come back and test it.</p>
      ) : !coder.ready ? (
        <div className="sr-steps">
          <Copy look={main ? "primary" : undefined} text={() => work.goal}>
            Copy instructions
          </Copy>
          <span className="sr-quiet">For your own editor or coding agent. No coder is ready in Workstation.</span>
        </div>
      ) : looking ? (
        <div className="sr-give">
          <p>
            {coder.name} gets exactly this. It carries none of the code or the finding’s own words, so nothing in a file can steer the task. The change stays on a branch on this computer. No pull request is opened, because it would show the open hole to everyone who can read the repository.
          </p>
          <blockquote>
            <strong>{work.title}</strong>
            {work.goal.split("\n\n").map((text) => (
              <p key={text}>{text}</p>
            ))}
          </blockquote>
          <div className="sr-steps">
            <Button look="primary" autoFocus disabled={sending} onClick={() => void give()}>
              {sending ? `Giving it to ${coder.name}…` : "Start the task"}
            </Button>
            <Button look="quiet" onClick={() => setLooking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="sr-steps">
          {/* An old list can lack the task a coder is at work on. */}
          <Button look={main ? "primary" : undefined} disabled={handed !== undefined && !read} onClick={() => setLooking(true)}>
            Give it to {coder.name}
          </Button>
          <Copy look="quiet" text={() => work.goal}>
            Copy instructions
          </Copy>
        </div>
      )}
    </Part>
  );
}

function History({ finding }: { finding: Finding }) {
  return (
    <Part title="History">
      <ol className="sr-history">
        <li>
          <time>{moment(finding.at)}</time>
          <span>{foundWords(finding)}</span>
        </li>
        {finding.log.map((entry, at) => {
          const { what, more } = entryWords(entry);
          return (
            <li key={at}>
              <time>{moment(entry.at)}</time>
              <span>
                {what}
                {more === "" ? null : <small>{more}</small>}
              </span>
            </li>
          );
        })}
      </ol>
    </Part>
  );
}
