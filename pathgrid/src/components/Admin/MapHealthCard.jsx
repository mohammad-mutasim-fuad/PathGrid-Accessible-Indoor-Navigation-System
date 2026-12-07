import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CircleAlert, CircleCheck, HeartPulse, Info, TriangleAlert,
} from 'lucide-react';
import { Card } from './AdminUi';
import { checkMapHealth } from '../../services/mapHealth';

/** Look of each severity, shared with the Campus health card. */
export const HEALTH_STYLE = {
  error: {
    icon: CircleAlert, label: 'Problem', tone: 'text-red-800', bg: 'bg-red-50',
  },
  warning: {
    icon: TriangleAlert, label: 'Warning', tone: 'text-amber-800', bg: 'bg-amber-50',
  },
  info: {
    icon: Info, label: 'Tip', tone: 'text-slate-700', bg: 'bg-slate-50',
  },
};

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Link that opens the Map Editor on the issue's floor with its point selected. */
const editorLink = (issue) => {
  const params = new URLSearchParams();
  if (Number.isInteger(issue.floor)) params.set('floor', String(issue.floor));
  if (issue.nodeId) params.set('node', issue.nodeId);
  const query = params.toString();
  return `/admin/editor${query ? `?${query}` : ''}`;
};

/**
 * Dashboard card: checks the building's map (see services/mapHealth) and
 * lists what to fix, most serious first, each with a link to the spot.
 */
export default function MapHealthCard({ building, floors }) {
  const { issues, counts } = useMemo(() => checkMapHealth({ building, floors }), [building, floors]);
  const [showTips, setShowTips] = useState(false);
  const serious = counts.error + counts.warning;
  const shown = issues.filter((issue) => showTips || issue.severity !== 'info');

  let verdict;
  if (counts.error > 0) verdict = `${plural(counts.error, 'problem')} stop${counts.error === 1 ? 's' : ''} visitors from getting somewhere.`;
  else if (counts.warning > 0) verdict = `No blocking problems, but ${plural(counts.warning, 'thing')} should be fixed.`;
  else verdict = 'No problems found: every place can be reached.';

  return (
    <Card title="Map health" icon={HeartPulse} className="mb-6">
      <div className="space-y-4 text-sm">
        <p role="status" className={`flex items-center gap-2 font-semibold ${counts.error ? 'text-red-800' : counts.warning ? 'text-amber-800' : 'text-emerald-800'}`}>
          {serious === 0 ? <CircleCheck aria-hidden="true" className="h-5 w-5" /> : <CircleAlert aria-hidden="true" className="h-5 w-5" />}
          {verdict}
        </p>

        {shown.length > 0 && (
          <ul aria-label="Map health issues" className="space-y-2">
            {shown.map((issue) => {
              const { icon: Icon, label, tone, bg } = HEALTH_STYLE[issue.severity];
              return (
                <li key={issue.id} aria-label={issue.title} className={`flex items-start gap-3 rounded-lg px-3 py-2 ${bg}`}>
                  <Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${tone}`} />
                  <div className="min-w-0 flex-1">
                    <p className={`font-semibold ${tone}`}>
                      <span className="sr-only">{`${label}: `}</span>
                      {issue.title}
                      {Number.isInteger(issue.floor) && <span className="font-normal text-slate-600">{` · Floor ${issue.floor}`}</span>}
                    </p>
                    <p className="text-slate-700">{issue.detail}</p>
                  </div>
                  {(issue.nodeId || Number.isInteger(issue.floor)) && (
                    <Link to={editorLink(issue)} className="shrink-0 self-center font-semibold text-blue-800 underline hover:text-blue-900">
                      Show in editor
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {counts.info > 0 && (
          <button
            type="button"
            onClick={() => setShowTips((value) => !value)}
            aria-expanded={showTips}
            className="font-semibold text-blue-800 underline hover:text-blue-900"
          >
            {showTips ? 'Hide tips' : `Show ${plural(counts.info, 'tip')}`}
          </button>
        )}
      </div>
    </Card>
  );
}
