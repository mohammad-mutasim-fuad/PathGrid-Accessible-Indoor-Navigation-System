import {
  useEffect, useId, useMemo, useRef, useState,
} from 'react';
import {
  Check, Copy, Download, ExternalLink, Info, QrCode,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import {
  BUTTON, Card, ErrorNotice, INPUT, PageHeader,
} from './AdminUi';
import {
  buildNavigationUrl,
  buildQrFilename,
  canvasToPngBlob,
  createQrMatrix,
  drawQrToCanvas,
  getQrNodeOptions,
  QR_QUIET_ZONE,
  qrMatrixToSvgPath,
} from '../../services/qrService';
import { SELECTABLE_NODE_TYPES } from '../../services/routeUtils';
import SignKitCard from './SignKitCard';

const MODES = [
  { id: 'start', label: 'You are here', help: 'Opens the map with this spot as the start point.' },
  { id: 'to', label: 'Directions to', help: 'Opens the map with this place as the destination, e.g. on a poster.' },
];

const STATUS_RESET_MS = 2500;

/** App base path (CRA PUBLIC_URL may be empty, a path or an absolute URL). */
const getBasePath = () => new URL(process.env.PUBLIC_URL || '/', window.location.origin).pathname;

/** Copies text, falling back to a selected input + execCommand for older browsers. */
const copyText = async (text, inputElement) => {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to the legacy path (e.g. clipboard permission denied)
    }
  }
  if (!inputElement || typeof document.execCommand !== 'function') return false;
  inputElement.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  }
};

/** Saves `href` as `filename` through a temporary <a download>. */
const triggerDownload = (href, filename) => {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
};

function QrPreview({ matrix, label }) {
  const viewBoxSize = matrix.size + QR_QUIET_ZONE * 2;
  const path = useMemo(() => qrMatrixToSvgPath(matrix, QR_QUIET_ZONE), [matrix]);

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      shapeRendering="crispEdges"
      className="h-64 w-64 rounded-lg border border-slate-200 bg-white"
      data-testid="qr-preview"
    >
      <rect width={viewBoxSize} height={viewBoxSize} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}

/**
 * /admin/qr-codes: generate, preview, copy and download QR codes that open the
 * public map at a building, floor and start location.
 */
export default function QrCodes() {
  const { building, floors, mode } = useAdminData();
  const floorSelectId = useId();
  const nodeSelectId = useId();
  const urlInputId = useId();
  const urlInputRef = useRef(null);

  const [selectedFloor, setSelectedFloor] = useState(null);
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [qrMode, setQrMode] = useState('start');
  const [copyState, setCopyState] = useState('idle');
  const [downloadState, setDownloadState] = useState({ status: 'idle', message: '' });

  const buildingId = building?.building_id ?? null;
  const floorList = useMemo(
    () => (Array.isArray(floors) ? floors : [])
      .filter((floor) => Number.isInteger(floor?.floor_number))
      .sort((a, b) => a.floor_number - b.floor_number),
    [floors],
  );
  const floorNumbers = floorList.map((floor) => floor.floor_number);

  // Derive valid selections so a building switch or a deleted floor/node can
  // never leave the generator pointing at something that no longer exists.
  let activeFloor = null;
  if (floorNumbers.includes(selectedFloor)) activeFloor = selectedFloor;
  else if (floorNumbers.includes(building?.default_floor)) activeFloor = building.default_floor;
  else if (floorNumbers.length > 0) [activeFloor] = floorNumbers;

  const activeFloorDoc = floorList.find((floor) => floor.floor_number === activeFloor);
  // "Directions to" codes need a place visitors can pick as a destination.
  const nodeOptions = useMemo(() => {
    const nodes = activeFloorDoc?.graph_topology?.nodes ?? [];
    return getQrNodeOptions(qrMode === 'to'
      ? nodes.filter((node) => SELECTABLE_NODE_TYPES.includes(node.type) && node.hidden !== true)
      : nodes);
  }, [activeFloorDoc, qrMode]);
  const activeNode = nodeOptions.find((node) => node.id === selectedNodeId) ?? nodeOptions[0] ?? null;
  const nodeGroups = useMemo(() => {
    const groups = new Map();
    nodeOptions.forEach((node) => {
      if (!groups.has(node.typeLabel)) groups.set(node.typeLabel, []);
      groups.get(node.typeLabel).push(node);
    });
    return [...groups.entries()];
  }, [nodeOptions]);

  const targetUrl = useMemo(() => {
    if (!buildingId || activeFloor === null || !activeNode) return '';
    return buildNavigationUrl({
      origin: window.location.origin,
      basePath: getBasePath(),
      buildingId,
      floor: activeFloor,
      nodeId: activeNode.id,
      mode: qrMode,
    });
  }, [buildingId, activeFloor, activeNode, qrMode]);

  const qr = useMemo(() => {
    if (!targetUrl) return { matrix: null, error: '' };
    try {
      return { matrix: createQrMatrix(targetUrl), error: '' };
    } catch (error) {
      return { matrix: null, error: `Could not generate a QR code for this link. ${error.message}` };
    }
  }, [targetUrl]);

  // A new target makes earlier "Copied" / "Downloaded" messages misleading.
  useEffect(() => {
    setCopyState('idle');
    setDownloadState({ status: 'idle', message: '' });
  }, [targetUrl]);

  useEffect(() => {
    if (copyState === 'idle') return undefined;
    const timer = setTimeout(() => setCopyState('idle'), STATUS_RESET_MS);
    return () => clearTimeout(timer);
  }, [copyState]);

  const handleFloorChange = (value) => {
    setSelectedFloor(Number(value));
    setSelectedNodeId(null);
  };

  const handleCopy = async () => {
    const ok = await copyText(targetUrl, urlInputRef.current);
    setCopyState(ok ? 'copied' : 'error');
  };

  const handleDownload = async () => {
    if (!qr.matrix || !activeNode) return;
    const filename = buildQrFilename(buildingId, activeFloor, activeNode.id, qrMode);
    try {
      const canvas = document.createElement('canvas');
      if (!drawQrToCanvas(canvas, qr.matrix)) {
        throw new Error('This browser cannot draw images.');
      }
      const blob = await canvasToPngBlob(canvas);
      if (blob) {
        const href = URL.createObjectURL(blob);
        triggerDownload(href, filename);
        setTimeout(() => URL.revokeObjectURL(href), 1000);
      } else {
        triggerDownload(canvas.toDataURL('image/png'), filename);
      }
      setDownloadState({ status: 'done', message: `Downloaded ${filename}` });
    } catch (error) {
      setDownloadState({ status: 'error', message: `Could not create the PNG. ${error.message}` });
    }
  };

  let emptyMessage = '';
  if (!building) emptyMessage = 'No building is loaded yet. Load the sample building in Settings to get started.';
  else if (floorList.length === 0) emptyMessage = `${building.building_name ?? buildingId} has no floors yet. Add one in the Map Editor.`;

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="QR Codes"
        description="Print QR codes for entrances, elevators and rooms: “you are here” codes set the start point, “directions to” codes set the destination."
      />

      {emptyMessage ? (
        <Card title="QR Code Generator" icon={QrCode}>
          <p role="status" className="text-sm text-slate-700">{emptyMessage}</p>
        </Card>
      ) : (
        <Card title="QR Code Generator" icon={QrCode}>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0 space-y-4">
              <fieldset>
                <legend className="mb-1 text-sm font-medium text-slate-700">What the code does</legend>
                <div className="flex flex-wrap gap-2">
                  {MODES.map((option) => (
                    <label
                      key={option.id}
                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                        qrMode === option.id ? 'border-blue-700 bg-blue-50 font-semibold text-blue-900' : 'border-slate-300 text-slate-800'
                      }`}
                    >
                      <input
                        type="radio"
                        name="qr-mode"
                        value={option.id}
                        checked={qrMode === option.id}
                        onChange={() => {
                          setQrMode(option.id);
                          setSelectedNodeId(null);
                        }}
                        className="accent-blue-700"
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-slate-500">{MODES.find((m) => m.id === qrMode).help}</p>
              </fieldset>

              <div>
                <label htmlFor={floorSelectId} className="mb-1 block text-sm font-medium text-slate-700">Floor</label>
                <select
                  id={floorSelectId}
                  value={activeFloor ?? ''}
                  onChange={(event) => handleFloorChange(event.target.value)}
                  className={INPUT}
                >
                  {floorList.map((floor) => (
                    <option key={floor.floor_number} value={floor.floor_number}>
                      {`Floor ${floor.floor_number}`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor={nodeSelectId} className="mb-1 block text-sm font-medium text-slate-700">
                  {qrMode === 'to' ? 'Destination' : 'Start location'}
                </label>
                {nodeOptions.length === 0 ? (
                  <p role="status" className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">
                    {qrMode === 'to'
                      ? `Floor ${activeFloor} has no rooms, restrooms or entrances visitors can choose. Add some in the Map Editor and save the floor.`
                      : `Floor ${activeFloor} has no entrances, elevators, stairs, ramps, rooms or restrooms yet. Add some in the Map Editor and save the floor.`}
                  </p>
                ) : (
                  <select
                    id={nodeSelectId}
                    value={activeNode?.id ?? ''}
                    onChange={(event) => setSelectedNodeId(event.target.value)}
                    className={INPUT}
                  >
                    {nodeGroups.map(([typeLabel, nodes]) => (
                      <optgroup key={typeLabel} label={typeLabel}>
                        {nodes.map((node) => (
                          <option key={node.id} value={node.id}>{`${node.name} · ${node.typeLabel} (${node.id})`}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                )}
              </div>

              {targetUrl && (
                <div>
                  <label htmlFor={urlInputId} className="mb-1 block text-sm font-medium text-slate-700">Link</label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id={urlInputId}
                      ref={urlInputRef}
                      readOnly
                      value={targetUrl}
                      onFocus={(event) => event.target.select()}
                      className={`${INPUT} font-mono text-xs`}
                    />
                    <button type="button" onClick={handleCopy} className={`${BUTTON.secondary} h-10 shrink-0`}>
                      {copyState === 'copied'
                        ? <Check aria-hidden="true" className="h-4 w-4 text-emerald-700" />
                        : <Copy aria-hidden="true" className="h-4 w-4" />}
                      {copyState === 'copied' ? 'Copied' : 'Copy Link'}
                    </button>
                  </div>
                  <p aria-live="polite" className="mt-1 min-h-5 text-sm">
                    {copyState === 'copied' && <span className="font-medium text-emerald-800">Link copied to clipboard.</span>}
                    {copyState === 'error' && (
                      <span className="font-medium text-red-800">Could not copy automatically. Select the link and copy it manually.</span>
                    )}
                  </p>
                </div>
              )}

              <p className="flex items-start gap-2 text-sm text-slate-600">
                <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  QR codes use the saved map. Save Map Editor changes first. If a location is later deleted, visitors who
                  scan its code are asked to choose a start point.
                  {mode === 'demo' && ' Demo mode: the public map shows the live database, not this demo session.'}
                </span>
              </p>
            </div>

            {qr.matrix && activeNode && (
              <div className="flex flex-col items-center gap-3">
                <QrPreview
                  matrix={qr.matrix}
                  label={qrMode === 'to'
                    ? `QR code with directions to ${activeNode.name} on Floor ${activeFloor}`
                    : `QR code for ${activeNode.name} on Floor ${activeFloor}`}
                />
                <p className="max-w-64 text-center text-sm font-medium text-slate-800">
                  {qrMode === 'to' ? `Directions to ${activeNode.name} · Floor ${activeFloor}` : `${activeNode.name} · Floor ${activeFloor}`}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={handleDownload} className={BUTTON.primary}>
                    <Download aria-hidden="true" className="h-4 w-4" />
                    Download PNG
                  </button>
                  <a href={targetUrl} target="_blank" rel="noopener noreferrer" className={BUTTON.secondary}>
                    <ExternalLink aria-hidden="true" className="h-4 w-4" />
                    Open link
                  </a>
                </div>
                {downloadState.status === 'done' && (
                  <p role="status" className="text-sm font-medium text-emerald-800">{downloadState.message}</p>
                )}
              </div>
            )}
          </div>

          {qr.error && <div className="mt-4"><ErrorNotice message={qr.error} /></div>}
          {downloadState.status === 'error' && <div className="mt-4"><ErrorNotice message={downloadState.message} /></div>}
        </Card>
      )}
      {building && floorList.length > 0 && <SignKitCard building={building} floors={floorList} />}
    </div>
  );
}
