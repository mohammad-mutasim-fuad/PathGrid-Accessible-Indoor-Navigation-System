/**
 * "Find my class": a building's timetable, so visitors can type a course
 * code ("CSE 101") and be routed to the room it meets in.
 *
 *   timetables/{building_id}: { building_id, updated_at, updated_by,
 *     entries: [{ code, title?, room, node_id, day, start, end }] }
 *
 * `day` is 0-6 (Sunday = 0, like Date.getDay()), `start`/`end` are "HH:MM"
 * (24 h), `room` is what the spreadsheet said and `node_id` the place it
 * was matched to on the map.
 *
 * Admins upload a CSV with a header row; columns are recognised by name
 * (Course/Code, Title/Name, Room/Location, Day, Start, End). A row with
 * several days ("Mon, Wed") becomes one entry per day.
 *
 * Pure: no React, no Firebase.
 */
import { normalize } from './placeSearch';

export const TIMETABLES_COLLECTION = 'timetables';
export const MAX_ENTRIES = 5000;

export const TEMPLATE_CSV = [
  'Course code,Course title,Room,Day,Start,End',
  'CSE 101,Introduction to Computing,301,Mon,09:00,10:30',
  'CSE 101,Introduction to Computing,301,Wed,09:00,10:30',
  'ENG 210,Technical Writing,Seminar Room 301,Tue/Thu,13:00,14:15',
].join('\n');

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_WORDS = {
  sun: 0, sunday: 0, su: 0,
  mon: 1, monday: 1, mo: 1, m: 1,
  tue: 2, tues: 2, tuesday: 2, tu: 2,
  wed: 3, weds: 3, wednesday: 3, we: 3, w: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, th: 4,
  fri: 5, friday: 5, fr: 5, f: 5,
  sat: 6, saturday: 6, sa: 6,
};

/** "Mon, Wed" / "Tue/Thu" / "Friday" -> [1, 3] … (unknown words -> null). */
export const parseDays = (text) => {
  const parts = String(text ?? '').toLowerCase().split(/[\s,/&+;]+|\band\b/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const days = parts.map((p) => DAY_WORDS[p.replace(/\.$/, '')]);
  return days.some((d) => d === undefined) ? null : [...new Set(days)];
};

/** "9:00" / "09:00" / "9am" / "2:30 pm" / "14.30" -> "HH:MM" (or null). */
export const parseTime = (text) => {
  const match = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*$/i.exec(String(text ?? ''));
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const meridiem = match[3]?.toLowerCase().replace(/\./g, '');
  if (meridiem === 'pm' && hours < 12) hours += 12;
  if (meridiem === 'am' && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
};

/** Splits CSV text into rows of cells (quotes, commas and line breaks in quotes). */
export const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const input = String(text ?? '').replace(/^﻿/, '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
};

const COLUMN_NAMES = {
  code: ['course code', 'course', 'code', 'class', 'subject', 'module'],
  title: ['course title', 'title', 'course name', 'name', 'description'],
  room: ['room', 'room number', 'location', 'venue', 'place'],
  day: ['day', 'days', 'weekday'],
  start: ['start', 'start time', 'from', 'begins', 'time from'],
  end: ['end', 'end time', 'to', 'ends', 'time to'],
};

/**
 * Reads a timetable CSV.
 * @returns {{ rows: { code, title, room, day, start, end, line }[], errors: string[] }}
 */
export const parseTimetableCsv = (text) => {
  const [header, ...body] = parseCsv(text);
  if (!header) return { rows: [], errors: ['The file is empty.'] };
  const names = header.map((h) => h.trim().toLowerCase());
  const column = Object.fromEntries(Object.entries(COLUMN_NAMES)
    .map(([key, options]) => [key, options.map((o) => names.indexOf(o)).find((i) => i >= 0) ?? -1]));
  const missing = ['code', 'room', 'day', 'start', 'end'].filter((key) => column[key] < 0);
  if (missing.length > 0) {
    return { rows: [], errors: [`Missing column${missing.length === 1 ? '' : 's'}: ${missing.join(', ')}. Download the template to see the expected columns.`] };
  }
  const rows = [];
  const errors = [];
  body.forEach((cells, index) => {
    const line = index + 2;
    const get = (key) => (column[key] >= 0 ? String(cells[column[key]] ?? '').trim() : '');
    const code = get('code');
    const room = get('room');
    const days = parseDays(get('day'));
    const start = parseTime(get('start'));
    const end = parseTime(get('end'));
    const problems = [
      !code && 'no course code',
      !room && 'no room',
      !days && `day “${get('day')}” not recognised`,
      !start && `start time “${get('start')}” not recognised`,
      !end && `end time “${get('end')}” not recognised`,
      start && end && end <= start && 'ends before it starts',
    ].filter(Boolean);
    if (problems.length > 0) {
      errors.push(`Row ${line}: ${problems.join(', ')}.`);
      return;
    }
    days.forEach((day) => rows.push({
      code: code.slice(0, 40), title: get('title').slice(0, 120), room: room.slice(0, 80), day, start, end, line,
    }));
  });
  return { rows, errors };
};

/**
 * Matches each row's room to a place: by room number first, then by name,
 * then by node id (all ignoring case and punctuation).
 *
 * @param {object[]} rows - from parseTimetableCsv
 * @param {object[]} floors - the building's floors
 * @returns {{ entries: object[], unmatched: { room: string, lines: number[] }[] }}
 */
export const matchRooms = (rows, floors) => {
  const nodes = (floors ?? []).flatMap((floor) => floor.graph_topology?.nodes ?? []);
  const byKey = [
    new Map(nodes.filter((n) => n.room_number).map((n) => [normalize(n.room_number), n])),
    new Map(nodes.filter((n) => n.name).map((n) => [normalize(n.name), n])),
    new Map(nodes.map((n) => [normalize(n.id), n])),
  ];
  const entries = [];
  const unmatched = new Map();
  (rows ?? []).forEach(({ line, ...row }) => {
    const key = normalize(row.room);
    const node = byKey.map((map) => map.get(key)).find(Boolean);
    if (node) entries.push({ ...row, node_id: node.id });
    else unmatched.set(row.room, [...(unmatched.get(row.room) ?? []), line]);
  });
  return { entries: entries.slice(0, MAX_ENTRIES), unmatched: [...unmatched.entries()].map(([room, lines]) => ({ room, lines })) };
};

/** Minutes since midnight for "HH:MM". */
const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * The session to show for a class at `now`: the one running now or next
 * today, otherwise the next one this week (wrapping around).
 */
export const nextSession = (sessions, now = new Date()) => {
  const today = now.getDay();
  const minute = now.getHours() * 60 + now.getMinutes();
  let best = null;
  let bestWait = Infinity;
  (sessions ?? []).forEach((session) => {
    const daysAhead = (session.day - today + 7) % 7;
    const endsToday = daysAhead === 0 && minutesOf(session.end) > minute;
    const wait = daysAhead === 0 && !endsToday ? 7 * 1440 + minutesOf(session.start) - minute : daysAhead * 1440 + minutesOf(session.start) - minute;
    if (wait < bestWait) {
      best = session;
      bestWait = wait;
    }
  });
  return best;
};

/** "now, until 11:30" / "today 10:00–11:30" / "Wed 09:00–10:30" */
export const describeSession = (session, now = new Date()) => {
  if (!session) return '';
  const minute = now.getHours() * 60 + now.getMinutes();
  if (session.day === now.getDay()) {
    if (minutesOf(session.start) <= minute && minute < minutesOf(session.end)) return `now, until ${session.end}`;
    return `today ${session.start}–${session.end}`;
  }
  return `${DAY_NAMES[session.day]} ${session.start}–${session.end}`;
};

const compact = (text) => normalize(text).replace(/ /g, '');

/**
 * Classes matching `query` ("cse101", "CSE 101", "writing"), best first:
 * [{ code, title, session (to show), sessions, buildingId }].
 *
 * @param {{ buildingId: string, entries: object[] }[]} timetables
 */
export const searchCourses = (timetables, query, { now = new Date(), limit = 5 } = {}) => {
  const q = compact(query);
  const qWords = normalize(query).split(' ').filter(Boolean);
  if (!q) return [];
  const courses = new Map();
  (timetables ?? []).forEach(({ buildingId, entries }) => (entries ?? []).forEach((entry) => {
    const key = `${buildingId}|${entry.code}`;
    if (!courses.has(key)) courses.set(key, { code: entry.code, title: entry.title ?? '', buildingId, sessions: [] });
    courses.get(key).sessions.push(entry);
  }));
  return [...courses.values()]
    .map((course) => {
      const code = compact(course.code);
      let score = 0;
      if (code === q) score = 3;
      else if (code.startsWith(q) && q.length >= 2) score = 2;
      else if (qWords.length > 0 && qWords.every((w) => normalize(course.title).split(' ').some((t) => t.startsWith(w))) && q.length >= 3) score = 1;
      return { ...course, score };
    })
    .filter((course) => course.score > 0)
    .sort((a, b) => (b.score - a.score) || a.code.localeCompare(b.code))
    .slice(0, limit)
    .map(({ score, ...course }) => ({ ...course, session: nextSession(course.sessions, now) }));
};
