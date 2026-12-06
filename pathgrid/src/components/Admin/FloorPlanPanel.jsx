import { useId, useRef, useState } from 'react';
import {
  Eye, EyeOff, ImageUp, LoaderCircle, Ruler, Trash,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import { BUTTON, Card, ErrorNotice } from './AdminUi';
import PlanImportDialog from './PlanImportDialog';
import { describeFirestoreError } from '../../services/adminService';
import {
  ACCEPTED_PLAN_EXTENSIONS_WITH_PDF, isFloorPlanPointer, isPdfFile, prepareFloorPlan, validatePdfFile, validatePlanFile,
} from '../../services/floorPlanService';

const kilobytes = (base64) => Math.round((base64.length * 3) / 4 / 1024);

/**
 * Editor side panel for the current floor's plan image: upload / replace /
 * remove, show/hide and opacity, plus the building scale and a shortcut to
 * the calibration tool.
 *
 * Uploading reloads the building, so it is only allowed when the floor has
 * no unsaved edits (they would otherwise be discarded by the reload).
 */
export default function FloorPlanPanel({
  floorNumber,
  floorSaved,
  floorPlanUrl,
  planStatus,
  dirty,
  disabled = false,
  showPlan,
  onShowPlanChange,
  opacity,
  onOpacityChange,
  unitsPerMeter,
  isScaleSet,
  onCalibrate,
  onBusyChange,
  // Site map editor (step 6b): what the plan belongs to and how to store it.
  subject,
  onUpload,
  onRemove,
  title = 'Floor plan',
  // Wording for other kinds of plan (the campus map); defaults read "floor plan".
  noun = 'plan',
  uploadLabel = 'Upload floor plan',
  readyText,
  emptyText,
  // Injectable PDF opener (tests); defaults to services/pdfPlanImport.
  openPdf,
}) {
  const { uploadFloorPlan, removeFloorPlan, mode } = useAdminData();
  const what = subject ?? `Floor ${floorNumber}`;
  const upload = onUpload ?? ((plan) => uploadFloorPlan(floorNumber, plan));
  const remove = onRemove ?? (() => removeFloorPlan(floorNumber));
  const inputRef = useRef(null);
  const opacityId = useId();
  const [state, setState] = useState({ status: 'idle', message: '' });
  const [pdfFile, setPdfFile] = useState(null);

  const hasPlan = Boolean(floorPlanUrl);
  const isStoredPlan = isFloorPlanPointer(floorPlanUrl);
  const busy = state.status === 'processing' || state.status === 'uploading' || state.status === 'removing';

  let blockedReason = '';
  if (!floorSaved) blockedReason = `Save ${what} first, then upload its plan.`;
  else if (dirty) blockedReason = `Save or discard your changes on ${what} first.`;

  const run = async (status, task) => {
    setState({ status, message: '' });
    onBusyChange?.(true);
    try {
      await task();
    } catch (error) {
      setState({ status: 'error', message: error?.code ? describeFirestoreError(error) : error.message });
    } finally {
      onBusyChange?.(false);
    }
  };

  const savedMessage = (plan) => {
    const labels = plan.text_labels?.length ?? 0;
    return `Plan saved: ${plan.width} × ${plan.height} px, ${kilobytes(plan.data)} KB`
      + `${mode === 'demo' ? ' (demo session only)' : ''}.`
      + (labels > 0 ? ` ${labels} room label${labels === 1 ? ' was' : 's were'} read from the PDF: scanning uses them to name rooms.` : '');
  };

  const handleFile = async (file) => {
    if (!file) return;
    const pdf = isPdfFile(file);
    const invalid = pdf ? validatePdfFile(file) : validatePlanFile(file);
    if (invalid) {
      setState({ status: 'error', message: invalid });
      return;
    }
    if (hasPlan
      // eslint-disable-next-line no-alert
      && !window.confirm(`Replace the ${noun} of ${what}? Nodes keep their current positions.`)) {
      return;
    }
    if (pdf) {
      setState({ status: 'idle', message: '' });
      setPdfFile(file);
      return;
    }
    await run('processing', async () => {
      const plan = await prepareFloorPlan(file);
      setState({ status: 'uploading', message: '' });
      await upload(plan);
      setState({ status: 'done', message: savedMessage(plan) });
    });
  };

  /** Called by the PDF dialog with the prepared plan; errors stay in the dialog. */
  const importPdfPlan = async (plan) => {
    onBusyChange?.(true);
    try {
      await upload(plan);
    } catch (error) {
      throw new Error(error?.code ? describeFirestoreError(error) : error.message);
    } finally {
      onBusyChange?.(false);
    }
    setPdfFile(null);
    setState({ status: 'done', message: savedMessage(plan) });
  };

  const handleRemove = async () => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Remove the ${noun} image from ${what}? Nodes and connections are not affected.`)) return;
    await run('removing', async () => {
      await remove();
      setState({ status: 'done', message: `Plan removed from ${what}.` });
    });
  };

  const busyLabel = {
    processing: 'Compressing image…',
    uploading: 'Uploading…',
    removing: 'Removing…',
  }[state.status];

  return (
    <Card title={title} icon={ImageUp}>
      <div className="space-y-4 text-sm">
        <p className="text-slate-700">
          {hasPlan && planStatus === 'loading' && 'Loading the floor plan…'}
          {hasPlan && planStatus === 'error' && 'The floor plan image could not be loaded.'}
          {hasPlan && planStatus === 'ready' && `${readyText ?? `${what} has a plan`}${isStoredPlan ? '' : ' (external image link)'}.`}
          {!hasPlan && (emptyText ?? `Upload a PDF, PNG, JPEG or WebP plan of ${what} to trace on top of it. PDFs keep their room names.`)}
        </p>

        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_PLAN_EXTENSIONS_WITH_PDF}
          className="sr-only"
          tabIndex={-1}
          aria-label={`Plan image file for ${what}`}
          onChange={(event) => {
            const [file] = event.target.files ?? [];
            // Reset so choosing the same file again still triggers a change.
            // eslint-disable-next-line no-param-reassign
            event.target.value = '';
            handleFile(file);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={disabled || busy || Boolean(blockedReason)}
            title={blockedReason || undefined}
            className={BUTTON.secondary}
          >
            {busy && state.status !== 'removing'
              ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
              : <ImageUp aria-hidden="true" className="h-4 w-4" />}
            {busy && state.status !== 'removing' ? busyLabel : hasPlan ? `Replace ${noun}` : uploadLabel}
          </button>
          {hasPlan && (
            <button
              type="button"
              onClick={handleRemove}
              disabled={disabled || busy || Boolean(blockedReason)}
              title={blockedReason || undefined}
              className={`${BUTTON.secondary} text-red-800 hover:bg-red-50`}
            >
              {state.status === 'removing'
                ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
                : <Trash aria-hidden="true" className="h-4 w-4" />}
              {state.status === 'removing' ? busyLabel : 'Remove'}
            </button>
          )}
        </div>
        {blockedReason && !busy && <p className="text-xs text-slate-600">{blockedReason}</p>}
        {state.status === 'done' && <p role="status" className="font-medium text-emerald-800">{state.message}</p>}
        {state.status === 'error' && <ErrorNotice message={state.message} />}

        {hasPlan && (
          <div className="space-y-3 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={() => onShowPlanChange(!showPlan)}
              aria-pressed={showPlan}
              className={`${BUTTON.secondary} h-9`}
            >
              {showPlan ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
              {showPlan ? 'Hide plan' : 'Show plan'}
            </button>
            <div>
              <label htmlFor={opacityId} className="mb-1 flex justify-between font-medium text-slate-700">
                <span>Plan opacity</span>
                <span className="tabular-nums text-slate-500">{`${Math.round(opacity * 100)}%`}</span>
              </label>
              <input
                id={opacityId}
                type="range"
                min="0.2"
                max="1"
                step="0.05"
                value={opacity}
                disabled={!showPlan}
                onChange={(event) => onOpacityChange(Number(event.target.value))}
                className="w-full accent-blue-700"
              />
            </div>
          </div>
        )}

        <div className="space-y-2 border-t border-slate-200 pt-3">
          <p className="text-slate-700">
            <span className="font-medium">Scale: </span>
            {isScaleSet
              ? `${unitsPerMeter} map units = 1 m`
              : `not calibrated (assuming ${unitsPerMeter} map units = 1 m)`}
          </p>
          <button type="button" onClick={onCalibrate} disabled={disabled} className={`${BUTTON.secondary} h-9`}>
            <Ruler aria-hidden="true" className="h-4 w-4" />
            Calibrate scale
          </button>
        </div>
      </div>
      {pdfFile && (
        <PlanImportDialog
          file={pdfFile}
          subject={what}
          openPdf={openPdf}
          onImport={importPdfPlan}
          onClose={() => setPdfFile(null)}
        />
      )}
    </Card>
  );
}
