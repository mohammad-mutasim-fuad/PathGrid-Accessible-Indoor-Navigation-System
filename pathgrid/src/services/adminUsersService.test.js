/*
 * adminUsersService with Firebase mocked: accepting invitations at sign-in
 * and the "create an account or invite" decision when adding an admin.
 */
import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword, getAuth, sendPasswordResetEmail, signOut,
} from 'firebase/auth';
import {
  collection, doc, getDoc, getDocs, writeBatch,
} from 'firebase/firestore';
import { addAdmin, loadAdminProfile } from './adminUsersService';

jest.mock('./firebase', () => ({ app: { options: {} }, requireDb: () => ({}) }));
jest.mock('./activityLog', () => ({ logActivity: jest.fn() }));
jest.mock('firebase/app', () => ({ initializeApp: jest.fn(() => ({})), deleteApp: jest.fn(() => Promise.resolve()) }));
jest.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword: jest.fn(),
  getAuth: jest.fn(() => ({})),
  sendEmailVerification: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
  signOut: jest.fn(() => Promise.resolve()),
}));
jest.mock('firebase/firestore', () => ({
  collection: jest.fn((db, name) => ({ name })),
  doc: jest.fn((db, name, id) => ({ path: `${name}/${id}` })),
  getDoc: jest.fn(),
  getDocs: jest.fn(),
  limit: jest.fn(),
  orderBy: jest.fn(),
  query: jest.fn(),
  writeBatch: jest.fn(),
}));

// jsdom has no Web Crypto (browsers do): use Node's for the random password.
beforeAll(() => {
  if (!window.crypto?.getRandomValues) {
    // eslint-disable-next-line global-require
    Object.defineProperty(window, 'crypto', { value: require('crypto').webcrypto, configurable: true });
  }
});

const snap = (data) => ({ exists: () => data !== null, data: () => data, ref: { path: 'ref' } });
let batch;

// CRA resets mock implementations before each test: attach them here.
beforeEach(() => {
  initializeApp.mockReturnValue({});
  deleteApp.mockResolvedValue();
  getAuth.mockReturnValue({});
  signOut.mockResolvedValue();
  collection.mockImplementation((db, name) => ({ name }));
  doc.mockImplementation((db, name, id) => ({ path: `${name}/${id}` }));
  batch = { set: jest.fn(), delete: jest.fn(), commit: jest.fn(() => Promise.resolve()) };
  writeBatch.mockReturnValue(batch);
  getDocs.mockResolvedValue({ docs: [] });
});

const firebaseUser = (overrides = {}) => ({
  uid: 'u1',
  email: 'Ana@Uni.edu',
  emailVerified: true,
  getIdTokenResult: jest.fn().mockResolvedValue({ claims: {} }),
  ...overrides,
});

describe('loadAdminProfile', () => {
  test('an admins entry gives the role', async () => {
    getDoc.mockResolvedValueOnce(snap({ email: 'ana@uni.edu', role: 'editor' }));
    await expect(loadAdminProfile(firebaseUser())).resolves.toEqual({ profile: { uid: 'u1', email: 'ana@uni.edu', role: 'editor' } });
  });

  test('a verified invitee accepts their invitation: admins entry written, invitation deleted, together', async () => {
    getDoc
      .mockResolvedValueOnce(snap(null))
      .mockResolvedValueOnce(snap({ email: 'ana@uni.edu', role: 'editor', invited_by: 'boss@uni.edu' }));
    const result = await loadAdminProfile(firebaseUser());
    expect(result.profile).toEqual({ uid: 'u1', email: 'ana@uni.edu', role: 'editor' });
    expect(batch.set).toHaveBeenCalledWith({ path: 'admins/u1' }, expect.objectContaining({ email: 'ana@uni.edu', role: 'editor', added_by: 'boss@uni.edu' }));
    expect(batch.delete).toHaveBeenCalled();
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  test('an unverified invitee is asked to verify; nobody else is an admin', async () => {
    getDoc.mockResolvedValueOnce(snap(null)).mockResolvedValueOnce(snap({ role: 'editor' }));
    await expect(loadAdminProfile(firebaseUser({ emailVerified: false }))).resolves.toEqual({ profile: null, reason: 'unverified' });
    getDoc.mockResolvedValueOnce(snap(null)).mockResolvedValueOnce(snap(null));
    await expect(loadAdminProfile(firebaseUser())).resolves.toEqual({ profile: null, reason: 'not-admin' });
    expect(batch.commit).not.toHaveBeenCalled();
  });
});

describe('addAdmin', () => {
  test('a new address gets an account, an admins entry and a set-your-password email', async () => {
    createUserWithEmailAndPassword.mockResolvedValue({ user: { uid: 'new-uid' } });
    const result = await addAdmin({ email: ' New@Uni.edu', role: 'editor' }, { email: 'boss@uni.edu' });
    expect(result).toEqual({ status: 'created', email: 'new@uni.edu', uid: 'new-uid' });
    expect(batch.set).toHaveBeenCalledWith({ path: 'admins/new-uid' }, expect.objectContaining({ email: 'new@uni.edu', role: 'editor', added_by: 'boss@uni.edu' }));
    expect(sendPasswordResetEmail).toHaveBeenCalledWith({}, 'new@uni.edu');
  });

  test('an address that already has an account is invited instead', async () => {
    createUserWithEmailAndPassword.mockRejectedValue(Object.assign(new Error('taken'), { code: 'auth/email-already-in-use' }));
    const result = await addAdmin({ email: 'sam@uni.edu', role: 'super' }, { email: 'boss@uni.edu' });
    expect(result).toEqual({ status: 'invited', email: 'sam@uni.edu' });
    expect(batch.set).toHaveBeenCalledWith({ path: 'admin_invites/sam@uni.edu' }, expect.objectContaining({ role: 'super', invited_by: 'boss@uni.edu' }));
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  test('a project without email/password sign-in gets a clear message; duplicates are refused', async () => {
    createUserWithEmailAndPassword.mockRejectedValue(Object.assign(new Error('x'), { code: 'auth/operation-not-allowed' }));
    await expect(addAdmin({ email: 'x@uni.edu', role: 'editor' }, {})).rejects.toThrow(/Email\/password sign-in is turned off/);
    getDocs.mockResolvedValueOnce({ docs: [{ id: 'a1', data: () => ({ email: 'x@uni.edu' }) }] });
    await expect(addAdmin({ email: 'x@uni.edu', role: 'editor' }, {})).rejects.toThrow(/already an admin/);
  });
});
