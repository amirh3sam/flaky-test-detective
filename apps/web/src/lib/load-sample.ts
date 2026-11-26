import type { Collected } from "./collect";

/** Same origin only: the CSP has `connect-src 'self'`, and sample files are static. */
export const SAMPLE_BASE = "/sample/";

/**
 * Fetches a bundled sample zip and hands it over as if the user had dropped it, so the normal
 * import path (read, worker, unzip, analyze) runs unchanged.
 */
export async function loadSample(
  zipName: string,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<Collected> {
  let response: Response;
  try {
    response = await fetcher(`${SAMPLE_BASE}${zipName}`, { signal: signal ?? null });
  } catch {
    throw new Error("The sample data could not be loaded. Check your connection and try again.");
  }
  if (!response.ok) {
    throw new Error(`The sample data could not be loaded (HTTP ${response.status}).`);
  }
  const blob = await response.blob();
  return {
    files: [{ file: new File([blob], zipName, { type: "application/zip" }), path: zipName }],
    ignored: 0,
    notes: [],
    unreadable: [],
  };
}
