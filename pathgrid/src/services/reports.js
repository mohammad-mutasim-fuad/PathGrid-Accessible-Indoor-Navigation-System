/**
 * "Report a problem": visitors tell admins what is wrong on the map.
 *
 *   reports/{auto id}: { building_id, category, message, floor?, node_id?,
 *     place_name?, contact?, page?, status: 'new', created_at (server time) }
 *
 * Anyone may create a report (visitors do not sign in); only admins of the
 * building can read and update it. The rules accept only this exact shape
 * and sizes; the app also limits how many reports one device sends.
 *
 * Pure: no React, no Firebase.
 */

export const REPORTS_COLLECTION = 'reports';

export const REPORT_CATEGORIES = Object.freeze([
  { id: 'directions', label: 'The directions were wrong' },
  { id: 'place', label: 'A place is missing or wrong' },
  { id: 'blocked', label: 'The way was blocked or closed' },
  { id: 'accessibility', label: 'An accessibility problem' },
  { id: 'other', label: 'Something else' },
]);
export const REPORT_STATUSES = Object.freeze([
  { id: 'new', label: 'New' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'resolved', label: 'Resolved' },
]);

export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_CONTACT_LENGTH = 200;
/** Reports one device may send per hour. */
export const REPORTS_PER_HOUR = 3;

export const categoryLabel = (id) => REPORT_CATEGORIES.find((c) => c.id === id)?.label ?? 'Something else';
export const statusLabel = (id) => REPORT_STATUSES.find((s) => s.id === id)?.label ?? 'New';

/** @returns {string[]} user-facing errors */
export const validateReport = ({ category, message, contact }) => {
  const errors = [];
  if (!REPORT_CATEGORIES.some((c) => c.id === category)) errors.push('Choose what kind of problem it is.');
  const text = String(message ?? '').trim();
  if (text.length < 5) errors.push('Describe the problem in a few words.');
  if (text.length > MAX_MESSAGE_LENGTH) errors.push(`Keep it under ${MAX_MESSAGE_LENGTH} characters.`);
  if (String(contact ?? '').trim().length > MAX_CONTACT_LENGTH) errors.push('The contact details are too long.');
  return errors;
};

/**
 * The fields of a new report (the caller adds `created_at`).
 * @param {{ category, message, contact? }} input
 * @param {{ buildingId: string, place?: { id, name, floor }, page?: string }} context
 */
export const buildReport = ({ category, message, contact }, { buildingId, place = null, page = '' }) => ({
  building_id: buildingId,
  category,
  message: String(message).trim().slice(0, MAX_MESSAGE_LENGTH),
  ...(place?.id ? { node_id: place.id, place_name: String(place.name ?? place.id).slice(0, 200) } : {}),
  ...(Number.isInteger(place?.floor) ? { floor: place.floor } : {}),
  ...(String(contact ?? '').trim() ? { contact: String(contact).trim().slice(0, MAX_CONTACT_LENGTH) } : {}),
  ...(page ? { page: String(page).slice(0, 500) } : {}),
  status: 'new',
});

/** True when this device may send another report (`sentAt`: recent send times, ms). */
export const canSendReport = (sentAt, now = Date.now()) => (sentAt ?? []).filter((t) => now - t < 3600000).length < REPORTS_PER_HOUR;

const SENT_KEY = 'pathgrid.reportsSent';

export const loadSentTimes = () => {
  try {
    const value = JSON.parse(window.localStorage.getItem(SENT_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter(Number.isFinite) : [];
  } catch {
    return [];
  }
};

export const recordSent = (now = Date.now()) => {
  try {
    const recent = loadSentTimes().filter((t) => now - t < 3600000);
    window.localStorage.setItem(SENT_KEY, JSON.stringify([...recent, now]));
  } catch {
    // Storage unavailable: the limit only lasts for this visit.
  }
};
