/** `session-prompts tui`: run the interactive terminal UI until the user quits. */
import { runApp } from "tui";

import type { OpContext } from "../core/operations.ts";
import { createTuiApp } from "./app.ts";

export async function runTui(options: { ctx?: OpContext; confirmTimeout?: number } = {}): Promise<number> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write("session-prompts tui needs an interactive terminal. Use the CLI instead: session-prompts list\n");
    return 2;
  }
  let stop: (code: number) => void = () => {};
  const app = runApp(createTuiApp({ ctx: options.ctx, confirmTimeout: options.confirmTimeout, onQuit: (code) => stop(code) }));
  stop = (code) => app.exit(code);
  // done() takes over Ctrl+C and restores the terminal before settling.
  return await app.done();
}
