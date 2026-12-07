/**
 * Reading QR codes from camera frames and photos (browser only).
 *
 * Uses the browser's BarcodeDetector where it reads QR codes (Chrome on
 * Android, among others) and falls back to jsQR (loaded on first use) where
 * it does not, e.g. Safari on iPhone. Both run on the device; nothing is
 * uploaded.
 */

let jsQrPromise = null;
const loadJsQr = () => {
  if (!jsQrPromise) {
    jsQrPromise = import('jsqr').then((module) => module.default ?? module).catch((error) => {
      jsQrPromise = null;
      throw error;
    });
  }
  return jsQrPromise;
};

/** Longest side frames are scaled to before decoding (speed vs. small codes). */
const MAX_DECODE_SIDE = 960;

const nativeDetector = async () => {
  if (typeof window === 'undefined' || typeof window.BarcodeDetector !== 'function') return null;
  try {
    const formats = await window.BarcodeDetector.getSupportedFormats?.();
    if (Array.isArray(formats) && !formats.includes('qr_code')) return null;
    return new window.BarcodeDetector({ formats: ['qr_code'] });
  } catch {
    return null;
  }
};

/**
 * Creates a decoder. `decode(source)` takes a video, image, bitmap or
 * canvas and resolves to the QR text, or null when there is none.
 */
export const createQrDecoder = async () => {
  const detector = await nativeDetector();
  if (detector) {
    return {
      kind: 'native',
      async decode(source) {
        const codes = await detector.detect(source);
        return codes?.[0]?.rawValue ?? null;
      },
    };
  }
  const jsQR = await loadJsQr();
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser cannot read images.');
  return {
    kind: 'jsqr',
    async decode(source) {
      const width = source.videoWidth || source.naturalWidth || source.width;
      const height = source.videoHeight || source.naturalHeight || source.height;
      if (!width || !height) return null;
      const scale = Math.min(1, MAX_DECODE_SIDE / Math.max(width, height));
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      return jsQR(data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
    },
  };
};

/** Decodes a photo file (the "use a photo" fallback). */
export const decodeImageFile = async (file, decoder) => {
  const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(file) : null;
  if (bitmap) {
    try {
      return await decoder.decode(bitmap);
    } finally {
      bitmap.close?.();
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('This photo could not be opened.'));
      img.src = url;
    });
    return await decoder.decode(image);
  } finally {
    URL.revokeObjectURL(url);
  }
};
