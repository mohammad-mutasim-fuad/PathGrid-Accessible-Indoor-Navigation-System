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

/**
 * The same campus with an outdoor site map instead of a direct connection:
 * Engineering door -> bend -> Library door, 30 + 40 = 70 m of path.
 */
export const SITE_CAMPUS = {
  ...CAMPUS,
  connections: [],
  site_units_per_meter: 10,
  site_canvas_width: 1000,
  site_canvas_height: 800,
  site_topology: {
    nodes: [
      {
        id: 'D_ENG', name: 'Engineering door', type: 'entrance', x: 100, y: 100, building_id: 'ENG_MAIN', node_id: 'N100',
      },
      {
        id: 'P1', name: 'Path point', type: 'corridor', x: 400, y: 100,
      },
      {
        id: 'D_LIB', name: 'Library door', type: 'entrance', x: 400, y: 500, building_id: 'LIB', node_id: 'LIB_E1',
      },
    ],
    edges: [
      {
        source: 'D_ENG', target: 'P1', weight: 30, type: 'corridor', is_accessible: true,
      },
      {
        source: 'P1', target: 'D_LIB', weight: 40, type: 'corridor', is_accessible: true,
      },
    ],
  },
};
