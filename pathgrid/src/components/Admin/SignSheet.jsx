import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Map as MapIcon, Printer } from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import { BUTTON } from './AdminUi';
import { createQrMatrix, QR_QUIET_ZONE, qrMatrixToSvgPath } from '../../services/qrService';
import {
  buildSigns, signInstruction, signParamsFromSearch,
} from '../../services/signage';

/** App base path (CRA PUBLIC_URL may be empty, a path or an absolute URL). */
const getBasePath = () => new URL(process.env.PUBLIC_URL || '/', window.location.origin).pathname;

/* One sign per A4 page, or two A5 signs per A4 page; no browser margins. */
const PAGE_CSS = `
@page { size: A4 portrait; margin: 0; }
@media print {
  html, body { background: #ffffff !important; }
  .sign-sheet-toolbar { display: none !important; }
  .sign-sheet { padding: 0 !important; gap: 0 !important; background: #ffffff !important; }
  .sign { box-shadow: none !important; border: none !important; margin: 0 !important; break-inside: avoid; }
  .sign-a4 { width: 210mm; height: 297mm; break-after: page; }
  .sign-a5 { width: 210mm; height: 148.5mm; }
  .sign-a5:nth-of-type(2n) { break-after: page; }
}
`;

function SignQr({ url, label }) {
  const { path, size } = useMemo(() => {
    // High error correction: signs get scuffed, taped over and photographed at an angle.
    const matrix = createQrMatrix(url, 'H');
    return { path: qrMatrixToSvgPath(matrix, QR_QUIET_ZONE), size: matrix.size + QR_QUIET_ZONE * 2 };
  }, [url]);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="h-full w-full">
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}

function Sign({ sign, buildingName, size }) {
  const large = size === 'a4';
  const title = sign.kind === 'start' ? 'You are here' : 'Directions to';
  return (
    <article
      aria-label={`${title}: ${sign.name}, Floor ${sign.floor}`}
      className={`sign sign-${size} mx-auto flex flex-col bg-white text-slate-950 shadow-lg ${large ? 'aspect-[210/297] w-full max-w-[210mm] p-[12mm]' : 'aspect-[210/148.5] w-full max-w-[210mm] p-[8mm]'}`}
    >
      <header className="flex items-center justify-between gap-4 border-b-4 border-blue-700 pb-[3mm]">
        <span className="flex items-center gap-2 font-bold text-blue-800">
          <MapIcon aria-hidden="true" className={large ? 'h-8 w-8' : 'h-6 w-6'} />
          <span className={large ? 'text-2xl' : 'text-lg'}>PathGrid</span>
        </span>
        <span className={`text-right font-semibold ${large ? 'text-2xl' : 'text-lg'}`}>{buildingName}</span>
      </header>

      <div className={`flex flex-1 ${large ? 'flex-col items-center justify-center gap-[6mm] text-center' : 'items-center gap-[8mm]'}`}>
        <div className={large ? '' : 'flex-1'}>
          <p className={`font-bold uppercase tracking-wide text-blue-800 ${large ? 'text-4xl' : 'text-2xl'}`}>{title}</p>
          <h2 className={`mt-2 font-extrabold leading-tight ${large ? 'text-6xl' : 'text-4xl'}`}>{sign.name}</h2>
          <p className={`mt-2 font-semibold text-slate-700 ${large ? 'text-3xl' : 'text-xl'}`}>{`Floor ${sign.floor}`}</p>
          {!large && <p className="mt-4 text-lg leading-snug">{signInstruction(sign)}</p>}
        </div>
        <div className={large ? 'h-[110mm] w-[110mm]' : 'h-[95mm] w-[95mm] shrink-0'}>
          <SignQr url={sign.url} label={`QR code: ${title.toLowerCase()} ${sign.name}`} />
        </div>
        {large && <p className="max-w-[160mm] text-2xl leading-snug">{signInstruction(sign)}</p>}
      </div>

      <footer className={`border-t-2 border-slate-300 pt-[2mm] text-slate-700 ${large ? 'text-sm' : 'text-xs'}`}>
        <span className="font-semibold">Can’t scan? Open </span>
        <span className="break-all">{sign.url}</span>
      </footer>
    </article>
  );
}

/**
 * /admin/signs: printable "You are here" signs or "Directions to" posters
 * (choices from the QR Codes page, in the URL). Print → Save as PDF gives
 * the PDF; the toolbar is left out of the printout.
 */
export default function SignSheet() {
  const [searchParams] = useSearchParams();
  const params = useMemo(() => signParamsFromSearch(searchParams), [searchParams]);
  const {
    building, floors, buildingId, selectBuilding, status,
  } = useAdminData();

  // The link names the building; switch to it if another one is selected.
  useEffect(() => {
    if (params.buildingId && buildingId && params.buildingId !== buildingId) selectBuilding(params.buildingId);
  }, [params.buildingId, buildingId, selectBuilding]);

  const ready = building && (!params.buildingId || params.buildingId === building.building_id);
  const signs = useMemo(() => (ready ? buildSigns({
    building, floors, ...params, origin: window.location.origin, basePath: getBasePath(),
  }) : []), [ready, building, floors, params]);
  const buildingName = building?.building_name ?? building?.building_id ?? '';
  const what = params.kind === 'start' ? 'You are here signs' : 'Directions posters';

  useEffect(() => {
    document.title = `${what} – ${buildingName} – PathGrid`;
  }, [what, buildingName]);

  return (
    <div className="min-h-dvh bg-slate-200">
      <style>{PAGE_CSS}</style>
      <div className="sign-sheet-toolbar sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-slate-300 bg-white px-4 py-3 shadow-sm">
        <Link to="/admin/qr-codes" className={BUTTON.secondary}>
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Back to QR Codes
        </Link>
        <h1 className="flex-1 text-lg font-bold text-slate-900">
          {ready ? `${what}: ${buildingName} (${signs.length})` : 'Loading signs…'}
        </h1>
        <button type="button" onClick={() => window.print()} disabled={signs.length === 0} className={BUTTON.primary}>
          <Printer aria-hidden="true" className="h-4 w-4" />
          Print or save as PDF
        </button>
        <p className="w-full text-sm text-slate-600">
          {`In the print window choose A4, “Margins: none” and “Background graphics”. ${params.size === 'a5' ? 'Two signs per page: cut along the middle.' : 'One sign per page.'}`}
        </p>
      </div>

      <main className="sign-sheet flex flex-col gap-6 p-4 sm:p-8">
        {status === 'error' && <p role="alert" className="text-red-800">The building could not be loaded.</p>}
        {ready && signs.length === 0 && (
          <p className="mx-auto max-w-xl rounded-xl bg-white p-6 text-slate-800">
            No signs to print. Go back and choose some place types or destinations.
          </p>
        )}
        {signs.map((sign) => <Sign key={sign.key} sign={sign} buildingName={buildingName} size={params.size} />)}
      </main>
    </div>
  );
}
