import type { Attachment } from 'svelte/attachments';

/**
 * Shows a `<dialog>` modally while `open`: focus stays inside and goes back to the opener when
 * it closes, and Escape and a press on the backdrop call `onClose`. `setShown(true)` runs as it
 * opens and `setShown(false)` a frame after it closed: Chromium hands the focus back as the
 * dialog closes, but until the next frame has rendered, removing the element that had the focus
 * leaves the field it went back to unable to take typed text. So the content stays until then.
 * The dialog needs no padding, so a press on the dialog element itself is on the backdrop.
 */
export const modal =
  (
    open: boolean,
    onClose: () => void,
    setShown: (shown: boolean) => void,
  ): Attachment<HTMLDialogElement> =>
  (dialog) => {
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
    if (open) setShown(true);
    const onClosed = () => {
      requestAnimationFrame(() => {
        setTimeout(() => {
          if (!dialog.open) setShown(false);
        });
      });
    };
    const onCancel = (event: Event) => {
      event.preventDefault();
      onClose();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === dialog) onClose();
    };
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', onClosed);
    dialog.addEventListener('pointerdown', onPointerDown);
    return () => {
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', onClosed);
      dialog.removeEventListener('pointerdown', onPointerDown);
    };
  };
