import type { AnalysisResult } from "./core";

/**
 * The newest analysis shown on `/`, kept in memory only. It lives as long as the tab does (client-side
 * navigation keeps it, a reload clears it), so "Open full report" works even when this browser
 * cannot save data. Saved data in IndexedDB stays the source of truth after a reload.
 */
let latest: AnalysisResult | undefined;

export const setSessionResult = (result: AnalysisResult | undefined): void => {
  latest = result;
};

export const getSessionResult = (): AnalysisResult | undefined => latest;

/**
 * Set while the in-memory result is a bundled sample (FR-10): it was never saved, and edits to it
 * must not touch saved data. Holds the sample's label, or undefined for the user's own reports.
 */
let sampleLabel: string | undefined;

export const setSessionSample = (label: string | undefined): void => {
  sampleLabel = label;
};

export const getSessionSample = (): string | undefined => sampleLabel;
