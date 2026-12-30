/** Deletes are saved at once and there is no undo, so every one asks first. */
export function confirmDelete(what: string, remove: () => void): void {
  if (window.confirm(`Delete ${what}? This cannot be undone.`)) remove();
}
