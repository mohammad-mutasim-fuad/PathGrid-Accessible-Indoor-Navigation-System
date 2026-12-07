import {
  useCallback, useEffect, useMemo, useState,
} from 'react';
import {
  ChartColumn, LoaderCircle, Navigation, QrCode, Route, SearchX, Search, TriangleAlert,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import {
  Card, ErrorNotice, PageHeader,
} from './AdminUi';
import { describeFirestoreError } from '../../services/adminService';
import { sinceDay, summarizeUsage } from '../../services/usage';

const PERIODS = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
];

const messageOf = (error) => (error?.code ? describeFirestoreError(error) : error?.message ?? 'Something went wrong.');

function Figure({ icon: Icon, label, value }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="flex items-center gap-2 text-sm font-medium text-slate-600">
        <Icon aria-hidden="true" className="h-4 w-4 text-blue-700" />
        {label}
      </p>
      <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900">{value}</p>
    </div>
  );
}

function RankedList({ title, icon, items, empty, hint }) {
  return (
    <Card title={title} icon={icon}>
      {hint && items.length > 0 && <p className="mb-3 text-sm text-slate-600">{hint}</p>}
      {items.length === 0 ? (
        <p className="text-sm text-slate-600">{empty}</p>
      ) : (
        <ol aria-label={title} className="divide-y divide-slate-100 text-sm">
          {items.map((item) => (
            <li key={item.key} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0 break-words text-slate-900">{item.label}</span>
              <span className="shrink-0 font-semibold tabular-nums text-slate-700">{item.count}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

/**
 * /admin/usage: anonymous counts from the public map for the selected
 * building: what visitors search for (and do not find), routes that fail,
 * and which signs get scanned.
 */
export default function Usage() {
  const { building, floors, listUsage } = useAdminData();
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setRows(null);
    setError('');
    try {
      setRows(await listUsage(sinceDay(days)));
    } catch (loadError) {
      setRows([]);
      setError(`Usage numbers could not be loaded: ${messageOf(loadError)}`);
    }
  }, [listUsage, days]);
  useEffect(() => { load(); }, [load]);

  const names = useMemo(() => new Map((floors ?? []).flatMap((floor) => (floor.graph_topology?.nodes ?? [])
    .map((node) => [node.id, `${node.name ?? node.id} · Floor ${floor.floor_number}`]))), [floors]);
  const summary = useMemo(() => summarizeUsage(rows ?? [], (id) => names.get(id) ?? id), [rows, names]);
  const period = PERIODS.find((p) => p.days === days).label.toLowerCase();

  return (
    <>
      <PageHeader
        title="Usage"
        description={`How visitors use the map of ${building?.building_name ?? 'this building'}. Only counts are kept: nothing about who visitors are, and no personal search text.`}
      />
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Period">
        {PERIODS.map((p) => (
          <button
            key={p.days}
            type="button"
            aria-pressed={days === p.days}
            onClick={() => setDays(p.days)}
            className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${days === p.days ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      {error && <div className="mb-4"><ErrorNotice message={error} onRetry={load} /></div>}
      {rows === null ? (
        <p className="flex items-center gap-2 text-sm text-slate-600">
          <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
          Loading…
        </p>
      ) : (
        <>
          <section aria-label={`Totals, ${period}`} className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Figure icon={Route} label="Routes found" value={summary.totals.route} />
            <Figure icon={Navigation} label="Navigation started" value={summary.totals.navigation} />
            <Figure icon={QrCode} label="QR signs scanned" value={summary.totals.qr_scan} />
            <Figure icon={TriangleAlert} label="Routes that failed" value={summary.totals.route_failed} />
          </section>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <RankedList
              title="Searches that found nothing"
              icon={SearchX}
              items={summary.emptySearches}
              empty={`None ${period}.`}
              hint="Visitors looked for these and found no place. Add the place to the map, or add the word to an existing place’s name or keywords in the Map Editor."
            />
            <RankedList title="Top searches" icon={Search} items={summary.topSearches} empty={`No searches ${period}.`} />
            <RankedList
              title="Routes that could not be found"
              icon={TriangleAlert}
              items={summary.failedRoutes}
              empty={`None ${period}.`}
              hint="Usually a closed passage, a lift out of service or a missing connection. Check Map health on the Dashboard."
            />
            <RankedList title="QR signs scanned" icon={QrCode} items={summary.qrScans} empty={`No scans ${period}.`} />
          </div>
          <p className="mt-6 flex items-start gap-2 text-xs text-slate-500">
            <ChartColumn aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            Each phone counts a search, route or scan once per visit. Search text that looks like an email address or phone number is never recorded.
          </p>
        </>
      )}
    </>
  );
}
