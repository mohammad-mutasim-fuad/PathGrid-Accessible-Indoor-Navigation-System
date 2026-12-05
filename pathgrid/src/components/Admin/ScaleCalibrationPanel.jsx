import { useId, useState } from 'react';
import { LoaderCircle, Ruler, X } from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import { BUTTON, Card, ErrorNotice, INPUT } from './AdminUi';
import { describeFirestoreError } from '../../services/adminService';
import { computeUnitsPerMeter } from '../../services/topologyEditor';

const round = (value, digits = 1) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * Measure tool panel: shows the length of the measured line and lets the
 * admin turn it into the building scale ("this line is 12 m").
 *
 * Setting the scale re-weights distances on every floor and reloads the
 * building, so it requires the current floor to have no unsaved edits.
 */
export default function ScaleCalibrationPanel({
  points, unitsPerMeter, dirty, floorNumber, onClear, onBusyChange,
  // Site map editor (step 6b): where the scale is saved and what it covers.
  onSetScale, subject, scope = 'every floor',
}) {
  const { setBuildingScale, mode } = useAdminData();
  const applyScale = onSetScale ?? setBuildingScale;
  const what = subject ?? `Floor ${floorNumber}`;
  const metersId = useId();
  const [meters, setMeters] = useState('');
  const [state, setState] = useState({ status: 'idle', message: '' });

  const length = points.length === 2
    ? Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y)
    : null;

  let preview = null;
  let previewError = '';
  if (length !== null && meters.trim() !== '') {
    try {
      preview = computeUnitsPerMeter(length, Number(meters));
    } catch (error) {
      previewError = error.message;
    }
  }

  const blockedReason = dirty
    ? `Save or discard your changes on ${what} first: the scale updates distances on ${scope}.`
    : '';

  const apply = async () => {
    if (preview === null) return;
    setState({ status: 'saving', message: '' });
    onBusyChange?.(true);
    try {
      const result = await applyScale(preview);
      const keptNote = result.kept > 0
        ? ` Kept ${result.kept} distance${result.kept === 1 ? '' : 's'} you entered by hand.`
        : '';
      setState({
        status: 'done',
        message: `Scale set to ${result.unitsPerMeter} map units per metre. Updated ${result.rescaled} distance${result.rescaled === 1 ? '' : 's'} on ${scope === 'every floor' ? 'all floors' : scope}.${keptNote}${mode === 'demo' ? ' (Demo session only.)' : ''}`,
      });
      setMeters('');
    } catch (error) {
      setState({ status: 'error', message: error?.code ? describeFirestoreError(error) : error.message });
    } finally {
      onBusyChange?.(false);
    }
  };

  return (
    <Card
      title="Measure & calibrate"
      icon={Ruler}
      actions={points.length > 0 && (
        <button type="button" onClick={onClear} className={`${BUTTON.secondary} h-8 px-2`}>
          <X aria-hidden="true" className="h-4 w-4" />
          Clear line
        </button>
      )}
    >
      <div className="space-y-3 text-sm">
        {length === null ? (
          <p className="text-slate-700">
            {points.length === 0
              ? 'Click two points on the map whose real distance you know, for example both ends of a wall or a corridor.'
              : 'Now click the second point.'}
          </p>
        ) : (
          <p role="status" className="text-slate-800">
            <span className="font-medium">Line length: </span>
            {`${round(length)} map units ≈ ${round(length / unitsPerMeter)} m at the current scale`}
          </p>
        )}

        {length !== null && (
          <>
            <div>
              <label htmlFor={metersId} className="mb-1 block font-medium text-slate-700">Real length of this line (m)</label>
              <input
                id={metersId}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={meters}
                onChange={(event) => setMeters(event.target.value)}
                className={INPUT}
              />
            </div>
            {preview !== null && (
              <p className="text-slate-700">{`New scale: ${preview} map units per metre.`}</p>
            )}
            {previewError && <p className="font-medium text-red-800">{previewError}</p>}
            <button
              type="button"
              onClick={apply}
              disabled={preview === null || Boolean(blockedReason) || state.status === 'saving'}
              title={blockedReason || undefined}
              className={BUTTON.primary}
            >
              {state.status === 'saving' && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}
              {state.status === 'saving' ? 'Setting scale…' : 'Set building scale'}
            </button>
            {blockedReason && <p className="text-xs text-slate-600">{blockedReason}</p>}
          </>
        )}

        {state.status === 'done' && <p role="status" className="font-medium text-emerald-800">{state.message}</p>}
        {state.status === 'error' && <ErrorNotice message={state.message} />}
      </div>
    </Card>
  );
}
