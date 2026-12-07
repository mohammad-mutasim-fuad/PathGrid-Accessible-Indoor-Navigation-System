import {
  createUsageRecorder, isRecordableTerm, keyId, normalizeTerm, sinceDay, summarizeUsage, usageDocId, usageEvent,
} from './usage';

const now = new Date(2026, 11, 8, 14, 30);

test('search text is normalised; personal-looking text is never recorded', () => {
  expect(normalizeTerm('  Lecture   HALL ')).toBe('lecture hall');
  expect(isRecordableTerm('cafeteria')).toBe(true);
  ['a', 'jane@uni.edu', '017 1234 5678', '+44 7700 900123', 'x'.repeat(41)].forEach((t) => expect(isRecordableTerm(normalizeTerm(t))).toBe(false));
  expect(isRecordableTerm('room 204')).toBe(true);
});

test('a counter event: day, safe id, only known metrics', () => {
  expect(usageEvent('ENG_MAIN', 'search', 'CSE 101', now)).toEqual({
    id: 'ENG_MAIN__2026-12-08__search__cse-101', building_id: 'ENG_MAIN', day: '2026-12-08', metric: 'search', key: 'cse 101',
  });
  expect(usageEvent('ENG_MAIN', 'route', 'N100>N104', now).id).toBe('ENG_MAIN__2026-12-08__route__n100-n104');
  expect(usageEvent('ENG_MAIN', 'navigation', undefined, now).key).toBe('all');
  expect(usageEvent('ENG_MAIN', 'visitor_location', 'x', now)).toBeNull();
  expect(usageEvent(null, 'route', 'x', now)).toBeNull();
  expect(usageEvent('ENG_MAIN', 'search_empty', 'me@x.com', now)).toBeNull();
  expect(keyId('***')).toBe('_');
  expect(usageDocId('B', '2026-01-01', 'qr_scan', 'F1 ELEV')).toBe('B__2026-01-01__qr_scan__f1-elev');
});

test('the period starts days - 1 days ago', () => {
  expect(sinceDay(7, now)).toBe('2026-12-02');
  expect(sinceDay(1, now)).toBe('2026-12-08');
});

test('summary: totals and ranked lists with place names', () => {
  const rows = [
    { metric: 'search', key: 'cafeteria', count: 3 }, { metric: 'search', key: 'cafeteria', count: 2 },
    { metric: 'search', key: 'library', count: 4 }, { metric: 'search_empty', key: 'printer', count: 1 },
    { metric: 'route_failed', key: 'N1>N2', count: 2 }, { metric: 'qr_scan', key: 'N1', count: 6 },
    { metric: 'route', key: 'N1>N2', count: 5 }, { metric: 'bogus', key: 'x', count: 9 },
  ];
  const names = { N1: 'Main Door', N2: 'Lab' };
  const s = summarizeUsage(rows, (id) => names[id] ?? id);
  expect(s.totals).toEqual({
    search: 9, search_empty: 1, route: 5, route_failed: 2, navigation: 0, qr_scan: 6,
  });
  expect(s.topSearches).toEqual([{ key: 'cafeteria', label: 'cafeteria', count: 5 }, { key: 'library', label: 'library', count: 4 }]);
  expect(s.failedRoutes[0].label).toBe('Main Door → Lab');
  expect(s.qrScans[0]).toEqual({ key: 'N1', label: 'Main Door', count: 6 });
});

test('the recorder counts each thing once per visit and never throws', async () => {
  const sent = [];
  const record = createUsageRecorder(async (event) => { sent.push(event.id); });
  record('B', 'search', 'Cafeteria');
  record('B', 'search', 'cafeteria ');
  record('B', 'search', 'library');
  record('B', 'search', 'me@x.com');
  await Promise.resolve();
  await Promise.resolve();
  expect(sent).toHaveLength(2);

  const failing = createUsageRecorder(async () => { throw new Error('offline'); });
  expect(() => failing('B', 'route', 'a>b')).not.toThrow();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
});
