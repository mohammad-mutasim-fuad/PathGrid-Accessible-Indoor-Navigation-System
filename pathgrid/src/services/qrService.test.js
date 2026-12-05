import {
  buildNavigationUrl,
  buildQrFilename,
  canvasToPngBlob,
  createQrMatrix,
  drawQrToCanvas,
  getQrNodeOptions,
  qrMatrixToSvgPath,
  QR_QUIET_ZONE,
} from './qrService';
import { parseQrParams } from './routeUtils';

describe('getQrNodeOptions', () => {
  test('keeps physical locations, drops corridors and malformed nodes, sorts by type then name', () => {
    const options = getQrNodeOptions([
      { id: 'H1', type: 'corridor', name: 'Hall' },
      { id: 'R2', type: 'room', name: 'Zeta Lab' },
      { id: 'R1', type: 'room', name: 'Alpha Lab' },
      { id: 'E1', type: 'elevator', name: 'Elevator 1' },
      { id: 'S1', type: 'stairs' },
      { id: 'N1', type: 'entrance', name: '  Main Entrance ' },
      { id: '', type: 'room' },
      null,
    ]);
    expect(options.map((o) => [o.id, o.name, o.typeLabel])).toEqual([
      ['N1', 'Main Entrance', 'Entrance'],
      ['E1', 'Elevator 1', 'Elevator'],
      ['S1', 'S1', 'Stairs'],
      ['R1', 'Alpha Lab', 'Room'],
      ['R2', 'Zeta Lab', 'Room'],
    ]);
  });

  test('tolerates missing node arrays', () => {
    expect(getQrNodeOptions(undefined)).toEqual([]);
    expect(getQrNodeOptions(null)).toEqual([]);
  });
});

describe('buildNavigationUrl', () => {
  test('builds the public deep link that parseQrParams reads back', () => {
    const url = buildNavigationUrl({
      origin: 'https://pathgrid-573.web.app', buildingId: 'ENG_MAIN', floor: 2, nodeId: 'F2_ELEV_1',
    });
    expect(url).toBe('https://pathgrid-573.web.app/?building=ENG_MAIN&floor=2&start=F2_ELEV_1');
    expect(parseQrParams(new URL(url).search)).toEqual({
      buildingId: 'ENG_MAIN', floor: 2, startNodeId: 'F2_ELEV_1', targetNodeId: null,
    });
  });

  test('encodes unusual ids and honours a base path', () => {
    const url = buildNavigationUrl({
      origin: 'http://localhost:3000', basePath: '/app/', buildingId: 'B 1&2', floor: -1, nodeId: 'R#1',
    });
    expect(url).toBe('http://localhost:3000/app/?building=B+1%262&floor=-1&start=R%231');
    expect(parseQrParams(new URL(url).search)).toEqual({
      buildingId: 'B 1&2', floor: -1, startNodeId: 'R#1', targetNodeId: null,
    });
  });

  test('rejects incomplete targets', () => {
    const base = {
      origin: 'http://x', buildingId: 'B', floor: 1, nodeId: 'N',
    };
    expect(() => buildNavigationUrl({ ...base, origin: '' })).toThrow(TypeError);
    expect(() => buildNavigationUrl({ ...base, buildingId: null })).toThrow(TypeError);
    expect(() => buildNavigationUrl({ ...base, floor: 1.5 })).toThrow(TypeError);
    expect(() => buildNavigationUrl({ ...base, nodeId: '' })).toThrow(TypeError);
  });
});

test('buildQrFilename produces a safe, descriptive file name', () => {
  expect(buildQrFilename('ENG_MAIN', 2, 'F2_ELEV_1')).toBe('pathgrid-qr-ENG_MAIN-fl2-F2_ELEV_1.png');
  expect(buildQrFilename('My Building/1', 1, 'R#1')).toBe('pathgrid-qr-My-Building-1-fl1-R-1.png');
});

describe('QR matrix rendering', () => {
  const matrix = createQrMatrix('https://pathgrid-573.web.app/?building=ENG_MAIN&floor=1&start=N100');

  test('encodes a valid QR symbol with finder patterns in three corners', () => {
    expect(matrix.size).toBeGreaterThanOrEqual(21);
    expect((matrix.size - 17) % 4).toBe(0);
    const last = matrix.size - 1;
    [[0, 0], [0, last], [last, 0]].forEach(([row, col]) => expect(matrix.isDark(row, col)).toBe(true));
    // The finder pattern's separator ring is light.
    expect(matrix.isDark(7, 7)).toBe(false);
  });

  test('different links give different codes', () => {
    const other = createQrMatrix('https://pathgrid-573.web.app/?building=ENG_MAIN&floor=1&start=N199');
    expect(qrMatrixToSvgPath(other)).not.toBe(qrMatrixToSvgPath(matrix));
  });

  test('rejects empty text', () => {
    expect(() => createQrMatrix('')).toThrow(TypeError);
  });

  test('SVG path offsets modules by the quiet zone', () => {
    expect(qrMatrixToSvgPath(matrix).startsWith(`M${QR_QUIET_ZONE} ${QR_QUIET_ZONE}h1v1h-1z`)).toBe(true);
  });

  test('drawQrToCanvas paints a white background then one square per dark module', () => {
    const calls = [];
    const context = {
      set fillStyle(value) { calls.push(['style', value]); },
      fillRect: (...args) => calls.push(['rect', ...args]),
    };
    const canvas = { getContext: () => context };
    expect(drawQrToCanvas(canvas, matrix, { scale: 2, margin: 4 })).toBe(true);

    const pixels = (matrix.size + 8) * 2;
    expect(canvas.width).toBe(pixels);
    expect(calls[0]).toEqual(['style', '#ffffff']);
    expect(calls[1]).toEqual(['rect', 0, 0, pixels, pixels]);
    expect(calls[3]).toEqual(['rect', 8, 8, 2, 2]);
    const darkCount = (qrMatrixToSvgPath(matrix).match(/M/g) ?? []).length;
    expect(calls.filter(([kind]) => kind === 'rect')).toHaveLength(darkCount + 1);
  });

  test('drawQrToCanvas reports a missing 2D context', () => {
    expect(drawQrToCanvas({ getContext: () => null }, matrix)).toBe(false);
  });
});

describe('canvasToPngBlob', () => {
  test('resolves the PNG blob', async () => {
    const blob = new Blob(['png'], { type: 'image/png' });
    const canvas = { toBlob: (callback, type) => callback(type === 'image/png' ? blob : null) };
    await expect(canvasToPngBlob(canvas)).resolves.toBe(blob);
  });

  test('resolves null when toBlob is unavailable', async () => {
    await expect(canvasToPngBlob({})).resolves.toBeNull();
  });
});

describe('"directions to" QR codes', () => {
  test('use `to` instead of `start` and a distinct file name', () => {
    expect(buildNavigationUrl({
      origin: 'https://pathgrid-573.web.app', buildingId: 'LIB', floor: 1, nodeId: 'LIB_R1', mode: 'to',
    })).toBe('https://pathgrid-573.web.app/?building=LIB&floor=1&to=LIB_R1');
    expect(buildQrFilename('LIB', 1, 'LIB_R1', 'to')).toBe('pathgrid-qr-LIB-fl1-to-LIB_R1.png');
    expect(() => buildNavigationUrl({
      origin: 'https://x', buildingId: 'B', floor: 1, nodeId: 'N', mode: 'here',
    })).toThrow(TypeError);
  });
});
