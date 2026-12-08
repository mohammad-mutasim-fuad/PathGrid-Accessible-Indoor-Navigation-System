/**
 * Firestore security rules tests. Run against the local emulator with:
 *
 *   npm run test:rules
 *
 * (wraps `firebase emulators:exec` around `node --test`; needs the Firebase
 * CLI and Java, no cloud project or credentials).
 */
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, test } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
  where,
  runTransaction,
  writeBatch,
  increment,
  orderBy,
  documentId,
  startAt,
  endAt,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-pathgrid';
const RULES = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
const [EMULATOR_HOST, EMULATOR_PORT] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');

const BUILDING = {
  building_id: 'ENG_MAIN',
  building_name: 'Engineering Complex',
  total_floors: 2,
  default_floor: 1,
  isMapUpdated: false,
  last_updated_timestamp: '2026-08-01T10:30:00Z',
  canvas_width: 1000,
  canvas_height: 600,
  units_per_meter: 10,
  transition_weights: { elevator: 10, stairs: 15 },
};

const FLOOR = {
  building_id: 'ENG_MAIN',
  floor_number: 1,
  floor_plan_image_url: '',
  graph_topology: {
    nodes: [{ id: 'N101', name: 'Main Entrance', x: 120, y: 450, type: 'entrance', is_accessible: true }],
    edges: [],
  },
};

let env;

/** Firestore clients for each kind of caller. */
const publicDb = () => env.unauthenticatedContext().firestore();
const userDb = () => env.authenticatedContext('visitor-1').firestore();
const listedAdminDb = () => env.authenticatedContext('admin-1').firestore();
const claimAdminDb = () => env.authenticatedContext('admin-2', { admin: true }).firestore();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: RULES, host: EMULATOR_HOST, port: Number(EMULATOR_PORT) },
  });
});

after(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  // Seed with rules disabled: one building, one floor, one listed admin.
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'buildings/ENG_MAIN'), BUILDING);
    await setDoc(doc(db, 'floors/ENG_MAIN_FL01'), FLOOR);
    await setDoc(doc(db, 'admins/admin-1'), { email: 'facilities@university.edu' });
  });
});

describe('public read access (zero login)', () => {
  test('anyone can read buildings and floors', async () => {
    await assertSucceeds(getDoc(doc(publicDb(), 'buildings/ENG_MAIN')));
    await assertSucceeds(getDoc(doc(publicDb(), 'floors/ENG_MAIN_FL01')));
  });

  test('anyone can list buildings and query floors by building', async () => {
    await assertSucceeds(getDocs(collection(publicDb(), 'buildings')));
    await assertSucceeds(getDocs(query(collection(publicDb(), 'floors'), where('building_id', '==', 'ENG_MAIN'))));
  });

  test('the admin list is not public', async () => {
    await assertFails(getDoc(doc(publicDb(), 'admins/admin-1')));
    await assertFails(getDocs(collection(publicDb(), 'admins')));
  });

  test('unknown collections are denied', async () => {
    await assertFails(getDoc(doc(publicDb(), 'secrets/x')));
    await assertFails(setDoc(doc(claimAdminDb(), 'secrets/x'), { a: 1 }));
  });
});

describe('writes require an authenticated admin', () => {
  test('unauthenticated visitors cannot write anything', async () => {
    const db = publicDb();
    await assertFails(updateDoc(doc(db, 'buildings/ENG_MAIN'), { isMapUpdated: true }));
    await assertFails(setDoc(doc(db, 'floors/ENG_MAIN_FL02'), { ...FLOOR, floor_number: 2 }));
    await assertFails(deleteDoc(doc(db, 'floors/ENG_MAIN_FL01')));
  });

  test('signed-in users who are not admins cannot write', async () => {
    const db = userDb();
    await assertFails(updateDoc(doc(db, 'buildings/ENG_MAIN'), { isMapUpdated: true }));
    await assertFails(updateDoc(doc(db, 'floors/ENG_MAIN_FL01'), { 'graph_topology.nodes': [] }));
    await assertFails(setDoc(doc(db, 'buildings/NEW'), { building_id: 'NEW' }));
  });

  test('admins listed in admins/{uid} can write', async () => {
    const db = listedAdminDb();
    await assertSucceeds(updateDoc(doc(db, 'buildings/ENG_MAIN'), {
      isMapUpdated: true, last_updated_timestamp: '2026-11-25T08:00:00.000Z',
    }));
    await assertSucceeds(setDoc(doc(db, 'floors/ENG_MAIN_FL02'), { ...FLOOR, floor_number: 2 }));
    await assertSucceeds(deleteDoc(doc(db, 'floors/ENG_MAIN_FL02')));
  });

  test('admins with the custom claim can write', async () => {
    await assertSucceeds(updateDoc(doc(claimAdminDb(), 'buildings/ENG_MAIN'), { isMapUpdated: true }));
  });

  test('a false admin claim grants nothing', async () => {
    const db = env.authenticatedContext('visitor-2', { admin: false }).firestore();
    await assertFails(updateDoc(doc(db, 'buildings/ENG_MAIN'), { isMapUpdated: true }));
  });

  test('nobody can grant themselves admin from the client', async () => {
    await assertFails(setDoc(doc(userDb(), 'admins/visitor-1'), { email: 'me@example.com' }));
    await assertFails(setDoc(doc(listedAdminDb(), 'admins/visitor-1'), { email: 'me@example.com' }));
  });

  test('users can read only their own admin entry', async () => {
    await assertSucceeds(getDoc(doc(listedAdminDb(), 'admins/admin-1')));
    await assertSucceeds(getDoc(doc(userDb(), 'admins/visitor-1')));
    await assertFails(getDoc(doc(userDb(), 'admins/admin-1')));
  });
});

describe('the app\'s real write patterns pass', () => {
  test('saveFloorTopology: batch set(merge) floor + update building', async () => {
    const db = listedAdminDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'floors/ENG_MAIN_FL01'), {
      building_id: 'ENG_MAIN',
      floor_number: 1,
      graph_topology: { nodes: [], edges: [] },
    }, { merge: true });
    batch.update(doc(db, 'buildings/ENG_MAIN'), {
      isMapUpdated: true, last_updated_timestamp: '2026-11-25T08:00:00.000Z',
    });
    await assertSucceeds(batch.commit());
  });

  test('setElevatorOutOfService-style update of graph_topology', async () => {
    const nodes = [{ ...FLOOR.graph_topology.nodes[0], type: 'elevator', out_of_service: true }];
    await assertSucceeds(updateDoc(doc(listedAdminDb(), 'floors/ENG_MAIN_FL01'), {
      graph_topology: { nodes, edges: [] },
    }));
  });

  test('saveFloorPlanImageUrl creates a floor without a topology', async () => {
    await assertSucceeds(setDoc(doc(listedAdminDb(), 'floors/ENG_MAIN_FL02'), {
      building_id: 'ENG_MAIN', floor_number: 2, floor_plan_image_url: 'https://example.com/fl02.webp',
    }, { merge: true }));
  });

  test('seedMockData: building and its floors created in one batch', async () => {
    const db = claimAdminDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'buildings/SCI_HALL'), { ...BUILDING, building_id: 'SCI_HALL' });
    batch.set(doc(db, 'floors/SCI_HALL_FL01'), { ...FLOOR, building_id: 'SCI_HALL' });
    await assertSucceeds(batch.commit());
  });

  test('double-digit floors use the plain number', async () => {
    const db = listedAdminDb();
    await assertSucceeds(setDoc(doc(db, 'floors/ENG_MAIN_FL12'), { ...FLOOR, floor_number: 12 }));
  });
});

describe('admin writes are schema-validated', () => {
  test('floor id must match {building_id}_FL{nn}', async () => {
    const db = listedAdminDb();
    await assertFails(setDoc(doc(db, 'floors/ENG_MAIN_FL3'), { ...FLOOR, floor_number: 3 }));
    await assertFails(setDoc(doc(db, 'floors/WRONG_FL02'), { ...FLOOR, floor_number: 2 }));
  });

  test('floors must belong to an existing building', async () => {
    await assertFails(setDoc(doc(listedAdminDb(), 'floors/GHOST_FL01'), { ...FLOOR, building_id: 'GHOST' }));
  });

  test('unknown fields and wrong types are rejected', async () => {
    const db = listedAdminDb();
    await assertFails(setDoc(doc(db, 'floors/ENG_MAIN_FL02'), { ...FLOOR, floor_number: 2, extra: true }));
    await assertFails(setDoc(doc(db, 'floors/ENG_MAIN_FL02'), { ...FLOOR, floor_number: '2' }));
    await assertFails(updateDoc(doc(db, 'floors/ENG_MAIN_FL01'), { graph_topology: { nodes: 'x', edges: [] } }));
    await assertFails(updateDoc(doc(db, 'floors/ENG_MAIN_FL01'), {
      graph_topology: { nodes: [], edges: [], hacked: true },
    }));
    await assertFails(updateDoc(doc(db, 'buildings/ENG_MAIN'), { isMapUpdated: 'yes' }));
    await assertFails(updateDoc(doc(db, 'buildings/ENG_MAIN'), { owner: 'mallory' }));
    await assertFails(updateDoc(doc(db, 'buildings/ENG_MAIN'), { units_per_meter: 0 }));
  });

  test('identity fields cannot be changed', async () => {
    const db = listedAdminDb();
    await assertFails(updateDoc(doc(db, 'buildings/ENG_MAIN'), { building_id: 'OTHER' }));
    await assertFails(updateDoc(doc(db, 'floors/ENG_MAIN_FL01'), { floor_number: 2 }));
  });

  test('building_id must match the document id on create', async () => {
    await assertFails(setDoc(doc(listedAdminDb(), 'buildings/LIB'), { ...BUILDING, building_id: 'NOT_LIB' }));
    await assertSucceeds(setDoc(doc(listedAdminDb(), 'buildings/LIB'), { ...BUILDING, building_id: 'LIB' }));
  });
});

describe('minimal building documents (e.g. created by hand in the console)', () => {
  const seedBatch = (db) => {
    const batch = writeBatch(db);
    batch.set(doc(db, 'buildings/ENG_MAIN'), BUILDING);
    batch.set(doc(db, 'floors/ENG_MAIN_FL01'), FLOOR);
    return batch;
  };

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await deleteDoc(doc(db, 'floors/ENG_MAIN_FL01'));
      // The live document as reported: only a "name" field.
      await setDoc(doc(db, 'buildings/ENG_MAIN'), { name: 'Engineering Main Building' });
    });
  });

  test('it is still publicly readable', async () => {
    await assertSucceeds(getDoc(doc(publicDb(), 'buildings/ENG_MAIN')));
  });

  test('admin writes are rejected while it lacks building_id / has "name"', async () => {
    const db = listedAdminDb();
    await assertFails(updateDoc(doc(db, 'buildings/ENG_MAIN'), { isMapUpdated: true }));
    await assertFails(seedBatch(db).commit());
  });

  test('after adding building_id and removing "name", seeding and admin writes succeed', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'buildings/ENG_MAIN'), {
        building_id: 'ENG_MAIN', building_name: 'Engineering Main Building',
      });
    });
    const db = listedAdminDb();
    await assertSucceeds(seedBatch(db).commit());
    await assertSucceeds(updateDoc(doc(db, 'buildings/ENG_MAIN'), { isMapUpdated: true }));
  });

  test('deleting the minimal document lets the seed create it fresh', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await deleteDoc(doc(context.firestore(), 'buildings/ENG_MAIN'));
    });
    await assertSucceeds(seedBatch(listedAdminDb()).commit());
  });
});

describe('Map Editor "Add Floor" (dbService.addFloor transaction)', () => {
  /** The exact writes dbService.addFloor makes, inside a transaction. */
  const addFloorTransaction = (db, floorNumber, buildingChanges) => runTransaction(db, async (tx) => {
    const id = `ENG_MAIN_FL${String(floorNumber).padStart(2, '0')}`;
    await tx.get(doc(db, 'buildings/ENG_MAIN'));
    await tx.get(doc(db, `floors/${id}`));
    tx.set(doc(db, `floors/${id}`), {
      building_id: 'ENG_MAIN',
      floor_number: floorNumber,
      floor_plan_image_url: '',
      graph_topology: { nodes: [], edges: [] },
    });
    tx.update(doc(db, 'buildings/ENG_MAIN'), {
      isMapUpdated: true,
      last_updated_timestamp: '2026-11-25T08:00:00.000Z',
      ...buildingChanges,
    });
  });

  test('an admin can add the next floor and bump total_floors', async () => {
    await assertSucceeds(addFloorTransaction(listedAdminDb(), 2, { total_floors: 2 }));
  });

  test('default_floor can be set when the building has none', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'buildings/ENG_MAIN'), {
        building_id: 'ENG_MAIN', building_name: 'Engineering Main Building',
      });
    });
    await assertSucceeds(addFloorTransaction(listedAdminDb(), 2, { total_floors: 2, default_floor: 1 }));
  });

  test('double-digit floors are accepted (ENG_MAIN_FL10)', async () => {
    await assertSucceeds(addFloorTransaction(claimAdminDb(), 10, { total_floors: 10 }));
  });

  test('non-admins cannot add floors', async () => {
    await assertFails(addFloorTransaction(userDb(), 2, { total_floors: 2 }));
    await assertFails(addFloorTransaction(publicDb(), 2, { total_floors: 2 }));
  });

  test('floor numbers above the rules limit are rejected', async () => {
    await assertFails(addFloorTransaction(listedAdminDb(), 201, { total_floors: 201 }));
  });

  test('re-creating an existing floor counts as an update and keeps identity fields', async () => {
    // addFloor refuses this client-side; the rules would still only allow an
    // identical building_id / floor_number.
    await assertSucceeds(addFloorTransaction(listedAdminDb(), 1, { total_floors: 2 }));
  });
});

describe('Map Editor cross-floor link save (saveFloorTopology with linkedNodeUpdates)', () => {
  const STAIRS = {
    id: 'F2_STAIRS', name: 'Staircase', x: 10, y: 10, type: 'stairs', is_accessible: false,
  };

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'floors/ENG_MAIN_FL02'), {
        ...FLOOR, floor_number: 2, graph_topology: { nodes: [STAIRS], edges: [] },
      });
    });
  });

  /** The exact writes of the linked save: current floor + linked floor + building. */
  const linkedSave = (db) => runTransaction(db, async (tx) => {
    await tx.get(doc(db, 'floors/ENG_MAIN_FL02'));
    tx.set(doc(db, 'floors/ENG_MAIN_FL01'), {
      building_id: 'ENG_MAIN',
      floor_number: 1,
      graph_topology: {
        nodes: [{ ...STAIRS, id: 'F1_STAIRS', transition_id: 'STAIRS_1' }],
        edges: [],
      },
    }, { merge: true });
    tx.update(doc(db, 'floors/ENG_MAIN_FL02'), {
      graph_topology: { nodes: [{ ...STAIRS, transition_id: 'STAIRS_1' }], edges: [] },
    });
    tx.update(doc(db, 'buildings/ENG_MAIN'), {
      isMapUpdated: true, last_updated_timestamp: '2026-11-25T08:00:00.000Z',
    });
  });

  test('an admin can save a floor and the linked floor in one transaction', async () => {
    await assertSucceeds(linkedSave(listedAdminDb()));
  });

  test('non-admins cannot', async () => {
    await assertFails(linkedSave(userDb()));
  });
});

describe('Map Editor "Delete Floor" (dbService.deleteFloor transaction)', () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'floors/ENG_MAIN_FL02'), { ...FLOOR, floor_number: 2 });
      await setDoc(doc(db, 'floors/ENG_MAIN_FL03'), { ...FLOOR, floor_number: 3 });
      await updateDoc(doc(db, 'buildings/ENG_MAIN'), { total_floors: 3, default_floor: 1 });
    });
  });

  /** The exact writes of dbService.deleteFloor, inside a transaction. */
  const deleteFloorTransaction = (db, floorId, buildingChanges) => runTransaction(db, async (tx) => {
    await tx.get(doc(db, 'buildings/ENG_MAIN'));
    await tx.get(doc(db, `floors/${floorId}`));
    tx.delete(doc(db, `floors/${floorId}`));
    tx.delete(doc(db, `floor_plans/${floorId}`));
    tx.update(doc(db, 'buildings/ENG_MAIN'), {
      isMapUpdated: true,
      last_updated_timestamp: '2026-11-25T08:00:00.000Z',
      ...buildingChanges,
    });
  });

  test('an admin can delete the top floor and lower total_floors', async () => {
    await assertSucceeds(deleteFloorTransaction(listedAdminDb(), 'ENG_MAIN_FL03', { total_floors: 2 }));
  });

  test('an admin can delete the default floor and move default_floor', async () => {
    await assertSucceeds(deleteFloorTransaction(claimAdminDb(), 'ENG_MAIN_FL01', { total_floors: 3, default_floor: 2 }));
  });

  test('the same writes also pass as a batch', async () => {
    const db = listedAdminDb();
    const batch = writeBatch(db);
    batch.delete(doc(db, 'floors/ENG_MAIN_FL02'));
    batch.update(doc(db, 'buildings/ENG_MAIN'), { total_floors: 3, isMapUpdated: true });
    await assertSucceeds(batch.commit());
  });

  test('signed-in non-admins and visitors cannot delete floors', async () => {
    await assertFails(deleteFloorTransaction(userDb(), 'ENG_MAIN_FL03', { total_floors: 2 }));
    await assertFails(deleteFloorTransaction(publicDb(), 'ENG_MAIN_FL03', { total_floors: 2 }));
    await assertFails(deleteDoc(doc(userDb(), 'floors/ENG_MAIN_FL03')));
  });
});

describe('Floor plan images (dbService.saveFloorPlan / removeFloorPlan)', () => {
  const PLAN = {
    building_id: 'ENG_MAIN',
    floor_number: 1,
    mime_type: 'image/webp',
    data: 'UklGRhYAAABXRUJQVlA4',
    width: 1600,
    height: 900,
    updated_at: '2026-12-05T10:00:00.000Z',
  };
  const POINTER = 'firestore:floor_plans/ENG_MAIN_FL01#1764928800000';

  /** The exact writes of dbService.saveFloorPlan, inside a transaction. */
  const savePlanTransaction = (db, plan = PLAN, planId = 'ENG_MAIN_FL01') => runTransaction(db, async (tx) => {
    await tx.get(doc(db, 'buildings/ENG_MAIN'));
    await tx.get(doc(db, 'floors/ENG_MAIN_FL01'));
    tx.set(doc(db, `floor_plans/${planId}`), plan);
    tx.update(doc(db, 'floors/ENG_MAIN_FL01'), { floor_plan_image_url: POINTER });
    tx.update(doc(db, 'buildings/ENG_MAIN'), {
      canvas_width: 1600, canvas_height: 900, isMapUpdated: true, last_updated_timestamp: PLAN.updated_at,
    });
  });

  test('an admin can store a plan, point the floor at it and grow the canvas', async () => {
    await assertSucceeds(savePlanTransaction(listedAdminDb()));
    await assertSucceeds(savePlanTransaction(claimAdminDb(), { ...PLAN, mime_type: 'image/jpeg' }));
  });

  test('anyone can read a stored plan (visitors need it to see the map)', async () => {
    await assertSucceeds(savePlanTransaction(listedAdminDb()));
    await assertSucceeds(getDoc(doc(publicDb(), 'floor_plans/ENG_MAIN_FL01')));
  });

  test('visitors and signed-in non-admins cannot store or delete plans', async () => {
    await assertFails(savePlanTransaction(publicDb()));
    await assertFails(savePlanTransaction(userDb()));
    await assertSucceeds(savePlanTransaction(listedAdminDb()));
    await assertFails(deleteDoc(doc(userDb(), 'floor_plans/ENG_MAIN_FL01')));
  });

  test('malformed plans are rejected', async () => {
    const db = listedAdminDb();
    const bad = [
      { ...PLAN, mime_type: 'image/svg+xml' },
      { ...PLAN, data: '' },
      { ...PLAN, data: 'A'.repeat(950001) },
      { ...PLAN, width: 0 },
      { ...PLAN, height: 10001 },
      { ...PLAN, width: 12.5 },
      { ...PLAN, extra: true },
    ];
    // eslint-disable-next-line no-restricted-syntax
    for (const plan of bad) {
      // eslint-disable-next-line no-await-in-loop
      await assertFails(setDoc(doc(db, 'floor_plans/ENG_MAIN_FL01'), plan));
    }
  });

  test('a plan may carry room labels read from a PDF, within bounds', async () => {
    const db = listedAdminDb();
    const label = { x: 120, y: 80, lines: ['C-008', 'Dining Services', 'A-040'] };
    await assertSucceeds(savePlanTransaction(db, { ...PLAN, text_labels: [label] }));
    await assertFails(setDoc(doc(db, 'floor_plans/ENG_MAIN_FL01'), { ...PLAN, text_labels: 'Dining' }));
    await assertFails(setDoc(doc(db, 'floor_plans/ENG_MAIN_FL01'), { ...PLAN, text_labels: Array(601).fill(label) }));
    await assertSucceeds(setDoc(doc(db, 'floor_plans/ENG_MAIN_FL01'), { ...PLAN, text_labels: Array(600).fill(label) }));
  });

  test('a plan must use its floor id and belong to an existing floor', async () => {
    const db = listedAdminDb();
    await assertFails(setDoc(doc(db, 'floor_plans/ENG_MAIN_FL02'), PLAN));
    await assertFails(setDoc(doc(db, 'floor_plans/ENG_MAIN_FL02'), { ...PLAN, floor_number: 2 }));
    await assertSucceeds(setDoc(doc(db, 'floor_plans/ENG_MAIN_FL01'), PLAN));
  });

  test('replacing a plan keeps its identity fields', async () => {
    const db = listedAdminDb();
    await assertSucceeds(setDoc(doc(db, 'floor_plans/ENG_MAIN_FL01'), PLAN));
    await assertSucceeds(setDoc(doc(db, 'floor_plans/ENG_MAIN_FL01'), { ...PLAN, width: 2000, data: 'QUJD' }));
    await assertFails(updateDoc(doc(db, 'floor_plans/ENG_MAIN_FL01'), { building_id: 'OTHER' }));
  });

  test('an admin can remove a plan and clear the pointer (removeFloorPlan batch)', async () => {
    await assertSucceeds(savePlanTransaction(listedAdminDb()));
    const db = listedAdminDb();
    const batch = writeBatch(db);
    batch.delete(doc(db, 'floor_plans/ENG_MAIN_FL01'));
    batch.update(doc(db, 'floors/ENG_MAIN_FL01'), { floor_plan_image_url: '' });
    batch.update(doc(db, 'buildings/ENG_MAIN'), { isMapUpdated: true, last_updated_timestamp: PLAN.updated_at });
    await assertSucceeds(batch.commit());
  });
});

describe('Scale calibration (dbService.saveBuildingScale transaction)', () => {
  const saveScale = (db, unitsPerMeter) => runTransaction(db, async (tx) => {
    await tx.get(doc(db, 'buildings/ENG_MAIN'));
    await tx.get(doc(db, 'floors/ENG_MAIN_FL01'));
    tx.update(doc(db, 'floors/ENG_MAIN_FL01'), { graph_topology: FLOOR.graph_topology });
    tx.update(doc(db, 'buildings/ENG_MAIN'), {
      units_per_meter: unitsPerMeter, isMapUpdated: true, last_updated_timestamp: '2026-12-05T10:00:00.000Z',
    });
  });

  test('an admin can set the scale and re-weight floors together', async () => {
    await assertSucceeds(saveScale(listedAdminDb(), 34.333));
  });

  test('non-positive scales and non-admins are rejected', async () => {
    await assertFails(saveScale(listedAdminDb(), 0));
    await assertFails(saveScale(userDb(), 20));
  });
});

describe('Floor change costs (dbService.saveTransitionWeights batch)', () => {
  const saveWeights = (db, weights) => {
    const batch = writeBatch(db);
    batch.update(doc(db, 'buildings/ENG_MAIN'), {
      transition_weights: weights, isMapUpdated: true, last_updated_timestamp: '2026-12-05T10:00:00.000Z',
    });
    return batch.commit();
  };

  test('an admin can set the elevator and stairs costs', async () => {
    await assertSucceeds(saveWeights(listedAdminDb(), { elevator: 8, stairs: 40 }));
  });

  test('visitors and non-admins cannot, and the costs must be a map', async () => {
    await assertFails(saveWeights(userDb(), { elevator: 8, stairs: 40 }));
    await assertFails(saveWeights(publicDb(), { elevator: 8, stairs: 40 }));
    await assertFails(saveWeights(listedAdminDb(), 'cheap'));
  });
});

describe('Campuses (dbService.saveCampus / deleteCampus)', () => {
  const CAMPUS = {
    campus_id: 'MAIN_CAMPUS',
    campus_name: 'Main Campus',
    building_ids: ['ENG_MAIN', 'LIB'],
    connections: [{
      id: 'C1',
      from: { building_id: 'ENG_MAIN', node_id: 'N101' },
      to: { building_id: 'LIB', node_id: 'L1' },
      distance_m: 120,
      is_accessible: true,
    }],
    isMapUpdated: true,
    last_updated_timestamp: '2026-12-05T10:00:00.000Z',
  };
  const save = (db, data = CAMPUS, id = 'MAIN_CAMPUS') => {
    const batch = writeBatch(db);
    batch.set(doc(db, `campuses/${id}`), data);
    return batch.commit();
  };

  test('admins can create, replace and delete a campus; anyone can read it', async () => {
    await assertSucceeds(save(listedAdminDb()));
    await assertSucceeds(save(claimAdminDb(), { ...CAMPUS, campus_name: 'Main Campus (North)' }));
    await assertSucceeds(getDoc(doc(publicDb(), 'campuses/MAIN_CAMPUS')));
    await assertSucceeds(getDocs(collection(publicDb(), 'campuses')));
    await assertSucceeds(deleteDoc(doc(listedAdminDb(), 'campuses/MAIN_CAMPUS')));
  });

  test('visitors and signed-in non-admins cannot write campuses', async () => {
    await assertFails(save(publicDb()));
    await assertFails(save(userDb()));
    await assertSucceeds(save(listedAdminDb()));
    await assertFails(deleteDoc(doc(userDb(), 'campuses/MAIN_CAMPUS')));
  });

  test('malformed campuses are rejected', async () => {
    const db = listedAdminDb();
    await assertFails(save(db, { ...CAMPUS, campus_id: 'OTHER' }));
    await assertFails(save(db, { ...CAMPUS, campus_id: 'main' }, 'main'));
    await assertFails(save(db, { ...CAMPUS, campus_name: '' }));
    await assertFails(save(db, { ...CAMPUS, building_ids: 'ENG_MAIN' }));
    await assertFails(save(db, { ...CAMPUS, connections: {} }));
    await assertFails(save(db, { ...CAMPUS, extra: 1 }));
  });
});

describe('Campus site map (step 6b)', () => {
  const CAMPUS = {
    campus_id: 'MAIN_CAMPUS',
    campus_name: 'Main Campus',
    building_ids: ['ENG_MAIN'],
    connections: [],
    site_topology: {
      nodes: [
        {
          id: 'P1', type: 'corridor', x: 10, y: 10, name: 'Path',
        },
        {
          id: 'D1', type: 'entrance', x: 50, y: 10, name: 'Engineering door', building_id: 'ENG_MAIN', node_id: 'N101',
        },
      ],
      edges: [{ source: 'P1', target: 'D1', weight: 4 }],
    },
    site_plan_image_url: 'firestore:site_plans/MAIN_CAMPUS#1',
    site_canvas_width: 2000,
    site_canvas_height: 1200,
    site_units_per_meter: 5,
  };
  const PLAN = {
    campus_id: 'MAIN_CAMPUS', mime_type: 'image/webp', data: 'QUJD', width: 2000, height: 1200, updated_at: '2026-12-06T10:00:00.000Z',
  };
  const saveCampus = (db, data = CAMPUS) => setDoc(doc(db, 'campuses/MAIN_CAMPUS'), data);
  const savePlan = (db, plan = PLAN, id = 'MAIN_CAMPUS') => runTransaction(db, async (tx) => {
    await tx.get(doc(db, 'campuses/MAIN_CAMPUS'));
    tx.set(doc(db, `site_plans/${id}`), plan);
    tx.update(doc(db, 'campuses/MAIN_CAMPUS'), {
      site_plan_image_url: 'firestore:site_plans/MAIN_CAMPUS#2', site_canvas_width: 2000, site_canvas_height: 1200, isMapUpdated: true,
    });
  });

  test('admins can save a campus with a site map and store its plan; anyone can read both', async () => {
    await assertSucceeds(saveCampus(listedAdminDb()));
    await assertSucceeds(savePlan(listedAdminDb()));
    await assertSucceeds(getDoc(doc(publicDb(), 'site_plans/MAIN_CAMPUS')));
    await assertSucceeds(deleteDoc(doc(claimAdminDb(), 'site_plans/MAIN_CAMPUS')));
  });

  test('site plans may carry bounded room labels', async () => {
    await assertSucceeds(saveCampus(listedAdminDb()));
    const label = { x: 10, y: 20, lines: ['Main College Building'] };
    await assertSucceeds(savePlan(listedAdminDb(), { ...PLAN, text_labels: [label] }));
    await assertFails(setDoc(doc(listedAdminDb(), 'site_plans/MAIN_CAMPUS'), { ...PLAN, text_labels: { a: 1 } }));
  });

  test('non-admins cannot store site plans; plans need their campus', async () => {
    await assertSucceeds(saveCampus(listedAdminDb()));
    await assertFails(savePlan(userDb()));
    await assertFails(setDoc(doc(listedAdminDb(), 'site_plans/OTHER'), { ...PLAN, campus_id: 'OTHER' }));
    await assertFails(setDoc(doc(listedAdminDb(), 'site_plans/MAIN_CAMPUS'), { ...PLAN, campus_id: 'OTHER' }));
  });

  test('malformed site fields and plans are rejected', async () => {
    const db = listedAdminDb();
    await assertFails(saveCampus(db, { ...CAMPUS, site_topology: { nodes: 'x', edges: [] } }));
    await assertFails(saveCampus(db, { ...CAMPUS, site_units_per_meter: 0 }));
    await assertFails(saveCampus(db, { ...CAMPUS, site_canvas_width: -1 }));
    await assertSucceeds(saveCampus(db));
    await assertFails(setDoc(doc(db, 'site_plans/MAIN_CAMPUS'), { ...PLAN, mime_type: 'image/svg+xml' }));
    await assertFails(setDoc(doc(db, 'site_plans/MAIN_CAMPUS'), { ...PLAN, data: 'A'.repeat(950001) }));
    await assertFails(setDoc(doc(db, 'site_plans/MAIN_CAMPUS'), { ...PLAN, extra: 1 }));
  });
});

describe('Building management (dbService.createBuilding / deleteBuilding)', () => {
  const NOW = '2026-12-07T10:00:00.000Z';
  /** The exact writes of createBuilding: building + empty floors 0..2, in a transaction. */
  const createBuilding = (db, id = 'LIB') => runTransaction(db, async (tx) => {
    await tx.get(doc(db, `buildings/${id}`));
    tx.set(doc(db, `buildings/${id}`), {
      building_id: id, building_name: 'Library', total_floors: 2, default_floor: 0, isMapUpdated: true, last_updated_timestamp: NOW,
    });
    [0, 1, 2].forEach((n) => tx.set(doc(db, `floors/${id}_FL0${n}`), {
      building_id: id, floor_number: n, floor_plan_image_url: '', graph_topology: { nodes: [], edges: [] },
    }));
  });

  test('an admin can create a building with its floors; visitors and users cannot', async () => {
    await assertFails(createBuilding(publicDb()));
    await assertFails(createBuilding(userDb()));
    await assertSucceeds(createBuilding(listedAdminDb()));
    await assertSucceeds(getDoc(doc(publicDb(), 'floors/LIB_FL00')));
  });

  test('an admin can rename a building (updateBuildingDetails batch)', async () => {
    const db = claimAdminDb();
    const batch = writeBatch(db);
    batch.update(doc(db, 'buildings/ENG_MAIN'), {
      building_name: 'Engineering Hall', default_floor: 1, isMapUpdated: true, last_updated_timestamp: NOW,
    });
    await assertSucceeds(batch.commit());
    await assertFails(updateDoc(doc(userDb(), 'buildings/ENG_MAIN'), { building_name: 'Hacked' }));
  });

  test('deleting a building removes floors, plans and campus links in one batch', async () => {
    await assertSucceeds(createBuilding(listedAdminDb()));
    await assertSucceeds(setDoc(doc(listedAdminDb(), 'campuses/MAIN'), {
      campus_id: 'MAIN', campus_name: 'Main', building_ids: ['ENG_MAIN', 'LIB'], connections: [],
    }));
    const deleteAll = (db) => {
      const batch = writeBatch(db);
      [0, 1, 2].forEach((n) => {
        batch.delete(doc(db, `floors/LIB_FL0${n}`));
        batch.delete(doc(db, `floor_plans/LIB_FL0${n}`));
      });
      batch.set(doc(db, 'campuses/MAIN'), {
        campus_id: 'MAIN', campus_name: 'Main', building_ids: ['ENG_MAIN'], connections: [], isMapUpdated: true, last_updated_timestamp: NOW,
      });
      batch.delete(doc(db, 'buildings/LIB'));
      return batch.commit();
    };
    await assertFails(deleteAll(userDb()));
    await assertSucceeds(deleteAll(listedAdminDb()));
  });
});

/* ------------------------------------------------------------------------- */
/* Roles: super admins and editors                                            */
/* ------------------------------------------------------------------------- */

describe('Roles: editors only edit what lists them', () => {
  const NOW = '2026-12-07T10:00:00.000Z';
  const editorDb = () => env.authenticatedContext('editor-1', { email: 'editor@university.edu', email_verified: true }).firestore();
  const otherEditorDb = () => env.authenticatedContext('editor-2', { email: 'other@university.edu', email_verified: true }).firestore();
  const OWNED = {
    building_id: 'LIB', building_name: 'Library', total_floors: 1, default_floor: 1, editors: ['editor-1'],
  };
  const OWNED_FLOOR = {
    building_id: 'LIB', floor_number: 1, floor_plan_image_url: '', graph_topology: { nodes: [], edges: [] },
  };

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'admins/editor-1'), { email: 'editor@university.edu', role: 'editor' });
      await setDoc(doc(db, 'admins/editor-2'), { email: 'other@university.edu', role: 'editor' });
      await setDoc(doc(db, 'buildings/LIB'), OWNED);
      await setDoc(doc(db, 'floors/LIB_FL01'), OWNED_FLOOR);
      await setDoc(doc(db, 'campuses/MAIN'), {
        campus_id: 'MAIN', campus_name: 'Main', building_ids: ['LIB'], connections: [], editors: ['editor-1'],
      });
    });
  });

  test('an editor edits floors of buildings that list them, and nothing else', async () => {
    const topology = { nodes: [{ id: 'R1', x: 1, y: 1, type: 'room' }], edges: [] };
    await assertSucceeds(updateDoc(doc(editorDb(), 'floors/LIB_FL01'), { graph_topology: topology }));
    await assertFails(updateDoc(doc(editorDb(), 'floors/ENG_MAIN_FL01'), { graph_topology: topology }));
    await assertFails(updateDoc(doc(otherEditorDb(), 'floors/LIB_FL01'), { graph_topology: topology }));
    await assertSucceeds(updateDoc(doc(editorDb(), 'buildings/LIB'), { building_name: 'Main Library' }));
    await assertFails(updateDoc(doc(editorDb(), 'buildings/ENG_MAIN'), { building_name: 'Mine now' }));
  });

  test('an editor can add and delete floors of their building (incl. the plan "if any")', async () => {
    const db = editorDb();
    await assertSucceeds(runTransaction(db, async (tx) => {
      await tx.get(doc(db, 'buildings/LIB'));
      tx.set(doc(db, 'floors/LIB_FL02'), { ...OWNED_FLOOR, floor_number: 2 });
      tx.update(doc(db, 'buildings/LIB'), { total_floors: 2, isMapUpdated: true, last_updated_timestamp: NOW });
    }));
    const batch = writeBatch(db);
    batch.delete(doc(db, 'floors/LIB_FL02'));
    batch.delete(doc(db, 'floor_plans/LIB_FL02'));
    batch.update(doc(db, 'buildings/LIB'), { total_floors: 1 });
    await assertSucceeds(batch.commit());
    await assertFails(deleteDoc(doc(editorDb(), 'floor_plans/ENG_MAIN_FL01')));
    await assertFails(deleteDoc(doc(editorDb(), 'floors/ENG_MAIN_FL01')));
  });

  test('an editor may create a building only if it lists them, with its floors', async () => {
    const create = (db, editors) => runTransaction(db, async (tx) => {
      await tx.get(doc(db, 'buildings/NEW'));
      tx.set(doc(db, 'buildings/NEW'), {
        building_id: 'NEW', building_name: 'New', total_floors: 1, default_floor: 1, editors,
      });
      tx.set(doc(db, 'floors/NEW_FL01'), { ...OWNED_FLOOR, building_id: 'NEW' });
    });
    await assertFails(create(editorDb(), []));
    await assertFails(create(editorDb(), ['editor-2']));
    await assertSucceeds(create(editorDb(), ['editor-1']));
  });

  test('only super admins change editors or delete buildings and campuses', async () => {
    await assertFails(updateDoc(doc(editorDb(), 'buildings/LIB'), { editors: ['editor-1', 'editor-2'] }));
    await assertFails(updateDoc(doc(editorDb(), 'campuses/MAIN'), { editors: [] }));
    await assertFails(deleteDoc(doc(editorDb(), 'buildings/LIB')));
    await assertFails(deleteDoc(doc(editorDb(), 'campuses/MAIN')));
    await assertSucceeds(updateDoc(doc(listedAdminDb(), 'buildings/LIB'), { editors: ['editor-1', 'editor-2'] }));
    await assertSucceeds(updateDoc(doc(otherEditorDb(), 'floors/LIB_FL01'), { floor_plan_image_url: '' }));
    await assertSucceeds(deleteDoc(doc(claimAdminDb(), 'campuses/MAIN')));
  });

  test('campuses and site plans follow the same rule', async () => {
    await assertSucceeds(updateDoc(doc(editorDb(), 'campuses/MAIN'), { campus_name: 'Main Campus' }));
    await assertFails(updateDoc(doc(otherEditorDb(), 'campuses/MAIN'), { campus_name: 'Taken' }));
    await assertSucceeds(setDoc(doc(otherEditorDb(), 'campuses/NORTH'), {
      campus_id: 'NORTH', campus_name: 'North', building_ids: [], connections: [], editors: ['editor-2'],
    }));
    await assertFails(setDoc(doc(otherEditorDb(), 'campuses/SOUTH'), {
      campus_id: 'SOUTH', campus_name: 'South', building_ids: [], connections: [],
    }));
    const plan = {
      campus_id: 'MAIN', mime_type: 'image/webp', data: 'QUJD', width: 10, height: 10, updated_at: NOW,
    };
    await assertSucceeds(setDoc(doc(editorDb(), 'site_plans/MAIN'), plan));
    await assertFails(setDoc(doc(otherEditorDb(), 'site_plans/MAIN'), plan));
    await assertSucceeds(deleteDoc(doc(editorDb(), 'site_plans/MAIN')));
  });
});

describe('Admin management', () => {
  const editorDb = () => env.authenticatedContext('editor-1', { email: 'editor@university.edu', email_verified: true }).firestore();

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'admins/editor-1'), { email: 'editor@university.edu', role: 'editor' });
    });
  });

  test('super admins list and manage admins; editors only see themselves', async () => {
    await assertSucceeds(getDocs(collection(listedAdminDb(), 'admins')));
    await assertFails(getDocs(collection(editorDb(), 'admins')));
    await assertSucceeds(getDoc(doc(editorDb(), 'admins/editor-1')));
    await assertFails(getDoc(doc(editorDb(), 'admins/admin-1')));

    await assertSucceeds(setDoc(doc(listedAdminDb(), 'admins/new-1'), {
      email: 'new@university.edu', role: 'editor', added_by: 'facilities@university.edu', added_at: '2026-12-07T10:00:00.000Z',
    }));
    await assertFails(setDoc(doc(listedAdminDb(), 'admins/new-2'), { email: 'x@university.edu', role: 'owner' }));
    await assertSucceeds(updateDoc(doc(listedAdminDb(), 'admins/editor-1'), { role: 'super' }));
    await assertSucceeds(deleteDoc(doc(listedAdminDb(), 'admins/new-1')));
  });

  test('editors and signed-in users cannot make anyone an admin', async () => {
    await assertFails(setDoc(doc(editorDb(), 'admins/editor-1'), { email: 'editor@university.edu', role: 'super' }));
    await assertFails(setDoc(doc(editorDb(), 'admins/someone'), { email: 's@university.edu', role: 'editor' }));
    await assertFails(setDoc(doc(userDb(), 'admins/visitor-1'), { email: 'v@university.edu', role: 'editor' }));
  });

  test('a super admin cannot remove or demote themselves', async () => {
    await assertSucceeds(env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'admins/admin-1'), { email: 'facilities@university.edu', role: 'super' });
    }));
    await assertFails(deleteDoc(doc(listedAdminDb(), 'admins/admin-1')));
    await assertFails(updateDoc(doc(listedAdminDb(), 'admins/admin-1'), { role: 'editor' }));
  });

  test('an invited person with a verified email can accept, with exactly the invited role', async () => {
    await assertSucceeds(setDoc(doc(listedAdminDb(), 'admin_invites/new@university.edu'), {
      email: 'new@university.edu', role: 'editor', invited_by: 'facilities@university.edu', invited_at: '2026-12-07T10:00:00.000Z',
    }));
    await assertFails(setDoc(doc(listedAdminDb(), 'admin_invites/Mixed@University.edu'), {
      email: 'Mixed@University.edu', role: 'editor',
    }));
    await assertFails(setDoc(doc(editorDb(), 'admin_invites/x@university.edu'), { email: 'x@university.edu', role: 'super' }));

    const invitee = (verified, email = 'new@university.edu') => env.authenticatedContext('new-uid', { email, email_verified: verified }).firestore();
    await assertSucceeds(getDoc(doc(invitee(true), 'admin_invites/new@university.edu')));
    await assertFails(getDoc(doc(invitee(true, 'other@university.edu'), 'admin_invites/new@university.edu')));
    await assertFails(setDoc(doc(invitee(false), 'admins/new-uid'), { email: 'new@university.edu', role: 'editor' }));
    await assertFails(setDoc(doc(invitee(true), 'admins/new-uid'), { email: 'new@university.edu', role: 'super' }));
    await assertFails(setDoc(doc(invitee(true), 'admins/someone-else'), { email: 'new@university.edu', role: 'editor' }));
    await assertFails(setDoc(doc(invitee(true, 'other@university.edu'), 'admins/new-uid'), { email: 'other@university.edu', role: 'editor' }));

    const db = invitee(true);
    const batch = writeBatch(db);
    batch.set(doc(db, 'admins/new-uid'), { email: 'new@university.edu', role: 'editor' });
    batch.delete(doc(db, 'admin_invites/new@university.edu'));
    await assertSucceeds(batch.commit());
  });
});

describe('Activity log', () => {
  const editorDb = () => env.authenticatedContext('editor-1', { email: 'editor@university.edu', email_verified: true }).firestore();
  const entry = (overrides = {}) => ({
    uid: 'editor-1', email: 'editor@university.edu', action: 'floor.save', target: 'LIB · Floor 1', summary: 'Saved Floor 1', at: serverTimestamp(), ...overrides,
  });

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'admins/editor-1'), { email: 'editor@university.edu', role: 'editor' });
    });
  });

  test('admins append entries in their own name only', async () => {
    await assertSucceeds(setDoc(doc(editorDb(), 'activity/a1'), entry()));
    await assertFails(setDoc(doc(editorDb(), 'activity/a2'), entry({ uid: 'admin-1' })));
    await assertFails(setDoc(doc(editorDb(), 'activity/a3'), entry({ email: 'boss@university.edu' })));
    await assertFails(setDoc(doc(editorDb(), 'activity/a4'), entry({ at: '2020-01-01' })));
    await assertFails(setDoc(doc(userDb(), 'activity/a5'), entry({ uid: 'visitor-1' })));
  });

  test('only super admins read it, and nobody edits or deletes it', async () => {
    await assertSucceeds(setDoc(doc(editorDb(), 'activity/a1'), entry()));
    await assertFails(getDocs(collection(editorDb(), 'activity')));
    await assertSucceeds(getDocs(collection(listedAdminDb(), 'activity')));
    await assertFails(updateDoc(doc(listedAdminDb(), 'activity/a1'), { summary: 'Nothing happened' }));
    await assertFails(deleteDoc(doc(listedAdminDb(), 'activity/a1')));
  });
});

describe('Draft and publish (versions)', () => {
  const NOW = '2026-12-08T10:00:00.000Z';
  const editorDb = () => env.authenticatedContext('editor-1', { email: 'editor@university.edu', email_verified: true }).firestore();
  const meta = (version, extra = {}) => ({
    building_id: 'ENG_MAIN', version, published_at: NOW, published_by: 'facilities@university.edu', note: '', building: { building_name: 'Engineering' }, floor_numbers: [1], ...extra,
  });
  const floorDoc = (version, extra = {}) => ({
    building_id: 'ENG_MAIN', version, floor_number: 1, floor_plan_image_url: '', graph_topology: { nodes: [], edges: [] }, ...extra,
  });
  const packDoc = (version, extra = {}) => ({
    building_id: 'ENG_MAIN', version, format: 1, encoding: 'gzip-base64', data: 'H4sIAAAA', floor_count: 1, created_at: NOW, ...extra,
  });
  /** The exact writes of dbService.publishBuilding. */
  const publish = (db, version = 1, overrides = {}) => runTransaction(db, async (tx) => {
    await tx.get(doc(db, 'buildings/ENG_MAIN'));
    tx.set(doc(db, `building_versions/ENG_MAIN__v${version}`), overrides.meta ?? meta(version));
    tx.set(doc(db, overrides.floorPath ?? `building_version_floors/ENG_MAIN__v${version}__FL01`), overrides.floor ?? floorDoc(version));
    if (overrides.pack !== null) {
      tx.set(doc(db, overrides.packPath ?? `building_packs/ENG_MAIN__v${version}`), overrides.pack ?? packDoc(version));
    }
    tx.update(doc(db, 'buildings/ENG_MAIN'), {
      published_version: overrides.pointer ?? version, latest_version: version, published_at: NOW, published_by: 'x', isMapUpdated: true, last_updated_timestamp: NOW,
    });
  });

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'admins/editor-1'), { email: 'editor@university.edu', role: 'editor' });
    });
  });

  test('admins publish; visitors read the published version', async () => {
    await assertFails(publish(userDb()));
    await assertSucceeds(publish(listedAdminDb()));
    await assertSucceeds(getDoc(doc(publicDb(), 'building_versions/ENG_MAIN__v1')));
    await assertSucceeds(getDoc(doc(publicDb(), 'building_version_floors/ENG_MAIN__v1__FL01')));
  });

  test('editors publish only buildings they edit', async () => {
    await assertFails(publish(editorDb()));
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'buildings/ENG_MAIN'), { editors: ['editor-1'] });
    });
    await assertSucceeds(publish(editorDb()));
  });

  test('versions cannot be changed, and only super admins delete them', async () => {
    await assertSucceeds(publish(listedAdminDb()));
    await assertFails(updateDoc(doc(listedAdminDb(), 'building_versions/ENG_MAIN__v1'), { note: 'rewritten' }));
    await assertFails(setDoc(doc(listedAdminDb(), 'building_versions/ENG_MAIN__v1'), meta(1, { note: 'rewritten' })));
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'buildings/ENG_MAIN'), { editors: ['editor-1'] });
    });
    await assertFails(deleteDoc(doc(editorDb(), 'building_versions/ENG_MAIN__v1')));
    await assertSucceeds(deleteDoc(doc(listedAdminDb(), 'building_version_floors/ENG_MAIN__v1__FL01')));
  });

  test('ids, fields and the published pointer must match real versions', async () => {
    const db = listedAdminDb();
    await assertFails(publish(db, 1, { meta: meta(2) }));
    await assertFails(publish(db, 1, { floorPath: 'building_version_floors/ENG_MAIN__v1__FL02' }));
    await assertFails(publish(db, 1, { floor: floorDoc(1, { graph_topology: 'x' }) }));
    await assertFails(publish(db, 1, { meta: meta(1, { extra: true }) }));
    await assertFails(publish(db, 1, { pointer: 7 }));
    await assertSucceeds(publish(db, 1));
  });

  test('visitor packs: written with their version, public, immutable', async () => {
    await assertSucceeds(publish(listedAdminDb(), 1));
    await assertSucceeds(getDoc(doc(publicDb(), 'building_packs/ENG_MAIN__v1')));
    await assertFails(setDoc(doc(listedAdminDb(), 'building_packs/ENG_MAIN__v1'), packDoc(1, { data: 'forged' })));
    await assertFails(updateDoc(doc(listedAdminDb(), 'building_packs/ENG_MAIN__v1'), { data: 'forged' }));
    // A publish without a pack (too large to store) is still fine.
    await assertSucceeds(publish(listedAdminDb(), 2, { pack: null }));
  });

  test('visitor packs must match a real version and a valid shape', async () => {
    const db = listedAdminDb();
    await assertFails(publish(db, 1, { packPath: 'building_packs/ENG_MAIN__v2' }));
    await assertFails(publish(db, 1, { pack: packDoc(1, { encoding: 'zip' }) }));
    await assertFails(publish(db, 1, { pack: packDoc(1, { data: 7 }) }));
    await assertFails(publish(db, 1, { pack: packDoc(1, { extra: true }) }));
    await assertFails(publish(db, 1, { pack: packDoc(1, { building_id: 'OTHER' }) }));
    // No version document, no pack.
    await assertFails(setDoc(doc(db, 'building_packs/ENG_MAIN__v5'), packDoc(5)));
    await assertFails(publish(userDb(), 1));
  });

  test('editors add packs only to buildings they edit; restore backfills a missing pack', async () => {
    await assertSucceeds(publish(listedAdminDb(), 1, { pack: null }));
    await assertFails(setDoc(doc(editorDb(), 'building_packs/ENG_MAIN__v1'), packDoc(1)));
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'buildings/ENG_MAIN'), { editors: ['editor-1'] });
    });
    await assertSucceeds(setDoc(doc(editorDb(), 'building_packs/ENG_MAIN__v1'), packDoc(1)));
    await assertFails(deleteDoc(doc(editorDb(), 'building_packs/ENG_MAIN__v1')));
    await assertSucceeds(deleteDoc(doc(listedAdminDb(), 'building_packs/ENG_MAIN__v1')));
  });

  test('restoring points visitors at an older version (restoreBuildingVersion batch)', async () => {
    await assertSucceeds(publish(listedAdminDb(), 1));
    await assertSucceeds(publish(listedAdminDb(), 2));
    const db = listedAdminDb();
    const batch = writeBatch(db);
    batch.set(doc(db, 'floors/ENG_MAIN_FL01'), {
      building_id: 'ENG_MAIN', floor_number: 1, floor_plan_image_url: '', graph_topology: { nodes: [], edges: [] },
    });
    batch.update(doc(db, 'buildings/ENG_MAIN'), {
      published_version: 1, published_at: NOW, published_by: 'x', isMapUpdated: true, last_updated_timestamp: NOW,
    });
    await assertSucceeds(batch.commit());
    await assertFails(updateDoc(doc(db, 'buildings/ENG_MAIN'), { published_version: 9 }));
  });
});

describe('Temporary closures (dbService.saveClosures batch)', () => {
  const closures = [{ id: 'X1', kind: 'elevator', elevator: 'ELEV_1', reason: 'Maintenance', until: null }];

  test('admins save closures on the building; visitors read them; bad shapes are refused', async () => {
    await assertSucceeds(updateDoc(doc(listedAdminDb(), 'buildings/ENG_MAIN'), { closures, closures_updated_at: '2026-12-08T10:00:00.000Z' }));
    await assertSucceeds(getDoc(doc(publicDb(), 'buildings/ENG_MAIN')));
    await assertFails(updateDoc(doc(userDb(), 'buildings/ENG_MAIN'), { closures }));
    await assertFails(updateDoc(doc(listedAdminDb(), 'buildings/ENG_MAIN'), { closures: 'closed' }));
    await assertFails(updateDoc(doc(listedAdminDb(), 'buildings/ENG_MAIN'), { closures: Array(101).fill(closures[0]) }));
  });
});

describe('Problem reports from visitors', () => {
  const report = (extra = {}) => ({
    building_id: 'ENG_MAIN', category: 'directions', message: 'The route sent me through a locked door.', node_id: 'N1', place_name: 'Lobby', floor: 1, status: 'new', created_at: serverTimestamp(), ...extra,
  });
  const editorDb = () => env.authenticatedContext('editor-1', { email: 'editor@university.edu', email_verified: true }).firestore();

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'admins/editor-1'), { email: 'editor@university.edu', role: 'editor' });
      await setDoc(doc(db, 'buildings/LIB'), { building_id: 'LIB', building_name: 'Library', editors: ['editor-1'] });
      await setDoc(doc(db, 'reports/existing'), { ...report(), created_at: new Date(), building_id: 'ENG_MAIN' });
      await setDoc(doc(db, 'reports/lib'), { ...report(), created_at: new Date(), building_id: 'LIB' });
    });
  });

  test('anyone can send a well-formed report, and only that', async () => {
    await assertSucceeds(setDoc(doc(publicDb(), 'reports/r1'), report()));
    await assertSucceeds(setDoc(doc(publicDb(), 'reports/r2'), report({ contact: 'me@example.com', page: 'https://x/?building=ENG_MAIN' })));
    const bad = [
      report({ status: 'resolved' }),
      report({ category: 'spam' }),
      report({ message: 'hi' }),
      report({ message: 'x'.repeat(1001) }),
      report({ building_id: 'NOPE' }),
      report({ created_at: new Date('2020-01-01') }),
      report({ extra: true }),
    ];
    // eslint-disable-next-line no-restricted-syntax
    for (const data of bad) {
      // eslint-disable-next-line no-await-in-loop
      await assertFails(setDoc(doc(publicDb(), `reports/bad-${Math.random()}`), data));
    }
  });

  test('visitors cannot read reports; admins read those of buildings they edit', async () => {
    await assertFails(getDoc(doc(publicDb(), 'reports/existing')));
    await assertFails(getDoc(doc(userDb(), 'reports/existing')));
    await assertSucceeds(getDocs(collection(listedAdminDb(), 'reports')));
    await assertSucceeds(getDoc(doc(editorDb(), 'reports/lib')));
    await assertFails(getDoc(doc(editorDb(), 'reports/existing')));
    await assertSucceeds(getDocs(query(collection(editorDb(), 'reports'), where('building_id', '==', 'LIB'))));
  });

  test('admins only change the status fields', async () => {
    await assertSucceeds(updateDoc(doc(editorDb(), 'reports/lib'), { status: 'resolved', handled_by: 'editor@university.edu', handled_at: '2026-12-08T10:00:00.000Z' }));
    await assertFails(updateDoc(doc(editorDb(), 'reports/lib'), { message: 'changed' }));
    await assertFails(updateDoc(doc(editorDb(), 'reports/lib'), { status: 'deleted' }));
    await assertFails(updateDoc(doc(publicDb(), 'reports/lib'), { status: 'resolved' }));
    await assertFails(deleteDoc(doc(editorDb(), 'reports/lib')));
    await assertSucceeds(deleteDoc(doc(listedAdminDb(), 'reports/lib')));
  });
});

describe('Timetables (find my class)', () => {
  const entry = {
    code: 'CSE 101', title: 'Intro', room: '301', node_id: 'N301', day: 1, start: '09:00', end: '10:30',
  };
  const timetable = (extra = {}) => ({
    building_id: 'ENG_MAIN', entries: [entry], updated_at: '2026-12-08T10:00:00.000Z', updated_by: 'facilities@university.edu', ...extra,
  });
  const editorDb = () => env.authenticatedContext('editor-1', { email: 'editor@university.edu', email_verified: true }).firestore();

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'admins/editor-1'), { email: 'editor@university.edu', role: 'editor' });
    });
  });

  test('admins of the building save it; visitors read it; others cannot write', async () => {
    await assertSucceeds(setDoc(doc(listedAdminDb(), 'timetables/ENG_MAIN'), timetable()));
    await assertSucceeds(getDoc(doc(publicDb(), 'timetables/ENG_MAIN')));
    await assertFails(setDoc(doc(publicDb(), 'timetables/ENG_MAIN'), timetable()));
    await assertFails(setDoc(doc(editorDb(), 'timetables/ENG_MAIN'), timetable()));
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'buildings/ENG_MAIN'), { editors: ['editor-1'] });
    });
    await assertSucceeds(setDoc(doc(editorDb(), 'timetables/ENG_MAIN'), timetable()));
    await assertSucceeds(deleteDoc(doc(editorDb(), 'timetables/ENG_MAIN')));
  });

  test('shape and size are checked', async () => {
    const db = listedAdminDb();
    await assertFails(setDoc(doc(db, 'timetables/ENG_MAIN'), timetable({ building_id: 'OTHER' })));
    await assertFails(setDoc(doc(db, 'timetables/ENG_MAIN'), timetable({ entries: 'x' })));
    await assertFails(setDoc(doc(db, 'timetables/ENG_MAIN'), timetable({ extra: 1 })));
    await assertFails(setDoc(doc(db, 'timetables/NOPE'), timetable({ building_id: 'NOPE' })));
  });
});


describe('Usage counters (anonymous numbers)', () => {
  const id = 'ENG_MAIN__2026-12-08__search__cafeteria';
  const counter = (extra = {}) => ({
    building_id: 'ENG_MAIN', day: '2026-12-08', metric: 'search', key: 'cafeteria', count: increment(1), ...extra,
  });

  test('anyone can add 1, again and again; nothing else', async () => {
    const db = publicDb();
    await assertSucceeds(setDoc(doc(db, `usage_counts/${id}`), counter(), { merge: true }));
    await assertSucceeds(setDoc(doc(db, `usage_counts/${id}`), counter(), { merge: true }));
    await assertFails(setDoc(doc(db, `usage_counts/${id}`), counter({ count: increment(5) }), { merge: true }));
    await assertFails(setDoc(doc(db, `usage_counts/${id}`), counter({ count: 100 }), { merge: true }));
    await assertFails(setDoc(doc(db, `usage_counts/${id}`), counter({ key: 'other' }), { merge: true }));
    await assertFails(updateDoc(doc(db, `usage_counts/${id}`), { count: increment(-1) }));
    await assertFails(deleteDoc(doc(db, `usage_counts/${id}`)));
  });

  test('new counters must be valid and for an existing building', async () => {
    const db = publicDb();
    await assertFails(setDoc(doc(db, 'usage_counts/a'), counter({ count: 2 })));
    await assertFails(setDoc(doc(db, 'usage_counts/b'), counter({ metric: 'visitor_email' }), { merge: true }));
    await assertFails(setDoc(doc(db, 'usage_counts/c'), counter({ building_id: 'NOPE' }), { merge: true }));
    await assertFails(setDoc(doc(db, 'usage_counts/d'), counter({ day: 'today' }), { merge: true }));
    await assertFails(setDoc(doc(db, 'usage_counts/e'), counter({ device: 'x' }), { merge: true }));
    await assertFails(setDoc(doc(db, 'usage_counts/f'), counter({ key: 'x'.repeat(61) }), { merge: true }));
  });

  test("only the building's admins read them, with the Usage page query", async () => {
    await assertSucceeds(setDoc(doc(publicDb(), `usage_counts/${id}`), counter(), { merge: true }));
    await assertFails(getDoc(doc(publicDb(), `usage_counts/${id}`)));
    const usageQuery = (db) => query(
      collection(db, 'usage_counts'),
      where('building_id', '==', 'ENG_MAIN'),
      orderBy(documentId()),
      startAt('ENG_MAIN__2026-12-01'),
      endAt('ENG_MAIN__'),
    );
    const snap = await assertSucceeds(getDocs(usageQuery(listedAdminDb())));
    if (snap.size !== 1) throw new Error(`expected 1 counter, got ${snap.size}`);
    await assertFails(getDocs(usageQuery(publicDb())));
  });
});

describe('Floor alignment', () => {
  test('admins of the building save an alignment; malformed ones are refused', async () => {
    const db = listedAdminDb();
    await assertSucceeds(updateDoc(doc(db, 'floors/ENG_MAIN_FL01'), { alignment: { dx: 120.5, dy: -40 } }));
    await assertFails(updateDoc(doc(db, 'floors/ENG_MAIN_FL01'), { alignment: { dx: 'far', dy: 0 } }));
    await assertFails(updateDoc(doc(db, 'floors/ENG_MAIN_FL01'), { alignment: { dx: 1 } }));
    await assertFails(updateDoc(doc(db, 'floors/ENG_MAIN_FL01'), { alignment: { dx: 1, dy: 2, rotate: 90 } }));
    await assertFails(updateDoc(doc(db, 'floors/ENG_MAIN_FL01'), { alignment: { dx: 200000, dy: 0 } }));
    await assertFails(updateDoc(doc(publicDb(), 'floors/ENG_MAIN_FL01'), { alignment: { dx: 1, dy: 2 } }));
  });
});
