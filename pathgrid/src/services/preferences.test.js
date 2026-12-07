import {
  applyDisplayPreferences, DEFAULT_PREFERENCES, loadPreferences, PREFERENCES_KEY, savePreferences,
} from './preferences';

const memoryStorage = (initial = {}) => {
  const data = { ...initial };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }, data };
};

test('defaults when nothing, or something unreadable, is saved', () => {
  expect(loadPreferences(memoryStorage())).toEqual(DEFAULT_PREFERENCES);
  expect(loadPreferences(memoryStorage({ [PREFERENCES_KEY]: '{oops' }))).toEqual(DEFAULT_PREFERENCES);
  expect(loadPreferences(null)).toEqual(DEFAULT_PREFERENCES);
});

test('saved choices are read back; unknown keys and wrong types are ignored', () => {
  const storage = memoryStorage();
  savePreferences({ ...DEFAULT_PREFERENCES, largeText: true }, storage);
  expect(loadPreferences(storage).largeText).toBe(true);
  storage.setItem(PREFERENCES_KEY, JSON.stringify({ fewerTurns: 'yes', admin: true, highContrast: true }));
  expect(loadPreferences(storage)).toEqual({ ...DEFAULT_PREFERENCES, highContrast: true });
});

test('a blocked storage does not throw', () => {
  const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  expect(loadPreferences(blocked)).toEqual(DEFAULT_PREFERENCES);
  expect(() => savePreferences(DEFAULT_PREFERENCES, blocked)).not.toThrow();
});

test('display options become attributes on the page root', () => {
  const root = document.createElement('html');
  applyDisplayPreferences({ largeText: true, highContrast: true }, root);
  expect(root).toHaveAttribute('data-text-size', 'large');
  expect(root).toHaveAttribute('data-contrast', 'high');
  applyDisplayPreferences({ largeText: false, highContrast: false }, root);
  expect(root).not.toHaveAttribute('data-text-size');
  expect(root).not.toHaveAttribute('data-contrast');
});
