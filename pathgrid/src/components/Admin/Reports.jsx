import {
  useCallback, useEffect, useMemo, useState,
} from 'react';
import { Link } from 'react-router-dom';
import { Inbox, LoaderCircle, Mail } from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import {
  BUTTON, Card, ErrorNotice, PageHeader,
} from './AdminUi';
import { describeFirestoreError, formatTimestamp } from '../../services/adminService';
import { categoryLabel, REPORT_STATUSES, statusLabel } from '../../services/reports';

const messageOf = (error) => (error?.code ? describeFirestoreError(error) : error?.message ?? 'Something went wrong.');

const STATUS_STYLE = {
  new: 'bg-red-100 text-red-900',
  in_progress: 'bg-amber-100 text-amber-900',
  resolved: 'bg-emerald-100 text-emerald-900',
};

/**
 * /admin/reports: problems reported by visitors, newest first, filtered by
 * status, with links to the spot in the Map Editor.
 */
export default function Reports() {
  const {
    listReports, updateReportStatus, allBuildings,
  } = useAdminData();
  const [reports, setReports] = useState(null);
  const [filter, setFilter] = useState('open');
  const [state, setState] = useState({ status: 'idle', message: '' });
  const buildingNames = useMemo(() => new Map((allBuildings ?? []).map((b) => [b.building_id, b.building_name ?? b.building_id])), [allBuildings]);

  const load = useCallback(async () => {
    try {
      setReports(await listReports());
    } catch (error) {
      setReports([]);
      setState({ status: 'error', message: `Reports could not be loaded: ${messageOf(error)}` });
    }
  }, [listReports]);
  useEffect(() => { load(); }, [load]);

  const setStatus = async (report, status) => {
    setState({ status: 'saving', message: '' });
    try {
      await updateReportStatus(report, status);
      setState({ status: 'done', message: `Marked “${statusLabel(status)}”.` });
      await load();
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    }
  };

  const counts = Object.fromEntries(REPORT_STATUSES.map((s) => [s.id, (reports ?? []).filter((r) => r.status === s.id).length]));
  const shown = (reports ?? []).filter((r) => (filter === 'open' ? r.status !== 'resolved' : r.status === filter));

  return (
    <>
      <PageHeader title="Reports" description="Problems visitors reported on the map. Fix them, then mark them resolved." />
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Show">
        {[['open', `Open (${counts.new + counts.in_progress || 0})`], ...REPORT_STATUSES.map((s) => [s.id, `${s.label} (${counts[s.id] || 0})`])].map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
            className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${filter === id ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {state.status === 'error' && <div className="mb-4"><ErrorNotice message={state.message} onRetry={load} /></div>}
      {state.status === 'done' && <p role="status" className="mb-4 text-sm font-medium text-emerald-800">{state.message}</p>}

      <Card title={`Reports (${shown.length})`} icon={Inbox}>
        {reports === null && (
          <p className="flex items-center gap-2 text-sm text-slate-600"><LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />Loading…</p>
        )}
        {reports !== null && shown.length === 0 && <p className="text-sm text-slate-600">No reports here.</p>}
        <ul aria-label="Reports" className="divide-y divide-slate-200">
          {shown.map((report) => (
            <li key={report.id} aria-label={categoryLabel(report.category)} className="space-y-2 py-3 text-sm first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[report.status] ?? STATUS_STYLE.new}`}>{statusLabel(report.status)}</span>
                <span className="font-semibold text-slate-900">{categoryLabel(report.category)}</span>
                <span className="text-xs text-slate-600">
                  {`${buildingNames.get(report.building_id) ?? report.building_id}${report.place_name ? ` · ${report.place_name}` : ''}${Number.isInteger(report.floor) ? ` · Floor ${report.floor}` : ''} · ${formatTimestamp(report.created_at, 'just now')}`}
                </span>
              </div>
              <p className="whitespace-pre-line text-slate-800">{report.message}</p>
              {report.contact && (
                <p className="flex items-center gap-1 text-slate-700">
                  <Mail aria-hidden="true" className="h-4 w-4" />
                  {report.contact}
                </p>
              )}
              {report.handled_by && <p className="text-xs text-slate-500">{`${statusLabel(report.status)} by ${report.handled_by}`}</p>}
              <div className="flex flex-wrap gap-2">
                {report.node_id && (
                  <Link
                    to={`/admin/editor?${new URLSearchParams({
                      building: report.building_id, ...(Number.isInteger(report.floor) ? { floor: String(report.floor) } : {}), node: report.node_id,
                    })}`}
                    className={`${BUTTON.secondary} h-9`}
                  >
                    Show in editor
                  </Link>
                )}
                {REPORT_STATUSES.filter((s) => s.id !== report.status).map((s) => (
                  <button key={s.id} type="button" onClick={() => setStatus(report, s.id)} disabled={state.status === 'saving'} className={`${BUTTON.secondary} h-9`}>
                    {`Mark ${s.label.toLowerCase()}`}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
