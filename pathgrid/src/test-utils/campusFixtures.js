/**
 * Two-building campus used by campus routing tests: the bundled Engineering
 * Complex (ENG_MAIN) and a small Library (LIB), joined by a covered walkway
 * from Engineering's Main Entrance (N100) to the Library Entrance.
 */
import mockMapData from '../data/mockMapData.json';

export const ENGINEERING = {
  building: mockMapData.buildings[0],
  floors: mockMapData.floors.filter((floor) => floor.building_id === 'ENG_MAIN'),
};

export const LIBRARY = {
  building: {
    building_id: 'LIB', building_name: 'Library', default_floor: 1, canvas_width: 400, canvas_height: 300, units_per_meter: 10,
  },
  floors: [{
    building_id: 'LIB',
    floor_number: 1,
    floor_plan_image_url: '',
    graph_topology: {
      nodes: [
        {
          id: 'LIB_E1', name: 'Library Entrance', x: 20, y: 150, type: 'entrance', is_accessible: true,
        },
        { id: 'LIB_H1', x: 120, y: 150, type: 'corridor' },
        {
          id: 'LIB_R1', name: 'Reading Room', x: 300, y: 150, type: 'room', room_number: 'L-101',
        },
      ],
      edges: [
        {
          source: 'LIB_E1', target: 'LIB_H1', weight: 10, type: 'corridor', is_accessible: true,
        },
        {
          source: 'LIB_H1', target: 'LIB_R1', weight: 18, type: 'corridor', is_accessible: true,
        },
      ],
    },
  }],
};

export const CAMPUS = {
  campus_id: 'MAIN_CAMPUS',
  campus_name: 'Main Campus',
  building_ids: ['ENG_MAIN', 'LIB'],
  connections: [{
    id: 'C1',
    from: { building_id: 'ENG_MAIN', node_id: 'N100' },
    to: { building_id: 'LIB', node_id: 'LIB_E1' },
    distance_m: 120,
    is_accessible: true,
    description: 'Covered walkway',
  }],
};
