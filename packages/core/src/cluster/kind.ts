import type { ClusterKind } from "../model/types";

/**
 * Checked in this order; the first match wins. Case-insensitive. Documented in DECISIONS "Failure clusters".
 * The order is intentional and pinned in tests: `AssertionError: element not visible` is a locator
 * problem, `did not time out` is a timeout, `expected 503 status` is an assertion.
 */
export const KIND_RULES: readonly { kind: Exclude<ClusterKind, "other">; pattern: RegExp }[] = [
  {
    kind: "timeout",
    pattern:
      /\btime[d-]? ?out\b|\bTimeout\b|TimeoutException|deadline exceeded|exceeded.{0,20}timeout/i,
  },
  {
    kind: "locator",
    pattern:
      /\blocator\b|NoSuchElement|StaleElementReference|ElementNotInteractable|ElementClickIntercepted|unable to locate element|element (?:was )?not (?:found|visible|clickable|interactable)|strict mode violation|\bgetBy[A-Z]\w*\(/i,
  },
  {
    kind: "network",
    pattern:
      /\bE(?:CONN\w*|NOTFOUND|AI_AGAIN|TIMEDOUT|PIPE)\b|socket (?:hang up|closed|timeout)|SocketException|connection (?:reset|refused|closed|aborted)|UnknownHost|net::ERR_|\b429\b|too many requests|(?:HTTP|status(?: code)?|received|returned|response)\W{0,8}5\d\d\b|\b50[0234] (?:bad gateway|service unavailable|gateway time-?out)|internal server error|bad gateway|service unavailable/i,
  },
  {
    kind: "assertion",
    pattern:
      /AssertionError|AssertionFailedError|\bassert(?:ion)?s?\b|\bexpect\(|\.to[A-Z]\w*\(|\bexpected\b/i,
  },
];

export function errorKind(text: string): ClusterKind {
  for (const { kind, pattern } of KIND_RULES) if (pattern.test(text)) return kind;
  return "other";
}
