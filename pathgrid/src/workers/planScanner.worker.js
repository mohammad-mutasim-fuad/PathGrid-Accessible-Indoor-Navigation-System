/* eslint-disable no-restricted-globals */
/**
 * Web Worker running the floor plan scanner off the main thread so the
 * editor stays responsive. Message in: { image: {data, width, height}, options };
 * message out: { ok: true, result } or { ok: false, error }.
 */
import { scanFloorPlan } from '../services/planScanner';

self.onmessage = (event) => {
  const { image, options } = event.data ?? {};
  try {
    self.postMessage({ ok: true, result: scanFloorPlan(image, options) });
  } catch (error) {
    self.postMessage({ ok: false, error: error?.message ?? 'The floor plan could not be scanned.' });
  }
};
