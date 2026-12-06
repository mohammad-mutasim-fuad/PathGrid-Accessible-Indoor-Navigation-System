import {
  assignLabels,
  cleanText,
  groupTextItems,
  guessCategory,
  isPlaceLabel,
  isRoomNumber,
  matchLabelsToRooms,
  MAX_TEXT_LABELS,
  nodeHasLabel,
  parseLabel,
  suggestLabels,
  toStoredLabels,
} from './planText';

/** One text piece, 10 px tall, 8 px per character. */
const piece = (text, x, y, height = 10) => ({
  text, x, y, width: text.length * height * 0.8, height,
});

describe('cleanText and room numbers', () => {
  test('repairs broken apostrophes, ligatures and spacing', () => {
    expect(cleanText('Women�s   Restroom ')).toBe('Women’s Restroom');
    expect(cleanText('Student Aﬀairs')).toBe('Student Affairs');
    expect(cleanText(null)).toBe('');
  });

  test('recognises room numbers but not map markers', () => {
    ['301', 'A-050', 'B-12', 'A-470C', 'E-011B', '2.14', 'MB201', '1204'].forEach((text) => expect(isRoomNumber(text)).toBe(true));
    // Numbered map markers ("10") are not room numbers; bare numbers need three digits.
    ['1', '2', '10', '13', 'Dining', 'A-', 'Room 3', '12345'].forEach((text) => expect(isRoomNumber(text)).toBe(false));
  });
});

describe('groupTextItems', () => {
  test('stacked lines of one callout form one block, in reading order', () => {
    const blocks = groupTextItems([
      piece('A-040', 102, 124),
      piece('C-008', 104, 100),
      piece('Dining', 100, 112),
      piece('Services', 150, 112),
    ]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].lines).toEqual(['C-008', 'Dining Services', 'A-040']);
    expect(blocks[0].x).toBeGreaterThan(100);
    expect(blocks[0].y).toBe(117);
  });

  test('labels far apart, or of very different size, stay separate', () => {
    const blocks = groupTextItems([
      piece('Bookstore', 100, 100),
      piece('Library', 400, 100),
      piece('Main College Building', 100, 112, 40),
    ]);
    expect(blocks.map((b) => b.lines.join(' ')).sort()).toEqual(['Bookstore', 'Library', 'Main College Building']);
  });

  test('ignores empty pieces', () => {
    expect(groupTextItems([piece('  ', 0, 0), { text: 'x', x: 0, y: 0, width: 0, height: 0 }])).toEqual([]);
    expect(groupTextItems(undefined)).toEqual([]);
  });
});

test('toStoredLabels drops notes and caps the count', () => {
  const blocks = [
    { x: 1.4, y: 2.6, lines: ['Dining'], box: {} },
    { x: 0, y: 0, lines: ['As part of the One Simmons Initiative the buildings have all been assigned letters'], box: {} },
    { x: 0, y: 0, lines: ['?'], box: {} },
  ];
  expect(toStoredLabels(blocks)).toEqual([{ x: 1, y: 3, lines: ['Dining'] }]);
  const many = Array.from({ length: MAX_TEXT_LABELS + 5 }, (_, i) => ({ x: i, y: 0, lines: [`Room ${i + 10}`] }));
  expect(toStoredLabels(many)).toHaveLength(MAX_TEXT_LABELS);
});

describe('parseLabel', () => {
  test('a renumbered room: current number last, old number kept as a keyword', () => {
    expect(parseLabel(['C-008', 'Dining', 'Services', 'A-040'])).toEqual({
      name: 'Dining Services', room_number: 'A-040', keywords: ['C-008'], type: 'room', category: 'food',
    });
  });

  test('joins words hyphenated across lines', () => {
    expect(parseLabel(['C-205', 'Adminis-', 'tration', 'A-215']).name).toBe('Administration');
  });

  test('restrooms become restroom places, also from rotated labels', () => {
    expect(parseLabel(['Women’s', 'Restroom'])).toMatchObject({ name: 'Women’s Restroom', type: 'restroom', category: 'restroom_women' });
    expect(parseLabel(['Restroom Women�s'])).toMatchObject({ name: 'Women’s Restroom', category: 'restroom_women' });
    expect(parseLabel(['Men’s Restroom'])).toMatchObject({ type: 'restroom', category: 'restroom_men' });
    expect(parseLabel(['Gender-Inc. Restroom']).category).toBe('restroom_all_gender');
    expect(parseLabel(['Accessible Restroom']).category).toBe('restroom_accessible');
  });

  test('a bare number names the room by its number', () => {
    expect(parseLabel(['301'])).toMatchObject({ name: '301', room_number: '301', keywords: [] });
  });
});

test('guessCategory only uses gender words for restrooms', () => {
  expect(guessCategory('Women’s Studies')).toEqual({ type: 'room', category: null });
  expect(guessCategory('Accessible Ramp')).toEqual({ type: 'room', category: null });
  expect(guessCategory('Chemistry Lab')).toEqual({ type: 'room', category: 'lab' });
  expect(guessCategory('Knight Board Room').category).toBe('meeting_room');
  expect(guessCategory('Classroom').category).toBe('classroom');
  expect(guessCategory('Zzz')).toEqual({ type: 'room', category: null });
});

describe('matchLabelsToRooms', () => {
  const rooms = [
    { x: 150, y: 150, bbox: { x: 0, y: 0, width: 400, height: 400 } }, // large hall
    { x: 100, y: 100, bbox: { x: 50, y: 50, width: 100, height: 100 } }, // office inside the hall's box
    { x: 700, y: 100, bbox: { x: 600, y: 50, width: 200, height: 100 } },
  ];

  test('a label goes to the smallest room containing it', () => {
    const result = matchLabelsToRooms(rooms, [
      { x: 90, y: 90, lines: ['Dean'] },
      { x: 300, y: 300, lines: ['Hall'] },
    ]);
    expect(result.map((r) => r?.name ?? null)).toEqual(['Hall', 'Dean', null]);
  });

  test('of several labels in a room the one nearest its centre wins', () => {
    const result = matchLabelsToRooms(rooms, [
      { x: 610, y: 60, lines: ['Corner note'] },
      { x: 705, y: 100, lines: ['Lab 12'] },
    ]);
    expect(result[2].name).toBe('Lab 12');
  });

  test('callouts just outside go to the nearest unnamed room within the margin', () => {
    const labels = [{ x: 700, y: 175, lines: ['Seminar', 'A-320'] }];
    expect(matchLabelsToRooms(rooms, labels)[2]).toBeNull();
    expect(matchLabelsToRooms(rooms, labels, { margin: 30 })[2]).toMatchObject({ name: 'Seminar', room_number: 'A-320' });
    expect(matchLabelsToRooms(rooms, labels, { margin: 10 })[2]).toBeNull();
  });
});

describe('labels the rooms did not take', () => {
  const rooms = [{ x: 100, y: 100, bbox: { x: 50, y: 50, width: 100, height: 100 } }];

  test('assignLabels reports which labels were left over', () => {
    const result = assignLabels(rooms, [
      { x: 90, y: 90, lines: ['Office', 'A-101'] },
      { x: 600, y: 90, lines: ['Dining', 'A-055'] },
      { x: 95, y: 95, lines: ['12'] }, // a numbered marker inside the room
    ]);
    expect(result.byRoom[0]).toMatchObject({ name: 'Office', room_number: 'A-101' });
    expect(result.unused.map((u) => u.parsed.name)).toEqual(['Dining']);
  });

  test('isPlaceLabel: a room number or a restroom, not notes and titles', () => {
    expect(isPlaceLabel(parseLabel(['Dining', 'A-055']))).toBe(true);
    expect(isPlaceLabel(parseLabel(['Women’s', 'Restroom']))).toBe(true);
    ['To Quad', 'Group Seating 6 seats, no booking required', 'Main College Building'].forEach((text) => {
      expect(isPlaceLabel(parseLabel([text]))).toBe(false);
    });
  });

  test('nodeHasLabel compares name and number, ignoring case', () => {
    const parsed = parseLabel(['Dining', 'A-055']);
    expect(nodeHasLabel({ name: 'dining', room_number: 'a-055' }, parsed)).toBe(true);
    expect(nodeHasLabel({ name: 'Dining' }, parsed)).toBe(true);
    expect(nodeHasLabel({ name: 'Dining', room_number: 'A-056' }, parsed)).toBe(false);
  });

  test('suggestLabels: nearest unused place labels within reach', () => {
    const labels = [
      { x: 120, y: 100, lines: ['Seminar', 'A-320'] },
      { x: 300, y: 100, lines: ['History', 'A-360'] },
      { x: 110, y: 100, lines: ['To Quad'] },
      { x: 900, y: 900, lines: ['Far Away', 'A-999'] },
      { x: 105, y: 100, lines: ['Taken', 'A-301'] },
    ];
    const nodes = [{ id: 'R1', name: 'Taken', room_number: 'A-301' }];
    const result = suggestLabels({ x: 100, y: 100 }, labels, nodes, { maxDistance: 400 });
    expect(result.map((r) => r.parsed.name)).toEqual(['Seminar', 'History']);
    expect(suggestLabels({ x: 100, y: 100 }, labels, nodes, { maxDistance: 400, limit: 1 })).toHaveLength(1);
    expect(suggestLabels({ x: 0, y: 0 }, undefined)).toEqual([]);
  });
});
