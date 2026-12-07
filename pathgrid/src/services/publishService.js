/**
 * Draft and publish (versions): what visitors see is a published version,
 * not the map admins are editing.
 *
 *   building_versions/{building_id}__v{n}
 *       { building_id, version, published_at, published_by, note,
 *         building: { visitor-facing building fields }, floor_numbers }
 *   building_version_floors/{building_id}__v{n}__FL{nn}
 *       { building_id, version, floor_number, floor_plan_image_url, graph_topology }
 *   buildings/{building_id}
 *       published_version: n   the version visitors see
 *       latest_version: n      the highest version written
 *       published_at, published_by
 *
 * Versions are never changed after they are written. Publishing writes a
 * new version and points the building at it; restoring an older version
 * only moves the pointer. A building that was never published is shown to
 * visitors as it is being edited (the behaviour before versions existed).
 *
 * Floor plan images are not copied: a version keeps the plan pointer it was
 * published with, and the image document holds the latest upload.
 *
 * Pure: no React, no Firebase.
 */

export const VERSIONS_COLLECTION = 'building_versions';
export const VERSION_FLOORS_COLLECTION = 'building_version_floors';
export const MAX_NOTE_LENGTH = 200;

/** Building fields visitors use; everything else stays private to admins. */
export const PUBLISHED_BUILDING_FIELDS = Object.freeze([
  'building_id', 'building_name', 'total_floors', 'default_floor', 'canvas_width', 'canvas_height',
  'units_per_meter', 'transition_weights',
]);

const pad2 = (n) => (n < 10 ? `0${n}` : String(n));

export const versionDocId = (buildingId, version) => `${buildingId}__v${version}`;
export const versionFloorDocId = (buildingId, version, floorNumber) => `${buildingId}__v${version}__FL${pad2(floorNumber)}`;

/** The visitor-facing copy of a building's details. */
export const publishedBuildingFields = (building) => Object.fromEntries(PUBLISHED_BUILDING_FIELDS
  .filter((field) => building?.[field] !== undefined)
  .map((field) => [field, building[field]]));

/**
 * The documents of a new version.
 * @returns {{ version: object, floors: object[] }}
 */
export const buildVersion = ({
  building, floors, version, publishedAt, publishedBy, note = '',
}) => {
  const floorDocs = (floors ?? [])
    .filter((floor) => Number.isInteger(floor.floor_number))
    .sort((a, b) => a.floor_number - b.floor_number)
    .map((floor) => ({
      building_id: building.building_id,
      version,
      floor_number: floor.floor_number,
      floor_plan_image_url: floor.floor_plan_image_url ?? '',
      graph_topology: {
        nodes: floor.graph_topology?.nodes ?? [],
        edges: floor.graph_topology?.edges ?? [],
      },
      // Where the floor sits in the building grid (floorAlignment.js), when set.
      ...(floor.alignment ? { alignment: { dx: floor.alignment.dx, dy: floor.alignment.dy } } : {}),
    }));
  return {
    version: {
      building_id: building.building_id,
      version,
      published_at: publishedAt,
      published_by: publishedBy ?? '',
      note: String(note ?? '').trim().slice(0, MAX_NOTE_LENGTH),
      building: publishedBuildingFields(building),
      floor_numbers: floorDocs.map((floor) => floor.floor_number),
    },
    floors: floorDocs,
  };
};

/** The next version number for a building. */
export const nextVersion = (building) => (Number.isInteger(building?.latest_version) ? building.latest_version : 0) + 1;

/** True when visitors see a published version (not the live edits). */
export const isPublished = (building) => Number.isInteger(building?.published_version);

/**
 * True when the building changed after it was last published (every admin
 * change stamps last_updated_timestamp; publishing stamps both the same).
 */
export const hasUnpublishedChanges = (building) => {
  if (!isPublished(building)) return true;
  const changed = Date.parse(building.last_updated_timestamp ?? '');
  const published = Date.parse(building.published_at ?? '');
  return Number.isFinite(changed) && Number.isFinite(published) && changed > published;
};

/**
 * What a visitor's map should watch for: the published version when there
 * is one, otherwise the last change (unpublished buildings show live
 * edits), plus changes to temporary closures.
 */
export const visitorMapStamp = (building) => {
  if (!building) return null;
  const map = isPublished(building) ? `v${building.published_version}` : building.last_updated_timestamp ?? '';
  // Temporary closures change routes too, without publishing.
  return building.closures_updated_at ? `${map}|${building.closures_updated_at}` : map || null;
};
