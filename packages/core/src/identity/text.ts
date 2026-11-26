/** Runs of whitespace (including line breaks and non-breaking spaces) become one space; ends trimmed. */
export const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

/** File paths use forward slashes everywhere, so a Windows run and a Linux run give one ID. */
export const toPosixPath = (path: string): string =>
  collapse(path.replaceAll("\\", "/")).replace(/^(?:\.\/)+/, "");

/** Playwright and jest-junit join describe titles with " › "; spacing around it varies by config. */
export const normalizeTitleSeparators = (text: string): string =>
  collapse(text).replace(/ ?› ?/g, " › ");

// A leading "[TC-101]" style tag: uppercase key, dash, number, then a space. Cucumber teams add
// these to scenario names; the tag is metadata, not part of the test's identity.
const TAG = /^\[[A-Z][A-Z0-9]*-\d+\] +/;
// Cucumber only (outline rows "#1.2: pickle name"): stripTag is called for no other producer.
const TAG_AFTER_ROW = /(#\d+\.\d+: )\[[A-Z][A-Z0-9]*-\d+\] +/;

/** Removes a leading ticket tag, also the one repeated after an outline row ("#1.2: [TC-5] ..."). */
export const stripTag = (text: string): string =>
  text.replace(TAG, "").replace(TAG_AFTER_ROW, "$1");
