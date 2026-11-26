/**
 * One duration format for the Markdown report and the web app: "850 ms", "12.3 s", "9.3 min",
 * "1.5 h". The value is rounded first and the unit chosen after, so 999.6 ms is "1 s" and
 * 59 990 ms is "1 min", never "1000 ms" or "60 s". One decimal, no trailing zero.
 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "unknown";
  const whole = Math.round(ms);
  if (whole < 1000) return `${whole} ms`;
  const tenth = (value: number) => (Math.round(value) / 10).toString();
  const seconds = Math.round(ms / 100) / 10;
  if (seconds < 60) return `${tenth(ms / 100)} s`;
  const minutes = Math.round(ms / 6000) / 10;
  if (minutes < 60) return `${tenth(ms / 6000)} min`;
  return `${tenth(ms / 360_000)} h`;
}
