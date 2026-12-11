/**
 * Puts `text` on the clipboard; true when it worked. Falls back to a selected hidden field for
 * pages without the async clipboard (plain http, as on a tailnet address).
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator.clipboard === 'object') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection route.
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.select();
  try {
    // Deprecated, but the only way to copy where the async clipboard is missing.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}
