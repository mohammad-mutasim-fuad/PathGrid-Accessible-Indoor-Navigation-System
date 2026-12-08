import {
  buildOfflineSite, campusStamp, encodeOfflineBuilding, estimateSiteBytes, findOfflinePlan, findOfflineSite,
  formatBytes, isOfflineSiteStale, offlineSiteKey, OFFLINE_FORMAT, planRefsFor, readOfflineBuilding,
} from './offlineMaps';

const floor = (buildingId, n, extra = {}) => ({
  id: `${buildingId}_FL0${n}`, building_id: buildingId, floor_number: n, graph_topology: { nodes: [], edges: [] }, ...extra,
});
const published = (id, version = 1) => ({
  building_id: id, building_name: id, published_version: version, published_at: `2026-12-0${version}T00:00:00.000Z`,
});
const content = (id, extra = {}) => ({
  building: published(id), floors: [floor(id, 1), floor(id, 2)], closures: [], version: 1, ...extra,
});

const site = async (overrides = {}) => buildOfflineSite({
  homeBuildingId: 'LIB',
  campus: { campus_id: 'MAIN', building_ids: ['LIB', 'ENG'], last_updated_timestamp: 't1' },
  buildings: [await encodeOfflineBuilding(content('LIB')), await encodeOfflineBuilding(content('ENG'))],
  plans: [{ collection: 'floor_plans', doc_id: 'LIB_FL01', plan: { mime_type: 'image/png', data: 'AAAA' } }],
  savedAt: '2026-12-08T10:00:00.000Z',
  ...overrides,
});

test('site keys name the campus, or the building when there is none', () => {
  expect(offlineSiteKey({ campus_id: 'MAIN' }, 'LIB')).toBe('campus:MAIN');
  expect(offlineSiteKey(null, 'LIB')).toBe('building:LIB');
  expect(campusStamp(null)).toBeNull();
  expect(campusStamp({ last_updated_timestamp: 't' })).toBe('t');
});

test('a saved building reads back as saved, closures included', async () => {
  const closures = [{ id: 'c1', kind: 'notice', text: 'Lift slow' }];
  const entry = await encodeOfflineBuilding(content('LIB', { closures }), { compress: false });
  expect(entry).toMatchObject({
    building_id: 'LIB', version: 1, encoding: 'json', stamp: 'v1',
  });
  const record = await site({ buildings: [entry] });
  const read = await readOfflineBuilding(record, 'LIB');
  expect(read.building.building_name).toBe('LIB');
  expect(read.floors.map((f) => f.floor_number)).toEqual([1, 2]);
  expect(read.closures).toEqual(closures);
  expect(read.version).toBe(1);
});

test('an unpublished building saves with no version and its live stamp', async () => {
  const live = { building_id: 'LAB', last_updated_timestamp: 't9', closures_updated_at: 'c2' };
  const entry = await encodeOfflineBuilding({ building: live, floors: [floor('LAB', 1)], version: null });
  expect(entry.version).toBeNull();
  expect(entry.stamp).toBe('t9|c2');
});

test('records must include the building they were saved from', async () => {
  await expect(site({ homeBuildingId: 'GYM' })).rejects.toThrow(/must include/);
  expect(() => buildOfflineSite({ buildings: [] })).toThrow(/homeBuildingId/);
});

test('a record knows its key, stamp and approximate size', async () => {
  const record = await site();
  expect(record).toMatchObject({
    key: 'campus:MAIN', format: OFFLINE_FORMAT, home_building_id: 'LIB', campus_stamp: 't1', saved_at: '2026-12-08T10:00:00.000Z',
  });
  expect(record.bytes).toBe(estimateSiteBytes(record));
  expect(record.bytes).toBeGreaterThan(0);
});

test('unreadable or mismatched saved buildings are refused', async () => {
  const record = await site();
  await expect(readOfflineBuilding(record, 'GYM')).rejects.toThrow(/not saved/);
  const damaged = { ...record, buildings: [{ ...record.buildings[0], encoding: 'json', data: '{"format":1}' }] };
  await expect(readOfflineBuilding(damaged, 'LIB')).rejects.toThrow(/incomplete/);
  const other = await encodeOfflineBuilding(content('ENG'));
  const swapped = { ...record, buildings: [{ ...other, building_id: 'LIB' }] };
  await expect(readOfflineBuilding(swapped, 'LIB')).rejects.toThrow(/another building/);
});

test('finding the saved site prefers the one saved from that building, then the newest', async () => {
  const campus = await site();
  const own = { ...(await site({ campus: null, homeBuildingId: 'ENG', buildings: [campus.buildings[1]] })), saved_at: '2026-01-01' };
  const newer = { ...campus, key: 'campus:OTHER', saved_at: '2026-12-09T00:00:00.000Z' };
  expect(findOfflineSite([campus, own], 'ENG')).toBe(own);
  expect(findOfflineSite([campus, newer], 'LIB')).toBe(newer);
  expect(findOfflineSite([campus, { key: 'x', format: 99, buildings: [] }], 'GYM')).toBeNull();
  expect(findOfflineSite(undefined, 'LIB')).toBeNull();
});

test('saved plan images are found by document and collection', async () => {
  const record = await site();
  expect(findOfflinePlan([record], 'LIB_FL01', 'floor_plans')).toEqual({ mime_type: 'image/png', data: 'AAAA' });
  expect(findOfflinePlan([record], 'LIB_FL01', 'site_plans')).toBeNull();
  expect(findOfflinePlan([], 'LIB_FL01', 'floor_plans')).toBeNull();
});

test('plan references come from floors and the site map, once each', () => {
  const campus = { site_plan_image_url: 'firestore:site_plans/MAIN#5' };
  const contents = [
    { floors: [floor('LIB', 1, { floor_plan_image_url: 'firestore:floor_plans/LIB_FL01#1' }), floor('LIB', 2, { floor_plan_image_url: 'https://x/y.png' })] },
    { floors: [floor('ENG', 1, { floor_plan_image_url: 'firestore:floor_plans/LIB_FL01#2' })] },
  ];
  expect(planRefsFor(campus, contents)).toEqual([
    { collection: 'site_plans', docId: 'MAIN' },
    { collection: 'floor_plans', docId: 'LIB_FL01' },
  ]);
  expect(planRefsFor(null, [])).toEqual([]);
});

test('a saved copy is stale when buildings, membership or the campus change', async () => {
  const record = await site();
  const campus = { campus_id: 'MAIN', last_updated_timestamp: 't1' };
  const current = [published('LIB'), published('ENG')];
  expect(isOfflineSiteStale(record, { campus, buildings: current })).toBe(false);
  expect(isOfflineSiteStale(record, { campus, buildings: [published('LIB'), published('ENG', 2)] })).toBe(true);
  expect(isOfflineSiteStale(record, { campus, buildings: [published('LIB')] })).toBe(true);
  expect(isOfflineSiteStale(record, { campus: { ...campus, last_updated_timestamp: 't2' }, buildings: current })).toBe(true);
  expect(isOfflineSiteStale(record, {
    campus, buildings: [{ ...published('LIB'), closures_updated_at: 'now' }, published('ENG')],
  })).toBe(true);
  expect(isOfflineSiteStale({ format: 0 }, { buildings: [] })).toBe(true);
});

test('sizes read naturally', () => {
  expect(formatBytes(0)).toBe('1 KB');
  expect(formatBytes(850 * 1024)).toBe('850 KB');
  expect(formatBytes(2.34 * 1024 * 1024)).toBe('2.3 MB');
});
