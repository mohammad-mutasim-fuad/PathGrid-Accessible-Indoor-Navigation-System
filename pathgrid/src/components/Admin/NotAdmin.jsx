import { useState } from 'react';
import {
  LoaderCircle, LogOut, MailCheck, RefreshCw, ShieldAlert,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAdminAuth } from './AdminAuthContext';
import { BUTTON, ErrorNotice } from './AdminUi';
import { getCurrentFirebaseUser } from '../../services/authService';

/**
 * Shown to signed-in accounts that are not admins: explains why, offers
 * email verification when an invitation is waiting for a verified address,
 * and lets the person check again or sign out.
 */
export default function NotAdmin() {
  const {
    user, notAdminReason, notAdminError, recheck, signOut,
  } = useAdminAuth();
  const navigate = useNavigate();
  const [state, setState] = useState({ status: 'idle', message: '' });

  const run = async (status, task, done) => {
    setState({ status, message: '' });
    try {
      await task();
      setState({ status: 'done', message: done });
    } catch (error) {
      setState({ status: 'error', message: error?.message ?? 'Something went wrong.' });
    }
  };

  const sendEmail = () => run('sending', async () => {
    const { sendVerification } = await import('../../services/adminUsersService');
    await sendVerification(getCurrentFirebaseUser());
  }, `A verification link was sent to ${user?.email}. Open it, then choose “Check again”.`);

  const busy = state.status === 'sending' || state.status === 'checking';

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-lg space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
          <ShieldAlert aria-hidden="true" className="h-6 w-6 text-amber-700" />
          {notAdminReason === 'unverified' ? 'Verify your email to continue' : 'This account is not an admin'}
        </h1>
        <p className="text-sm text-slate-700">
          {`You are signed in as ${user?.email ?? 'an unknown account'}.`}
        </p>
        {notAdminReason === 'unverified' && (
          <p className="text-sm text-slate-700">
            You have been invited as an admin. For security, the invitation can only be accepted from a verified email address.
          </p>
        )}
        {notAdminReason === 'not-admin' && (
          <p className="text-sm text-slate-700">
            Ask a super admin to add this email address on their Admins page, then choose “Check again”.
          </p>
        )}
        {notAdminReason === 'error' && <ErrorNotice message={`Your admin access could not be checked: ${notAdminError}`} />}

        <div className="flex flex-wrap gap-2">
          {notAdminReason === 'unverified' && (
            <button type="button" onClick={sendEmail} disabled={busy} className={BUTTON.primary}>
              {state.status === 'sending' ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <MailCheck aria-hidden="true" className="h-4 w-4" />}
              Send verification email
            </button>
          )}
          <button
            type="button"
            onClick={() => run('checking', recheck, '')}
            disabled={busy}
            className={BUTTON.secondary}
          >
            {state.status === 'checking' ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <RefreshCw aria-hidden="true" className="h-4 w-4" />}
            Check again
          </button>
          <button
            type="button"
            onClick={async () => {
              await signOut();
              navigate('/admin/login', { replace: true });
            }}
            disabled={busy}
            className={BUTTON.secondary}
          >
            <LogOut aria-hidden="true" className="h-4 w-4" />
            Sign out
          </button>
        </div>
        {state.status === 'done' && state.message && <p role="status" className="text-sm font-medium text-emerald-800">{state.message}</p>}
        {state.status === 'error' && <ErrorNotice message={state.message} />}
      </div>
    </main>
  );
}
