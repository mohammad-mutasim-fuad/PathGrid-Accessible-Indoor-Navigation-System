import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleCheck, CloudDownload, LoaderCircle, Trash2 } from 'lucide-react';
import useOnlineStatus from '../hooks/useOnlineStatus';
import {
  canSaveOffline, getSavedSiteStatus, removeSavedSite, saveSiteForOffline,
} from '../services/offlineDownload';
import { formatBytes } from '../services/offlineMaps';

const formatSavedAt = (iso) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  });
};

const BUTTON = 'flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-60';

/**
 * "Save for offline use": keeps the campus (or building) on this device so
 * the map works without a connection. A saved copy that no longer matches
 * the live map is updated automatically while online.
 *
 * @param {object} props
 * @param {string} props.buildingId - the building the map was opened for
 * @param {string} props.placeName - campus or building name, for the labels
 * @param {{ campus: object|null, buildings: object[] }} props.current - what the page loaded
 * @param {'firestore'|'offline'|'mock'} props.source - where the page's map came from
 */
export default function OfflineSaveCard({
  buildingId, placeName, current, source,
}) {
  const isOnline = useOnlineStatus();
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(null); // null | 'saving' | 'updating' | 'removing'
  const [progress, setProgress] = useState(null);
  const [message, setMessage] = useState({ text: '', isError: false });
  const autoUpdatedRef = useRef('');
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const save = useCallback(async (mode) => {
    setBusy(mode);
    setProgress(null);
    setMessage({ text: '', isError: false });
    try {
      const record = await saveSiteForOffline(buildingId, {
        onProgress: (value) => { if (mountedRef.current) setProgress(value); },
      });
      if (!mountedRef.current) return;
      setSaved({ record, stale: false });
      setMessage({
        text: mode === 'updating' ? 'Saved map updated.' : `${placeName} is saved. The map now works without a connection.`,
        isError: false,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      setMessage({ text: `The map could not be saved. ${error.message}`, isError: true });
    } finally {
      if (mountedRef.current) {
        setBusy(null);
        setProgress(null);
      }
    }
  }, [buildingId, placeName]);

  // What is saved, and whether it still matches the map shown.
  useEffect(() => {
    if (!canSaveOffline()) return undefined;
    let cancelled = false;
    const live = source === 'firestore' ? current : null;
    getSavedSiteStatus(buildingId, live)
      .then((status) => { if (!cancelled) setSaved(status); })
      .catch(() => { if (!cancelled) setSaved(null); });
    return () => { cancelled = true; };
  }, [buildingId, current, source]);

  // Keep a saved copy current (closures and new versions matter offline too).
  useEffect(() => {
    if (!saved?.stale || !isOnline || busy) return;
    const key = `${saved.record.key}|${saved.record.saved_at}`;
    if (autoUpdatedRef.current === key) return;
    autoUpdatedRef.current = key;
    save('updating');
  }, [saved, isOnline, busy, save]);

  const remove = async () => {
    if (!saved) return;
    setBusy('removing');
    try {
      await removeSavedSite(saved.record.key);
      if (!mountedRef.current) return;
      setSaved(null);
      setMessage({ text: 'Saved map removed from this device.', isError: false });
    } catch (error) {
      if (mountedRef.current) setMessage({ text: `The saved map could not be removed. ${error.message}`, isError: true });
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  if (!canSaveOffline() || source === 'mock') return null;

  const record = saved?.record;
  const working = busy === 'saving' || busy === 'updating';

  return (
    <section aria-labelledby="offline-save-heading" className="mt-4 rounded-xl border-2 border-slate-200 bg-slate-50 p-3">
      <h2 id="offline-save-heading" className="flex items-center gap-2 text-sm font-bold text-slate-900">
        <CloudDownload aria-hidden="true" className="h-4 w-4" />
        Use without internet
      </h2>

      {record ? (
        <p className="mt-1 flex items-start gap-1.5 text-sm text-slate-800">
          <CircleCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <span>
            {source === 'offline' ? 'Showing your saved map' : 'Saved on this device'}
            {` · ${formatSavedAt(record.saved_at)} · ${formatBytes(record.bytes)}`}
          </span>
        </p>
      ) : (
        <p className="mt-1 text-sm text-slate-700">
          {`Save ${placeName} on this device so the map and directions keep working without a connection.`}
        </p>
      )}

      {working && (
        <div role="status" className="mt-2 text-sm text-slate-800">
          <p className="flex items-center gap-2">
            <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
            {busy === 'updating' ? 'Updating saved map…' : 'Saving map…'}
            {progress && progress.total > 0 ? ` ${progress.done} of ${progress.total}` : ''}
          </p>
          {progress && progress.total > 0 && (
            <progress className="mt-1 h-2 w-full" max={progress.total} value={progress.done} aria-label="Saving progress" />
          )}
        </div>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {!record && (
          <button
            type="button"
            onClick={() => save('saving')}
            disabled={!isOnline || Boolean(busy)}
            className={`${BUTTON} bg-blue-700 text-white hover:bg-blue-800`}
          >
            <CloudDownload aria-hidden="true" className="h-4 w-4" />
            Save for offline use
          </button>
        )}
        {record && (
          <button
            type="button"
            onClick={remove}
            disabled={Boolean(busy)}
            className={`${BUTTON} border-2 border-slate-300 bg-white text-slate-800 hover:bg-slate-100`}
          >
            <Trash2 aria-hidden="true" className="h-4 w-4" />
            Remove saved map
          </button>
        )}
      </div>
      {!record && !isOnline && (
        <p className="mt-1 text-sm text-slate-700">Connect to the internet to save the map.</p>
      )}

      {message.text && (
        <p role={message.isError ? 'alert' : 'status'} className={`mt-2 text-sm ${message.isError ? 'font-medium text-red-800' : 'text-slate-800'}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}
