import { CORE_VERSION } from "@ftd/core";
import { Command } from "commander";

export function createProgram(): Command {
  return new Command()
    .name("flaky-test-detective")
    .description("Collect CI test reports into a bundle for Flaky Test Detective.")
    .version(CORE_VERSION);
}
