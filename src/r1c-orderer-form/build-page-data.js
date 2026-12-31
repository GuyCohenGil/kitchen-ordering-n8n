const BUSINESS = String((($('Get Settings').first().json || {}).fields || {})['Business Name'] || '').trim();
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

function pageData(date, orderRecs, lineRecs, itemRecs, supplierRecs) {
  const items = {};
  for (const r of itemRecs) items[r.id] = itemInfo(r);
  const sups = {};
  for (const s of supplierRecs) sups[s.id] = s.fields;
  const orders = orderRecs.map(o => {
    const f = o.fields;
    const supId = (f.Supplier || [])[0];
    const sup = sups[supId] || {};
    const mine = lineRecs.filter(l => String(l.fields['Line Key'] || '').startsWith(o.id + '|'));
    const lines = [], manual = [];
    for (const l of mine) {
      const lf = l.fields;
      const it = items[(lf.Item || [])[0]] || { itemId: (lf.Item || [])[0], item: lf.Line, unit: '', packName: 'יחידה', packSize: 1, dailyUsage: 0, safety: 0 };
      if (lf.Source === 'Manual') {
        manual.push({ lineKey: lf['Line Key'], itemId: it.itemId, item: it.item, packName: it.packName, qty: Number(lf['Final Packs']) || 0, reason: lf.Reason || 'אחר', note: lf.Note || '' });
      } else {
        lines.push({ lineKey: lf['Line Key'], itemId: it.itemId, item: it.item, unit: it.unit, packName: it.packName, packSize: it.packSize,
          onHand: Number(lf['On Hand']) || 0, dailyUsage: it.dailyUsage, safety: it.safety, coverage: Number(lf['Coverage Days']) || 0,
          suggested: Number(lf['Suggested Packs']) || 0, final: lf['Final Packs'] === undefined ? Number(lf['Suggested Packs']) || 0 : Number(lf['Final Packs']) });
      }
    }
    const supplierItems = Object.values(items).filter(i => i.supplierIds.includes(supId)).map(i => ({ itemId: i.itemId, item: i.item, packName: i.packName }));
    const upd = f['Updated At'] ? new Date(f['Updated At']).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' }) : '';
    return { id: o.id, supplier: sup.Supplier || f.Order, supplierPhone: sup['Contact Phone'] || '', cutoff: sup.Cutoff || '', channel: sup.Channel || '', supplierEmail: sup['Contact Email'] || '',
      deliveryDate: f['Delivery Date'], countedBy: f['Counted By'] || '', countedAt: upd, status: STATUS[f.Status] || 'draft',
      notCounted: String(f['Not Counted'] || '').split('\n').filter(Boolean), message: f.Message || '', sentAt: f['Sent At'] || '',
      lines: lines.sort((a, b) => a.item.localeCompare(b.item, 'he')), manual, supplierItems };
  }).filter(o => o.status !== 'cancelled');
  return { date, businessName: BUSINESS, orders };
}

const link = $('Read Link').first().json;
const orderRecs = $('Get Day Orders').all().map(i => i.json).filter(r => r.id);
const lineRecs = $('Get Day Lines').all().map(i => i.json).filter(r => r.id);
const itemRecs = $('Get Items').all().map(i => i.json).filter(r => r.id);
const supplierRecs = $('Get Suppliers').all().map(i => i.json).filter(r => r.id);
const data = pageData(link.d, orderRecs, lineRecs, itemRecs, supplierRecs);
return [{ json: { orders: data.orders.length, dataJson: JSON.stringify(data).replace(/</g, '\\u003c') } }];
