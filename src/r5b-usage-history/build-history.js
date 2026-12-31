// R5 stage 0 – data collection for demand forecasting.
// Two pure functions, copied into n8n Code nodes:
//   buildHistory  -> R5b node "Build History"  (rows for Usage History)
//   holidayRows   -> R5a node "Map Holidays"   (rows for Directory > Holidays)
// Receiving / unit logic is the same as R3a "Measure Usage" (usage_core.js), so history and suggestions agree.

const OK_STATUSES = ['Approved', 'Auto Approved', 'Exported'];
const GOODS_TYPES = ['Delivery Note', 'Tax Invoice', 'Tax Invoice Receipt'];
const LOOKBACK_DAYS = 21; // rewrite pairs whose later count is in the last 21 days (late approvals update them)

const KG = ['קג', 'ק ג', 'קילו', 'קילוגרם', 'kg'];
const UNIT = ['יח', 'יחידה', 'יחידות'];
function norm(s) { return String(s || '').replace(/[֑-ׇ]/g, '').replace(/["'״׳.,:;\-–_()/\\]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase(); }
function sameUnit(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (KG.includes(x) && KG.includes(y)) return true;
  if (UNIT.includes(x) && UNIT.includes(y)) return true;
  return false;
}
const sel = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v.name : (v || '');
const num = v => (v === null || v === undefined || v === '' || !isFinite(Number(v))) ? null : Number(v);
const day = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null; };
const iso = d => new Date(d * 86400000).toISOString().slice(0, 10);
const dm = d => { const s = iso(d); return s.slice(8, 10) + '/' + s.slice(5, 7); };
const r2 = n => Math.round(n * 100) / 100;

function toCountUnits(qty, unit, item) {
  if (qty == null) return null;
  if (item.packName && sameUnit(unit, item.packName)) return qty * item.packSize;
  if (item.countUnit && sameUnit(unit, item.countUnit)) return qty;
  if (!norm(unit) && item.packSize === 1) return qty;
  return null;
}

// Same rule as R3a: per order (or supplier+date) use delivery notes if any, so a delivery is not counted twice.
function receivingDocs(invoiceRecs) {
  const docs = invoiceRecs.map(r => ({
    id: r.id, type: sel(r.fields['Doc Type']), status: sel(r.fields.Status), date: day(r.fields['Doc Date']),
    order: (r.fields.Order || [])[0] || '', supplier: (r.fields.Supplier || [])[0] || '',
  })).filter(d => OK_STATUSES.includes(d.status) && GOODS_TYPES.includes(d.type) && d.date != null && d.supplier);
  const groups = {};
  for (const d of docs) { const k = d.order || (d.supplier + '|' + d.date); (groups[k] = groups[k] || []).push(d); }
  const keep = new Map();
  for (const g of Object.values(groups)) {
    const notes = g.filter(d => d.type === 'Delivery Note');
    for (const d of (notes.length ? notes : g)) keep.set(d.id, d);
  }
  return keep;
}

// Effective impact of a Holidays record: the Impact formula (Override > Default), with the same fallback as the formula.
function recordImpact(f) {
  const v = sel(f.Impact) || sel(f['Impact Override']) || sel(f['Default Impact']);
  if (['Closed', 'High', 'Normal'].includes(v)) return v;
  return sel(f.Source) === 'Manual' ? 'High' : 'Normal';
}

// holidayRecs: Directory > Holidays records. Only Impact = High / Closed count.
// Returns Map(dayNumber -> { names: [Hebrew names], closed: bool }).
function holidayIndex(holidayRecs) {
  const idx = new Map();
  for (const h of holidayRecs || []) {
    const f = h.fields || {};
    const d = day(f.Date);
    const impact = recordImpact(f);
    if (d == null || impact === 'Normal') continue;
    const name = (f.Hebrew || f.Title || '').trim();
    if (!idx.has(d)) idx.set(d, { names: [], closed: false });
    const e = idx.get(d);
    if (name && !e.names.includes(name)) e.names.push(name);
    if (impact === 'Closed') e.closed = true;
  }
  return idx;
}

/**
 * One Usage History row per pair of consecutive counts of an active item.
 * Interval convention: service days are From .. To-1 (a count is a snapshot before that day's service).
 * Returns { writes, stats }. writes = rows for upsert by Key, including Quality=Superseded for old rows
 * in the lookback window that no longer match a current pair (a count was added, moved or deleted).
 */
function buildHistory(itemRecs, countRecs, invoiceRecs, lineRecs, historyRecs, holidayRecs, todayIso, opts = {}) {
  const lookback = opts.lookbackDays || LOOKBACK_DAYS;
  const today = day(todayIso);
  const since = today - lookback;
  const hol = holidayIndex(holidayRecs);

  const items = {};
  for (const r of itemRecs) {
    const f = r.fields || {};
    if (!f.Item || f.Active === false) continue;
    items[r.id] = { id: r.id, name: f.Item, current: num(f['Daily Usage']), packSize: num(f['Pack Size']) || 1,
      packName: String(f['Pack Name'] || ''), countUnit: sel(f['Count Unit']) };
  }

  const docs = receivingDocs(invoiceRecs);
  const received = {};    // itemId -> [{date, qty}]
  const unconverted = {}; // itemId -> [date]
  for (const l of lineRecs) {
    const doc = docs.get((l.fields.Invoice || [])[0]);
    const it = items[(l.fields.Item || [])[0]];
    if (!doc || !it) continue;
    const q = toCountUnits(num(l.fields['Received Qty']) ?? num(l.fields.Qty), l.fields.Unit, it); // R2d: what was received, else what was written
    if (q == null) { (unconverted[it.id] = unconverted[it.id] || []).push(doc.date); continue; }
    (received[it.id] = received[it.id] || []).push({ date: doc.date, qty: q });
  }

  const counts = {};
  for (const c of countRecs) {
    const id = (c.fields.Item || [])[0]; const d = day(c.fields.Date); const q = num(c.fields.Qty);
    if (!items[id] || d == null || q == null || d > today) continue;
    (counts[id] = counts[id] || {})[d] = q; // one per day, last record wins (same as R3a)
  }

  const existing = new Map((historyRecs || []).filter(h => h.fields && h.fields.Key).map(h => [h.fields.Key, h.fields]));
  const SAME = ['Interval', 'From', 'To', 'Days', 'Open Qty', 'Received', 'Close Qty', 'Used', 'Unit', 'Planned Daily Usage', 'Holiday Days', 'Closed Days', 'Quality', 'Note'];
  const blank = v => v === undefined || v === null || v === '';
  const unchanged = (row, old) => old && SAME.every(k => {
    const a = row[k], b = k === 'Quality' ? sel(old[k]) : old[k];
    if (blank(a) && blank(b)) return true;
    if (typeof a === 'number' || typeof b === 'number') return num(a) === num(b);
    return String(a) === String(b).slice(0, 10) || String(a) === String(b);
  });

  const writes = [];
  const currentKeys = new Set();
  const stats = { pairs: 0, ok: 0, negative: 0, partial: 0, superseded: 0, unchanged: 0 };
  for (const it of Object.values(items)) {
    const series = Object.entries(counts[it.id] || {}).map(([d, q]) => ({ date: +d, qty: q })).sort((a, b) => a.date - b.date);
    for (let i = 1; i < series.length; i++) {
      const a = series[i - 1], b = series[i];
      if (b.date <= since) continue;
      const inPair = x => x.date > a.date && x.date <= b.date; // same window as R3a
      const rec = (received[it.id] || []).filter(inPair).reduce((s, x) => s + x.qty, 0);
      const missed = (unconverted[it.id] || []).filter(d => d > a.date && d <= b.date).length;
      const used = a.qty + rec - b.qty;
      const holNames = [];
      let holDays = 0, closedDays = 0;
      for (let d = a.date; d < b.date; d++) {
        const e = hol.get(d);
        if (!e) continue;
        holDays++;
        if (e.closed) closedDays++;
        holNames.push(dm(d) + ' ' + e.names.join(' / ') + (e.closed ? ' (סגור)' : ''));
      }
      const quality = used < 0 ? 'Negative' : (missed ? 'Partial' : 'OK');
      const notes = [];
      if (used < 0) notes.push('פער שלילי: כנראה חסרה תעודת משלוח או ספירה שגויה');
      if (missed) notes.push(missed + ' שורות במסמכים ביחידה לא מוכרת, לא נספרו');
      if (holNames.length) notes.push('חגים: ' + holNames.join(', '));
      const key = it.id + '|' + iso(a.date) + '|' + iso(b.date);
      currentKeys.add(key);
      const row = {
        Key: key, Interval: it.name + ' ' + dm(a.date) + '–' + dm(b.date), Item: [it.id],
        From: iso(a.date), To: iso(b.date), Days: b.date - a.date,
        'Open Qty': r2(a.qty), Received: r2(rec), 'Close Qty': r2(b.qty), Used: r2(used),
        Unit: it.countUnit, 'Planned Daily Usage': it.current, 'Holiday Days': holDays, 'Closed Days': closedDays,
        Quality: quality, Note: notes.join('\n'), 'Run Date': todayIso,
      };
      stats.pairs++; stats[quality === 'OK' ? 'ok' : quality.toLowerCase()]++;
      // Daily run: write only new or changed rows (Run Date = last run that changed the row).
      if (unchanged(row, existing.get(key))) { stats.unchanged++; continue; }
      writes.push(row);
    }
  }

  // Old rows inside the window that no longer correspond to a pair -> Superseded (never deleted).
  for (const h of historyRecs || []) {
    const f = h.fields || {};
    const to = day(f.To);
    if (!f.Key || to == null || to <= since || sel(f.Quality) === 'Superseded') continue;
    if (!items[(f.Item || [])[0]]) continue; // inactive item: leave its history alone
    if (!currentKeys.has(f.Key)) { writes.push({ Key: f.Key, Quality: 'Superseded', 'Run Date': todayIso }); stats.superseded++; }
  }
  return { writes, stats };
}

/**
 * Hebcal items (cfg=json, i=on, WITHOUT lg=he so titles stay English) -> rows for Directory > Holidays.
 * Upsert by Key = date|title. Manual rows have other keys and are never touched.
 */
function holidayType(item) {
  const t = String(item.title || '');
  const sub = String(item.subcat || '');
  if (item.yomtov) return 'Yom Tov';
  if (/^Erev /.test(t)) return 'Erev';
  if (/CH['’]{2}M|Hoshana Raba/.test(t)) return 'Chol HaMoed'; // Hebcal writes CH’’M (U+2019)
  if (sub === 'modern') return 'Modern';
  if (sub === 'fast') return 'Fast';
  if (sub === 'minor' || sub === 'major') return 'Minor';
  return 'Other';
}
// Default kitchen impact. Shared by all restaurants; a restaurant-specific closure is learned from its history.
// Hebcal titles use ’ (U+2019) for apostrophes, so both ' and ’ are accepted.
const HIGH_TITLES = /^(Yom HaAtzma['’]ut|Yom HaZikaron|Yom HaShoah|Tish['’]a B['’]Av|Purim|Lag BaOmer)$/;
function holidayImpact(item) {
  const t = String(item.title || '');
  if (t === 'Yom Kippur') return 'Closed';
  const type = holidayType(item);
  if (['Yom Tov', 'Erev', 'Chol HaMoed'].includes(type)) return 'High';
  if (HIGH_TITLES.test(t) || /^Chanukah/.test(t)) return 'High';
  return 'Normal';
}
function holidayRows(hebcalItems) {
  const out = new Map();
  for (const it of hebcalItems || []) {
    if (!it || it.category !== 'holiday') continue;
    const date = String(it.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !it.title) continue;
    const key = date + '|' + it.title;
    const hebrew = String(it.hebrew || it.title).trim();
    out.set(key, { Key: key, Holiday: date + ' ' + hebrew, Date: date, Hebrew: hebrew, Title: it.title,
      Type: holidayType(it), 'Default Impact': holidayImpact(it), Source: 'Hebcal' });
  }
  return [...out.values()].sort((a, b) => a.Key < b.Key ? -1 : 1);
}

const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const rest = $('Loop Restaurants').first().json.fields || {};
const today = $now.setZone('Asia/Jerusalem').toISODate();
const { writes, stats } = buildHistory(all('Get Items'), all('Get Counts'), all('Get Invoices'), all('Get Lines'),
  all('Get History'), all('Get Holidays'), today);
return [{ json: { restaurant: rest.Code, count: writes.length, writes, stats } }];
