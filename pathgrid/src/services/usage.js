/**
 * Anonymous usage numbers: what visitors search for, what they cannot
 * find, which routes fail, and which signs get scanned. Counts only.
 *
 *   usage_counts/{building}__{day}__{metric}__{keyId}:
 *     { building_id, day: "YYYY-MM-DD", metric, key, count }
 *
 * Nothing identifies a visitor: no account, device id or time of day. Search
 * text that looks personal (an email address or phone number) is never
 * recorded. Each device counts a given thing once per visit.
 *
 * Pure: no React, no Firebase.
 */
import { localDay } from './closures';

export const USAGE_COLLECTION = 'usage_counts';

export const USAGE_METRICS = Object.freeze({
  search: 'Searches that found a place',
  search_empty: 'Searches that found nothing',
  route: 'Routes found',
  route_failed: 'Routes that could not be found',
  navigation: 'Navigation started',
  qr_scan: 'QR signs scanned',
});
export const MAX_KEY_LENGTH = 60;
const MAX_TERM_LENGTH = 40;

/** Search text as counted: lower case, single spaces. */
export const normalizeTerm = (text) => String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Short, and not something personal (an email address or phone number). */
export const isRecordableTerm = (term) => term.length >= 2 && term.length <= MAX_TERM_LENGTH
  && !term.includes('@') && !/\d[\d\s-]{6,}\d/.test(term);

/** Document-id-safe form of a key ("cse 101" -> "cse-101"). */
export const keyId = (key) => String(key).toLowerCase().replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_KEY_LENGTH) || '_';

export const usageDocId = (buildingId, day, metric, key) => `${buildingId}__${day}__${metric}__${keyId(key)}`;

/**
 * The counter to add 1 to, or null when nothing should be recorded.
 * @returns {null | { id, building_id, day, metric, key }}
 */
export const usageEvent = (buildingId, metric, key = 'all', now = new Date()) => {
  if (!buildingId || !(metric in USAGE_METRICS)) return null;
  let value = String(key ?? 'all');
  if (metric === 'search' || metric === 'search_empty') {
    value = normalizeTerm(value);
    if (!isRecordableTerm(value)) return null;
  }
  value = value.slice(0, MAX_KEY_LENGTH);
  const day = localDay(now);
  return {
    id: usageDocId(buildingId, day, metric, value), building_id: buildingId, day, metric, key: value,
  };
};

/** First day ("YYYY-MM-DD") of the last `days` days, today included. */
export const sinceDay = (days, now = new Date()) => {
  const start = new Date(now);
  start.setDate(start.getDate() - (days - 1));
  return localDay(start);
};

/**
 * Totals and top lists for the admin Usage page.
 *
 * @param {{ metric, key, count, day }[]} rows
 * @param {(nodeId: string) => string} [placeName] - names for node ids
 */
export const summarizeUsage = (rows, placeName = (id) => id) => {
  const totals = Object.fromEntries(Object.keys(USAGE_METRICS).map((metric) => [metric, 0]));
  const byKey = Object.fromEntries(Object.keys(USAGE_METRICS).map((metric) => [metric, new Map()]));
  (rows ?? []).forEach(({ metric, key, count }) => {
    if (!(metric in totals) || !Number.isFinite(count)) return;
    totals[metric] += count;
    byKey[metric].set(key, (byKey[metric].get(key) ?? 0) + count);
  });
  const top = (metric, label = (key) => key, limit = 10) => [...byKey[metric].entries()]
    .sort((a, b) => (b[1] - a[1]) || String(a[0]).localeCompare(String(b[0])))
    .slice(0, limit)
    .map(([key, count]) => ({ key, label: label(key), count }));
  const routeLabel = (key) => {
    const [from, to] = String(key).split('>');
    return `${placeName(from)} → ${placeName(to)}`;
  };
  return {
    totals,
    topSearches: top('search'),
    emptySearches: top('search_empty'),
    failedRoutes: top('route_failed', routeLabel),
    qrScans: top('qr_scan', placeName),
  };
};

/**
 * Records each thing at most once per visit (page session) per device.
 *
 * @param {(event: object) => Promise<void>} send - writes one counter (+1)
 * @param {Set<string>} [seen] - ids already counted in this visit
 * @returns {(buildingId: string, metric: string, key?: string) => void}
 */
export const createUsageRecorder = (send, seen = new Set()) => (buildingId, metric, key) => {
  const event = usageEvent(buildingId, metric, key);
  if (!event || seen.has(event.id)) return;
  seen.add(event.id);
  Promise.resolve()
    .then(() => send(event))
    // Usage numbers must never disturb a visitor (offline, blocked, rules).
    .catch(() => {});
};
