// The only place the app imports @ftd/core from. The side-effect import comes first so zod is
// switched to its no-eval mode before any core schema is built (strict CSP, see DECISIONS).
import "@ftd/core/strict-csp";

export * from "@ftd/core";
