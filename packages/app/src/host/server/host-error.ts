/**
 * The app host's refusal: a message for the operator and the exit code a
 * command stops with. fsdev's `CliError` extends it, so fsdev's commands and an
 * app's CLI print and exit on the host's refusals the same way.
 */

/** Bad input or a server that couldn't start: exit 3, as fsdev's config errors. */
export const EXIT_CONFIG_ERROR = 3;

/** A refusal the host raises before or while it starts: printed as is, then the process exits with `exitCode`. */
export class AppHostError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = EXIT_CONFIG_ERROR,
  ) {
    super(message);
    this.name = "AppHostError";
  }
}
