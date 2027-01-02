/** This browser's preferences: the theme and the sidebar. Nothing else StageZero stores is one. */
export const THEME_KEY = 'stagezero.theme';
export const SIDEBAR_KEY = 'stagezero.sidebar';
/** The selected domain. Where the operator is, not a preference: a reset leaves it. */
export const DOMAIN_KEY = 'stagezero.domain';

const listeners = new Set<() => void>();

/** Notified after the stored choices are gone, so what is on screen goes back to the defaults too. */
export function onPreferencesReset(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function resetPreferences(): void {
  try {
    localStorage.removeItem(THEME_KEY);
    localStorage.removeItem(SIDEBAR_KEY);
  } catch { /* storage unavailable: nothing was kept */ }
  document.documentElement.setAttribute('data-theme', 'dark');
  listeners.forEach((l) => l());
}
