#!/usr/bin/env node
import { CommanderError } from "commander";
import { createProgram } from "./program";

try {
  await createProgram().parseAsync();
} catch (error) {
  if (error instanceof CommanderError) process.exit(error.exitCode);
  // No stack, message or path: an I/O message can name a folder in the user's home.
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  process.stderr.write(`error: ${typeof code === "string" ? code : "ERROR"} unexpected failure\n`);
  process.exit(3);
}
