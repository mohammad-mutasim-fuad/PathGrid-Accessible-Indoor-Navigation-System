import { useMemo } from 'react';
import { CircleAlert, CircleCheck, HeartPulse } from 'lucide-react';
import { Card } from './AdminUi';
import { HEALTH_STYLE } from './MapHealthCard';
import { checkCampusHealth } from '../../services/campusHealth';

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Campus page card: can visitors get between the campus's buildings (see
 * services/campusHealth)? Checks the campus as it is being edited.
 *
 * @param {object} props
 * @param {object} props.campus - the campus as edited
 * @param {{ building, floors }[]} props.buildings - member buildings with floors
 */
export default function CampusHealthCard({ campus, buildings }) {
  const { issues, counts } = useMemo(() => checkCampusHealth({ campus, buildings }), [campus, buildings]);
  let verdict;
  if (counts.error > 0) verdict = `${plural(counts.error, 'problem')} stop${counts.error === 1 ? 's' : ''} visitors getting between buildings.`;
  else if (counts.warning > 0) verdict = `Every building can be reached, but ${plural(counts.warning, 'thing')} should be fixed.`;
  else verdict = 'No problems found: every building can be reached.';

  return (
    <Card title="Campus health" icon={HeartPulse}>
      <div className="space-y-3 text-sm">
        <p role="status" className={`flex items-center gap-2 font-semibold ${counts.error ? 'text-red-800' : counts.warning ? 'text-amber-800' : 'text-emerald-800'}`}>
          {counts.error + counts.warning === 0 ? <CircleCheck aria-hidden="true" className="h-5 w-5" /> : <CircleAlert aria-hidden="true" className="h-5 w-5" />}
          {verdict}
        </p>
        {issues.length > 0 && (
          <ul aria-label="Campus health issues" className="space-y-2">
            {issues.map((issue) => {
              const {
                icon: Icon, label, tone, bg,
              } = HEALTH_STYLE[issue.severity];
              return (
                <li key={issue.id} aria-label={issue.title} className={`flex items-start gap-3 rounded-lg px-3 py-2 ${bg}`}>
                  <Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${tone}`} />
                  <span>
                    <span className="sr-only">{`${label}: `}</span>
                    <span className="block font-medium text-slate-900">{issue.title}</span>
                    <span className="block text-slate-700">{issue.detail}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}
