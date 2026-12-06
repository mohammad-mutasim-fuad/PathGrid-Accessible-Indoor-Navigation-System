/**
 * Admin roles: who may change what. Mirrors firestore.rules, which is what
 * actually enforces it; the UI uses these helpers to show only what works.
 *
 *   super   manages everything, including other admins. Admins created
 *           before roles existed (no `role`) and accounts with the
 *           `admin: true` custom claim are super admins.
 *   editor  edits only buildings and campuses whose `editors` list holds
 *           their uid; may create buildings and campuses (listing
 *           themselves); cannot delete them, change editors or manage
 *           admins.
 *
 * Pure: no React, no Firebase.
 */

export const ROLE_SUPER = 'super';
export const ROLE_EDITOR = 'editor';
export const ROLES = Object.freeze([ROLE_SUPER, ROLE_EDITOR]);

export const ROLE_LABELS = Object.freeze({
  [ROLE_SUPER]: 'Super admin',
  [ROLE_EDITOR]: 'Editor',
});

export const ROLE_DESCRIPTIONS = Object.freeze({
  [ROLE_SUPER]: 'Manages every building and campus, and other admins.',
  [ROLE_EDITOR]: 'Edits only the buildings and campuses assigned to them, and ones they create.',
});

export const roleLabel = (role) => ROLE_LABELS[role] ?? ROLE_LABELS[ROLE_SUPER];

/** "Ana@Uni.edu " -> "ana@uni.edu" */
export const normalizeEmail = (email) => String(email ?? '').trim().toLowerCase();

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isValidEmail = (email) => EMAIL_PATTERN.test(normalizeEmail(email)) && normalizeEmail(email).length <= 320;

/**
 * The signed-in admin's profile, or null when the account is not an admin.
 * @param {{ uid: string, email?: string }} user
 * @param {object|null} adminDoc - admins/{uid} data, or null
 * @param {object} [claims] - ID token claims
 * @returns {{ uid, email, role: 'super'|'editor' }|null}
 */
export const adminProfile = (user, adminDoc, claims = {}) => {
  if (!user?.uid) return null;
  const email = normalizeEmail(user.email);
  if (claims?.admin === true) return { uid: user.uid, email, role: ROLE_SUPER };
  if (!adminDoc) return null;
  return { uid: user.uid, email, role: adminDoc.role === ROLE_EDITOR ? ROLE_EDITOR : ROLE_SUPER };
};

export const isSuperAdmin = (profile) => profile?.role === ROLE_SUPER;

/** True when `profile` may edit `item` (a building or campus document). */
export const canEditItem = (profile, item) => Boolean(profile) && (
  isSuperAdmin(profile)
  || (profile.role === ROLE_EDITOR && Array.isArray(item?.editors) && item.editors.includes(profile.uid))
);

/** The `editors` a new building or campus should get from its creator. */
export const creatorEditors = (profile) => (profile?.role === ROLE_EDITOR ? [profile.uid] : []);

/**
 * Checks "Add admin" input against current admins and pending invitations.
 * @returns {string[]} errors
 */
export const validateNewAdmin = ({ email, role }, { admins = [], invites = [] } = {}) => {
  const errors = [];
  const normalized = normalizeEmail(email);
  if (!isValidEmail(normalized)) errors.push('Enter a valid email address.');
  if (!ROLES.includes(role)) errors.push('Choose a role.');
  if (admins.some((admin) => normalizeEmail(admin.email) === normalized)) errors.push(`${normalized} is already an admin.`);
  if (invites.some((invite) => normalizeEmail(invite.email) === normalized)) errors.push(`${normalized} has already been invited.`);
  return errors;
};

/**
 * What each admin edits, for the Admins page:
 * uid -> { buildings: string[], campuses: string[] } (names).
 */
export const assignmentsByAdmin = (buildings = [], campuses = []) => {
  const result = new Map();
  const add = (uid, kind, name) => {
    if (!result.has(uid)) result.set(uid, { buildings: [], campuses: [] });
    result.get(uid)[kind].push(name);
  };
  buildings.forEach((b) => (b.editors ?? []).forEach((uid) => add(uid, 'buildings', b.building_name ?? b.building_id)));
  campuses.forEach((c) => (c.editors ?? []).forEach((uid) => add(uid, 'campuses', c.campus_name ?? c.campus_id)));
  return result;
};
