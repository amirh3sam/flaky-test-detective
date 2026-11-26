/** Browser-only side of export. Nothing here makes a network request. */

/** True when the text reached the clipboard; false when there is no clipboard API or it refused. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export const REVOKE_AFTER_MS = 60_000;

/** Blob + object URL + a temporary `<a download>`; the URL is revoked right after the click. */
export function downloadText(filename: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // Firefox and Safari can start reading the blob after click() returns, so keep the URL for a minute.
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}
