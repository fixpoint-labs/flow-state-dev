/**
 * Commander program definition for the fsdev CLI.
 */
import { Command } from "commander";
import { registerBenchmarkCommand } from "./commands/benchmark";
import { registerBlockCommand } from "./commands/block";
import { registerChatCommand } from "./commands/chat";
import { registerDevCommand } from "./commands/dev";
import { registerGenCommand } from "./commands/gen";
import { registerInitCommand } from "./commands/init";
import { registerRunCommand } from "./commands/run";
import { registerServeCommand } from "./commands/serve";
import { registerUiCommand } from "./commands/ui";
import { registerWorktreesCommand } from "./commands/worktrees";

export const program = new Command();

program
  .name("fsdev")
  .description("@flow-state-dev CLI — run, inspect, and scaffold flows")
  .version("0.0.0");

registerBlockCommand(program);
registerChatCommand(program);
registerDevCommand(program);
registerGenCommand(program);
registerInitCommand(program);
registerRunCommand(program);
registerServeCommand(program);
registerUiCommand(program);
registerWorktreesCommand(program);
registerBenchmarkCommand(program);
