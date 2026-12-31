// R2d: a credit note is not a price. An invoice that covers delivery notes from several orders
// gets one Price Log row per order|item, at the invoice price.
function splitByOrder(o, inv, notes, noteLines) {
  const f = (inv && inv.fields) || {};
  const type = String(f['Doc Type'] || '');
  if (type === 'Credit Note') {
    return Object.assign({}, o, { logRows: [], credits: [], itemUpdates: [], alert: '', summary: Object.assign({}, o.summary, { creditNote: true }) });
  }
  const covered = f['Covers Delivery Notes'] || [];
  if (!o.priced || !covered.length) return o;
  const orderOfNote = {};
  for (const n of notes) if (covered.includes(n.id)) orderOfNote[n.id] = ((n.fields || {}).Order || [])[0] || '';
  const ordersByItem = {};
  for (const l of noteLines) {
    const lf = l.fields || {};
    const noteId = (lf.Invoice || [])[0];
    const itemId = (lf.Item || [])[0];
    const orderId = orderOfNote[noteId];
    if (!itemId || !orderId) continue;
    ordersByItem[itemId] = ordersByItem[itemId] || [];
    if (!ordersByItem[itemId].includes(orderId)) ordersByItem[itemId].push(orderId);
  }
  const rows = [];
  for (const r of o.logRows) {
    const parts = String(r.Key || '').split('|');
    const itemId = (r.Item || [])[0];
    const orders = (ordersByItem[itemId] || []).slice().sort();
    if (parts.length !== 3 || parts[0] === 'line' || !orders.length) { rows.push(r); continue; }
    for (const ord of orders) {
      const note = orders.length > 1 ? [r.Note, 'מחיר החשבונית, מחולק לפי הזמנה'].filter(Boolean).join('. ') : r.Note;
      rows.push(Object.assign({}, r, { Key: parts[0] + '|' + ord + '|' + parts[2], Note: note }));
    }
  }
  return Object.assign({}, o, { logRows: rows });
}

const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const inv = all('Get Invoice')[0];
return [{ json: splitByOrder($('Check Prices').first().json, inv, all('Get Covered Notes'), all('Get Covered Lines')) }];
