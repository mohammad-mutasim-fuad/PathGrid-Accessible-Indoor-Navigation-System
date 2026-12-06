import {
  useCallback, useEffect, useId, useMemo, useState,
} from 'react';
import {
  History, LoaderCircle, MailPlus, ShieldCheck, Trash, UserPlus, UsersRound, X,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import {
  BUTTON, Card, ErrorNotice, INPUT, PageHeader,
} from './AdminUi';
import { describeFirestoreError, formatTimestamp } from '../../services/adminService';
import {
  assignmentsByAdmin, normalizeEmail, ROLE_DESCRIPTIONS, ROLE_EDITOR, ROLE_SUPER, roleLabel, ROLES, validateNewAdmin,
} from '../../services/adminRoles';

const messageOf = (error) => (error?.code ? describeFirestoreError(error) : error?.message ?? 'Something went wrong.');

function AddAdminForm({ admins, invites, onAdded }) {
  const { addAdmin, mode } = useAdminData();
  const ids = { email: useId(), role: useId(), roleHint: useId() };
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(ROLE_EDITOR);
  const [state, setState] = useState({ status: 'idle', message: '' });

  const submit = async (event) => {
    event.preventDefault();
    const errors = validateNewAdmin({ email, role }, { admins, invites });
    if (errors.length > 0) {
      setState({ status: 'error', message: errors.join(' ') });
      return;
    }
    setState({ status: 'saving', message: '' });
    try {
      const result = await addAdmin({ email, role });
      setEmail('');
      setState({
        status: 'done',
        message: result.status === 'created'
          ? `Added ${result.email} as ${roleLabel(role)}. ${mode === 'demo' ? 'In demo mode no email is sent.' : 'Firebase has emailed them a link to set their password.'}`
          : `${result.email} already has an account, so they were invited as ${roleLabel(role)}. They become an admin the next time they sign in with a verified email address.`,
      });
      onAdded();
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    }
  };

  const saving = state.status === 'saving';

  return (
    <Card title="Add an admin" icon={UserPlus}>
      <form onSubmit={submit} noValidate className="space-y-4 text-sm">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={ids.email} className="mb-1 block font-medium text-slate-700">Email address</label>
            <input
              id={ids.email}
              type="email"
              autoComplete="off"
              className={INPUT}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={saving}
            />
          </div>
          <div>
            <label htmlFor={ids.role} className="mb-1 block font-medium text-slate-700">Role</label>
            <select
              id={ids.role}
              className={INPUT}
              value={role}
              onChange={(event) => setRole(event.target.value)}
              aria-describedby={ids.roleHint}
              disabled={saving}
            >
              {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </select>
            <p id={ids.roleHint} className="mt-1 text-xs text-slate-500">{ROLE_DESCRIPTIONS[role]}</p>
          </div>
        </div>
        <button type="submit" disabled={saving} className={BUTTON.primary}>
          {saving ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <MailPlus aria-hidden="true" className="h-4 w-4" />}
          {saving ? 'Adding…' : 'Add admin'}
        </button>
        {state.status === 'error' && <ErrorNotice message={state.message} />}
        {state.status === 'done' && <p role="status" className="font-medium text-emerald-800">{state.message}</p>}
      </form>
    </Card>
  );
}

function AdminRow({
  admin, isMe, assignment, onChanged,
}) {
  const { updateAdminRole, removeAdmin } = useAdminData();
  const roleId = useId();
  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState({ status: 'idle', message: '' });
  const busy = state.status === 'saving';

  const run = async (task, done) => {
    setState({ status: 'saving', message: '' });
    try {
      await task();
      setState({ status: 'idle', message: '' });
      onChanged(done);
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    }
  };

  const edits = [
    ...(assignment?.buildings ?? []),
    ...(assignment?.campuses ?? []).map((name) => `${name} (campus)`),
  ];

  return (
    <li aria-label={admin.email} className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-all font-semibold text-slate-900">
            {admin.email}
            {isMe && <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-900">You</span>}
          </p>
          <p className="text-xs text-slate-600">
            {admin.role === ROLE_SUPER
              ? 'Edits everything'
              : `Edits: ${edits.length > 0 ? edits.join(', ') : 'nothing assigned yet'}`}
            {admin.added_by ? ` · added by ${admin.added_by}` : ''}
            {admin.added_at ? ` on ${formatTimestamp(admin.added_at)}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={roleId} className="sr-only">{`Role of ${admin.email}`}</label>
          <select
            id={roleId}
            value={admin.role}
            disabled={isMe || busy}
            title={isMe ? 'You cannot change your own role.' : undefined}
            onChange={(event) => {
              const role = event.target.value;
              run(() => updateAdminRole(admin, role), `${admin.email} is now ${roleLabel(role)}.`);
            }}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm"
          >
            {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
          </select>
          {!isMe && !confirming && (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={busy}
              className={`${BUTTON.secondary} h-9 text-red-800 hover:bg-red-50`}
              aria-label={`Remove ${admin.email}`}
            >
              <Trash aria-hidden="true" className="h-4 w-4" />
              Remove
            </button>
          )}
        </div>
      </div>
      {confirming && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border-2 border-red-700 bg-red-50 p-3 text-sm text-red-950">
          <p className="flex-1">{`Remove admin access for ${admin.email}? They keep their sign-in account but can no longer change anything.`}</p>
          <button
            type="button"
            onClick={() => run(() => removeAdmin(admin), `${admin.email} is no longer an admin.`)}
            disabled={busy}
            className={BUTTON.danger}
          >
            {busy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Trash aria-hidden="true" className="h-4 w-4" />}
            Remove access
          </button>
          <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={BUTTON.secondary}>Cancel</button>
        </div>
      )}
      {state.status === 'error' && <div className="mt-2"><ErrorNotice message={state.message} /></div>}
    </li>
  );
}

/**
 * /admin/admins (super admins): add admins, change roles, remove access,
 * pending invitations, and the recent activity log.
 */
export default function Admins() {
  const {
    isSuper, profile, allBuildings, listAdmins, listInvites, listCampuses, cancelInvite, listActivity,
  } = useAdminData();
  const [data, setData] = useState({
    status: 'loading', admins: [], invites: [], campuses: [], activity: [], error: '',
  });
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const [admins, invites, campuses, activity] = await Promise.all([
        listAdmins(), listInvites(), listCampuses(), listActivity(),
      ]);
      setData({
        status: 'ready', admins, invites, campuses, activity, error: '',
      });
    } catch (error) {
      setData((current) => ({ ...current, status: 'error', error: messageOf(error) }));
    }
  }, [listAdmins, listInvites, listCampuses, listActivity]);

  useEffect(() => {
    if (isSuper) load();
  }, [isSuper, load]);

  const assignments = useMemo(() => assignmentsByAdmin(allBuildings, data.campuses), [allBuildings, data.campuses]);
  const admins = useMemo(() => [...data.admins].sort((a, b) => a.email.localeCompare(b.email)), [data.admins]);

  const changed = (message) => {
    setNotice(message);
    load();
  };

  if (!isSuper) {
    return (
      <>
        <PageHeader title="Admins" />
        <ErrorNotice message="Only super admins can manage admins." />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Admins"
        description="Who can change the maps. Editors only change the buildings and campuses assigned to them on the Buildings and Campus pages."
      />
      {data.status === 'error' && <div className="mb-6"><ErrorNotice message={`Admins could not be loaded: ${data.error}`} onRetry={load} /></div>}
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          <AddAdminForm admins={data.admins} invites={data.invites} onAdded={load} />

          <Card title={`Admins (${admins.length})`} icon={UsersRound}>
            {notice && <p role="status" className="mb-4 font-medium text-emerald-800">{notice}</p>}
            {data.status === 'loading' && <p className="text-sm text-slate-600">Loading…</p>}
            <ul aria-label="Admins" className="divide-y divide-slate-200">
              {admins.map((admin) => (
                <AdminRow
                  key={admin.uid}
                  admin={admin}
                  isMe={admin.uid === profile?.uid}
                  assignment={assignments.get(admin.uid)}
                  onChanged={changed}
                />
              ))}
            </ul>
          </Card>

          {data.invites.length > 0 && (
            <Card title={`Waiting to accept (${data.invites.length})`} icon={ShieldCheck}>
              <ul aria-label="Invitations" className="divide-y divide-slate-200 text-sm">
                {data.invites.map((invite) => (
                  <li key={invite.email} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="break-all">
                      <span className="font-semibold">{invite.email}</span>
                      {` · ${roleLabel(invite.role)}`}
                      {invite.invited_by ? ` · invited by ${invite.invited_by}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await cancelInvite(invite.email);
                          changed(`Cancelled the invitation for ${invite.email}.`);
                        } catch (error) {
                          setNotice('');
                          setData((current) => ({ ...current, status: 'error', error: messageOf(error) }));
                        }
                      }}
                      className={`${BUTTON.secondary} h-9`}
                      aria-label={`Cancel the invitation for ${invite.email}`}
                    >
                      <X aria-hidden="true" className="h-4 w-4" />
                      Cancel
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <Card title="Recent activity" icon={History}>
          {data.activity.length === 0 ? (
            <p className="text-sm text-slate-600">No changes recorded yet.</p>
          ) : (
            <ol aria-label="Recent activity" className="divide-y divide-slate-200 text-sm">
              {data.activity.map((entry) => (
                <li key={entry.id} className="py-2">
                  <p className="text-slate-900">
                    <span className="font-semibold">{entry.target}</span>
                    {`: ${entry.summary}`}
                  </p>
                  <p className="text-xs text-slate-600">
                    {`${normalizeEmail(entry.email)} · ${formatTimestamp(entry.at, 'just now')}`}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}
