import {
  useCallback, useEffect, useId, useRef, useState,
} from 'react';
import {
  ChevronLeft, ChevronRight, Crop, FileUp, LoaderCircle, X,
} from 'lucide-react';
import { BUTTON, ErrorNotice } from './AdminUi';

const WHOLE_PAGE = Object.freeze({
  x: 0, y: 0, width: 1, height: 1,
});
/** Selections smaller than this (fraction of the page) are treated as a click. */
const MIN_SELECTION = 0.02;

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const percent = (value) => `${Math.round(value * 100)}%`;

/** Normalised rectangle between two points (fractions of the preview). */
export const selectionBetween = (a, b) => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x, y, width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y),
  };
};

/** Releases an opened PDF; a failure here must never break the page. */
const closePdf = (pdf) => {
  try {
    pdf?.destroy?.();
  } catch {
    // Already closed.
  }
};

const isWholePage = (area) => area.x === 0 && area.y === 0 && area.width === 1 && area.height === 1;

/**
 * Modal for importing a PDF floor plan: choose the page, optionally drag a
 * rectangle around the building (leaving out legends, title blocks and
 * surroundings), then import. Room names printed on the plan are read from
 * the PDF's text.
 *
 * @param {object} props
 * @param {File} props.file
 * @param {string} props.subject - "Floor 2", "the campus site plan"
 * @param {(plan: object) => Promise<void>} props.onImport - receives the prepared plan
 * @param {() => void} props.onClose
 * @param {(file: File) => Promise<object>} [props.openPdf] - injectable for tests
 */
export default function PlanImportDialog({
  file, subject, onImport, onClose, openPdf,
}) {
  const titleId = useId();
  const pageId = useId();
  const dialogRef = useRef(null);
  const previewRef = useRef(null);
  const dragStart = useRef(null);
  const [pdf, setPdf] = useState(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [preview, setPreview] = useState(null);
  const [area, setArea] = useState(WHOLE_PAGE);
  const [dragArea, setDragArea] = useState(null);
  const [state, setState] = useState({ status: 'opening', message: '' });

  const busy = state.status === 'opening' || state.status === 'importing';

  // Open the PDF once; close it when the dialog goes away.
  useEffect(() => {
    let cancelled = false;
    let opened = null;
    (async () => {
      try {
        const open = openPdf ?? (await import('../../services/pdfPlanImport')).openPdfPlan;
        opened = await open(file);
        if (cancelled) {
          closePdf(opened);
          return;
        }
        setPdf(opened);
        setState({ status: 'idle', message: '' });
      } catch (error) {
        if (!cancelled) setState({ status: 'error', message: error?.message ?? 'This PDF could not be opened.' });
      }
    })();
    return () => {
      cancelled = true;
      closePdf(opened);
    };
  }, [file, openPdf]);

  // Render the chosen page.
  useEffect(() => {
    if (!pdf) return undefined;
    let cancelled = false;
    setPreview(null);
    setArea(WHOLE_PAGE);
    pdf.renderPreview(pageNumber).then((result) => {
      if (!cancelled) setPreview(result);
    }).catch(() => {
      if (!cancelled) setState({ status: 'error', message: `Page ${pageNumber} could not be shown.` });
    });
    return () => { cancelled = true; };
  }, [pdf, pageNumber]);

  // Focus the dialog when it opens; Escape closes it; Tab stays inside.
  useEffect(() => {
    dialogRef.current?.focus();
  }, []);
  const handleKeyDown = useCallback((event) => {
    if (event.key === 'Escape' && state.status !== 'importing') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const focusable = [...dialogRef.current.querySelectorAll('button:not([disabled]), select:not([disabled])')];
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }, [onClose, state.status]);

  const pointAt = (event) => {
    const rect = previewRef.current.getBoundingClientRect();
    return {
      x: clamp01((event.clientX - rect.left) / (rect.width || 1)),
      y: clamp01((event.clientY - rect.top) / (rect.height || 1)),
    };
  };
  const onPointerDown = (event) => {
    if (busy || !preview) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragStart.current = pointAt(event);
    setDragArea(selectionBetween(dragStart.current, dragStart.current));
  };
  const onPointerMove = (event) => {
    if (!dragStart.current) return;
    setDragArea(selectionBetween(dragStart.current, pointAt(event)));
  };
  const onPointerUp = (event) => {
    if (!dragStart.current) return;
    const selection = selectionBetween(dragStart.current, pointAt(event));
    dragStart.current = null;
    setDragArea(null);
    if (selection.width >= MIN_SELECTION && selection.height >= MIN_SELECTION) setArea(selection);
  };

  const runImport = async () => {
    if (!pdf) return;
    setState({ status: 'importing', message: '' });
    try {
      const plan = await pdf.importArea(pageNumber, area);
      await onImport(plan);
    } catch (error) {
      setState({ status: 'error', message: error?.message ?? 'The plan could not be imported.' });
    }
  };

  const shown = dragArea ?? (isWholePage(area) ? null : area);
  const pageCount = pdf?.pageCount ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl focus:outline-none"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-slate-900">{`Import PDF plan for ${subject}`}</h2>
            <p className="mt-0.5 break-all text-sm text-slate-600">{file?.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={state.status === 'importing'}
            aria-label="Close"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-50"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4 text-sm">
          {pageCount > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPageNumber((n) => Math.max(1, n - 1))}
                disabled={busy || pageNumber <= 1}
                className={`${BUTTON.secondary} h-9`}
              >
                <ChevronLeft aria-hidden="true" className="h-4 w-4" />
                Previous page
              </button>
              <label htmlFor={pageId} className="sr-only">Page</label>
              <select
                id={pageId}
                value={pageNumber}
                onChange={(event) => setPageNumber(Number(event.target.value))}
                disabled={busy}
                className="h-9 rounded-lg border border-slate-300 bg-white px-2"
              >
                {Array.from({ length: pageCount }, (_, i) => (
                  <option key={i + 1} value={i + 1}>{`Page ${i + 1} of ${pageCount}`}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setPageNumber((n) => Math.min(pageCount, n + 1))}
                disabled={busy || pageNumber >= pageCount}
                className={`${BUTTON.secondary} h-9`}
              >
                Next page
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </button>
            </div>
          )}

          <p className="text-slate-700">
            <Crop aria-hidden="true" className="mr-1 inline h-4 w-4 align-text-bottom" />
            Drag on the page to select the building only. Leaving out legends, title blocks and the surroundings gives a sharper plan and a cleaner scan.
          </p>

          <div className="flex justify-center rounded-lg bg-slate-100 p-2">
            {preview ? (
              <div
                ref={previewRef}
                data-testid="crop-surface"
                className="relative max-w-full cursor-crosshair touch-none select-none overflow-hidden"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={() => { dragStart.current = null; setDragArea(null); }}
              >
                <img
                  src={preview.src}
                  alt={`Page ${pageNumber} preview`}
                  draggable={false}
                  className="block max-h-[55vh] max-w-full"
                />
                {shown && (
                  <div
                    data-testid="crop-area"
                    className="pointer-events-none absolute border-2 border-blue-700 bg-blue-500/10 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]"
                    style={{
                      left: percent(shown.x), top: percent(shown.y), width: percent(shown.width), height: percent(shown.height),
                    }}
                  />
                )}
              </div>
            ) : (
              <p className="flex items-center gap-2 py-16 text-slate-600">
                {state.status !== 'error' && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}
                {state.status === 'opening' ? 'Opening the PDF…' : state.status === 'error' ? 'No preview.' : 'Drawing the page…'}
              </p>
            )}
          </div>

          <p role="status" className="text-slate-700">
            {isWholePage(area)
              ? 'Area: the whole page.'
              : `Area: ${percent(area.width)} × ${percent(area.height)} of the page.`}
          </p>
          {state.status === 'error' && <ErrorNotice message={state.message} />}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-5 py-4">
          {!isWholePage(area) && (
            <button type="button" onClick={() => setArea(WHOLE_PAGE)} disabled={busy} className={BUTTON.secondary}>
              Use the whole page
            </button>
          )}
          <button type="button" onClick={onClose} disabled={state.status === 'importing'} className={BUTTON.secondary}>
            Cancel
          </button>
          <button type="button" onClick={runImport} disabled={busy || !preview} className={BUTTON.primary}>
            {state.status === 'importing'
              ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
              : <FileUp aria-hidden="true" className="h-4 w-4" />}
            {state.status === 'importing' ? 'Importing…' : 'Import plan'}
          </button>
        </div>
      </div>
    </div>
  );
}
