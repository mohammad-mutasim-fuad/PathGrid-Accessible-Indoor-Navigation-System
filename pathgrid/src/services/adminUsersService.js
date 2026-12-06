/**
 * Admin accounts, roles, editor assignments and the activity log (Firestore
 * + Firebase Auth). The rules in firestore.rules decide what each call may
 * do; super admins can do all of it.
 *
 * Adding an admin by email:
 *  - no account yet  -> an account is created with a random password in a
 *                       separate, throw-away Auth instance (the super admin
 *                       stays signed in), admins/{uid} is written, and
 *                       Firebase emails the person a link to set their own
 *                       password (which also proves the address is theirs)
 *  - account exists  -> admin_invites/{email} is written; the person
 *                       becomes an admin the next time they sign in with a
 *                       verified email address (acceptInvite)
 */
import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword, getAuth, sendEmailVerification, sendPasswordResetEmail, signOut,
} from 'firebase/auth';
import {
  collection, doc, getDoc, getDocs, limit, orderBy, query, writeBatch,
} from 'firebase/firestore';
import { app, requireDb } from './firebase';
import { logActivity } from './activityLog';
import {
  adminProfile, normalizeEmail, roleLabel, ROLES, validateNewAdmin,
} from './adminRoles';

export const ADMINS_COLLECTION = 'admins';
export const INVITES_COLLECTION = 'admin_invites';
export const ACTIVITY_LIMIT = 50;

const now = () => new Date().toISOString();

const randomPassword = () => {
  const bytes = new Uint8Array(24);
  window.crypto.getRandomValues(bytes);
  return `${btoa(String.fromCharCode(...bytes))}Aa1!`;
};

/**
 * The signed-in user's admin profile ({ uid, email, role }), accepting a
 * pending invitation first if there is one for their verified email.
 * Resolves to { profile } or { profile: null, reason: 'unverified'|'not-admin' }.
 *
 * @param {import('firebase/auth').User} user - the Firebase user
 */
export const loadAdminProfile = async (user) => {
  const firestore = requireDb();
  const token = await user.getIdTokenResult();
  const adminSnap = await getDoc(doc(firestore, ADMINS_COLLECTION, user.uid));
  const profile = adminProfile(user, adminSnap.exists() ? adminSnap.data() : null, token.claims);
  if (profile) return { profile };

  const email = normalizeEmail(user.email);
  if (!email) return { profile: null, reason: 'not-admin' };
  if (!user.emailVerified) {
    // An invitation can only be accepted from a verified address.
    const invite = await getDoc(doc(firestore, INVITES_COLLECTION, email)).catch(() => null);
    return { profile: null, reason: invite?.exists() ? 'unverified' : 'not-admin' };
  }
  const invite = await getDoc(doc(firestore, INVITES_COLLECTION, email));
  if (!invite.exists()) return { profile: null, reason: 'not-admin' };
  const { role } = invite.data();
  const batch = writeBatch(firestore);
  batch.set(doc(firestore, ADMINS_COLLECTION, user.uid), {
    email,
    role,
    ...(invite.data().invited_by ? { added_by: invite.data().invited_by } : {}),
    added_at: now(),
  });
  batch.delete(invite.ref);
  await batch.commit();
  return { profile: adminProfile(user, { role }) };
};

/** Emails the signed-in user a link to verify their address. */
export const sendVerification = (user) => sendEmailVerification(user);

/** All admins: [{ uid, email, role, added_by?, added_at? }] (super admins only). */
export const listAdmins = async () => {
  const snap = await getDocs(collection(requireDb(), ADMINS_COLLECTION));
  return snap.docs.map((d) => ({ uid: d.id, ...d.data(), role: d.data().role === 'editor' ? 'editor' : 'super' }));
};

/** Pending invitations: [{ email, role, invited_by?, invited_at? }]. */
export const listInvites = async () => {
  const snap = await getDocs(collection(requireDb(), INVITES_COLLECTION));
  return snap.docs.map((d) => ({ email: d.id, ...d.data() }));
};

/** Creates an account in an isolated Auth instance; resolves to its uid. */
const createAccount = async (email) => {
  const provisioning = initializeApp(app.options, `pathgrid-provisioning-${Date.now()}`);
  try {
    const auth = getAuth(provisioning);
    const credential = await createUserWithEmailAndPassword(auth, email, randomPassword());
    await signOut(auth);
    return credential.user.uid;
  } finally {
    await deleteApp(provisioning).catch(() => {});
  }
};

/**
 * Adds an admin by email (see the module comment).
 * @param {{ email: string, role: 'super'|'editor' }} input
 * @param {{ email: string }} actor - the super admin doing it
 * @returns {Promise<{ status: 'created'|'invited', email: string, uid?: string }>}
 */
export const addAdmin = async ({ email, role }, actor) => {
  const firestore = requireDb();
  const normalized = normalizeEmail(email);
  const errors = validateNewAdmin({ email: normalized, role }, { admins: await listAdmins(), invites: await listInvites() });
  if (errors.length > 0) throw new Error(errors.join(' '));

  let uid = null;
  try {
    uid = await createAccount(normalized);
  } catch (error) {
    if (error?.code === 'auth/operation-not-allowed') {
      throw new Error('Email/password sign-in is turned off for this Firebase project. Turn it on under Authentication > Sign-in method.');
    }
    if (error?.code !== 'auth/email-already-in-use') throw error;
  }

  const batch = writeBatch(firestore);
  if (uid) {
    batch.set(doc(firestore, ADMINS_COLLECTION, uid), {
      email: normalized, role, added_by: normalizeEmail(actor?.email), added_at: now(),
    });
    logActivity(batch, firestore, { action: 'admin.add', target: normalized, summary: `Added as ${roleLabel(role)}` });
  } else {
    batch.set(doc(firestore, INVITES_COLLECTION, normalized), {
      email: normalized, role, invited_by: normalizeEmail(actor?.email), invited_at: now(),
    });
    logActivity(batch, firestore, { action: 'admin.invite', target: normalized, summary: `Invited as ${roleLabel(role)}` });
  }
  await batch.commit();

  if (uid) {
    await sendPasswordResetEmail(getAuth(app), normalized);
    return { status: 'created', email: normalized, uid };
  }
  return { status: 'invited', email: normalized };
};

const assertRole = (role) => {
  if (!ROLES.includes(role)) throw new TypeError(`Unknown role "${role}".`);
};

export const updateAdminRole = async (admin, role) => {
  assertRole(role);
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.update(doc(firestore, ADMINS_COLLECTION, admin.uid), { role });
  logActivity(batch, firestore, { action: 'admin.role', target: admin.email, summary: `Role changed to ${roleLabel(role)}` });
  await batch.commit();
};

/** Takes away admin access (the person keeps their sign-in account). */
export const removeAdmin = async (admin) => {
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.delete(doc(firestore, ADMINS_COLLECTION, admin.uid));
  logActivity(batch, firestore, { action: 'admin.remove', target: admin.email, summary: 'Admin access removed' });
  await batch.commit();
};

export const cancelInvite = async (email) => {
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.delete(doc(firestore, INVITES_COLLECTION, normalizeEmail(email)));
  logActivity(batch, firestore, { action: 'admin.invite.cancel', target: normalizeEmail(email), summary: 'Invitation cancelled' });
  await batch.commit();
};

const setEditors = async (collectionName, id, editors, label) => {
  const firestore = requireDb();
  const unique = [...new Set(editors)];
  const batch = writeBatch(firestore);
  batch.update(doc(firestore, collectionName, id), { editors: unique });
  logActivity(batch, firestore, {
    action: `${label}.editors`, target: id, summary: `Editors set (${unique.length})`,
  });
  await batch.commit();
};

/** Sets who (admin uids) may edit a building besides super admins. */
export const setBuildingEditors = (buildingId, editors) => setEditors('buildings', buildingId, editors, 'building');
/** Sets who may edit a campus besides super admins. */
export const setCampusEditors = (campusId, editors) => setEditors('campuses', campusId, editors, 'campus');

/** The latest activity entries, newest first: [{ id, uid, email, action, target, summary, at: Date|null }]. */
export const listActivity = async (max = ACTIVITY_LIMIT) => {
  const snap = await getDocs(query(collection(requireDb(), 'activity'), orderBy('at', 'desc'), limit(max)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), at: d.data().at?.toDate?.() ?? null }));
};
