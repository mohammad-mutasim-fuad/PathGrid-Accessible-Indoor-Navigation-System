/**
 * CSV reading and writing for spreadsheets admins export and upload
 * (timetables, room details). Handles quotes, commas and line breaks in
 * quoted cells, a UTF-8 byte-order mark, and Windows line endings.
 *
 * Pure: no React, no Firebase.
 */

/** Splits CSV text into rows of cells (quotes, commas and line breaks in quotes). */
export const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const input = String(text ?? '').replace(/^\uFEFF/, '');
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

/** One CSV cell: quoted when it holds a comma, quote or line break. */
export const csvCell = (value) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Rows of cells -> CSV text (Windows line endings, which spreadsheets expect). */
export const toCsv = (rows) => rows.map((row) => row.map(csvCell).join(',')).join('\r\n');

/** Text of an uploaded file (File.text where available, else FileReader). */
export const readTextFile = (file) => (typeof file.text === 'function'
  ? file.text()
  : new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  }));

/** A data: link that downloads CSV text; the byte-order mark makes Excel read UTF-8. */
export const csvDownloadHref = (text) => `data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${text}`)}`;
