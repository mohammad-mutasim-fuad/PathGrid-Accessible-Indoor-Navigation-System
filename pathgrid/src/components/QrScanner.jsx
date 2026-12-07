import {
  useCallback, useEffect, useId, useRef, useState,
} from 'react';
import {
  Camera, ImageUp, LoaderCircle, QrCode, X,
} from 'lucide-react';
import useDialogFocus from '../hooks/useDialogFocus';

/** How often a camera frame is checked for a QR code. */
const SCAN_INTERVAL_MS = 250;
/** The same rejected code is not reported again for this long. */
const REPEAT_MS = 3000;

const CAMERA_MESSAGES = {
  denied: 'Camera access was blocked. Allow the camera for this site in your browser settings, or take a photo of the sign instead.',
  unavailable: 'No camera is available here. Take a photo of the sign instead.',
  error: 'The camera could not be started. Take a photo of the sign instead.',
};

const defaultCreateDecoder = async () => (await import('../services/qrDecoder')).createQrDecoder();
const defaultDecodeFile = async (file, decoder) => (await import('../services/qrDecoder')).decodeImageFile(file, decoder);

/**
 * "Scan a sign": live camera view that looks for a QR code, with a photo
 * fallback for browsers or people who cannot use the live camera.
 *
 * @param {object} props
 * @param {(text: string) => string|null} props.onResult - handles a decoded
 *   code; returns an error message to show (and keep scanning), or null
 *   when the code was used (the parent then closes the scanner)
 * @param {() => void} props.onClose
 * @param {() => Promise<{ decode: Function }>} [props.createDecoder] - injectable for tests
 * @param {(file: File, decoder: object) => Promise<string|null>} [props.decodeFile] - injectable for tests
 */
export default function QrScanner({
  onResult, onClose, createDecoder = defaultCreateDecoder, decodeFile = defaultDecodeFile,
}) {
  const titleId = useId();
  const dialogRef = useRef(null);
  const videoRef = useRef(null);
  const fileRef = useRef(null);
  const decoderRef = useRef(null);
  const lastRejectedRef = useRef({ text: '', at: 0 });
  const [camera, setCamera] = useState('starting');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  /** Passes a decoded code on; shows why it was not used, once per few seconds. */
  const handleText = useCallback((text) => {
    if (!text) return false;
    const now = Date.now();
    const last = lastRejectedRef.current;
    if (text === last.text && now - last.at < REPEAT_MS) return false;
    const error = onResultRef.current(text);
    if (error) {
      lastRejectedRef.current = { text, at: now };
      setMessage(error);
      return false;
    }
    return true;
  }, []);

  const getDecoder = useCallback(async () => {
    if (!decoderRef.current) decoderRef.current = await createDecoder();
    return decoderRef.current;
  }, [createDecoder]);

  // Start the rear camera and check frames until a code is used.
  useEffect(() => {
    let stream = null;
    let timer = null;
    let stopped = false;

    const scanFrame = async () => {
      if (stopped) return;
      const video = videoRef.current;
      try {
        if (video && video.readyState >= 2) {
          const decoder = await getDecoder();
          const text = await decoder.decode(video);
          if (!stopped && handleText(text)) return;
        }
      } catch {
        // A frame that cannot be read: try the next one.
      }
      if (!stopped) timer = setTimeout(scanFrame, SCAN_INTERVAL_MS);
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamera('unavailable');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (stopped) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play?.();
        }
        setCamera('scanning');
        scanFrame();
      } catch (error) {
        if (stopped) return;
        if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') setCamera('denied');
        else if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') setCamera('unavailable');
        else setCamera('error');
      }
    })();

    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [getDecoder, handleText]);

  // Focus stays in the dialog and returns to the opener on close; Escape closes it.
  const trapTab = useDialogFocus(dialogRef);

  const scanPhoto = async (file) => {
    if (!file) return;
    setBusy(true);
    setMessage('');
    try {
      const decoder = await getDecoder();
      const text = await decodeFile(file, decoder);
      if (!text) setMessage('No QR code was found in that photo. Hold the phone closer, so the code fills most of the picture.');
      else handleText(text);
    } catch {
      setMessage('That photo could not be read. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/70 sm:items-center sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
          trapTab(event);
        }}
        className="flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-xl focus:outline-none sm:rounded-3xl"
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <h2 id={titleId} className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <QrCode aria-hidden="true" className="h-5 w-5 text-blue-700" />
            Scan a PathGrid sign
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 focus-visible:outline-3 focus-visible:outline-blue-700"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        <div className="relative aspect-square w-full bg-slate-900">
          <video
            ref={videoRef}
            muted
            playsInline
            aria-label="Camera view"
            className={`h-full w-full object-cover ${camera === 'scanning' ? '' : 'hidden'}`}
          />
          {camera === 'scanning' && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-[18%] rounded-3xl border-4 border-white/90 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
          )}
          {camera === 'starting' && (
            <p role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-white">
              <LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" />
              Starting the camera…
            </p>
          )}
          {CAMERA_MESSAGES[camera] && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
              <Camera aria-hidden="true" className="h-10 w-10 opacity-70" />
              <p>{CAMERA_MESSAGES[camera]}</p>
            </div>
          )}
        </div>

        <div className="space-y-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 text-sm">
          <p className="text-slate-700">
            {camera === 'scanning'
              ? 'Point the camera at the QR code on the nearest PathGrid sign. Your route will continue from there.'
              : 'Take a photo of the QR code on the nearest PathGrid sign.'}
          </p>
          {message && <p role="alert" className="rounded-xl bg-amber-50 px-3 py-2 font-medium text-amber-900">{message}</p>}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            tabIndex={-1}
            aria-label="Photo of the sign"
            onChange={(event) => {
              const [file] = event.target.files ?? [];
              // eslint-disable-next-line no-param-reassign
              event.target.value = '';
              scanPhoto(file);
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 font-semibold text-slate-900 hover:bg-slate-50 focus-visible:outline-3 focus-visible:outline-blue-700 disabled:opacity-50"
          >
            {busy ? <LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" /> : <ImageUp aria-hidden="true" className="h-5 w-5" />}
            {busy ? 'Reading the photo…' : 'Use a photo instead'}
          </button>
        </div>
      </div>
    </div>
  );
}
