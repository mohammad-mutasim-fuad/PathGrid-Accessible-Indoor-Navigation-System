import { useState } from 'react';
import {
  Link, NavLink, Outlet, useMatch, useNavigate,
} from 'react-router-dom';
import {
  Building2, ChartColumn, ExternalLink, FlaskConical, Inbox, LayoutDashboard, LogOut, Map as MapIcon, PenTool, QrCode, Settings as SettingsIcon,
  UsersRound, Waypoints,
} from 'lucide-react';
import { useAdminAuth } from './AdminAuthContext';
import { useAdminData } from './AdminDataContext';
import { AdminLoading, ErrorNotice } from './AdminUi';
import OfflineBanner from '../OfflineBanner';
import { roleLabel } from '../../services/adminRoles';
import SkipLink from '../SkipLink';

const NAV_ITEMS = [
  { to: '/admin/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/admin/buildings', label: 'Buildings', icon: Building2 },
  { to: '/admin/editor', label: 'Map Editor', icon: PenTool },
  { to: '/admin/campus', label: 'Campus', icon: Waypoints },
  { to: '/admin/qr-codes', label: 'QR Codes', icon: QrCode },
  { to: '/admin/reports', label: 'Reports', icon: Inbox },
  { to: '/admin/usage', label: 'Usage', icon: ChartColumn },
  { to: '/admin/settings', label: 'Settings', icon: SettingsIcon },
  { to: '/admin/admins', label: 'Admins', icon: UsersRound, superOnly: true },
];

const navLinkClass = ({ isActive }) => `flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-semibold transition focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white ${
  isActive ? 'bg-blue-700 text-white' : 'text-slate-200 hover:bg-white/10'
}`;

/**
 * Shared admin shell: sidebar navigation on desktop, compact top bar on small
 * screens, demo-mode banner, building selector and logout.
 */
export default function AdminLayout() {
  const { user, isDemo, signOut } = useAdminAuth();
  const {
    buildings, allBuildings, buildingId, selectBuilding, building, status, error, retry, isSuper, profile,
  } = useAdminData();
  // An editor in a non-empty database who has no buildings of their own yet.
  const isUnassignedEditor = !isSuper && (allBuildings?.length ?? 0) > 0;
  const navigate = useNavigate();
  const isSettingsRoute = useMatch('/admin/settings') !== null;
  const isBuildingsRoute = useMatch('/admin/buildings') !== null;
  const isAdminsRoute = useMatch('/admin/admins') !== null;
  const [signingOut, setSigningOut] = useState(false);

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await signOut();
      navigate('/admin/login', { replace: true });
    } finally {
      setSigningOut(false);
    }
  };

  const logoutButton = (extraClass = '') => (
    <button
      type="button"
      onClick={handleLogout}
      disabled={signingOut}
      className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-semibold text-slate-200 hover:bg-white/10 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-50 ${extraClass}`}
    >
      <LogOut aria-hidden="true" className="h-5 w-5" />
      Logout
    </button>
  );

  return (
    <div className="flex min-h-dvh flex-col bg-slate-100 lg:flex-row">
      <SkipLink targetId="admin-main">Skip to main content</SkipLink>
      {/* Sidebar (desktop) / top bar (mobile) */}
      <aside className="flex shrink-0 flex-col bg-slate-900 text-white lg:sticky lg:top-0 lg:h-dvh lg:w-64">
        <div className="flex items-center gap-2 px-4 py-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600">
            <MapIcon aria-hidden="true" className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block font-bold leading-tight">PathGrid Admin</span>
            <span className="block truncate text-xs text-slate-300">{building?.building_name ?? ' '}</span>
          </span>
        </div>

        <nav aria-label="Admin" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:overflow-visible">
          {NAV_ITEMS.filter((item) => isSuper || !item.superOnly).map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={navLinkClass}>
              <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
              <span className="whitespace-nowrap">{label}</span>
            </NavLink>
          ))}
          {logoutButton('lg:hidden whitespace-nowrap')}
        </nav>

        <div className="hidden border-t border-white/10 p-3 lg:block">
          <Link
            to="/"
            className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-slate-300 hover:bg-white/10 focus-visible:outline-3 focus-visible:outline-white"
          >
            <ExternalLink aria-hidden="true" className="h-5 w-5" />
            View public map
          </Link>
          <p className="truncate px-3 pt-2 text-xs text-slate-400" title={user?.email}>
            {`Signed in as ${user?.email ?? ''}`}
          </p>
          {profile && <p className="px-3 text-xs text-slate-400">{roleLabel(profile.role)}</p>}
          {logoutButton('mt-1 w-full')}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <OfflineBanner variant="admin" />
        <header aria-label="Session">
          {isDemo && (
            <p role="note" className="flex items-center gap-2 bg-amber-300 px-4 py-2 text-sm font-semibold text-amber-950">
              <FlaskConical aria-hidden="true" className="h-4 w-4 shrink-0" />
              Demo mode: changes are kept in this browser tab only and are not saved to Firebase.
            </p>
          )}

          {buildings.length > 1 && (
            <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-6 py-2">
              <label htmlFor="admin-building" className="text-sm font-medium text-slate-700">Building</label>
              <select
                id="admin-building"
                value={buildingId ?? ''}
                onChange={(event) => selectBuilding(event.target.value)}
                className="h-9 rounded-lg border border-slate-300 px-2 text-sm"
              >
                {buildings.map((b) => (
                  <option key={b.building_id} value={b.building_id}>{b.building_name ?? b.building_id}</option>
                ))}
              </select>
            </div>
          )}
        </header>

        <main id="admin-main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col p-4 focus:outline-none sm:p-6 lg:p-8">
          {status === 'loading' && <AdminLoading label="Loading building data…" />}
          {status === 'error' && <ErrorNotice message={`Could not load building data: ${error}`} onRetry={retry} />}

          {/* Empty database: Buildings and Settings stay usable to create the first building. */}
          {status === 'empty' && isBuildingsRoute && (
            <>
              <p role="note" className="mb-6 rounded-lg border-2 border-blue-700 bg-blue-50 px-4 py-3 text-sm text-blue-950">
                {isUnassignedEditor ? (
                  'You have no buildings to edit yet. Create one below, or ask a super admin to assign you one.'
                ) : (
                  <>
                    <strong>No buildings yet.</strong>
                    {' '}
                    Create your first building below.
                  </>
                )}
              </p>
              <Outlet />
            </>
          )}
          {status === 'empty' && isSettingsRoute && (
            <>
              <p role="note" className="mb-6 rounded-lg border-2 border-blue-700 bg-blue-50 px-4 py-3 text-sm text-blue-950">
                <strong>No buildings yet.</strong>
                {' '}
                Use &ldquo;Load sample building&rdquo; below, or
                {' '}
                <Link to="/admin/buildings" className="font-semibold underline">create a building</Link>
                .
              </p>
              <Outlet />
            </>
          )}
          {status === 'empty' && isAdminsRoute && <Outlet />}
          {status === 'empty' && !isSettingsRoute && !isBuildingsRoute && !isAdminsRoute && isUnassignedEditor && (
            <div className="space-y-3">
              <p role="note" className="rounded-lg border-2 border-blue-700 bg-blue-50 px-4 py-3 text-sm text-blue-950">
                You have not been given any buildings to edit yet. Ask a super admin to assign you one, or
                {' '}
                <Link to="/admin/buildings" className="font-semibold underline">create a building</Link>
                .
              </p>
            </div>
          )}
          {status === 'empty' && !isSettingsRoute && !isBuildingsRoute && !isAdminsRoute && !isUnassignedEditor && (
            <div className="space-y-3">
              <ErrorNotice message="No buildings found. Create a building to get started." />
              <p className="text-sm text-slate-700">
                <Link to="/admin/buildings" className="font-semibold text-blue-800 underline">
                  Create a building
                </Link>
                {' '}
                or
                {' '}
                <Link to="/admin/settings" className="font-semibold text-blue-800 underline">
                  load the sample building from Settings
                </Link>
                .
              </p>
            </div>
          )}

          {status === 'ready' && <Outlet />}
        </main>
      </div>
    </div>
  );
}
