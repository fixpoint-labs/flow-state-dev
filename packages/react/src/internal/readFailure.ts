// FIX-2774, FIX-2775 D2.
/**
 * Why a read failed, in the words the screen shows: one rule for `useView`
 * and `useResource`, so a Retry note reads the same whichever hook it sits on.
 */
import { ClientHttpError } from "@flow-state-dev/client";
import { errorText } from "@flow-state-dev/contracts/helpers";

/** Why a read failed: the server's reason, and its HTTP status when it answered one. */
export type ViewReadFailure = { message: string; httpStatus?: number };

/** What a failed read says, and the status when the client's own error carries one. */
export function failureOf(error: unknown): ViewReadFailure {
  return { message: errorText(error), ...(error instanceof ClientHttpError ? { httpStatus: error.status } : {}) };
}
