const BUSINESS = String((($('Get Settings For Action').first().json || {}).fields || {})['Business Name'] || '').trim();
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const REASONS = ['אירוע', 'ספיישל', 'אחר'];
const STATUS = { Draft: 'draft', Approved: 'approved', Sent: 'sent', Cancelled: 'cancelled' };
function ddmm(iso) { return String(iso || '').slice(8, 10) + '/' + String(iso || '').slice(5, 7); }
function dayName(iso) { return DAYS[new Date(String(iso) + 'T12:00:00Z').getUTCDay()]; }
function itemInfo(r) {
  return { itemId: r.id, item: r.fields.Item, unit: r.fields['Count Unit'] || '', packName: r.fields['Pack Name'] || 'יחידה',
    packSize: Number(r.fields['Pack Size']) || 1, dailyUsage: Number(r.fields['Daily Usage']) || 0,
    safety: Number(r.fields['Safety Stock']) || 0, supplierIds: r.fields.Supplier || [] };
}
function buildMessage(supplier, deliveryDate, rows) {
  const list = rows.filter(r => r.qty > 0).map(r => '• ' + r.item + ' – ' + r.qty + ' ' + r.packName);
  return 'שלום ' + supplier + ',\nהזמנה לאספקה ביום ' + dayName(deliveryDate) + ' ' + ddmm(deliveryDate) + ':\n' +
    (list.length ? list.join('\n') : '(אין פריטים)') + '\n\nתודה, ' + BUSINESS;
}

function planAction(req, orderRecs, lineRecs, itemRecs, supplierRecs) {
  const fail = (code, error) => ({ route: 'error', code, ok: false, error });
  const o = orderRecs[0];
  if (!o) return fail(404, 'ההזמנה לא נמצאה. פתחו שוב את הקישור מההודעה.');
  const status = o.fields.Status || 'Draft';
  const supId = (o.fields.Supplier || [])[0];
  const supplier = ((supplierRecs.find(s => s.id === supId) || {}).fields || {}).Supplier || o.fields.Order;
  if (req.action === 'reopen') {
    if (status !== 'Approved') return fail(409, 'אפשר לחזור לעריכה רק בהזמנה שאושרה ועוד לא נשלחה.');
    return { route: 'status', ok: true, orderId: o.id, fields: { Status: 'Draft' }, status: 'draft' };
  }
  if (req.action === 'sent') {
    if (status !== 'Approved') return fail(409, 'קודם מאשרים את ההזמנה, ואז מסמנים שנשלחה.');
    return { route: 'status', ok: true, orderId: o.id, fields: { Status: 'Sent', 'Sent At': new Date().toISOString() }, status: 'sent' };
  }
  if (req.action !== 'approve') return fail(400, 'פעולה לא מוכרת.');
  if (status !== 'Draft') return fail(409, 'ההזמנה כבר אושרה. רעננו את הדף.');
  const items = {};
  for (const r of itemRecs) items[r.id] = itemInfo(r);
  const mine = lineRecs.filter(l => String(l.fields['Line Key'] || '').startsWith(o.id + '|'));
  const sentFinal = {};
  for (const l of (req.lines || [])) if (l && typeof l.lineKey === 'string') sentFinal[l.lineKey] = l.final;
  const clean = v => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(999, Math.max(0, n)) : null; };
  const writes = [];
  const rows = [];
  for (const l of mine) {
    const lf = l.fields;
    const it = items[(lf.Item || [])[0]] || { item: lf.Line, packName: 'יחידה' };
    const key = lf['Line Key'];
    let qty = Number(lf['Final Packs']) || 0;
    if (key in sentFinal) { const c = clean(sentFinal[key]); if (c === null) return fail(400, 'כמות לא תקינה ב' + it.item + '.'); qty = c; }
    writes.push({ 'Line Key': key, 'Final Packs': qty });
    rows.push({ item: it.item, qty, packName: it.packName });
  }
  let n = 0;
  for (const m of (req.manual || [])) {
    if (!m || typeof m.itemId !== 'string') continue;
    if (m.lineKey && mine.some(l => l.fields['Line Key'] === m.lineKey)) continue;
    const it = items[m.itemId];
    if (!it || !it.supplierIds.includes(supId)) return fail(400, 'פריט לא שייך לספק הזה.');
    if (!REASONS.includes(m.reason)) return fail(400, 'לשורה ידנית חייבת להיות סיבה: אירוע, ספיישל או אחר.');
    const qty = clean(m.qty);
    if (!qty) return fail(400, 'כמות לא תקינה בשורה הידנית של ' + it.item + '.');
    n += 1;
    const key = o.id + '|m|' + it.itemId + '|' + Date.now() + n;
    writes.push({ 'Line Key': key, Line: it.item, Order: [o.id], Item: [it.itemId], Source: 'Manual', Reason: m.reason,
      Note: String(m.note || '').slice(0, 200), 'Suggested Packs': 0, 'Final Packs': qty });
    rows.push({ item: it.item, qty, packName: it.packName });
  }
  if (!rows.some(r => r.qty > 0)) return fail(400, 'אין בהזמנה אף שורה עם כמות.');
  const message = buildMessage(supplier, o.fields['Delivery Date'], rows);
  return { route: 'approve', ok: true, orderId: o.id, writes, message, status: 'approved',
    fields: { Status: 'Approved', Message: message, 'Approved At': new Date().toISOString(), 'Approved By': 'מזמין' } };
}

const req = $('Read Action').first().json;
const orderRecs = $('Get Order').all().map(i => i.json).filter(r => r.id);
const lineRecs = $('Get Order Lines').all().map(i => i.json).filter(r => r.id);
const itemRecs = $('Get Items For Action').all().map(i => i.json).filter(r => r.id);
const supplierRecs = $('Get Suppliers For Action').all().map(i => i.json).filter(r => r.id);
return [{ json: planAction(req, orderRecs, lineRecs, itemRecs, supplierRecs) }];
