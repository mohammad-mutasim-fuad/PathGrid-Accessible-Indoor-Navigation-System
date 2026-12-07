import {
  buildVersion,
  hasUnpublishedChanges,
  isPublished,
  nextVersion,
  publishedBuildingFields,
  versionDocId,
  versionFloorDocId,
  visitorMapStamp,
} from './publishService';

const BUILDING = {
  building_id: 'LIB',
  building_name: 'Library',
  total_floors: 2,
  default_floor: 1,
  canvas_width: 1600,
  units_per_meter: 12,
  editors: ['ed-1'],
  latest_version: 2,
  isMapUpdated: true,
};
const floor = (n, nodes = []) => ({
  floor_number: n, floor_plan_image_url: n === 1 ? 'firestore:floor_plans/LIB_FL01#5' : '', graph_topology: { nodes, edges: [] }, extra: 'private',
});

test('ids tie documents to building, version and floor', () => {
  expect(versionDocId('LIB', 3)).toBe('LIB__v3');
  expect(versionFloorDocId('LIB', 3, 1)).toBe('LIB__v3__FL01');
  expect(versionFloorDocId('LIB', 3, 12)).toBe('LIB__v3__FL12');
});

test('only visitor-facing building fields are published', () => {
  expect(publishedBuildingFields(BUILDING)).toEqual({
    building_id: 'LIB', building_name: 'Library', total_floors: 2, default_floor: 1, canvas_width: 1600, units_per_meter: 12,
  });
});

test('buildVersion copies every floor, in order, with its plan pointer', () => {
  const { version, floors } = buildVersion({
    building: BUILDING,
    floors: [floor(2), floor(1, [{ id: 'R1' }])],
    version: 3,
    publishedAt: '2026-12-08T10:00:00.000Z',
    publishedBy: 'ana@uni.edu',
    note: '  Added labs  ',
  });
  expect(version).toEqual({
    building_id: 'LIB',
    version: 3,
    published_at: '2026-12-08T10:00:00.000Z',
    published_by: 'ana@uni.edu',
    note: 'Added labs',
    building: publishedBuildingFields(BUILDING),
    floor_numbers: [1, 2],
  });
  expect(floors[0]).toEqual({
    building_id: 'LIB', version: 3, floor_number: 1, floor_plan_image_url: 'firestore:floor_plans/LIB_FL01#5', graph_topology: { nodes: [{ id: 'R1' }], edges: [] },
  });
  expect(floors[1].floor_number).toBe(2);
});

test('versions count up; a never-published building starts at 1', () => {
  expect(nextVersion(BUILDING)).toBe(3);
  expect(nextVersion({})).toBe(1);
});

test('unpublished changes: never published, or changed after publishing', () => {
  expect(isPublished({})).toBe(false);
  expect(hasUnpublishedChanges({})).toBe(true);
  const published = { published_version: 2, published_at: '2026-12-08T10:00:00.000Z' };
  expect(hasUnpublishedChanges({ ...published, last_updated_timestamp: '2026-12-08T10:00:00.000Z' })).toBe(false);
  expect(hasUnpublishedChanges({ ...published, last_updated_timestamp: '2026-12-08T11:00:00.000Z' })).toBe(true);
});

test('visitors watch the published version, or every change while unpublished', () => {
  expect(visitorMapStamp({ published_version: 4, last_updated_timestamp: 'x' })).toBe('v4');
  expect(visitorMapStamp({ last_updated_timestamp: '2026-12-08' })).toBe('2026-12-08');
  expect(visitorMapStamp(null)).toBeNull();
});
