import {
  csvCell, csvDownloadHref, parseCsv, toCsv,
} from './csv';

test('a byte-order mark (Excel "CSV UTF-8") is ignored when reading', () => {
  expect(parseCsv('\uFEFFName,Room\r\nLab,1')).toEqual([['Name', 'Room'], ['Lab', '1']]);
});

test('cells are quoted only when needed, and read back unchanged', () => {
  expect(csvCell('plain')).toBe('plain');
  expect(csvCell('a, b')).toBe('"a, b"');
  expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  expect(csvCell(null)).toBe('');
  const rows = [['Name', 'Note'], ['Dean’s Office', 'line one\nline two'], ['Lab, 2', '"quoted"']];
  expect(parseCsv(toCsv(rows))).toEqual(rows);
});

test('downloads start with a byte-order mark so Excel reads UTF-8', () => {
  const href = csvDownloadHref('Name\r\nCafé');
  expect(href.startsWith('data:text/csv;charset=utf-8,%EF%BB%BF')).toBe(true);
  expect(decodeURIComponent(href.split(',')[1])).toBe('\uFEFFName\r\nCafé');
});
