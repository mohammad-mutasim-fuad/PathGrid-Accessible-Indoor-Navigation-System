/**
 * Building management (create, rename, delete): pure helpers shared by the
 * Firestore and demo repositories and the Buildings page.
 *
 * A new building is one buildings/{building_id} document plus one empty
 * floors/{building_id}_FLnn document per floor, written together.
 * Deleting a building also removes it from its campus (membership,
 * connections and its doors on the outdoor site map), so a campus never
 * points at a building that no longer exists.
 *
 * No React, no Firebase.
 */
import { isBuildingDoor } from './campusService';
import { MAX_FLOOR_NUMBER } from './graphBuilder';

export const BUILDING_ID_PATTERN = /^[A-Z0-9][A-Z0-9_]{0,59}$/;
/** Floors that can be created at once (each floor is one document write). */
export const MAX_NEW_FLOORS = 100;
export const MAX_BUILDING_NAME = 200;

/** "Main College Building (A)" -> "MAIN_COLLEGE_BUILDING_A" */
export const makeBuildingId = (name) => String(name ?? '')
  .normalize('NFKD')
  .replace(/[^\w\s-]/g, '')
  .trim()
  .toUpperCase()
  .replace(/[\s-]+/g, '_')
  .replace(/[^A-Z0-9_]/g, '')
  .replace(/_+/g, '_')
  .replace(/^_+|_+$/g, '')
  .slice(0, 60);

/** Floor numbers of a new building: `count` floors starting at `first` (0 or 1). */
export const newFloorNumbers = (count, first = 1) => Array.from({ length: count }, (_, i) => first + i);

/**
 * Checks a new building before it is created.
 *
 * @param {{ building_id: string, building_name: string, floorCount: number, firstFloor: number }} input
 * @param {{ building_id: string }[]} existing - buildings that already exist
 * @returns {string[]} user-facing errors (empty when valid)
 */
export const validateNewBuilding = (input, existing = []) => {
  const errors = [];
  const name = typeof input?.building_name === 'string' ? input.building_name.trim() : '';
  if (!name) errors.push('Give the building a name.');
  if (name.length > MAX_BUILDING_NAME) errors.push(`The name is too long (${MAX_BUILDING_NAME} characters at most).`);
  const id = input?.building_id ?? '';
  if (!BUILDING_ID_PATTERN.test(id)) {
    errors.push('The building ID must start with a capital letter or digit and use only capital letters, digits and underscores (e.g. MAIN_COLLEGE).');
  } else if ((existing ?? []).some((b) => b.building_id === id)) {
    errors.push(`A building with the ID ${id} already exists. Choose another ID.`);
  }
  const count = input?.floorCount;
  if (!Number.isInteger(count) || count < 1 || count > MAX_NEW_FLOORS) {
    errors.push(`The number of floors must be a whole number from 1 to ${MAX_NEW_FLOORS}.`);
  }
  if (![0, 1].includes(input?.firstFloor)) errors.push('Choose whether floors are numbered from 0 or from 1.');
  if (Number.isInteger(count) && count + (input?.firstFloor ?? 1) - 1 > MAX_FLOOR_NUMBER) {
    errors.push(`Floor numbers can go up to ${MAX_FLOOR_NUMBER}.`);
  }
  return errors;
};

/**
 * The documents of a new building (without timestamps): the building and
 * one empty floor per floor number. The lowest floor is the default floor.
 * `editors` lists the admins (uids) allowed to edit it besides super admins.
 */
export const newBuildingDocuments = ({
  building_id: buildingId, building_name: name, floorCount, firstFloor = 1, editors = [],
}) => {
  const numbers = newFloorNumbers(floorCount, firstFloor);
  return {
    building: {
      building_id: buildingId,
      building_name: name.trim(),
      total_floors: numbers[numbers.length - 1],
      default_floor: numbers[0],
      // Editors (admin uids) who may change it; super admins always can.
      ...(editors.length > 0 ? { editors: [...new Set(editors)] } : {}),
    },
    floors: numbers.map((floorNumber) => ({
      building_id: buildingId,
      floor_number: floorNumber,
      floor_plan_image_url: '',
      graph_topology: { nodes: [], edges: [] },
    })),
  };
};

/**
 * Checks a rename / default-floor change.
 * @param {{ building_name: string, default_floor: number }} changes
 * @param {number[]} floorNumbers - the building's existing floors
 */
export const validateBuildingDetails = (changes, floorNumbers = []) => {
  const errors = [];
  const name = typeof changes?.building_name === 'string' ? changes.building_name.trim() : '';
  if (!name) errors.push('Give the building a name.');
  if (name.length > MAX_BUILDING_NAME) errors.push(`The name is too long (${MAX_BUILDING_NAME} characters at most).`);
  if (changes?.default_floor !== undefined && floorNumbers.length > 0 && !floorNumbers.includes(changes.default_floor)) {
    errors.push('The default floor must be one of the building’s floors.');
  }
  return errors;
};

/**
 * A campus with `buildingId` taken out: removed from building_ids, its
 * connections dropped, and its doors on the site map (with their paths)
 * removed. Returns { campus, removedConnections, removedDoors }.
 */
export const removeBuildingFromCampus = (campus, buildingId) => {
  const touches = (connection) => connection.from?.building_id === buildingId || connection.to?.building_id === buildingId;
  const connections = campus.connections ?? [];
  const next = {
    ...campus,
    building_ids: (campus.building_ids ?? []).filter((id) => id !== buildingId),
    connections: connections.filter((connection) => !touches(connection)),
  };
  let removedDoors = 0;
  if (campus.site_topology) {
    const doors = new Set(campus.site_topology.nodes
      .filter((node) => isBuildingDoor(node) && node.building_id === buildingId)
      .map((node) => node.id));
    removedDoors = doors.size;
    next.site_topology = {
      nodes: campus.site_topology.nodes.filter((node) => !doors.has(node.id)),
      edges: (campus.site_topology.edges ?? []).filter((edge) => !doors.has(edge.source) && !doors.has(edge.target)),
    };
  }
  return { campus: next, removedConnections: connections.length - next.connections.length, removedDoors };
};
