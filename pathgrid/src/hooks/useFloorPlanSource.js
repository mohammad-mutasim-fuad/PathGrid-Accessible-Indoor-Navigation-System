import { useEffect, useRef, useState } from 'react';
import { parseFloorPlanPointer, planToDataUrl } from '../services/floorPlanService';

/** Recently loaded plans by pointer (pointers are versioned, so entries never go stale). */
const cache = new Map();
const CACHE_LIMIT = 12;

const NO_LABELS = Object.freeze([]);

const remember = (pointer, entry) => {
  cache.delete(pointer);
  cache.set(pointer, entry);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
};

/** Test helper: forget cached plans. */
export const clearFloorPlanCache = () => cache.clear();

/**
 * Resolves a floor's `floor_plan_image_url` to an image source:
 *  - '' / missing          -> { src: '', status: 'none' }
 *  - http(s) or data URL   -> used as is
 *  - firestore:floor_plans / site_plans pointer -> loaded with
 *    `loadPlan(docId, collection)` and returned as a data: URL, plus the
 *    room labels stored with it (`text_labels`, from PDF imports)
 *
 * @param {string} url
 * @param {(docId: string, collection: string) => Promise<object|null>} loadPlan
 * @returns {{ src: string, status: 'none'|'loading'|'ready'|'error', labels: object[] }}
 */
export default function useFloorPlanSource(url, loadPlan) {
  const pointer = parseFloorPlanPointer(url);
  const docId = pointer?.docId ?? null;
  const collection = pointer?.collection ?? null;
  const [loaded, setLoaded] = useState({
    url: '', src: '', status: 'none', labels: NO_LABELS,
  });
  // Latest loader in a ref: an inline function prop must not re-trigger loading.
  const loadPlanRef = useRef(loadPlan);
  loadPlanRef.current = loadPlan;

  useEffect(() => {
    if (!docId || cache.has(url)) return undefined;
    let cancelled = false;
    setLoaded({
      url, src: '', status: 'loading', labels: NO_LABELS,
    });
    Promise.resolve()
      .then(() => loadPlanRef.current(docId, collection))
      .then((plan) => {
        const src = planToDataUrl(plan);
        const labels = Array.isArray(plan?.text_labels) ? plan.text_labels : NO_LABELS;
        if (src) remember(url, { src, labels });
        if (!cancelled) {
          setLoaded({
            url, src, status: src ? 'ready' : 'error', labels,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded({
            url, src: '', status: 'error', labels: NO_LABELS,
          });
        }
      });
    return () => { cancelled = true; };
  }, [url, docId, collection]);

  if (!url) return { src: '', status: 'none', labels: NO_LABELS };
  if (!pointer) return { src: url, status: 'ready', labels: NO_LABELS };
  if (cache.has(url)) return { ...cache.get(url), status: 'ready' };
  return loaded.url === url
    ? { src: loaded.src, status: loaded.status, labels: loaded.labels }
    : { src: '', status: 'loading', labels: NO_LABELS };
}
