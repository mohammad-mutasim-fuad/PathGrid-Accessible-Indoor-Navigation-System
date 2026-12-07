import { Link } from 'react-router-dom';
import {
  CircleQuestionMark, Flag, Lock, Map as MapIcon, WifiOff,
} from 'lucide-react';
import OfflineBanner from './OfflineBanner';

const linkClass = 'flex h-12 min-w-12 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-white hover:bg-white/15 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white';

/**
 * Top bar shared by public pages.
 * @param {object} props
 * @param {string} [props.subtitle] - e.g. the building name
 * @param {boolean} [props.isDemoData] - show the "Demo data" badge (mock/offline source)
 * @param {() => void} [props.onReport] - shows a "Report a problem" button
 * @param {boolean} [props.isPageTitle] - the name is the page's main heading (pages without their own h1)
 */
export default function AppHeader({
  subtitle = '', isDemoData = false, onReport, isPageTitle = false,
}) {
  return (
    <>
      <AppHeaderBar subtitle={subtitle} isDemoData={isDemoData} onReport={onReport} isPageTitle={isPageTitle} />
      <OfflineBanner />
    </>
  );
}

function AppHeaderBar({
  subtitle, isDemoData, onReport, isPageTitle,
}) {
  const Title = isPageTitle ? 'h1' : 'div';
  return (
    <header className="z-30 flex shrink-0 items-center gap-2 bg-slate-900 px-3 py-1 text-white shadow-md pt-[max(0.25rem,env(safe-area-inset-top))]">
      <Title className="flex min-w-0 flex-1">
        <Link
          to="/"
          className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-xl pr-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600">
            <MapIcon aria-hidden="true" className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block text-lg font-bold leading-tight">PathGrid</span>
            {subtitle && (
              <span className="block truncate text-xs leading-tight text-slate-300">{subtitle}</span>
            )}
          </span>
        </Link>
      </Title>

      {isDemoData && (
        <span
          title="Showing bundled demo data (offline or no backend configured)"
          className="hidden items-center gap-1 rounded-full bg-amber-300 px-2 py-0.5 text-xs font-bold text-amber-950 sm:flex"
        >
          <WifiOff aria-hidden="true" className="h-3.5 w-3.5" />
          Demo data
        </span>
      )}

      <nav aria-label="Main" className="flex items-center gap-1">
        {onReport && (
          <button type="button" onClick={onReport} className={linkClass}>
            <Flag aria-hidden="true" className="h-5 w-5" />
            <span className="sr-only sm:not-sr-only">Report a problem</span>
          </button>
        )}
        <Link to="/help" className={linkClass}>
          <CircleQuestionMark aria-hidden="true" className="h-5 w-5" />
          <span className="hidden sm:inline">Help</span>
          <span className="sr-only sm:hidden">Help and map legend</span>
        </Link>
        <Link to="/admin/login" className={linkClass}>
          <Lock aria-hidden="true" className="h-5 w-5" />
          <span className="hidden sm:inline">Admin</span>
          <span className="sr-only sm:hidden">Admin login</span>
        </Link>
      </nav>
    </header>
  );
}
