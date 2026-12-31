// R3 – measured daily usage (logic copied from usage_core.js, tested with test_usage.js)
const WINDOW_DAYS = 14;     // look back this many days
const MIN_DAYS = 5;         // need at least this many days of valid count pairs
const MIN_PAIRS = 2;        // and at least this many pairs
const THRESHOLD = 0.15;     // suggest only when measured differs by more than 15%
const OK_STATUSES = ['Approved', 'Auto Approved', 'Exported'];
const GOODS_TYPES = ['Delivery Note', 'Tax Invoice', 'Tax Invoice Receipt'];
// R3b page. A webhook with a path parameter is served under its webhookId (node "Open Usage Page" in R3b).
const PAGE_PATH = '/webhook/YOUR_USAGE_PAGE_WEBHOOK_ID/pilot-usage/';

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
const r1 = n => Math.round(n * 10) / 10;

// Quantity on a document line, in the item's count unit. null = cannot convert.
function toCountUnits(qty, unit, item) {
  if (qty == null) return null;
  if (item.packName && sameUnit(unit, item.packName)) return qty * item.packSize;
  if (item.countUnit && sameUnit(unit, item.countUnit)) return qty;
  if (!norm(unit) && item.packSize === 1) return qty;
  return null;
}

// Pick which approved documents count as "received", without counting a delivery twice.
// A delivery note and the tax invoice for the same delivery both list the goods:
// per order (or, with no order, per supplier and date) use delivery notes if there are any.
function receivingDocs(invoiceRecs) {
  const docs = invoiceRecs.map(r => ({
    id: r.id, type: sel(r.fields['Doc Type']), status: sel(r.fields.Status), date: day(r.fields['Doc Date']),
    order: (r.fields.Order || [])[0] || '', supplier: (r.fields.Supplier || [])[0] || '',
  })).filter(d => OK_STATUSES.includes(d.status) && GOODS_TYPES.includes(d.type) && d.date != null && d.supplier);
  const groups = {};
  for (const d of docs) (groups[d.order || (d.supplier + '|' + d.date)] = groups[d.order || (d.supplier + '|' + d.date)] || []).push(d);
  const keep = new Map();
  for (const g of Object.values(groups)) {
    const notes = g.filter(d => d.type === 'Delivery Note');
    for (const d of (notes.length ? notes : g)) keep.set(d.id, d);
  }
  return keep;
}

function measureUsage(itemRecs, countRecs, invoiceRecs, lineRecs, todayIso, opts = {}) {
  const windowDays = opts.windowDays || WINDOW_DAYS;
  const minDays = opts.minDays || MIN_DAYS;
  const minPairs = opts.minPairs || MIN_PAIRS;
  const threshold = opts.threshold == null ? THRESHOLD : opts.threshold;
  const today = day(todayIso);
  const from = today - windowDays;

  const docs = receivingDocs(invoiceRecs);
  const received = {};     // itemId -> [{date, qty}]
  const unconverted = {};  // itemId -> count of lines we could not convert
  const items = {};
  for (const r of itemRecs) {
    const f = r.fields;
    if (!f.Item) continue;
    items[r.id] = { id: r.id, name: f.Item, current: num(f['Daily Usage']) || 0, packSize: num(f['Pack Size']) || 1,
      packName: String(f['Pack Name'] || ''), countUnit: sel(f['Count Unit']), active: f.Active !== false };
  }
  for (const l of lineRecs) {
    const doc = docs.get((l.fields.Invoice || [])[0]);
    const it = items[(l.fields.Item || [])[0]];
    if (!doc || !it) continue;
    const q = toCountUnits(num(l.fields['Received Qty']) ?? num(l.fields.Qty), l.fields.Unit, it); // R2d: what was received, else what was written
    if (q == null) { unconverted[it.id] = (unconverted[it.id] || 0) + 1; continue; }
    (received[it.id] = received[it.id] || []).push({ date: doc.date, qty: q });
  }

  const counts = {};       // itemId -> [{date, qty}] one per day (last one wins)
  for (const c of countRecs) {
    const id = (c.fields.Item || [])[0]; const d = day(c.fields.Date); const q = num(c.fields.Qty);
    if (!items[id] || d == null || q == null || d > today) continue;
    const byDay = (counts[id] = counts[id] || {}); byDay[d] = q;
  }

  const results = [];
  for (const it of Object.values(items)) {
    if (!it.active) continue;
    const series = Object.entries(counts[it.id] || {}).map(([d, q]) => ({ date: +d, qty: q })).sort((a, b) => a.date - b.date);
    let used = 0, days = 0, pairs = 0, negatives = 0, recTotal = 0;
    for (let i = 1; i < series.length; i++) {
      const a = series[i - 1], b = series[i];
      if (a.date < from) continue;
      // deliveries that arrived after the earlier count, up to the day of the later count
      const rec = (received[it.id] || []).filter(x => x.date > a.date && x.date <= b.date).reduce((s, x) => s + x.qty, 0);
      const u = a.qty + rec - b.qty;
      if (u < 0) { negatives++; continue; }   // more stock than possible: a document is missing or a count is wrong
      used += u; days += b.date - a.date; pairs++; recTotal += rec;
    }
    const measured = days ? used / days : null;
    const enough = days >= minDays && pairs >= minPairs;
    const change = measured != null && it.current > 0 ? (measured - it.current) / it.current : null;
    const suggest = enough && measured != null && (it.current === 0 ? measured > 0 : Math.abs(change) > threshold);
    const notes = [];
    if (!enough) notes.push('אין מספיק ספירות (' + days + ' ימים, ' + pairs + ' זוגות)');
    if (negatives) notes.push(negatives + ' פערים שליליים: כנראה חסרה תעודת משלוח או ספירה שגויה');
    if (unconverted[it.id]) notes.push(unconverted[it.id] + ' שורות במסמכים ביחידה לא מוכרת, לא נספרו');
    results.push({ itemId: it.id, item: it.name, unit: it.countUnit, current: it.current,
      measured: measured == null ? null : r1(measured), changePct: change == null ? null : Math.round(change * 100),
      days, pairs, negatives, received: r1(recTotal), suggest,
      period: iso(from) + '..' + iso(today), note: notes.join('; ') });
  }
  return results.sort((a, b) => (b.suggest - a.suggest) || Math.abs(b.changePct || 0) - Math.abs(a.changePct || 0));
}

function makeToken() {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  let t = '';
  for (let i = 0; i < 24; i++) t += abc[Math.floor(Math.random() * abc.length)];
  return t;
}
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pct = p => p == null ? 'חדש' : (p > 0 ? '+' : '') + p + '%';

const rest = $('Loop Restaurants').first().json.fields || {};
const cfg = $('Get Config').first().json.fields || {};
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const today = $now.setZone('Asia/Jerusalem').toISODate();

const results = measureUsage(all('Get Items'), all('Get Counts'), all('Get Invoices'), all('Get Lines'), today);
const existing = all('Get Open Suggestions');
// a row already approved/rejected today is not reopened by a second run on the same day
const handled = new Set(existing.filter(r => sel(r.fields.Status) !== 'Pending').map(r => r.fields.Key));
const sug = results.filter(r => r.suggest && !handled.has(r.itemId + '|' + today));

const token = makeToken();
const keys = new Set(sug.map(s => s.itemId + '|' + today));
const items = new Set(sug.map(s => s.itemId));
const writes = sug.map(s => ({
  Key: s.itemId + '|' + today, Suggestion: s.item + ' – ' + today, Item: [s.itemId],
  Current: s.current, Measured: s.measured, 'Change %': s.changePct, Days: s.days, Pairs: s.pairs,
  Received: s.received, Period: s.period, Note: s.note, Status: 'Pending', 'Run Date': today, Token: token,
}));
// older pending suggestions of the same items are replaced by this run
for (const r of existing) {
  if (sel(r.fields.Status) === 'Pending' && r.fields.Key && !keys.has(r.fields.Key) && items.has((r.fields.Item || [])[0])) {
    writes.push({ Key: r.fields.Key, Status: 'Superseded' });
  }
}

const link = String(cfg['n8n Base URL'] || '').replace(/\/+$/, '') + PAGE_PATH + encodeURIComponent(rest.Code || '') + '?t=' + token;
const line = s => '• ' + esc(s.item) + ': היום ' + s.current + ', בפועל ' + s.measured + ' ' + esc(s.unit) + ' ליום (' + pct(s.changePct) + ')';
const message = sug.length
  ? '<b>צריכה יומית: ' + sug.length + ' הצעות לעדכון</b>\n' + esc(rest.Name || rest.Code) + '\n\n' +
    sug.slice(0, 3).map(line).join('\n') + (sug.length > 3 ? '\nועוד ' + (sug.length - 3) + '…' : '') +
    '\n\n<a href="' + esc(link) + '">לבדיקה ואישור</a>\nשום דבר לא משתנה בלי אישור.'
  : '';

return [{ json: { restaurant: rest.Code, count: sug.length, writes, message, results } }];
