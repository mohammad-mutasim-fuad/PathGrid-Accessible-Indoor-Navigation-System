/**
 * Room labels read from a floor plan's text (PDF text layer).
 *
 * Many floor plans are exported as vector PDFs that still contain their
 * text: "C-008 / Dining Services / A-040". The PDF importer extracts the
 * text pieces with their positions; this module turns them into labels:
 *
 *   text pieces  -> label blocks (lines that sit together)
 *   label block  -> { name, room_number, keywords, type, category }
 *   scanned room -> the label inside it
 *
 * so the scanner can name rooms instead of calling them "Room 1, Room 2…".
 * Stored labels live on the plan document as `text_labels`:
 *   [{ x, y, lines: string[] }]  (x, y = centre of the block, plan pixels)
 *
 * Pure: no React, no Firebase, no pdf.js.
 */

/** Most labels kept per plan (keeps the plan document small). */
export const MAX_TEXT_LABELS = 600;
/** Longest stored line. */
export const MAX_LABEL_LINE = 80;
/** Blocks with more words than this are notes or legends, not room names. */
const MAX_LABEL_WORDS = 9;

/** "Women�s  Restroom " -> "Women’s Restroom" */
export const cleanText = (text) => String(text ?? '')
  .normalize('NFKC') // ligatures: "ﬀ" -> "ff"
  .replace(/�/g, '’')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Room numbers: "301", "B-12", "A-050", "A-470C", "2.14". Bare numbers need
 * three digits and prefixed ones two, so numbered map markers ("1", "10")
 * are not taken for rooms.
 */
const ROOM_NUMBER = /^\d{3,4}[A-Z]?$|^[A-Z]{1,3}[-.]?\d{2,4}[A-Z]?$|^\d{1,2}\.\d{1,3}$/;
export const isRoomNumber = (text) => ROOM_NUMBER.test(cleanText(text));

/**
 * Groups positioned text pieces into label blocks. A piece joins a block
 * when it is on the next line (vertical gap under one line height) and
 * overlaps it horizontally, or continues the same line.
 *
 * @param {{ text: string, x: number, y: number, width: number, height: number }[]} items
 *   x, y = top-left corner in plan pixels
 * @returns {{ x: number, y: number, lines: string[], box: object }[]}
 */
export const groupTextItems = (items) => {
  const pieces = (items ?? [])
    .map((item) => ({ ...item, text: cleanText(item.text) }))
    .filter((item) => item.text && item.width > 0 && item.height > 0);
  const parent = pieces.map((_, i) => i);
  const find = (i) => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    let node = i;
    while (parent[node] !== root) {
      const next = parent[node];
      parent[node] = root;
      node = next;
    }
    return root;
  };
  const together = (a, b) => {
    const lineHeight = Math.max(a.height, b.height);
    // Very different text sizes are different labels (a title next to a room).
    if (Math.min(a.height, b.height) / lineHeight < 0.45) return false;
    const vGap = Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height);
    const hGap = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width);
    const sameLine = Math.abs(a.y - b.y) < lineHeight * 0.5 && hGap < lineHeight * 0.6;
    const nextLine = vGap < lineHeight * 0.6 && hGap < 0;
    return sameLine || nextLine;
  };
  for (let i = 0; i < pieces.length; i += 1) {
    for (let j = i + 1; j < pieces.length; j += 1) {
      if (together(pieces[i], pieces[j])) parent[find(i)] = find(j);
    }
  }
  const groups = new Map();
  pieces.forEach((piece, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(piece);
  });

  return [...groups.values()].map((group) => {
    // Lines: pieces whose tops are within half a line of each other, left to right.
    const sorted = group.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x));
    const lines = [];
    sorted.forEach((piece) => {
      const line = lines[lines.length - 1];
      if (line && Math.abs(piece.y - line.y) < Math.max(piece.height, line.height) * 0.5) {
        line.pieces.push(piece);
      } else {
        lines.push({ y: piece.y, height: piece.height, pieces: [piece] });
      }
    });
    const minX = Math.min(...group.map((p) => p.x));
    const minY = Math.min(...group.map((p) => p.y));
    const maxX = Math.max(...group.map((p) => p.x + p.width));
    const maxY = Math.max(...group.map((p) => p.y + p.height));
    return {
      x: Math.round((minX + maxX) / 2),
      y: Math.round((minY + maxY) / 2),
      lines: lines.map((line) => line.pieces
        .sort((a, b) => a.x - b.x)
        .map((p) => p.text)
        .join(' ')
        .slice(0, MAX_LABEL_LINE)),
      box: {
        x: minX, y: minY, width: maxX - minX, height: maxY - minY,
      },
    };
  });
};

/**
 * Keeps blocks that can name a room: not too long, with at least one
 * letter or a room number, at most MAX_TEXT_LABELS of them.
 * @returns {{ x: number, y: number, lines: string[] }[]} storable labels
 */
export const toStoredLabels = (blocks) => (blocks ?? [])
  .filter((block) => {
    const text = block.lines.join(' ');
    const words = text.split(' ').length;
    return words <= MAX_LABEL_WORDS && /[A-Za-z]{2,}|\d{2,}/.test(text);
  })
  .slice(0, MAX_TEXT_LABELS)
  .map(({ x, y, lines }) => ({ x: Math.round(x), y: Math.round(y), lines }));

/** Category guesses from words in a room name. First match wins. */
const CATEGORY_RULES = [
  [/\baccessible\b/i, 'restroom', 'restroom_accessible', true],
  [/\b(gender|all[- ]?gender|unisex|family)/i, 'restroom', 'restroom_all_gender', true],
  [/\b(women|ladies|female)/i, 'restroom', 'restroom_women', true],
  [/\b(men|gents|male)\b|\bmen[’']s/i, 'restroom', 'restroom_men', true],
  [/\b(restroom|washroom|toilet|wc|lavatory)s?\b/i, 'restroom', null],
  [/lecture (hall|theat)/i, 'room', 'lecture_hall'],
  [/computer lab/i, 'room', 'computer_lab'],
  [/\blab(oratory)?\b|darkroom|studio/i, 'room', 'lab'],
  [/classroom|class room/i, 'room', 'classroom'],
  [/seminar/i, 'room', 'seminar_room'],
  [/library/i, 'room', 'library'],
  [/meeting|conference|board ?room/i, 'room', 'meeting_room'],
  [/reception/i, 'room', 'reception'],
  [/help ?desk|information|info desk/i, 'room', 'info_desk'],
  [/dining|caf[eé]|cafeteria|restaurant|canteen/i, 'room', 'food'],
  [/book ?store|bookshop|\bshop\b|\bstore\b/i, 'room', 'shop'],
  [/lounge/i, 'room', 'lounge'],
  [/study|group seating/i, 'room', 'study_area'],
  [/auditorium/i, 'room', 'auditorium'],
  [/prayer|chapel|meditation/i, 'room', 'prayer_room'],
  [/gym|fitness/i, 'room', 'gym'],
  [/storage|store ?room/i, 'room', 'storage'],
  [/server/i, 'room', 'server_room'],
  [/office|suite|dean|admin/i, 'room', 'office'],
];

const RESTROOM_WORD = /\b(restroom|washroom|toilet|wc|lavatory)s?\b/i;

/**
 * { type: 'room'|'restroom', category: string|null } guessed from a name.
 * Rules marked `needsRestroom` only apply to names that mention a restroom
 * ("Women’s Restroom", also "Restroom Women’s" from rotated labels).
 */
export const guessCategory = (name) => {
  const text = name ?? '';
  const isRestroom = RESTROOM_WORD.test(text);
  const rule = CATEGORY_RULES.find(([pattern, , , needsRestroom]) => (!needsRestroom || isRestroom) && pattern.test(text));
  return rule ? { type: rule[1], category: rule[2] } : { type: 'room', category: null };
};

/**
 * Reads a label block: the last room number is the room's number (plans
 * that were renumbered print the current number last and largest), other
 * numbers become search keywords, the remaining lines are the name.
 *
 * @param {string[]} lines
 * @returns {{ name: string, room_number: string, keywords: string[], type: string, category: string|null }}
 */
export const parseLabel = (lines) => {
  const words = (lines ?? []).map(cleanText).filter(Boolean);
  const numbers = words.filter(isRoomNumber);
  const nameParts = words.filter((line) => !isRoomNumber(line));
  const roomNumber = numbers[numbers.length - 1] ?? '';
  let name = nameParts.join(' ')
    .replace(/(\p{Ll})-\s+(\p{Ll})/gu, '$1$2') // "Adminis- tration" -> "Administration"
    .replace(/\s*-\s+/g, '-')
    .trim();
  // Rotated labels can come out back to front: "Restroom Women’s".
  const leading = /^(restroom|washroom|toilet)s?\s+(.+)$/i.exec(name);
  if (leading) name = `${leading[2]} ${leading[1]}`;
  return {
    name: name || roomNumber,
    room_number: roomNumber,
    keywords: numbers.slice(0, -1),
    ...guessCategory(name),
  };
};

const contains = (box, point) => point.x >= box.x && point.x <= box.x + box.width
  && point.y >= box.y && point.y <= box.y + box.height;

/**
 * Matches labels to scanned rooms: each label goes to the smallest room
 * whose bounding box contains it; a room with several labels keeps the one
 * nearest its centre.
 *
 * Labels just outside every room (callouts drawn beside the room) go to
 * the nearest still-unnamed room within `margin` of its box.
 *
 * @param {{ x, y, bbox }[]} rooms - scanFloorPlan() rooms
 * @param {{ x, y, lines }[]} labels - stored labels
 * @param {{ margin?: number }} [options] - plan pixels
 * @returns {(object|null)[]} parseLabel() result per room index, or null
 */
export const assignLabels = (rooms, labels, { margin = 0 } = {}) => {
  const best = (rooms ?? []).map(() => null);
  const outside = [];
  const parsedLabels = [];
  (labels ?? []).forEach((label, labelIndex) => {
    const parsed = parseLabel(label.lines);
    // A bare marker ("12") names nothing: a name needs letters or a room number.
    if (!parsed.name || (!parsed.room_number && !/\p{L}/u.test(parsed.name))) return;
    parsedLabels.push({ label, parsed, labelIndex });
    let chosen = -1;
    let chosenArea = Infinity;
    (rooms ?? []).forEach((room, index) => {
      if (!room?.bbox || !contains(room.bbox, label)) return;
      const area = room.bbox.width * room.bbox.height;
      if (area < chosenArea) {
        chosen = index;
        chosenArea = area;
      }
    });
    if (chosen < 0) {
      outside.push({ label, parsed, labelIndex });
      return;
    }
    const room = rooms[chosen];
    const distance = Math.hypot(label.x - room.x, label.y - room.y);
    if (!best[chosen] || distance < best[chosen].distance) best[chosen] = { distance, parsed, labelIndex };
  });
  if (margin > 0) {
    outside.forEach(({ label, parsed, labelIndex }) => {
      let chosen = -1;
      let chosenGap = Infinity;
      rooms.forEach((room, index) => {
        if (best[index] || !room?.bbox) return;
        const { bbox } = room;
        const dx = Math.max(bbox.x - label.x, 0, label.x - (bbox.x + bbox.width));
        const dy = Math.max(bbox.y - label.y, 0, label.y - (bbox.y + bbox.height));
        const gap = Math.hypot(dx, dy);
        if (gap <= margin && gap < chosenGap) {
          chosen = index;
          chosenGap = gap;
        }
      });
      if (chosen >= 0) best[chosen] = { distance: chosenGap, parsed, labelIndex };
    });
  }
  const used = new Set(best.filter(Boolean).map((entry) => entry.labelIndex));
  return {
    byRoom: best.map((entry) => entry?.parsed ?? null),
    unused: parsedLabels.filter((entry) => !used.has(entry.labelIndex)).map(({ label, parsed }) => ({ label, parsed })),
  };
};

/** parseLabel() result per room index (or null); see assignLabels. */
export const matchLabelsToRooms = (rooms, labels, options) => assignLabels(rooms, labels, options).byRoom;

/**
 * True for labels that name a place people look for: they carry a room
 * number or name a restroom. Map titles, notes ("To Quad", "Group
 * seating…") and markers do not.
 */
export const isPlaceLabel = (parsed) => Boolean(parsed?.name) && (Boolean(parsed.room_number) || parsed.type === 'restroom');

const sameText = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** True when `node` already carries this label's name (and number, if any). */
export const nodeHasLabel = (node, parsed) => sameText(node?.name, parsed.name)
  && (!parsed.room_number || !node?.room_number || sameText(node.room_number, parsed.room_number));

/**
 * Place labels near `point` that no node uses yet, nearest first:
 * suggestions for naming a place by hand.
 *
 * @param {{ x, y }} point
 * @param {{ x, y, lines }[]} labels - stored labels
 * @param {object[]} nodes - the floor's nodes (labels they already use are skipped)
 * @param {{ maxDistance?: number, limit?: number }} [options]
 * @returns {{ parsed: object, distance: number }[]}
 */
export const suggestLabels = (point, labels, nodes = [], { maxDistance = Infinity, limit = 4 } = {}) => (labels ?? [])
  .map((label) => ({ parsed: parseLabel(label.lines), distance: Math.hypot(label.x - point.x, label.y - point.y) }))
  .filter(({ parsed, distance }) => isPlaceLabel(parsed) && distance <= maxDistance
    && !nodes.some((node) => nodeHasLabel(node, parsed)))
  .sort((a, b) => a.distance - b.distance)
  .slice(0, limit);
