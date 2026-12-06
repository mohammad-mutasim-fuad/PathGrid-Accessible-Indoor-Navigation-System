/**
 * Activity log: who changed what (roadmap: admin roles).
 *
 * Every admin write in dbService also appends one entry to `activity`, in
 * the same batch or transaction, so the change and its log entry are saved
 * together or not at all:
 *
 *   activity/{auto id}: { uid, email, action, target, summary, at }
 *
 * The rules only accept entries written in the caller's own name with the
 * server time, and nobody can edit or delete them. Only super admins read
 * the log (Admins page).
 */
import { collection, doc, serverTimestamp } from 'firebase/firestore';

export const ACTIVITY_COLLECTION = 'activity';

const clip = (value, max) => String(value ?? '').slice(0, max);

/** The entry fields for `user` (pure; `at` is filled in by the caller). */
export const activityFields = (user, { action, target, summary }) => ({
  uid: user.uid,
  email: (user.email ?? '').toLowerCase(),
  action: clip(action, 60),
  target: clip(target, 200),
  summary: clip(summary, 500),
});

/*
 * The signed-in admin, set by authService on every auth change. Kept here
 * (instead of importing firebase/auth) so the public map bundle, which
 * shares dbService, does not include Firebase Auth.
 */
let currentUser = null;

/** Called by authService: { uid, email } of the signed-in admin, or null. */
export const setActivityUser = (user) => {
  currentUser = user?.uid ? { uid: user.uid, email: user.email ?? '' } : null;
};

/**
 * Adds an activity entry to `writer` (a WriteBatch or Transaction).
 * Does nothing when nobody is signed in (the write itself will then be
 * refused by the rules anyway).
 *
 * @param {import('firebase/firestore').WriteBatch|import('firebase/firestore').Transaction} writer
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {{ action: string, target: string, summary: string }} entry
 */
export const logActivity = (writer, firestore, entry) => {
  const user = currentUser;
  if (!user) return;
  writer.set(doc(collection(firestore, ACTIVITY_COLLECTION)), {
    ...activityFields(user, entry),
    at: serverTimestamp(),
  });
};
