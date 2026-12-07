/**
 * Visitor preferences kept on the device: route options (besides
 * wheelchair mode, which the page manages) and display options.
 *
 * Display options are applied as attributes on <html> (see index.css):
 *   data-text-size="large"  - the whole interface 25% larger
 *   data-contrast="high"    - grey text and icons darkened
 *
 * Storage can be missing or blocked (private windows), so every access is
 * guarded and defaults are used instead.
 */
export const PREFERENCES_KEY = 'pathgrid.preferences';

export const DEFAULT_PREFERENCES = Object.freeze({
  avoidStairs: false,
  fewerTurns: false,
  largeText: false,
  highContrast: false,
});

const browserStorage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/** Saved preferences merged over the defaults (unknown or non-boolean values ignored). */
export const loadPreferences = (storage = browserStorage()) => {
  try {
    const saved = JSON.parse(storage?.getItem(PREFERENCES_KEY) ?? 'null');
    if (!saved || typeof saved !== 'object') return { ...DEFAULT_PREFERENCES };
    return Object.fromEntries(Object.entries(DEFAULT_PREFERENCES)
      .map(([key, fallback]) => [key, typeof saved[key] === 'boolean' ? saved[key] : fallback]));
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
};

export const savePreferences = (preferences, storage = browserStorage()) => {
  try {
    storage?.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // Not saved (storage full or blocked); the choice still applies for this visit.
  }
};

/** Sets or clears the display attributes on <html>. */
export const applyDisplayPreferences = (preferences, root = document.documentElement) => {
  if (preferences.largeText) root.setAttribute('data-text-size', 'large');
  else root.removeAttribute('data-text-size');
  if (preferences.highContrast) root.setAttribute('data-contrast', 'high');
  else root.removeAttribute('data-contrast');
};
