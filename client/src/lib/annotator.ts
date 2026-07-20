const STORAGE_KEY = "annotator_id";

/**
 * Returns a stable per-browser annotator identifier, creating one on first
 * use. There is no auth in this app, so this stands in for the current user:
 * the backend uses it to reserve queue entries so two annotators never work
 * on the same entry. Open a second browser (or incognito window) to simulate
 * another user.
 */
export function getAnnotatorId(): string {
  let id = localStorage.getItem(STORAGE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(STORAGE_KEY, id);
  }
  return id;
}
