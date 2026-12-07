import {
  describeSession, matchRooms, nextSession, parseCsv, parseDays, parseTime, parseTimetableCsv, searchCourses, TEMPLATE_CSV,
} from './timetable';

test('days in many spellings, several per cell', () => {
  expect(parseDays('Mon')).toEqual([1]);
  expect(parseDays('Tue/Thu')).toEqual([2, 4]);
  expect(parseDays('monday, Wednesday and Fri.')).toEqual([1, 3, 5]);
  expect(parseDays('Sun')).toEqual([0]);
  expect(parseDays('someday')).toBeNull();
  expect(parseDays('')).toBeNull();
});

test('times in 12- and 24-hour forms', () => {
  expect(parseTime('9:00')).toBe('09:00');
  expect(parseTime('14.30')).toBe('14:30');
  expect(parseTime('9am')).toBe('09:00');
  expect(parseTime('2:30 pm')).toBe('14:30');
  expect(parseTime('12 am')).toBe('00:00');
  expect(parseTime('12:15 p.m.')).toBe('12:15');
  ['25:00', '9:75', 'noon', ''].forEach((t) => expect(parseTime(t)).toBeNull());
});

test('CSV cells with quotes, commas and line breaks', () => {
  expect(parseCsv('a,"b, c","say ""hi"""\r\n\n1,"two\nlines",3')).toEqual([['a', 'b, c', 'say "hi"'], ['1', 'two\nlines', '3']]);
});

test('the template reads cleanly; multi-day rows become one session per day', () => {
  const { rows, errors } = parseTimetableCsv(TEMPLATE_CSV);
  expect(errors).toEqual([]);
  expect(rows.map((r) => `${r.code}|${r.day}|${r.start}-${r.end}|${r.room}`)).toEqual([
    'CSE 101|1|09:00-10:30|301',
    'CSE 101|3|09:00-10:30|301',
    'ENG 210|2|13:00-14:15|Seminar Room 301',
    'ENG 210|4|13:00-14:15|Seminar Room 301',
  ]);
});

test('missing columns and bad rows are explained', () => {
  expect(parseTimetableCsv('Course,Room\nX,1').errors[0]).toMatch(/^Missing columns: day, start, end\./);
  const { rows, errors } = parseTimetableCsv('Class,Location,Day,From,To\nA,101,Mon,10:00,9:00\n,101,Xyz,later,11:00\nB,102,Fri,8am,9am');
  expect(rows).toHaveLength(1);
  expect(errors).toEqual([
    'Row 2: ends before it starts.',
    'Row 3: no course code, day “Xyz” not recognised, start time “later” not recognised.',
  ]);
  expect(parseTimetableCsv('').errors).toEqual(['The file is empty.']);
});

test('rooms are matched by room number, then name, then id', () => {
  const floors = [{
    floor_number: 3,
    graph_topology: {
      nodes: [
        { id: 'N301', name: 'Seminar Room 301', room_number: 'A-301' },
        { id: 'N302', name: 'Robotics Lab' },
      ],
      edges: [],
    },
  }];
  const rows = [
    { code: 'X', room: 'a 301', day: 1, start: '09:00', end: '10:00', line: 2 },
    { code: 'Y', room: 'robotics lab', day: 2, start: '09:00', end: '10:00', line: 3 },
    { code: 'Z', room: 'n302', day: 3, start: '09:00', end: '10:00', line: 4 },
    { code: 'W', room: 'Gym', day: 4, start: '09:00', end: '10:00', line: 5 },
    { code: 'V', room: 'Gym', day: 5, start: '09:00', end: '10:00', line: 6 },
  ];
  const { entries, unmatched } = matchRooms(rows, floors);
  expect(entries.map((e) => `${e.code}:${e.node_id}`)).toEqual(['X:N301', 'Y:N302', 'Z:N302']);
  expect(entries[0]).not.toHaveProperty('line');
  expect(unmatched).toEqual([{ room: 'Gym', lines: [5, 6] }]);
});

describe('which session to show', () => {
  // Wednesday 9 Dec 2026, 10:00.
  const wed10 = new Date(2026, 11, 9, 10, 0);
  const sessions = [
    { day: 1, start: '09:00', end: '10:30' }, // Mon
    { day: 3, start: '09:00', end: '10:30' }, // Wed (running now)
    { day: 3, start: '15:00', end: '16:00' }, // Wed later
  ];

  test('the one running now, then later today, then later this week, wrapping round', () => {
    expect(wed10.getDay()).toBe(3);
    expect(nextSession(sessions, wed10)).toBe(sessions[1]);
    expect(nextSession(sessions, new Date(2026, 11, 9, 11, 0))).toBe(sessions[2]);
    expect(nextSession(sessions, new Date(2026, 11, 9, 17, 0))).toBe(sessions[0]);
    expect(nextSession([], wed10)).toBeNull();
  });

  test('described for visitors', () => {
    expect(describeSession(sessions[1], wed10)).toBe('now, until 10:30');
    expect(describeSession(sessions[2], wed10)).toBe('today 15:00–16:00');
    expect(describeSession(sessions[0], wed10)).toBe('Mon 09:00–10:30');
    expect(describeSession(null, wed10)).toBe('');
  });
});

test('course search ignores spaces and case, ranks exact codes first, and matches titles', () => {
  const timetables = [{
    buildingId: 'ENG',
    entries: [
      { code: 'CSE 101', title: 'Introduction to Computing', node_id: 'R1', day: 1, start: '09:00', end: '10:00' },
      { code: 'CSE 1010', title: 'Computing Lab', node_id: 'R2', day: 2, start: '09:00', end: '10:00' },
      { code: 'ENG 210', title: 'Technical Writing', node_id: 'R3', day: 2, start: '13:00', end: '14:00' },
    ],
  }];
  const now = new Date(2026, 11, 7, 8, 0);
  expect(searchCourses(timetables, 'cse101', { now }).map((c) => c.code)).toEqual(['CSE 101', 'CSE 1010']);
  expect(searchCourses(timetables, 'CSE-101', { now })[0]).toMatchObject({ code: 'CSE 101', buildingId: 'ENG', session: { node_id: 'R1' } });
  expect(searchCourses(timetables, 'writing', { now }).map((c) => c.code)).toEqual(['ENG 210']);
  expect(searchCourses(timetables, 'x', { now })).toEqual([]);
  expect(searchCourses(timetables, '', { now })).toEqual([]);
});
