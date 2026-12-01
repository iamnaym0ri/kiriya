// A drawing in progress survives closing the game (or the app): it's kept on this phone until it's
// posted. Storage can be missing or full (private mode); then drafts simply aren't kept.
const PREFIX = "kiriya-duo-draft:";
const KEEP_DAYS = 14;

export function loadDraft(key) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    const draft = raw ? JSON.parse(raw) : null;
    return Array.isArray(draft?.strokes) ? draft : null;
  } catch {
    return null;
  }
}

export function saveDraft(key, value) {
  try {
    if (!value?.strokes?.length) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify({ ...value, at: Date.now() }));
  } catch {
    // No room or no storage: the drawing just isn't kept.
  }
}

export function dropDraft(key) {
  try {
    localStorage.removeItem(PREFIX + key);
    // Tidy drafts nobody came back to.
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const name = localStorage.key(i);
      if (!name?.startsWith(PREFIX)) continue;
      const at = JSON.parse(localStorage.getItem(name) ?? "null")?.at ?? 0;
      if (Date.now() - at > KEEP_DAYS * 86_400_000) localStorage.removeItem(name);
    }
  } catch {
    // Nothing to tidy.
  }
}
