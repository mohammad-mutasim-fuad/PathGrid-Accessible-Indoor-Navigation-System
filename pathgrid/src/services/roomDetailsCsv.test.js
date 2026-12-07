import { applyRoomDetails, planRoomDetails, roomDetailsToCsv } from './roomDetailsCsv';
import { parseCsv } from './csv';

const floors = [
  {
    floor_number: 1,
    graph_topology: {
      nodes: [
        { id: 'R1', type: 'room', name: 'Room 1', room_number: '101', x: 0, y: 0 },
        { id: 'R2', type: 'room', name: 'Dean, Office', category: 'office', keywords: ['Dean', 'Dr. Rahman'], x: 10, y: 0 },
        { id: 'W1', type: 'restroom', name: 'Restroom', x: 20, y: 0 },
        { id: 'C1', type: 'corridor', name: 'Hall', x: 30, y: 0 },
      ],
      edges: [{ source: 'R1', target: 'C1' }],
    },
  },
  {
    floor_number: 2,
    graph_topology: {
      nodes: [
        { id: 'R3', type: 'room', name: 'Store', room_number: '201', x: 0, y: 0 },
        { id: 'R4', type: 'room', name: 'Twin', room_number: '202', x: 0, y: 10 },
        { id: 'R5', type: 'room', name: 'Twin', room_number: '203', x: 0, y: 20 },
      ],
      edges: [],
    },
  },
];

test('download: every place, floor by floor, round-trippable (quotes, keywords, labels)', () => {
  const rows = parseCsv(roomDetailsToCsv(floors));
  expect(rows[0]).toEqual(['Floor', 'ID', 'Name', 'Room number', 'Category', 'Department', 'Keywords', 'Hidden']);
  expect(rows.slice(1).map((r) => r[1])).toEqual(['R1', 'R2', 'W1', 'R3', 'R4', 'R5']);
  expect(rows[2]).toEqual(['1', 'R2', 'Dean, Office', '', 'Office', '', 'Dean; Dr. Rahman', 'no']);
  // Uploading the file unchanged changes nothing.
  expect(planRoomDetails(roomDetailsToCsv(floors), floors)).toEqual({ changes: [], unchanged: 6, problems: [] });
});

test('edits are listed per place; blank cells clear; staff-only categories hide', () => {
  const csv = [
    'ID,Name,Room number,Category,Department,Keywords',
    'R1,Chemistry Lab,101,Laboratory,Chemistry,chem; lab',
    'R2,Dean’s Office,,office,,',
    'R3,Store,201,storage,,',
  ].join('\n');
  const plan = planRoomDetails(csv, floors);
  expect(plan.problems).toEqual([]);
  expect(plan.changes.map((c) => [c.label, c.lines])).toEqual([
    ['Room 1 · Floor 1', ['name: Room 1 → Chemistry Lab', 'category: (empty) → Laboratory', 'department: (empty) → Chemistry', 'keywords: (empty) → chem; lab']],
    ['Dean, Office · Floor 1', ['name: Dean, Office → Dean’s Office', 'keywords: Dean; Dr. Rahman → (empty)']],
    ['Store · Floor 2', ['category: (empty) → Storage', 'hidden: shown → hidden']],
  ]);

  const saved = applyRoomDetails(floors, plan.changes);
  expect(saved.map((f) => f.floor_number)).toEqual([1, 2]);
  const r2 = saved[0].topology.nodes.find((n) => n.id === 'R2');
  expect(r2).not.toHaveProperty('keywords');
  expect(r2.category).toBe('office');
  expect(saved[0].topology.edges).toEqual(floors[0].topology?.edges ?? floors[0].graph_topology.edges);
  expect(saved[1].topology.nodes.find((n) => n.id === 'R3')).toMatchObject({ category: 'storage', hidden: true });
});

test('matching without IDs: room number, then name; shared values are never guessed', () => {
  const csv = [
    'Floor,Room number,Name,Department',
    '1,101,,Physics',
    ',,Twin,Maths',
    '2,,Twin,Maths',
    ',999,Nowhere,Art',
  ].join('\n');
  const plan = planRoomDetails(csv, floors);
  expect(plan.changes.map((c) => c.nodeId)).toEqual(['R1']);
  expect(plan.problems).toEqual([
    'Row 3: 2 places have the name “Twin”. Add the ID column (download the current details) to tell them apart.',
    'Row 4: 2 places have the name “Twin”. Add the ID column (download the current details) to tell them apart.',
    'Row 5: no matching place for “Nowhere”.',
  ]);
});

test('a missing column leaves that detail alone; a blank name is never applied', () => {
  const plan = planRoomDetails('ID,Name\nR1,\nR3,Big Store', floors);
  expect(plan.changes).toHaveLength(1);
  expect(plan.changes[0].updates).toEqual({ name: 'Big Store' });
});

test('bad values are explained and skipped', () => {
  const plan = planRoomDetails('ID,Category,Hidden\nR1,Spaceport,maybe\nW1,Office,no\nNOPE,,\nR1,,', floors);
  expect(plan.problems).toEqual([
    'Row 2: category “Spaceport” not recognised (see the Category list in the Map Editor); the category of “Room 1” is left as it was.',
    'Row 2: hidden “maybe” should be yes or no; left as it was.',
    'Row 3: “Office” does not fit a restroom; left as it was.',
    'Row 4: no place with the ID “NOPE”.',
    'Row 5: “Room 1” is already changed by an earlier row; this row is ignored.',
  ]);
  expect(planRoomDetails('', floors).problems).toEqual(['The file is empty.']);
  expect(planRoomDetails('Colour\nred', floors).problems[0]).toMatch(/^No detail columns found/);
  expect(planRoomDetails('Department\nArt', floors).problems[0]).toMatch(/^Add an ID, Room number or Name column/);
});

test('categories by label, part of a label, plural or everyday word', () => {
  const plan = (category) => planRoomDetails(`ID,Category
R1,${category}`, floors).changes[0]?.updates.category;
  expect(plan('Cafeteria')).toBe('food');
  expect(plan('Café')).toBe('food');
  expect(plan('restaurant')).toBe('food');
  expect(plan('Offices')).toBe('office');
  expect(plan('lecture theatre')).toBe('lecture_hall');
  expect(plan('X-ray & imaging')).toBe('imaging');
  expect(plan('Clinic')).toBe('clinic');
});
