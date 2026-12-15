/**
 * Shared commander option helpers for the fsdev CLI commands.
 *
 * Flat module alongside `exit-codes.ts` / `load-config.ts`. Extracted so the
 * repeatable-option accumulator lives in one place rather than being copied into
 * each command (`run` / `dev` / `chat` / `serve`), and the action wrapper that
 * maps a thrown error to an exit code lives in one place too.
 */
import { AppHostError } from "@flow-state-dev/app/host";
import { EXIT_INTERNAL_ERROR } from "./exit-codes";
import { errorText } from "@flow-state-dev/core/helpers";

/** Commander accumulator for repeatable options (e.g. `--flow-dir`, `--dotenv`). */
export function collectValues(value: string, previous: string[] | undefined): string[] {
  return (previous ?? []).concat(value);
}

/**
 * Wrap a command's `.action` body: a thrown `CliError`, or the app host's
 * `AppHostError` it extends, prints its message and
 * sets its exit code; anything else prints "Unexpected error" and exits with
 * `EXIT_INTERNAL_ERROR`.
 */
export function cliAction<TArgs extends unknown[]>(
  fn: (...args: TArgs) => Promise<void>,
): (...args: TArgs) => Promise<void> {
  return async (...args: TArgs) => {
    try {
      await fn(...args);
    } catch (err) {
      if (err instanceof AppHostError) {
        process.stderr.write(err.message + "\n");
        process.exitCode = err.exitCode;
        return;
      }
      process.stderr.write(`Unexpected error: ${errorText(err)}\n`);
      process.exitCode = EXIT_INTERNAL_ERROR;
    }
  };
}
