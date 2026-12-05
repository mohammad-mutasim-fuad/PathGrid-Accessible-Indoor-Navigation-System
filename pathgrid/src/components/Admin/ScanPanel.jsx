import { useId, useMemo, useState } from 'react';
import {
  Check, LoaderCircle, ScanLine, X,
} from 'lucide-react';
import { BUTTON, Card, ErrorNotice } from './AdminUi';
import { buildScanDraft, corridorNodeIds } from '../../services/topologyEditor';

const DEFAULT_DOOR_METERS = 1;
const DEFAULT_DOOR_PERCENT = 1.2;
const DEFAULT_CORRIDOR_ASPECT = 3;
const DEFAULT_THRESHOLD = 160;

function Slider({
  id, label, value, display, min, max, step, onChange, disabled = false, hint = '',
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 flex justify-between font-medium text-slate-700">
        <span>{label}</span>
        <span className="tabular-nums text-slate-500">{display}</span>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-blue-700"
      />
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

/**
 * "Scan floor plan" (roadmap step 2): detects walkways on the current
 * floor's plan, previews them on the canvas and adds them to the editor on
 * Accept, as one undoable step. Nothing is saved until the floor is saved.
 */
export default function ScanPanel({
  floorNumber,
  planSrc,
  topology,
  takenIds,
  unitsPerMeter,
  isScaleSet,
  onPreview,
  onAccept,
  disabled = false,
}) {
  const ids = {
    door: useId(), aspect: useId(), threshold: useId(), auto: useId(), replace: useId(),
  };
  const [doorMeters, setDoorMeters] = useState(DEFAULT_DOOR_METERS);
  const [doorPercent, setDoorPercent] = useState(DEFAULT_DOOR_PERCENT);
  const [corridorAspect, setCorridorAspect] = useState(DEFAULT_CORRIDOR_ASPECT);
  const [autoThreshold, setAutoThreshold] = useState(true);
  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD);
  const [replace, setReplace] = useState(false);
  const [state, setState] = useState({ status: 'idle', message: '' });
  const [draft, setDraft] = useState(null);
  const [scannedWith, setScannedWith] = useState('');

  const existingCorridors = useMemo(() => corridorNodeIds(topology), [topology]);
  const options = useMemo(() => ({
    ...(isScaleSet ? { doorGap: doorMeters * unitsPerMeter } : { doorGapRatio: doorPercent / 100 }),
    corridorAspect,
    threshold: autoThreshold ? null : threshold,
  }), [isScaleSet, doorMeters, unitsPerMeter, doorPercent, corridorAspect, autoThreshold, threshold]);
  const optionsKey = JSON.stringify({ options, replace });
  const stale = draft !== null && scannedWith !== optionsKey;

  const clearDraft = () => {
    setDraft(null);
    onPreview(null);
  };

  const scan = async () => {
    setState({ status: 'scanning', message: '' });
    clearDraft();
    try {
      const { scanPlanImage } = await import('../../services/planScanClient');
      const result = await scanPlanImage(planSrc, options);
      const removing = new Set(replace ? existingCorridors : []);
      const next = buildScanDraft({
        walkways: result.walkways,
        floorNumber,
        takenIds: new Set([...takenIds].filter((id) => !removing.has(id))),
        unitsPerMeter,
      });
      if (next.nodes.length === 0) {
        setState({
          status: 'empty',
          message: 'No corridors were found. Try a larger door gap or a lower corridor shape value, or set the wall darkness manually. Walls must be dark lines on a light background.',
        });
        return;
      }
      // Remember what this draft replaces: ids were chosen for exactly that.
      setDraft({ ...next, removeNodeIds: [...removing] });
      setScannedWith(optionsKey);
      onPreview(next);
      const roomNote = result.stats.roomRegions > 0
        ? ` ${result.stats.roomRegions} room area${result.stats.roomRegions === 1 ? '' : 's'} also detected.`
        : '';
      setState({
        status: 'ready',
        message: `Found ${next.nodes.length} walkway point${next.nodes.length === 1 ? '' : 's'} and ${next.edges.length} connection${next.edges.length === 1 ? '' : 's'} in ${result.stats.corridorRegions} corridor area${result.stats.corridorRegions === 1 ? '' : 's'}.${roomNote} The preview is shown in teal.`,
      });
    } catch (error) {
      setState({ status: 'error', message: error?.message ?? 'The floor plan could not be scanned.' });
    }
  };

  const accept = () => {
    if (!draft) return;
    onAccept(draft);
    clearDraft();
    // The accepted points are now "existing corridors": never replace them by default.
    setReplace(false);
    setState({
      status: 'accepted',
      message: `Added ${draft.nodes.length} walkway points to Floor ${floorNumber}. Check them, connect rooms to the nearest point, then save the floor. Undo removes them all.`,
    });
  };

  const discard = () => {
    clearDraft();
    setState({ status: 'idle', message: '' });
  };

  const scanning = state.status === 'scanning';
  const controlsDisabled = disabled || scanning;

  return (
    <Card title="Scan floor plan" icon={ScanLine}>
      <div className="space-y-4 text-sm">
        <p className="text-slate-700">
          Detect corridors on the plan and add them as walkway points. You review the result before anything is added.
        </p>

        {isScaleSet ? (
          <Slider
            id={ids.door}
            label="Widest door gap"
            value={doorMeters}
            display={`${doorMeters.toFixed(1)} m`}
            min={0.5}
            max={3}
            step={0.1}
            onChange={setDoorMeters}
            disabled={controlsDisabled}
            hint="Openings up to this width are treated as doors between rooms and corridors."
          />
        ) : (
          <Slider
            id={ids.door}
            label="Widest door gap"
            value={doorPercent}
            display={`${doorPercent.toFixed(1)}% of plan`}
            min={0.3}
            max={5}
            step={0.1}
            onChange={setDoorPercent}
            disabled={controlsDisabled}
            hint="Calibrate the scale first to set this in metres."
          />
        )}
        <Slider
          id={ids.aspect}
          label="Corridor shape (length ÷ width)"
          value={corridorAspect}
          display={`≥ ${corridorAspect.toFixed(1)}`}
          min={1.5}
          max={8}
          step={0.5}
          onChange={setCorridorAspect}
          disabled={controlsDisabled}
          hint="Lower it if corridors are missed; raise it if long rooms are taken for corridors."
        />
        <div className="space-y-2">
          <label htmlFor={ids.auto} className="flex items-center gap-2 font-medium text-slate-700">
            <input
              id={ids.auto}
              type="checkbox"
              checked={autoThreshold}
              onChange={(event) => setAutoThreshold(event.target.checked)}
              disabled={controlsDisabled}
              className="h-4 w-4 accent-blue-700"
            />
            Detect wall darkness automatically
          </label>
          {!autoThreshold && (
            <Slider
              id={ids.threshold}
              label="Wall darkness"
              value={threshold}
              display={`${threshold}`}
              min={20}
              max={240}
              step={5}
              onChange={setThreshold}
              disabled={controlsDisabled}
              hint="Pixels darker than this count as walls."
            />
          )}
        </div>
        {existingCorridors.length > 0 && (
          <label htmlFor={ids.replace} className="flex items-start gap-2 text-slate-700">
            <input
              id={ids.replace}
              type="checkbox"
              checked={replace}
              onChange={(event) => setReplace(event.target.checked)}
              disabled={controlsDisabled}
              className="mt-0.5 h-4 w-4 accent-blue-700"
            />
            <span>
              {`Replace the ${existingCorridors.length} existing corridor point${existingCorridors.length === 1 ? '' : 's'}`}
              <span className="block text-xs text-slate-500">Rooms, entrances, stairs and elevators are kept; their connections to removed points are not.</span>
            </span>
          </label>
        )}

        <button type="button" onClick={scan} disabled={controlsDisabled || !planSrc} className={BUTTON.primary}>
          {scanning
            ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
            : <ScanLine aria-hidden="true" className="h-4 w-4" />}
          {scanning ? 'Scanning…' : draft ? 'Scan again' : 'Scan floor plan'}
        </button>

        {state.status === 'error' && <ErrorNotice message={state.message} />}
        {(state.status === 'ready' || state.status === 'empty' || state.status === 'accepted') && (
          <p role="status" className={state.status === 'empty' ? 'text-amber-800' : 'font-medium text-emerald-800'}>
            {state.message}
          </p>
        )}
        {stale && <p className="text-xs text-amber-800">Settings changed. Scan again to update the preview.</p>}

        {draft && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={accept} disabled={disabled} className={BUTTON.primary}>
              <Check aria-hidden="true" className="h-4 w-4" />
              Accept walkways
            </button>
            <button type="button" onClick={discard} className={BUTTON.secondary}>
              <X aria-hidden="true" className="h-4 w-4" />
              Discard
            </button>
          </div>
        )}
      </div>
    </Card>
  );
}
