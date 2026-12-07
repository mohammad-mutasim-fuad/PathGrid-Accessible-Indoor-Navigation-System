import {
  useCallback, useEffect, useId, useState,
} from 'react';
import {
  CircleCheck, History, LoaderCircle, RotateCcw, Send, TriangleAlert,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import {
  BUTTON, Card, ErrorNotice, INPUT,
} from './AdminUi';
import { describeFirestoreError, formatTimestamp } from '../../services/adminService';
import { hasUnpublishedChanges, isPublished, MAX_NOTE_LENGTH } from '../../services/publishService';

const messageOf = (error) => (error?.code ? describeFirestoreError(error) : error?.message ?? 'Something went wrong.');

/**
 * Dashboard card for draft and publish: what visitors see now, whether
 * there are unpublished changes, Publish (with an optional note), and the
 * version history with Restore.
 */
export default function PublishCard() {
  const {
    building, floors, mode, publishBuilding, listBuildingVersions, restoreBuildingVersion,
  } = useAdminData();
  const noteId = useId();
  const [note, setNote] = useState('');
  const [versions, setVersions] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [state, setState] = useState({ status: 'idle', message: '' });

  const published = isPublished(building);
  const changed = hasUnpublishedChanges(building);
  const busy = state.status === 'working';
  const demoNote = mode === 'demo' ? ' (demo session only)' : '';

  const loadVersions = useCallback(() => {
    listBuildingVersions().then(setVersions).catch(() => setVersions([]));
  }, [listBuildingVersions]);
  useEffect(loadVersions, [loadVersions, building?.published_version]);

  const run = async (task, done) => {
    setState({ status: 'working', message: '' });
    try {
      const result = await task();
      setState({ status: 'done', message: done(result) });
      loadVersions();
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    }
  };

  const publish = () => run(
    () => publishBuilding(note),
    ({ version }) => {
      setNote('');
      return `Published version ${version}. Visitors now see it${demoNote}.`;
    },
  );

  const restore = (version) => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Restore version ${version}? Visitors will see it again right away, and the Map Editor will show it so you can continue from there.`)) return;
    run(() => restoreBuildingVersion(version), () => `Restored version ${version}. Visitors see it again${demoNote}.`);
  };

  let status;
  if (!published) {
    status = (
      <p className="flex items-start gap-2 text-amber-900">
        <TriangleAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
        Not published yet: visitors see your changes as soon as you save them. Publish once to control when changes go live.
      </p>
    );
  } else if (changed) {
    status = (
      <p className="flex items-start gap-2 text-amber-900">
        <TriangleAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
        {`You have unpublished changes. Visitors still see version ${building.published_version}, published ${formatTimestamp(building.published_at)}${building.published_by ? ` by ${building.published_by}` : ''}.`}
      </p>
    );
  } else {
    status = (
      <p className="flex items-start gap-2 text-emerald-800">
        <CircleCheck aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
        {`Visitors see version ${building.published_version}, published ${formatTimestamp(building.published_at)}${building.published_by ? ` by ${building.published_by}` : ''}. Nothing new to publish.`}
      </p>
    );
  }

  return (
    <Card title="Publish" icon={Send} className="mb-6">
      <div className="space-y-4 text-sm">
        <div role="status" className="font-medium">{status}</div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor={noteId} className="mb-1 block font-medium text-slate-700">What changed? (optional)</label>
            <input
              id={noteId}
              className={INPUT}
              value={note}
              maxLength={MAX_NOTE_LENGTH}
              placeholder="e.g. Added the second floor labs"
              onChange={(event) => setNote(event.target.value)}
              disabled={busy}
            />
          </div>
          <button
            type="button"
            onClick={publish}
            disabled={busy || (published && !changed) || (floors ?? []).length === 0}
            className={BUTTON.primary}
          >
            {busy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Send aria-hidden="true" className="h-4 w-4" />}
            {published ? 'Publish changes' : 'Publish first version'}
          </button>
        </div>

        {state.status === 'done' && <p role="status" className="font-medium text-emerald-800">{state.message}</p>}
        {state.status === 'error' && <ErrorNotice message={state.message} />}

        {versions.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setShowHistory((value) => !value)}
              aria-expanded={showHistory}
              className="flex items-center gap-1 font-semibold text-blue-800 underline hover:text-blue-900"
            >
              <History aria-hidden="true" className="h-4 w-4" />
              {showHistory ? 'Hide version history' : `Version history (${versions.length})`}
            </button>
            {showHistory && (
              <ol aria-label="Version history" className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200">
                {versions.map((entry) => {
                  const live = entry.version === building?.published_version;
                  return (
                    <li key={entry.version} aria-label={`Version ${entry.version}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">
                          {`Version ${entry.version}`}
                          {live && <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">Live</span>}
                        </p>
                        <p className="text-xs text-slate-600">
                          {`${formatTimestamp(entry.published_at)}${entry.published_by ? ` · ${entry.published_by}` : ''} · ${entry.floor_numbers.length} floor${entry.floor_numbers.length === 1 ? '' : 's'}`}
                          {entry.note ? ` · ${entry.note}` : ''}
                        </p>
                      </div>
                      {!live && (
                        <button
                          type="button"
                          onClick={() => restore(entry.version)}
                          disabled={busy}
                          className={`${BUTTON.secondary} h-9`}
                          aria-label={`Restore version ${entry.version}`}
                        >
                          <RotateCcw aria-hidden="true" className="h-4 w-4" />
                          Restore
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
