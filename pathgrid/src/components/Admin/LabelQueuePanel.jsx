import {
  useEffect, useId, useRef, useState,
} from 'react';
import { ArrowRight, Tags } from 'lucide-react';
import { BUTTON, Card, INPUT } from './AdminUi';
import {
  categoryLabel, getCategory, isPlace, needsName, nextUnnamedPlace, placesInReadingOrder, QUICK_CATEGORIES,
} from '../../services/roomCategories';

const QUICK_TYPES = [
  ['room', 'Room'],
  ['restroom', 'Restroom'],
  ['stairs', 'Stairs'],
  ['elevator', 'Elevator'],
  ['entrance', 'Entrance'],
];

const chipClass = (active) => `rounded-full border px-3 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 ${
  active ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
}`;

/**
 * Labelling queue (roadmap step 4): walks the admin through every room,
 * restroom and entrance that still has an automatic name ("Room 3"), in
 * reading order. Type a name and press Enter to save it and move on; quick
 * buttons fix the type or set a category.
 */
export default function LabelQueuePanel({
  nodes, selectedNode, onSelect, onUpdate, onTypeChange,
}) {
  const nameId = useId();
  const nameRef = useRef(null);
  const places = placesInReadingOrder(nodes);
  const unnamed = places.filter(needsName);
  const uncategorised = places.filter((node) => node.type !== 'entrance' && !node.category).length;
  const current = isPlace(selectedNode) ? selectedNode : null;
  const [name, setName] = useState('');
  const [focusRequest, setFocusRequest] = useState(0);

  useEffect(() => {
    setName(current && !needsName(current) ? current.name : '');
  }, [current?.id, current?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (focusRequest > 0) nameRef.current?.focus();
  }, [focusRequest, current?.id]);

  if (places.length === 0) return null;

  const goNext = () => {
    const next = nextUnnamedPlace(nodes, current?.id ?? null);
    if (next) {
      onSelect(next.id);
      setFocusRequest((n) => n + 1);
    }
  };

  const saveAndNext = () => {
    const trimmed = name.trim();
    if (current && trimmed && trimmed !== current.name) onUpdate(current.id, { name: trimmed });
    // Look for the next one as if this name were already saved.
    const next = nextUnnamedPlace(
      nodes.map((node) => (current && node.id === current.id && trimmed ? { ...node, name: trimmed } : node)),
      current?.id ?? null,
    );
    if (next) {
      onSelect(next.id);
      setFocusRequest((n) => n + 1);
    }
  };

  const named = places.length - unnamed.length;
  const quick = current ? QUICK_CATEGORIES[current.type] ?? [] : [];

  return (
    <Card title="Label places" icon={Tags}>
      <div className="space-y-4 text-sm">
        <div>
          <p className="font-medium text-slate-800">
            {unnamed.length === 0
              ? `All ${places.length} places are named.`
              : `${named} of ${places.length} places named · ${unnamed.length} to go`}
          </p>
          <div
            role="progressbar"
            aria-label="Places named"
            aria-valuemin={0}
            aria-valuemax={places.length}
            aria-valuenow={named}
            className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"
          >
            <div className="h-full bg-emerald-600" style={{ width: `${(named / places.length) * 100}%` }} />
          </div>
          {uncategorised > 0 && (
            <p className="mt-1 text-xs text-slate-500">{`${uncategorised} without a category (optional, helps visitors search).`}</p>
          )}
        </div>

        {!current && (
          <button type="button" onClick={goNext} disabled={unnamed.length === 0} className={BUTTON.primary}>
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
            Label next place
          </button>
        )}

        {current && (
          <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div>
              <label htmlFor={nameId} className="mb-1 block font-medium text-slate-700">
                {`Name of ${current.name ?? current.id}`}
              </label>
              <input
                id={nameId}
                ref={nameRef}
                value={name}
                placeholder="e.g. Chemistry Lab"
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    saveAndNext();
                  }
                }}
                className={INPUT}
              />
              <p className="mt-1 text-xs text-slate-500">Press Enter to save and go to the next place.</p>
            </div>

            <div role="group" aria-label="Place type">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Type</p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_TYPES.map(([type, label]) => (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={current.type === type}
                    onClick={() => current.type !== type && onTypeChange(current, type)}
                    className={chipClass(current.type === type)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {quick.length > 0 && (
              <div role="group" aria-label="Place category">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Category</p>
                <div className="flex flex-wrap gap-1.5">
                  {quick.map((id) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={current.category === id}
                      onClick={() => onUpdate(current.id, current.category === id
                        ? { category: undefined }
                        : { category: id, ...(getCategory(id)?.staffOnly ? { hidden: true } : {}) })}
                      className={chipClass(current.category === id)}
                    >
                      {categoryLabel(id)}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-xs text-slate-500">More categories and details are under Node properties.</p>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={saveAndNext} className={BUTTON.primary}>
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
                {unnamed.filter((node) => node.id !== current.id).length > 0 ? 'Save & next' : 'Save'}
              </button>
              <button type="button" onClick={goNext} disabled={unnamed.filter((n) => n.id !== current.id).length === 0} className={BUTTON.secondary}>
                Skip
              </button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
