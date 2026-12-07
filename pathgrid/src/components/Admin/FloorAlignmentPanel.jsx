import { useEffect, useId, useState } from 'react';
import { LoaderCircle, Move, RotateCcw, Sparkles } from 'lucide-react';
import { BUTTON, Card, ErrorNotice, INPUT } from './AdminUi';
import {
  alignmentOf, describeAlignment, MAX_ALIGNMENT, referenceFloorFor, suggestAlignment,
} from '../../services/floorAlignment';

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Map Editor panel: line this floor up with the floor below, so stairs and
 * lifts land on top of each other and are suggested as links. The floor
 * below can be shown faintly underneath. Not shown on the lowest floor,
 * which anchors the building grid.
 *
 * @param {object} props
 * @param {number} props.floorNumber
 * @param {object[]} props.floors - all floors (this one as saved)
 * @param {{ nodes: object[] }} props.topology - this floor as edited
 * @param {number} props.unitsPerMeter
 * @param {boolean} props.dirty - unsaved edits (saving the alignment reloads the building)
 * @param {boolean} props.showGhost
 * @param {(show: boolean) => void} props.onShowGhostChange
 * @param {(alignment: { dx, dy }) => Promise<void>} props.onSave
 */
export default function FloorAlignmentPanel({
  floorNumber, floors, topology, unitsPerMeter, dirty, showGhost, onShowGhostChange, onSave,
}) {
  const ids = { dx: useId(), dy: useId(), ghost: useId() };
  const reference = referenceFloorFor(floors, floorNumber);
  const current = alignmentOf((floors ?? []).find((floor) => floor.floor_number === floorNumber));
  const [draft, setDraft] = useState({ dx: String(current.dx), dy: String(current.dy) });
  const [state, setState] = useState({ status: 'idle', message: '' });
  useEffect(() => {
    setDraft({ dx: String(current.dx), dy: String(current.dy) });
  }, [current.dx, current.dy, floorNumber]);

  if (!reference) return null;
  const suggestion = suggestAlignment({
    floors, floorNumber, topology, unitsPerMeter,
  });
  const busy = state.status === 'saving';
  const shiftText = (a) => (describeAlignment(a, unitsPerMeter) === 'no shift' ? 'no shift' : `shift ${describeAlignment(a, unitsPerMeter)}`);
  const differs = (a) => Math.abs(a.dx - current.dx) >= 0.1 || Math.abs(a.dy - current.dy) >= 0.1;

  const save = async (alignment, done) => {
    setState({ status: 'saving', message: '' });
    try {
      await onSave(alignment);
      setState({ status: 'done', message: done });
    } catch (error) {
      setState({ status: 'error', message: error.message });
    }
  };
  const manual = { dx: Number(draft.dx), dy: Number(draft.dy) };
  const manualValid = draft.dx.trim() !== '' && draft.dy.trim() !== ''
    && Number.isFinite(manual.dx) && Number.isFinite(manual.dy)
    && Math.abs(manual.dx) <= MAX_ALIGNMENT && Math.abs(manual.dy) <= MAX_ALIGNMENT;

  return (
    <Card title={`Line up with Floor ${reference.floor_number}`} icon={Move}>
      <div className="space-y-3 text-sm">
        <p className="text-slate-700">
          {`Each floor’s plan starts at its own corner. Shift this floor so its stairs and lifts sit on top of Floor ${reference.floor_number}’s; then links between floors are suggested automatically.`}
        </p>
        <p className="font-medium text-slate-900">
          {`Now: ${describeAlignment(current, unitsPerMeter) === 'no shift' ? 'not shifted' : `shifted ${describeAlignment(current, unitsPerMeter)}`}.`}
        </p>

        {suggestion && differs(suggestion.alignment) && (
          <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-violet-950">
            <p>
              <span className="font-semibold">Suggested: </span>
              {shiftText(suggestion.alignment)}
              {suggestion.method === 'linked'
                ? ` (from ${plural(suggestion.matched, 'linked staircase or lift', 'linked stairs and lifts')}).`
                : ` (lines up ${suggestion.matched} of ${plural(suggestion.total, 'staircase or lift', 'stairs and lifts')}).`}
            </p>
            {suggestion.method === 'matched' && suggestion.matched < 2 && (
              <p className="mt-1 text-xs">Only one match: check it with “Show floor underneath” before applying.</p>
            )}
            <button
              type="button"
              onClick={() => save(suggestion.alignment, `Floor ${floorNumber}: ${shiftText(suggestion.alignment)} saved.`)}
              disabled={busy || dirty}
              className={`${BUTTON.primary} mt-2`}
            >
              {busy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Sparkles aria-hidden="true" className="h-4 w-4" />}
              Apply suggestion
            </button>
          </div>
        )}
        {suggestion && !differs(suggestion.alignment) && (
          <p className="text-emerald-800">{`Lined up with Floor ${reference.floor_number}: ${suggestion.matched} of ${plural(suggestion.total, 'staircase or lift', 'stairs and lifts')} match.`}</p>
        )}
        {!suggestion && (
          <p className="text-slate-600">{`No stairs or lifts to line up with Floor ${reference.floor_number} yet. Shift it by hand below.`}</p>
        )}

        <label htmlFor={ids.ghost} className="flex items-center gap-2">
          <input id={ids.ghost} type="checkbox" checked={showGhost} onChange={(event) => onShowGhostChange(event.target.checked)} className="h-4 w-4" />
          {`Show Floor ${reference.floor_number} underneath`}
        </label>

        <fieldset>
          <legend className="mb-1 font-medium text-slate-800">Shift by hand (map units)</legend>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor={ids.dx} className="block text-xs text-slate-600">Right (+) / left (−)</label>
              <input id={ids.dx} type="number" step="1" value={draft.dx} onChange={(event) => setDraft((d) => ({ ...d, dx: event.target.value }))} className={`${INPUT} w-28`} />
            </div>
            <div>
              <label htmlFor={ids.dy} className="block text-xs text-slate-600">Down (+) / up (−)</label>
              <input id={ids.dy} type="number" step="1" value={draft.dy} onChange={(event) => setDraft((d) => ({ ...d, dy: event.target.value }))} className={`${INPUT} w-28`} />
            </div>
            <button
              type="button"
              onClick={() => save(manual, `Floor ${floorNumber}: ${shiftText(manual)} saved.`)}
              disabled={busy || dirty || !manualValid || !differs(manual)}
              className={BUTTON.secondary}
            >
              Save shift
            </button>
            <button
              type="button"
              onClick={() => save({ dx: 0, dy: 0 }, `Floor ${floorNumber} is no longer shifted.`)}
              disabled={busy || dirty || !differs({ dx: 0, dy: 0 })}
              className={BUTTON.secondary}
            >
              <RotateCcw aria-hidden="true" className="h-4 w-4" />
              Reset
            </button>
          </div>
        </fieldset>
        {dirty && <p className="text-amber-900">Save the floor first: shifting it reloads the building.</p>}
        {state.status === 'done' && <p role="status" className="font-medium text-emerald-800">{state.message}</p>}
        {state.status === 'error' && <ErrorNotice message={state.message} />}
      </div>
    </Card>
  );
}
