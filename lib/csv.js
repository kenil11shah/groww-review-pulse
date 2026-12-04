// Small CSV reader (RFC 4180 style: quoted fields, "" escapes, commas and newlines inside quotes).
export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(v => v !== '')) rows.push(row);
  return rows;
}

const ALIASES = {
  text: ['text', 'review', 'content', 'review_text', 'body', 'comment'],
  rating: ['rating', 'score', 'stars', 'star_rating'],
  date: ['date', 'at', 'review_date', 'created_at', 'time'],
  thumbs_up: ['thumbs_up', 'thumbsup', 'thumbsupcount', 'helpful', 'likes'],
  review_id: ['review_id', 'id'],
  app_version: ['app_version', 'version', 'reviewcreatedversion'],
};

/** CSV text -> [{review_id, date, rating, thumbs_up, app_version, text}] with flexible column names. */
export function readReviews(csvText) {
  const rows = parseCSV(csvText);
  if (rows.length < 2) throw new Error('The CSV needs a header row and at least one review.');
  const header = rows[0].map(h => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  const col = {};
  for (const [key, names] of Object.entries(ALIASES)) col[key] = header.findIndex(h => names.includes(h));
  if (col.text < 0) throw new Error('No review text column found. Name it "text" or "review".');
  return rows.slice(1).map((r, i) => ({
    review_id: col.review_id >= 0 && r[col.review_id] ? r[col.review_id].trim() : `R${String(i + 1).padStart(3, '0')}`,
    date: col.date >= 0 ? String(r[col.date] || '').trim().slice(0, 10) : '',
    rating: col.rating >= 0 ? Number(r[col.rating]) || 0 : 0,
    thumbs_up: col.thumbs_up >= 0 ? Number(r[col.thumbs_up]) || 0 : 0,
    app_version: col.app_version >= 0 ? String(r[col.app_version] || '').trim() : '',
    text: String(r[col.text] || '').replace(/\s+/g, ' ').trim(),
  })).filter(r => r.text);
}
