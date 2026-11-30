/** The part of HTMLDialogElement a required-choice dialog needs (lets tests pass a fake). */
export interface ModalLike { open: boolean; showModal(): void }

/**
 * Call from a required-choice dialog's `close` event. Chromium's close watcher lets a repeated
 * Escape close a modal without a (cancelable) `cancel` event, so reopen it while it is still
 * mounted, i.e. while the choice is still pending. Returns true when it reopened.
 */
export function reopenIfPending(dialog: ModalLike | null, mounted: boolean): boolean {
  if (!dialog || !mounted || dialog.open) return false;
  dialog.showModal();
  return true;
}

/** Whether a modal dialog is open; non-modal panels with role="dialog" (the warnings) do not count. */
export function modalOpen(doc: { querySelector(selectors: string): unknown }): boolean {
  return doc.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null;
}
