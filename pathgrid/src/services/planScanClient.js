/**
 * Browser side of the floor plan scanner: reads the plan's pixels and runs
 * services/planScanner in a Web Worker (falling back to the main thread
 * where workers are unavailable).
 *
 * Loaded with a dynamic import() only when an admin starts a scan: the
 * worker URL uses `import.meta`, which webpack bundles but Jest cannot
 * parse, so tests mock this module.
 */
import { dominantColors, scanFloorPlan } from './planScanner';

const SCAN_TIMEOUT_MS = 60000;

/** Decodes an image URL (data: or http) to RGBA pixels at its natural size. */
export const readImagePixels = (src) => new Promise((resolve, reject) => {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('This browser cannot read images.');
      context.drawImage(image, 0, 0);
      const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
      resolve({ data, width, height });
    } catch (error) {
      reject(new Error(`The floor plan image could not be read. ${error.message}`));
    }
  };
  image.onerror = () => reject(new Error('The floor plan image could not be loaded.'));
  image.src = src;
});

/** Runs scanFloorPlan in a worker; resolves to its result. */
export const runScan = (image, options) => {
  if (typeof Worker === 'undefined') return Promise.resolve().then(() => scanFloorPlan(image, options));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/planScanner.worker.js', import.meta.url));
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error('Scanning took too long. Try a smaller or simpler floor plan image.'));
    }, SCAN_TIMEOUT_MS);
    const finish = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    worker.onmessage = ({ data }) => {
      finish();
      if (data?.ok) resolve(data.result);
      else reject(new Error(data?.error ?? 'The floor plan could not be scanned.'));
    };
    worker.onerror = (event) => {
      finish();
      event.preventDefault?.();
      reject(new Error('The scanner stopped unexpectedly. Reload the page and try again.'));
    };
    // Transfer the pixel buffer instead of copying it.
    worker.postMessage({ image, options }, [image.data.buffer]);
  });
};

/** Reads `src` and scans it. */
export const scanPlanImage = async (src, options) => runScan(await readImagePixels(src), options);

/** The main colours of a plan image, for picking the path colour on campus maps. */
export const readPlanColors = async (src, count = 8) => dominantColors(await readImagePixels(src), count);
