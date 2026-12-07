import { parseScannedCode, resolveScannedStart, SCAN_MESSAGES } from './qrScan';

const ORIGIN = 'https://pathgrid-573.web.app';

describe('parseScannedCode', () => {
  test('a "you are here" sign of this site is a location', () => {
    expect(parseScannedCode(`${ORIGIN}/?building=ENG_MAIN&floor=3&start=N301`, { origin: ORIGIN })).toEqual({
      ok: true,
      buildingId: 'ENG_MAIN',
      floor: 3,
      startNodeId: 'N301',
      targetNodeId: null,
      url: `${ORIGIN}/?building=ENG_MAIN&floor=3&start=N301`,
    });
  });

  test('codes that are not PathGrid locations are explained, never followed', () => {
    const reason = (text) => parseScannedCode(text, { origin: ORIGIN }).reason;
    expect(reason('hello there')).toBe('not-a-link');
    // eslint-disable-next-line no-script-url
    expect(reason('javascript:alert(1)')).toBe('not-a-link');
    expect(reason('https://evil.example/?building=ENG_MAIN&start=N1')).toBe('foreign');
    expect(reason(`${ORIGIN}/help`)).toBe('not-pathgrid');
    expect(reason(`${ORIGIN}/?building=ENG_MAIN&to=N304`)).toBe('not-a-location');
    Object.values(SCAN_MESSAGES).forEach((message) => expect(message).toMatch(/\.$/));
  });
});

describe('resolveScannedStart', () => {
  const nodeById = new Map([['N301', {}], ['LIB::R1', {}]]);
  const location = (buildingId, startNodeId) => ({
    ok: true, buildingId, startNodeId, url: `${ORIGIN}/?building=${buildingId}&start=${startNodeId}`,
  });
  const toGraphId = (b, n) => `${b}::${n}`;

  test('a place in the open building becomes the start', () => {
    expect(resolveScannedStart(location('ENG_MAIN', 'N301'), { homeBuildingId: 'ENG_MAIN', nodeById, toGraphId }))
      .toEqual({ action: 'set-start', nodeId: 'N301' });
  });

  test('on a campus, any loaded building counts, with campus node ids', () => {
    expect(resolveScannedStart(location('LIB', 'R1'), {
      homeBuildingId: 'ENG_MAIN', siteBuildingIds: new Set(['ENG_MAIN', 'LIB']), nodeById, toGraphId,
    })).toEqual({ action: 'set-start', nodeId: 'LIB::R1' });
  });

  test('a sign in another building opens that building’s map', () => {
    expect(resolveScannedStart(location('ART', 'A1'), { homeBuildingId: 'ENG_MAIN', nodeById, toGraphId }))
      .toEqual({ action: 'open', url: `${ORIGIN}/?building=ART&start=A1` });
  });

  test('a place that was deleted is reported', () => {
    expect(resolveScannedStart(location('ENG_MAIN', 'GONE'), { homeBuildingId: 'ENG_MAIN', nodeById, toGraphId }))
      .toEqual({ action: 'error', reason: 'unknown-place' });
  });
});
