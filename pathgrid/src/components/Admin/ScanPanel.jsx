import {
  useEffect, useId, useMemo, useRef, useState,
} from 'react';
import {
  Check, LoaderCircle, ScanLine, X,
} from 'lucide-react';
import { BUTTON, Card, ErrorNotice } from './AdminUi';
import { buildScanDraft, corridorNodeIds } from '../../services/scanDraft';

const DEFAULT_DOOR_METERS = 1;
const DEFAULT_DOOR_PERCENT = 1.2;
const DEFAULT_CORRIDOR_ASPECT = 3;
const DEFAULT_THRESHOLD = 160;
const DEFAULT_COLOR_TOLERANCE = 16;

const rgb = (color) => `rgb(${color.join(', ')})`;
const sameColor = (a, b) => Boolean(a && b) && a.every((v, i) => v === b[i]);

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** One-paragraph summary of what a scan will add. */
export const describeDraft = (summary, stats) => {
  const parts = [];
  if (summary.walkwayPoints > 0) {
    parts.push(stats.mode === 'pathColor'
      ? plural(summary.walkwayPoints, 'path point')
      : `${plural(summary.walkwayPoints, 'walkway point')} in ${plural(stats.corridorRegions, 'corridor area')}`);
  }
  if (summary.rooms > 0) {
    const named = summary.namedRooms ?? 0;
    parts.push(`${plural(summary.rooms, 'room')}${named > 0 ? ` (${named} named from the plan’s text)` : ''}`);
  }
  if ((summary.labelPlaces ?? 0) > 0) {
    parts.push(`${plural(summary.labelPlaces, 'more place')} placed from the plan’s text (check their positions)`);
  }
  if (summary.entrances > 0) parts.push(plural(summary.entrances, 'entrance'));
  let message = `Found ${parts.join(', ') || 'nothing new'}.`;
  if (summary.skippedRooms > 0) message += ` Skipped ${plural(summary.skippedRooms, 'room')} that ${summary.skippedRooms === 1 ? 'is' : 'are'} already mapped.`;
  if (summary.guessedDoors > 0) message += ` ${plural(summary.guessedDoors, 'door')} ${summary.guessedDoors === 1 ? 'was' : 'were'} not visible on the plan and ${summary.guessedDoors === 1 ? 'was' : 'were'} placed on the room edge nearest the corridor: check ${summary.guessedDoors === 1 ? 'it' : 'them'}.`;
  if (summary.unconnectedRooms > 0) message += ` ${plural(summary.unconnectedRooms, 'room')} could not be linked to a corridor: connect ${summary.unconnectedRooms === 1 ? 'it' : 'them'} by hand.`;
  return `${message} The preview is shown in teal.`;
};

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
  planLabels = [],
  topology,
  takenIds,
  unitsPerMeter,
  isScaleSet,
  onPreview,
  onAccept,
  disabled = false,
  // Which things the scan may find (the site map editor only uses walkways).
  kinds = ['walkways', 'rooms', 'entrances'],
  // Campus maps: offer "paths drawn as coloured lines" (and start with it).
  pathStyles = false,
  defaultPathStyle = 'walls',
  scanLabel = 'Scan floor plan',
}) {
  const ids = {
    door: useId(), aspect: useId(), threshold: useId(), auto: useId(), replace: useId(), find: useId(),
    style: useId(), tolerance: useId(),
  };
  const [pathStyle, setPathStyle] = useState(pathStyles ? defaultPathStyle : 'walls');
  const colorMode = pathStyle === 'colour';
  const [palette, setPalette] = useState({ src: '', status: 'idle', colors: [] });
  const [pathColor, setPathColor] = useState(null);
  const [colorTolerance, setColorTolerance] = useState(DEFAULT_COLOR_TOLERANCE);

  // The plan's main colours, read once per plan image, for picking the path
  // colour. (Not keyed on `palette` itself: setting "loading" must not
  // re-run and cancel the request it just started.)
  const paletteSrcRef = useRef('');
  useEffect(() => {
    if (!colorMode || !planSrc || paletteSrcRef.current === planSrc) return undefined;
    let cancelled = false;
    paletteSrcRef.current = planSrc;
    setPalette({ src: planSrc, status: 'loading', colors: [] });
    import('../../services/planScanClient')
      .then(({ readPlanColors }) => readPlanColors(planSrc))
      .then((colors) => {
        if (!cancelled) setPalette({ src: planSrc, status: 'ready', colors });
      })
      .catch(() => {
        if (!cancelled) setPalette({ src: planSrc, status: 'error', colors: [] });
      });
    return () => {
      cancelled = true;
      // Allow a retry if this request is abandoned (e.g. the panel re-renders with another plan).
      if (paletteSrcRef.current === planSrc) paletteSrcRef.current = '';
    };
  }, [colorMode, planSrc]);
  const [include, setInclude] = useState({
    walkways: kinds.includes('walkways'), rooms: kinds.includes('rooms'), entrances: kinds.includes('entrances'),
  });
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
  const options = useMemo(() => (colorMode
    ? { pathColor, pathTolerance: colorTolerance }
    : {
      ...(isScaleSet ? { doorGap: doorMeters * unitsPerMeter } : { doorGapRatio: doorPercent / 100 }),
      corridorAspect,
      threshold: autoThreshold ? null : threshold,
    }), [colorMode, pathColor, colorTolerance, isScaleSet, doorMeters, unitsPerMeter, doorPercent, corridorAspect, autoThreshold, threshold]);
  const optionsKey = JSON.stringify({ options, replace, include });
  const nothingSelected = !include.walkways && !include.rooms && !include.entrances;
  const needsColor = colorMode && !pathColor;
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
      // The floor as it will be when the draft is applied (replaced points removed).
      const base = {
        nodes: topology.nodes.filter((node) => !removing.has(node.id)),
        edges: topology.edges.filter((edge) => !removing.has(edge.source) && !removing.has(edge.target)),
      };
      const next = buildScanDraft({
        scan: result,
        floorNumber,
        takenIds: new Set([...takenIds].filter((id) => !removing.has(id))),
        unitsPerMeter,
        base,
        include,
        textLabels: planLabels,
      });
      if (next.nodes.length === 0) {
        const skipped = next.summary.skippedRooms > 0
          ? ` ${next.summary.skippedRooms} detected room${next.summary.skippedRooms === 1 ? ' is' : 's are'} already mapped.`
          : '';
        setState({
          status: 'empty',
          message: colorMode
            ? 'No paths in that colour were found. Pick another colour, or allow a looser colour match.'
            : `Nothing new was found.${skipped} Try a different door gap (it must be narrower than the corridors) or a lower corridor shape value, or set the wall darkness manually. Walls must be lines darker than the floor around them.`,
        });
        return;
      }
      // Remember what this draft replaces: ids were chosen for exactly that.
      setDraft({ ...next, removeNodeIds: [...removing] });
      setScannedWith(optionsKey);
      onPreview(next);
      setState({ status: 'ready', message: describeDraft(next.summary, result.stats) });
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
      message: `Added ${draft.nodes.length} points and ${draft.edges.length} connections to Floor ${floorNumber}. Name the rooms, check the result, then save the floor. Undo removes the whole scan.`,
    });
  };

  const discard = () => {
    clearDraft();
    setState({ status: 'idle', message: '' });
  };

  const scanning = state.status === 'scanning';
  const controlsDisabled = disabled || scanning;

  return (
    <Card title={scanLabel} icon={ScanLine}>
      <div className="space-y-4 text-sm">
        <p className="text-slate-700">
          {kinds.length === 1 && kinds[0] === 'walkways'
            ? 'Detect the paths on the map. You review the result before anything is added.'
            : 'Detect corridors, rooms with their doors, and entrances on the plan. You review the result before anything is added.'}
        </p>

        {pathStyles && (
          <fieldset>
            <legend className="mb-1 font-medium text-slate-700">How are the paths drawn?</legend>
            {[['colour', 'As coloured lines (most campus maps)'], ['walls', 'As corridors between walls (floor plans)']].map(([value, label]) => (
              <label key={value} htmlFor={`${ids.style}-${value}`} className="flex items-center gap-2 text-slate-700">
                <input
                  id={`${ids.style}-${value}`}
                  type="radio"
                  name={ids.style}
                  value={value}
                  checked={pathStyle === value}
                  onChange={() => setPathStyle(value)}
                  disabled={controlsDisabled}
                  className="h-4 w-4 accent-blue-700"
                />
                {label}
              </label>
            ))}
          </fieldset>
        )}

        {colorMode && (
          <div className="space-y-3">
            <fieldset>
              <legend className="mb-1 font-medium text-slate-700">Path colour</legend>
              {palette.status === 'loading' && <p className="text-slate-600">Reading the map’s colours…</p>}
              {palette.status === 'error' && <p className="text-amber-800">The map’s colours could not be read.</p>}
              {!planSrc && <p className="text-slate-600">Upload a campus map first.</p>}
              {palette.status === 'ready' && (
                <>
                  <p className="mb-2 text-xs text-slate-500">Choose the colour the paths are drawn in.</p>
                  <div className="flex flex-wrap gap-2">
                    {palette.colors.map(({ color, share }) => (
                      <button
                        key={color.join(',')}
                        type="button"
                        onClick={() => setPathColor(color)}
                        disabled={controlsDisabled}
                        aria-pressed={sameColor(pathColor, color)}
                        aria-label={`Path colour ${rgb(color)}, ${Math.round(share * 1000) / 10}% of the map`}
                        title={`${Math.round(share * 1000) / 10}% of the map`}
                        className={`h-9 w-9 rounded-lg border-2 ${sameColor(pathColor, color) ? 'border-blue-700 ring-2 ring-blue-300' : 'border-slate-300'}`}
                        style={{ backgroundColor: rgb(color) }}
                      />
                    ))}
                  </div>
                </>
              )}
            </fieldset>
            <Slider
              id={ids.tolerance}
              label="Colour match"
              value={colorTolerance}
              display={colorTolerance <= 10 ? 'exact' : colorTolerance <= 24 ? 'close' : 'loose'}
              min={4}
              max={48}
              step={2}
              onChange={setColorTolerance}
              disabled={controlsDisabled}
              hint="Loosen it if parts of paths are missed; tighten it if labels or outlines are picked up."
            />
          </div>
        )}

        {!colorMode && (
          <>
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
          </>
        )}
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

        <fieldset>
          <legend className="mb-1 font-medium text-slate-700">Find</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {[['walkways', 'Walkways'], ['rooms', 'Rooms & doors'], ['entrances', 'Entrances']]
              .filter(([key]) => kinds.includes(key))
              .map(([key, label]) => (
              <label key={key} htmlFor={`${ids.find}-${key}`} className="flex items-center gap-2 text-slate-700">
                <input
                  id={`${ids.find}-${key}`}
                  type="checkbox"
                  checked={include[key]}
                  onChange={(event) => setInclude((current) => ({ ...current, [key]: event.target.checked }))}
                  disabled={controlsDisabled}
                  className="h-4 w-4 accent-blue-700"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <button type="button" onClick={scan} disabled={controlsDisabled || !planSrc || nothingSelected || needsColor} className={BUTTON.primary}>
          {scanning
            ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
            : <ScanLine aria-hidden="true" className="h-4 w-4" />}
          {scanning ? 'Scanning…' : draft ? 'Scan again' : scanLabel}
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
              Accept scan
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
