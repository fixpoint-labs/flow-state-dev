/**
 * `useSubmit`: a button's or a form's call that holds its controls while it
 * runs and keeps a refusal to show. Wraps any async call (an adapter's, a
 * client's); `useAction` is the hook for sending one flow action.
 */
import { useRef, useState, type FormEvent } from "react";
import { errorText } from "@flow-state-dev/contracts/helpers";

/** What `useSubmit` returns. */
export interface Submit<A extends unknown[]> {
  /** `true` while the action runs. Bind it to the controls' `disabled`, so a second click can't send it twice. */
  busy: boolean;
  /** The last refusal's message, or `undefined`. Cleared when the action runs again. */
  error: string | undefined;
  /** Runs the action. Pass the form event, if any, to prevent its default; never throws. A call while one runs does nothing. */
  submit: (event: FormEvent | undefined, ...args: A) => Promise<void>;
}

/**
 * A form's submit, or a button's, that runs `action`, holding the controls while
 * it runs and keeping a refusal to show instead of throwing. Show `error` next
 * to the controls, so a refused call never looks like it worked.
 */
export function useSubmit<A extends unknown[]>(action: (...args: A) => Promise<void>): Submit<A> {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Held synchronously: a second call before React re-renders `busy` must not run the action again.
  const running = useRef(false);
  const submit = async (event: FormEvent | undefined, ...args: A) => {
    event?.preventDefault();
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action(...args);
    } catch (err) {
      setError(errorText(err));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { error, busy, submit };
}
