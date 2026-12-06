import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
} from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { isFirebaseConfigured } from '../../services/firebase';
import {
  DEMO_ADMIN_PROFILE,
  DEMO_ADMIN_USER,
  endDemoSession,
  getCurrentFirebaseUser,
  hasDemoSession,
  signInAdmin,
  signOutAdmin,
  startDemoSession,
  subscribeToAuthChanges,
} from '../../services/authService';
import { resetDemoAdminRepository } from '../../services/adminService';
import { AdminLoading } from './AdminUi';
import NotAdmin from './NotAdmin';
import { isSuperAdmin } from '../../services/adminRoles';

const AdminAuthContext = createContext(null);

const initialState = () => {
  if (hasDemoSession()) return { status: 'signedIn', user: { ...DEMO_ADMIN_USER }, profile: { ...DEMO_ADMIN_PROFILE } };
  return { status: isFirebaseConfigured ? 'loading' : 'signedOut', user: null, profile: null };
};

/** Loads the role of the signed-in account (and accepts a pending invitation). */
const resolveProfile = async (user) => {
  const firebaseUser = getCurrentFirebaseUser();
  if (!firebaseUser || firebaseUser.uid !== user.uid) return { status: 'signedOut', user: null, profile: null };
  try {
    const { loadAdminProfile } = await import('../../services/adminUsersService');
    const { profile, reason } = await loadAdminProfile(firebaseUser);
    if (profile) return { status: 'signedIn', user, profile };
    return {
      status: 'notAdmin', user, profile: null, reason,
    };
  } catch (error) {
    return {
      status: 'notAdmin', user, profile: null, reason: 'error', error: error?.message ?? 'Unknown error.',
    };
  }
};

/**
 * Provides the admin session: { status: 'loading'|'signedIn'|'notAdmin'|'signedOut',
 * user, profile ({ uid, email, role }), isSuper, signIn, signOut, enterDemo,
 * recheck }. 'notAdmin' = signed in, but the account has no admin role.
 */
export function AdminAuthProvider({ children }) {
  const [state, setState] = useState(initialState);

  useEffect(() => {
    if (!isFirebaseConfigured) return undefined;
    let current = 0;
    return subscribeToAuthChanges(
      (user) => {
        current += 1;
        const run = current;
        if (!user) {
          setState({ status: 'signedOut', user: null, profile: null });
          return;
        }
        setState((previous) => (previous.user?.uid === user.uid && previous.profile ? previous : { status: 'loading', user, profile: null }));
        resolveProfile(user).then((next) => {
          if (run === current) setState(next);
        });
      },
      () => setState({ status: 'signedOut', user: null, profile: null }),
    );
  }, []);

  const signIn = useCallback(async (email, password) => {
    const user = await signInAdmin(email, password);
    const next = await resolveProfile(user);
    setState(next);
    return user;
  }, []);

  /** Checks the account again (after verifying the email or being invited). */
  const recheck = useCallback(async () => {
    const firebaseUser = getCurrentFirebaseUser();
    if (!firebaseUser) return;
    await firebaseUser.reload();
    await firebaseUser.getIdToken(true);
    setState(await resolveProfile({ ...state.user, uid: firebaseUser.uid }));
  }, [state.user]);

  const enterDemo = useCallback(() => {
    const user = startDemoSession();
    setState({ status: 'signedIn', user, profile: { ...DEMO_ADMIN_PROFILE } });
  }, []);

  const isDemo = state.user?.isDemo === true;

  const signOut = useCallback(async () => {
    if (isDemo) {
      endDemoSession();
      resetDemoAdminRepository();
    } else {
      await signOutAdmin();
    }
    setState({ status: 'signedOut', user: null, profile: null });
  }, [isDemo]);

  const value = useMemo(() => ({
    status: state.status,
    user: state.user,
    profile: state.profile,
    isSuper: isSuperAdmin(state.profile),
    notAdminReason: state.reason ?? null,
    notAdminError: state.error ?? null,
    isDemo,
    signIn,
    signOut,
    enterDemo,
    recheck,
  }), [state, isDemo, signIn, signOut, enterDemo, recheck]);

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export const useAdminAuth = () => {
  const context = useContext(AdminAuthContext);
  if (!context) throw new Error('useAdminAuth must be used inside <AdminAuthProvider>.');
  return context;
};

/**
 * Route guard: renders children for signed-in admins, otherwise redirects to
 * /admin/login and remembers where the user was heading.
 */
export function RequireAdmin({ children }) {
  const { status } = useAdminAuth();
  const location = useLocation();

  if (status === 'loading') return <AdminLoading label="Checking your session…" />;
  if (status === 'notAdmin') return <NotAdmin />;
  if (status !== 'signedIn') {
    return <Navigate to="/admin/login" replace state={{ from: location }} />;
  }
  return children;
}
