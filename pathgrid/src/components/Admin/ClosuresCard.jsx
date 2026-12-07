import { useId, useMemo, useState } from 'react';
import {
  CalendarClock, LoaderCircle, Megaphone, Plus, X,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import {
  BUTTON, Card, ErrorNotice, INPUT,
} from './AdminUi';
import { describeFirestoreError, listElevators, listFloorEdges } from '../../services/adminService';
import {
  activeClosures, describeClosure, localDay, MAX_REASON_LENGTH, nextClosureId, validateClosure,
} from '../../services/closures';
import { isPlace } from '../../services/roomCategories';

const messageOf = (error) => (error?.code ? describeFirestoreError(error) : error?.message ?? 'Something went wrong.');

const KIND_LABELS = {
  elevator: 'An elevator',
  path: 'A corridor or path',
  notice: 'A notice (place or whole building)',
};

/**
 * Dashboard card for temporary closures and notices. They apply to visitors
 * at once (no publishing) and end on their own after their end date.
 */
export default function ClosuresCard() {
  const {
    building, floors, saveClosures, profile, mode,
  } = useAdminData();
  const ids = {
    kind: useId(), elevator: useId(), floor: useId(), path: useId(), place: useId(), reason: useId(), until: useId(), open: useId(),
  };
  const all = useMemo(() => (Array.isArray(building?.closures) ? building.closures : []), [building]);
  const today = localDay();
  const active = activeClosures(all, today);
  const ended = all.length - active.length;

  const elevators = useMemo(() => listElevators(floors ?? []), [floors]);
  const nodeNames = useMemo(() => new Map((floors ?? []).flatMap((f) => (f.graph_topology?.nodes ?? []).map((n) => [n.id, n.name ?? n.id]))), [floors]);
  const elevatorNames = useMemo(() => new Map(elevators.map((e) => [e.key, e.name])), [elevators]);
  const nameOf = (id) => elevatorNames.get(id) ?? nodeNames.get(id) ?? id;
  const places = useMemo(() => (floors ?? [])
    .flatMap((f) => (f.graph_topology?.nodes ?? []).filter(isPlace).map((n) => ({ id: n.id, label: `${n.name ?? n.id} (Floor ${f.floor_number})` })))
    .sort((a, b) => a.label.localeCompare(b.label)), [floors]);

  const [kind, setKind] = useState('elevator');
  const [elevator, setElevator] = useState('');
  const [pathFloor, setPathFloor] = useState(() => floors?.[0]?.floor_number ?? null);
  const [pathKey, setPathKey] = useState('');
  const [place, setPlace] = useState('');
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState('');
  const [openEnded, setOpenEnded] = useState(false);
  const [state, setState] = useState({ status: 'idle', message: '' });
  const busy = state.status === 'saving';

  const floorEdges = useMemo(
    () => listFloorEdges((floors ?? []).find((f) => f.floor_number === pathFloor)),
    [floors, pathFloor],
  );

  const save = async (next, summary, done) => {
    setState({ status: 'saving', message: '' });
    try {
      await saveClosures(next, summary);
      setState({ status: 'done', message: `${done}${mode === 'demo' ? ' (demo session only)' : ''}` });
      return true;
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
      return false;
    }
  };

  const add = async (event) => {
    event.preventDefault();
    const edge = floorEdges.find((e) => e.key === pathKey);
    const closure = {
      id: nextClosureId(all),
      kind,
      ...(kind === 'elevator' ? { elevator } : {}),
      ...(kind === 'path' && edge ? { path: { floor: pathFloor, source: edge.source, target: edge.target } } : {}),
      ...(kind === 'path' && !edge ? { path: null } : {}),
      ...(kind === 'notice' && place ? { place } : {}),
      reason: reason.trim(),
      until: openEnded ? null : (until || null),
      created_by: profile?.email ?? '',
      created_at: new Date().toISOString(),
    };
    const errors = validateClosure(closure, today);
    if (!openEnded && !until) errors.push('Choose an end date, or tick “Until further notice”.');
    if (errors.length > 0) {
      setState({ status: 'error', message: errors.join(' ') });
      return;
    }
    const sentence = describeClosure(closure, nameOf);
    if (await save([...all, closure], `Added: ${sentence}`, `Added. Visitors now see: “${sentence}”`)) {
      setReason('');
      setUntil('');
      setOpenEnded(false);
    }
  };

  const end = (closure) => save(
    all.filter((c) => c.id !== closure.id),
    `Ended: ${describeClosure(closure, nameOf)}`,
    'Ended. Routes use it again.',
  );

  const clearEnded = () => save(active, `Removed ${ended} ended closure${ended === 1 ? '' : 's'}`, 'Removed the ended closures.');

  return (
    <Card title="Closures & notices" icon={Megaphone} className="mb-6">
      <div className="space-y-4 text-sm">
        <p className="text-slate-600">
          Close an elevator or a path for a while, or tell visitors something. It applies at once, without publishing, and ends on its own after the end date.
        </p>

        {active.length > 0 ? (
          <ul aria-label="Active closures" className="space-y-2">
            {active.map((closure) => (
              <li key={closure.id} aria-label={describeClosure(closure, nameOf)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2">
                <span className="min-w-0 flex-1 text-amber-950">
                  <CalendarClock aria-hidden="true" className="mr-1 inline h-4 w-4 align-text-bottom" />
                  {describeClosure(closure, nameOf)}
                  {closure.created_by && <span className="block text-xs text-amber-900/80">{`Added by ${closure.created_by}`}</span>}
                </span>
                <button type="button" onClick={() => end(closure)} disabled={busy} className={`${BUTTON.secondary} h-9`}>
                  <X aria-hidden="true" className="h-4 w-4" />
                  End now
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-slate-700">Nothing is closed right now.</p>
        )}
        {ended > 0 && (
          <p className="text-xs text-slate-500">
            {`${ended} ended closure${ended === 1 ? ' is' : 's are'} no longer applied. `}
            <button type="button" onClick={clearEnded} disabled={busy} className="font-semibold text-blue-800 underline">Remove from the list</button>
          </p>
        )}

        <form onSubmit={add} noValidate className="space-y-3 rounded-lg border border-slate-200 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={ids.kind} className="mb-1 block font-medium text-slate-700">What is closed?</label>
              <select id={ids.kind} className={INPUT} value={kind} onChange={(event) => setKind(event.target.value)} disabled={busy}>
                {Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            {kind === 'elevator' && (
              <div>
                <label htmlFor={ids.elevator} className="mb-1 block font-medium text-slate-700">Elevator</label>
                <select id={ids.elevator} className={INPUT} value={elevator} onChange={(event) => setElevator(event.target.value)} disabled={busy}>
                  <option value="">Choose…</option>
                  {elevators.map((e) => <option key={e.key} value={e.key}>{`${e.name} (floors ${e.floors.join(', ')})`}</option>)}
                </select>
              </div>
            )}
            {kind === 'path' && (
              <>
                <div>
                  <label htmlFor={ids.floor} className="mb-1 block font-medium text-slate-700">Floor</label>
                  <select
                    id={ids.floor}
                    className={INPUT}
                    value={pathFloor ?? ''}
                    onChange={(event) => { setPathFloor(Number(event.target.value)); setPathKey(''); }}
                    disabled={busy}
                  >
                    {(floors ?? []).map((f) => <option key={f.floor_number} value={f.floor_number}>{`Floor ${f.floor_number}`}</option>)}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor={ids.path} className="mb-1 block font-medium text-slate-700">Path</label>
                  <select id={ids.path} className={INPUT} value={pathKey} onChange={(event) => setPathKey(event.target.value)} disabled={busy}>
                    <option value="">Choose…</option>
                    {floorEdges.map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}
                  </select>
                </div>
              </>
            )}
            {kind === 'notice' && (
              <div>
                <label htmlFor={ids.place} className="mb-1 block font-medium text-slate-700">About (optional)</label>
                <select id={ids.place} className={INPUT} value={place} onChange={(event) => setPlace(event.target.value)} disabled={busy}>
                  <option value="">The whole building</option>
                  {places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </div>
            )}
            <div className="sm:col-span-2">
              <label htmlFor={ids.reason} className="mb-1 block font-medium text-slate-700">{kind === 'notice' ? 'Notice' : 'Reason'}</label>
              <input
                id={ids.reason}
                className={INPUT}
                value={reason}
                maxLength={MAX_REASON_LENGTH}
                placeholder={kind === 'notice' ? 'e.g. Closed today for an event' : 'e.g. Maintenance'}
                onChange={(event) => setReason(event.target.value)}
                disabled={busy}
              />
            </div>
            <div>
              <label htmlFor={ids.until} className="mb-1 block font-medium text-slate-700">Ends after (last day)</label>
              <input
                id={ids.until}
                type="date"
                className={INPUT}
                value={until}
                min={today}
                onChange={(event) => setUntil(event.target.value)}
                disabled={busy || openEnded}
              />
            </div>
            <label htmlFor={ids.open} className="flex items-center gap-2 self-end pb-2 text-slate-700">
              <input
                id={ids.open}
                type="checkbox"
                className="h-4 w-4 accent-blue-700"
                checked={openEnded}
                onChange={(event) => setOpenEnded(event.target.checked)}
                disabled={busy}
              />
              Until further notice
            </label>
          </div>
          <button type="submit" disabled={busy} className={BUTTON.primary}>
            {busy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Plus aria-hidden="true" className="h-4 w-4" />}
            Add
          </button>
        </form>

        {state.status === 'done' && <p role="status" className="font-medium text-emerald-800">{state.message}</p>}
        {state.status === 'error' && <ErrorNotice message={state.message} />}
      </div>
    </Card>
  );
}
