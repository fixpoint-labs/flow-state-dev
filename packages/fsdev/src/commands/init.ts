/**
 * `fsdev init [--trust]`: trust the repository fsdev runs in, so it reads the
 * repository's own keys (`.flow-state/.env` and the `.env.local` walk-up).
 *
 * Trust is the repository's (`trustRoot`: the git root, or the working folder
 * outside one), granted only by confirmation: a yes on a terminal, or
 * `--trust`. Without either it stays untrusted. The confirmation is the app
 * kit's one (`confirmTrust`), the same an app's `init` asks. fsdev reads no kit
 * settings, so it grants over no kits.
 */
import { createInterface } from "node:readline/promises";
import type { Command } from "commander";
import { confirmTrust } from "@flow-state-dev/app/host";
import { cliAction } from "../cli-options";
import { trustRoot } from "../load-keys";

/** Options for {@link executeInitCommand}. */
export interface InitCommandOptions {
  /** `--trust`: confirmed on the command line. */
  trust?: boolean;
  /** Override the working directory (defaults to process.cwd()). For tests. */
  cwd?: string;
  /** Ask the operator. Default: on a terminal, a prompt; else none, and the folder stays untrusted. */
  prompt?: (question: string) => Promise<string>;
}

/** Registers the `init` subcommand on the given commander program. */
export function registerInitCommand(program: Command): void {
  program
    .command("init")
    .description("Trust this repository, so fsdev reads its .flow-state/.env and .env.local files")
    .option("--trust", "Trust it without asking (needed where there is no terminal to ask on)")
    .action(cliAction(async (options: InitCommandOptions) => {
      await executeInitCommand(options);
    }));
}

/** Ask, then grant trust to the repository holding `cwd`, or leave it untrusted. */
export async function executeInitCommand(options: InitCommandOptions = {}): Promise<void> {
  const root = trustRoot(options.cwd ?? process.cwd());
  await confirmTrust({
    workingRoot: root,
    kits: [],
    trust: options.trust === true,
    prompt: options.prompt ?? terminalPrompt(),
    trustCommand: `fsdev init --trust (in ${root})`,
    write: (line) => process.stderr.write(`${line}\n`),
  });
}

function terminalPrompt(): ((question: string) => Promise<string>) | undefined {
  if (process.stdin.isTTY !== true || process.stderr.isTTY !== true) return undefined;
  return async (question) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  };
}
