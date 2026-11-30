/**
 * Copies `value` to the clipboard and reports whether it worked.
 *
 * The async clipboard API is tried first. In-app browsers (iMessage,
 * Instagram, WhatsApp) often lack it or reject it, so the fallback selects the
 * text in `field`, the read-only input already showing it, and uses the older
 * copy command. When both fail the text is left selected, so the writer can
 * copy it by hand.
 */
export async function copyText(value: string, field: HTMLInputElement | null): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to selecting the text.
  }
  if (!field) return false;
  field.focus({ preventScroll: true });
  field.select();
  // iOS ignores select() on read-only inputs without an explicit range.
  field.setSelectionRange(0, field.value.length);
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  }
}
