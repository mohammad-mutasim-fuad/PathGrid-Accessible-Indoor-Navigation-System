import {
  buildReport, canSendReport, categoryLabel, loadSentTimes, recordSent, REPORTS_PER_HOUR, statusLabel, validateReport,
} from './reports';

afterEach(() => window.localStorage.clear());

test('validation asks for a kind of problem and a few words', () => {
  expect(validateReport({ category: 'directions', message: 'The door was locked.' })).toEqual([]);
  expect(validateReport({ category: '', message: 'hi' })).toEqual(['Choose what kind of problem it is.', 'Describe the problem in a few words.']);
  expect(validateReport({ category: 'other', message: 'x'.repeat(1001) })).toEqual(['Keep it under 1000 characters.']);
  expect(validateReport({ category: 'other', message: 'Long enough', contact: 'c'.repeat(201) })).toEqual(['The contact details are too long.']);
});

test('buildReport keeps only what was given, trimmed, with status "new"', () => {
  expect(buildReport({ category: 'place', message: '  Room 204 is missing  ', contact: ' ' }, { buildingId: 'ENG' })).toEqual({
    building_id: 'ENG', category: 'place', message: 'Room 204 is missing', status: 'new',
  });
  expect(buildReport(
    { category: 'blocked', message: 'Stairs blocked', contact: 'me@x.org' },
    { buildingId: 'ENG', place: { id: 'N1', name: 'Lobby', floor: 1 }, page: 'https://site/?building=ENG' },
  )).toEqual({
    building_id: 'ENG', category: 'blocked', message: 'Stairs blocked', node_id: 'N1', place_name: 'Lobby', floor: 1, contact: 'me@x.org', page: 'https://site/?building=ENG', status: 'new',
  });
});

test('a device may send a few reports an hour', () => {
  const now = 10 * 3600000;
  expect(canSendReport([], now)).toBe(true);
  expect(canSendReport(Array(REPORTS_PER_HOUR).fill(now - 1000), now)).toBe(false);
  expect(canSendReport(Array(REPORTS_PER_HOUR).fill(now - 3700000), now)).toBe(true);
  recordSent(now);
  recordSent(now + 1);
  expect(loadSentTimes()).toEqual([now, now + 1]);
});

test('labels', () => {
  expect(categoryLabel('accessibility')).toBe('An accessibility problem');
  expect(categoryLabel('nope')).toBe('Something else');
  expect(statusLabel('in_progress')).toBe('In progress');
});
