// R2d match one document: match_core.js + glue (see Claude project docs)
const EPS = 1e-6;
const PRODUCE_CATEGORY = 'ירקות ופירות';
const QTY_REASONS = ['Shortage', 'Overbilled'];
const PRICE_REASONS = ['Above Agreed', 'Disputed Increase'];
const OPEN_STATUSES = ['Open', 'Requested'];
const DEFAULTS = {
produceTolerancePct: 5,     // Settings.Produce Tolerance %
unbilledDays: 45,           // Settings.Unbilled Days, Suppliers.Unbilled Days overrides
missingNoteTime: '18:00',   // Settings.Missing Note Time
amountTolerance: 1,         // ₪, sums and credit amounts
noteLookbackDays: 45,       // invoice without printed numbers: notes up to 45 days before it
creditLookbackDays: 62,     // credit note without a printed period
notesWindowDays: 60,        // supplier "works with delivery notes" = approved note in the last 60 days
maxSubsetCandidates: 14,    // amount matching: newest 14 unbilled notes at most (2^14 subsets)
};
function num(v) {
if (v === null || v === undefined || v === '') return null;
const n = Number(v);
return Number.isFinite(n) ? n : null;
}
function r3(x) { return Math.round(x * 1000) / 1000; }
function r2(x) { return Math.round(x * 100) / 100; }
function fmt(x) { return String(r3(x)); }
function dayNum(iso) { return Math.floor(Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z') / 86400000); }
function daysBetween(a, b) { return dayNum(b) - dayNum(a); }
function addDays(iso, n) { return new Date((dayNum(iso) + n) * 86400000).toISOString().slice(0, 10); }
function byDateThenKey(a, b) {
return String(a.docDate || '').localeCompare(String(b.docDate || '')) || String(a.key || a.id || '').localeCompare(String(b.key || b.id || ''));
}
const UNIT_ALIASES = {
'קג': 'ק"ג', 'קילו': 'ק"ג', 'קילוגרם': 'ק"ג', 'kg': 'ק"ג',
'ליטר': 'ליטר', 'ל': 'ליטר', 'lt': 'ליטר',
'יח': 'יחידה', 'יחידה': 'יחידה', 'יחידות': 'יחידה',
'ארגז': 'ארגז', 'ארגזים': 'ארגז',
'קרטון': 'קרטון', 'קרטונים': 'קרטון', 'קרט': 'קרטון',
'שק': 'שק', 'שקים': 'שק',
'חבילה': 'חבילה', 'חבילות': 'חבילה',
'מגש': 'מגש', 'מגשים': 'מגש',
'פח': 'פח', 'פחים': 'פח',
'בקבוק': 'בקבוק', 'בקבוקים': 'בקבוק',
};
function normUnit(u) {
if (!u) return '';
const s = String(u).trim().toLowerCase().replace(/[״“”"'׳`]/g, '').replace(/\s+/g, ' ');
return UNIT_ALIASES[s] || s;
}
function toCount(qty, unit, item) {
const q = num(qty);
if (q === null) return null;
const u = normUnit(unit);
if (!u) return q; // no unit printed: count unit (same rule as R2a order compare)
const cu = normUnit(item && item.countUnit);
const pn = normUnit(item && item.packName);
const ps = num(item && item.packSize) || 1;
if (u === cu) return q;
if (pn && u === pn) return r3(q * ps);
return null;
}
function receivedOf(line) {
const r = num(line.receivedQty);
return r === null ? num(line.qty) : r;
}
function tolerancePct(item, supplierCategory, settings) {
const own = num(item && item.qtyTolerancePct);
if (own !== null) return own;
if (supplierCategory === PRODUCE_CATEGORY) {
const s = num(settings && settings.produceTolerancePct);
return s === null ? DEFAULTS.produceTolerancePct : s;
}
return 0;
}
function withinTolerance(billed, received, pct) {
const diff = Math.abs(billed - received);
if (diff <= EPS) return true;
return diff <= Math.abs(received) * (pct || 0) / 100 + EPS;
}
function unbilledDays(supplier, settings) {
const s = num(supplier && supplier.unbilledDays);
if (s !== null) return s;
const g = num(settings && settings.unbilledDays);
return g === null ? DEFAULTS.unbilledDays : g;
}
function missingNoteTime(settings) {
const t = String((settings && settings.missingNoteTime) || '').trim();
return /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : DEFAULTS.missingNoteTime;
}
function normDocNumber(s) {
const d = String(s || '').replace(/[^0-9A-Za-z]/g, '');
return d.replace(/^0+(?=\d)/, '');
}
function parseDocNumbers(text) {
if (!text) return [];
return [...new Set(String(text).split(/[\s,;|]+/).map(normDocNumber).filter(Boolean))];
}
function supplierUsesNotes(supplierDocs, today, windowDays) {
const w = windowDays || DEFAULTS.notesWindowDays;
return (supplierDocs || []).some(d => d.docType === 'Delivery Note' && isApproved(d) &&
d.docDate && daysBetween(d.docDate, today) >= 0 && daysBetween(d.docDate, today) <= w);
}
function isApproved(d) { return ['Approved', 'Auto Approved', 'Exported'].includes(d.status); }
function invoicePrices(invoice, items) {
const acc = {};
for (const l of invoice.lines || []) {
if (!l.itemId) continue;
const c = toCount(l.qty, l.unit, items[l.itemId]);
const t = num(l.lineTotal);
if (c === null || t === null || c <= EPS) continue;
acc[l.itemId] = acc[l.itemId] || { qty: 0, total: 0 };
acc[l.itemId].qty += c;
acc[l.itemId].total += t;
}
const out = {};
for (const k of Object.keys(acc)) out[k] = acc[k].total / acc[k].qty;
return out;
}
function noteValue(note, prices, items) {
let v = 0;
for (const l of note.lines || []) {
if (!l.itemId) return null;
const c = toCount(receivedOf(l), l.unit, items[l.itemId]);
if (c === null || prices[l.itemId] === undefined) return null;
v += c * prices[l.itemId];
}
return v;
}
function findDeliveryNotes(invoice, candidates, items, opts) {
const o = Object.assign({}, DEFAULTS, opts || {});
const same = (candidates || []).filter(n => n.supplierId === invoice.supplierId && isApproved(n));
const billedElsewhere = n => (n.billedBy || []).filter(id => id !== invoice.id);
const numbers = parseDocNumbers(invoice.deliveryNoteNumbersRead);
if (numbers.length) {
const notes = [], missing = [], billedTwice = [];
for (const nr of numbers) {
const n = same.find(c => normDocNumber(c.docNumber) === nr);
if (!n) { missing.push(nr); continue; }
notes.push(n.id);
const other = billedElsewhere(n);
if (other.length) billedTwice.push({ noteId: n.id, docNumber: n.docNumber, otherInvoices: other });
}
return { method: 'numbers', notes, missingNumbers: missing, billedTwice, needsReview: missing.length > 0 || billedTwice.length > 0 };
}
const subtotal = num(invoice.subtotal) !== null ? num(invoice.subtotal)
: (invoice.lines || []).reduce((s, l) => s + (num(l.lineTotal) || 0), 0);
const prices = invoicePrices(invoice, items);
const pool = same
.filter(n => billedElsewhere(n).length === 0 && n.docDate && invoice.docDate &&
daysBetween(n.docDate, invoice.docDate) >= 0 && daysBetween(n.docDate, invoice.docDate) <= o.noteLookbackDays)
.map(n => ({ n, v: noteValue(n, prices, items) }))
.filter(x => x.v !== null)
.sort((a, b) => String(b.n.docDate).localeCompare(String(a.n.docDate)))
.slice(0, o.maxSubsetCandidates);
const hits = [];
const total = 1 << pool.length;
for (let mask = 1; mask < total && hits.length < 2; mask++) {
let s = 0;
for (let i = 0; i < pool.length; i++) if (mask & (1 << i)) s += pool[i].v;
if (Math.abs(s - subtotal) <= o.amountTolerance) hits.push(mask);
}
if (hits.length === 1) {
const notes = pool.filter((_, i) => hits[0] & (1 << i)).map(x => x.n.id);
return { method: 'amount', notes, missingNumbers: [], billedTwice: [], needsReview: true };
}
return { method: 'none', notes: [], missingNumbers: [], billedTwice: [], needsReview: true,
reason: hits.length > 1 ? 'כמה צירופי תעודות מתאימים לסכום' : 'לא נמצאו תעודות שמתאימות לסכום' };
}
function compareInvoice(invoice, notes, ctx) {
const items = ctx.items || {};
const issues = [];
const agg = {}; // itemId → {billed, received, lineIds, firstLineId}
const touch = id => (agg[id] = agg[id] || { billed: 0, received: 0, billedSeen: false, receivedSeen: false, lineIds: [] });
for (const l of invoice.lines || []) {
if (!l.itemId) { issues.push(`שורה ${l.lineNo || '?'} בחשבונית בלי פריט – לא הושוותה`); continue; }
const c = toCount(l.qty, l.unit, items[l.itemId]);
if (c === null) { issues.push(`יחידה "${l.unit}" לא מומרת (${l.description || l.itemId}) – לא הושוותה`); continue; }
const a = touch(l.itemId);
a.billed += c; a.billedSeen = true; a.lineIds.push(l.id);
}
for (const n of notes || []) for (const l of n.lines || []) {
if (!l.itemId) continue;
const c = toCount(receivedOf(l), l.unit, items[l.itemId]);
if (c === null) { issues.push(`יחידה "${l.unit}" בתעודה ${n.docNumber || ''} לא מומרת – לא הושוותה`); continue; }
const a = touch(l.itemId);
a.received += c; a.receivedSeen = true;
}
const prices = invoicePrices(invoice, items);
const results = [];
for (const itemId of Object.keys(agg)) {
const a = agg[itemId];
const pct = tolerancePct(items[itemId], ctx.supplierCategory, ctx.settings);
const diff = r3(a.billed - a.received);
let status;
if (a.billedSeen && !a.receivedSeen) status = 'not_received';
else if (!a.billedSeen && a.receivedSeen) status = 'not_billed';
else if (withinTolerance(a.billed, a.received, pct)) status = 'ok';
else status = diff > 0 ? 'over' : 'under';
results.push({ itemId, billed: r3(a.billed), received: r3(a.received), diff, tolerancePct: pct, status,
unitPrice: prices[itemId] === undefined ? null : prices[itemId],
invoiceLineIds: a.lineIds });
}
const issueByStatus = { over: 'Billed > received', not_received: 'Billed not received', under: 'Billed < received' };
const lineUpdates = [];
for (const r of results) {
r.invoiceLineIds.forEach((lineId, i) => {
lineUpdates.push({ lineId, deliveredQty: i === 0 ? r.received : null, billedVsDelivered: i === 0 ? r.diff : null,
issue: issueByStatus[r.status] || null });
});
const name = (items[r.itemId] && items[r.itemId].name) || r.itemId;
if (r.status === 'over') issues.push(`${name}: חויב ${fmt(r.billed)}, התקבל ${fmt(r.received)} (+${fmt(r.diff)})`);
if (r.status === 'under') issues.push(`${name}: חויב ${fmt(r.billed)}, התקבל ${fmt(r.received)} (חויב פחות)`);
if (r.status === 'not_received') issues.push(`${name}: חויב ${fmt(r.billed)} ואין תעודה`);
if (r.status === 'not_billed') issues.push(`${name}: התקבל ${fmt(r.received)} ולא חויב בחשבונית`);
}
const tol = ctx.amountTolerance === undefined ? DEFAULTS.amountTolerance : ctx.amountTolerance;
const subtotal = num(invoice.subtotal);
let expected = 0; // items received but not on the invoice have no invoice price: already reported as not billed
for (const r of results) if (r.received > EPS && r.unitPrice !== null) expected += r.received * r.unitPrice;
const sumDiff = subtotal === null ? null : r2(subtotal - expected);
if (sumDiff !== null && Math.abs(sumDiff) > tol) issues.push(`סכום החשבונית ${r2(subtotal)} ₪, התעודות במחירי החשבונית ${r2(expected)} ₪ (${sumDiff > 0 ? '+' : ''}${sumDiff})`);
const bad = results.some(r => r.status !== 'ok');
return { results, lineUpdates, issues, sumDiff, matchStatus: bad || issues.length ? 'Partial' : 'Matched' };
}
function shortagesForOrder(orderLines, noteLines, ctx) {
const items = ctx.items || {};
const got = {}, issues = [];
for (const l of noteLines || []) {
if (!l.itemId) continue;
const c = toCount(receivedOf(l), l.unit, items[l.itemId]);
if (c === null) { issues.push(`יחידה "${l.unit}" לא מומרת – החוסר לא חושב`); got[l.itemId] = NaN; continue; }
got[l.itemId] = (got[l.itemId] || 0) + c;
}
const out = [];
for (const ol of orderLines || []) {
const item = items[ol.itemId] || {};
const ordered = (num(ol.finalPacks) || 0) * (num(item.packSize) || 1);
const received = got[ol.itemId] || 0;
if (Number.isNaN(received)) continue;
const pct = tolerancePct(item, ctx.supplierCategory, ctx.settings);
const short = withinTolerance(ordered, received, pct) ? 0 : Math.max(0, r3(ordered - received));
out.push({ key: 'short|' + ol.id, reason: 'Shortage', orderLineId: ol.id, itemId: ol.itemId, ordered: r3(ordered), received: r3(received), qty: short });
}
return { requests: out, issues };
}
function shortagesWithoutOrder(note, ctx) {
const items = ctx.items || {};
const out = [];
for (const l of note.lines || []) {
const printed = num(l.qty), rec = num(l.receivedQty);
if (!l.itemId || printed === null || rec === null || rec >= printed - EPS) continue;
const c = toCount(printed - rec, l.unit, items[l.itemId]);
if (c === null) continue;
out.push({ key: 'short|line|' + l.id, reason: 'Shortage', itemId: l.itemId, qty: r3(c), noteLineId: l.id });
}
return out;
}
function creditsAfterInvoice(results, shortages, invoice) {
const updates = [], creates = [];
const byItem = {};
for (const s of shortages || []) if (OPEN_STATUSES.includes(s.status)) (byItem[s.itemId] = byItem[s.itemId] || []).push(s);
for (const k of Object.keys(byItem)) byItem[k].sort(byDateThenKey);
for (const r of results) {
const list = byItem[r.itemId] || [];
const excess = (r.status === 'over' || r.status === 'not_received') ? r.diff : 0;
let remaining = excess;
for (const s of list) {
if (remaining <= EPS) {
updates.push({ id: s.id, status: 'Dropped', note: `לא חויב בחשבונית ${invoice.docNumber || ''}`.trim() });
continue;
}
const take = Math.min(num(s.qty) || 0, remaining);
remaining = r3(remaining - take);
updates.push({ id: s.id, qty: r3(take), paid: r.unitPrice, expected: 0, invoiceId: invoice.id });
}
if (remaining > EPS) {
creates.push({ key: 'over|' + r.invoiceLineIds[0], reason: 'Overbilled', itemId: r.itemId, qty: r3(remaining),
paid: r.unitPrice, expected: 0, invoiceId: invoice.id, docDate: invoice.docDate, status: 'Open' });
}
}
const seen = new Set(results.map(r => r.itemId));
for (const k of Object.keys(byItem)) if (!seen.has(k)) for (const s of byItem[k]) {
updates.push({ id: s.id, status: 'Dropped', note: `לא חויב בחשבונית ${invoice.docNumber || ''}`.trim() });
}
return { updates, creates };
}
function parseCreditPeriod(text) {
if (!text) return null;
const s = String(text);
const range = s.match(/(\d{1,2})[./](\d{1,2})[./](\d{2,4})\s*[-–עד]+\s*(\d{1,2})[./](\d{1,2})[./](\d{2,4})/);
const y4 = y => (String(y).length === 2 ? '20' + y : String(y));
const pad = x => String(x).padStart(2, '0');
if (range) return { from: `${y4(range[3])}-${pad(range[2])}-${pad(range[1])}`, to: `${y4(range[6])}-${pad(range[5])}-${pad(range[4])}` };
const m = s.match(/(?:^|\D)(\d{1,2})[./-](\d{4}|\d{2})(?:\D|$)/);
if (m) {
const y = Number(y4(m[2])), mo = Number(m[1]);
if (mo < 1 || mo > 12) return null;
const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
return { from: `${y}-${pad(mo)}-01`, to: `${y}-${pad(mo)}-${pad(last)}` };
}
return null;
}
function allocateCredit(creditNote, requests, opts) {
const o = Object.assign({}, DEFAULTS, opts || {});
const period = parseCreditPeriod(creditNote.creditPeriodRead) ||
{ from: addDays(creditNote.docDate, -o.creditLookbackDays), to: creditNote.docDate };
const pool = (requests || [])
.filter(r => OPEN_STATUSES.includes(r.status) && r.docDate && r.docDate >= period.from && r.docDate <= period.to)
.map(r => Object.assign({}, r, { creditedQty: num(r.creditedQty) || 0 }))
.sort(byDateThenKey);
const touched = {}, issues = [];
for (const line of creditNote.lines || []) {
const qty = num(line.qty), amount = num(line.amount);
const qtyReqs = pool.filter(r => QTY_REASONS.includes(r.reason) && r.itemId === line.itemId && r.status !== 'Credited');
if (line.itemId && qty !== null && qty > EPS && qtyReqs.length) {
let remaining = qty, expectedAmount = 0, priced = true;
for (const r of qtyReqs) {
if (remaining <= EPS) break;
const open = r3((num(r.qty) || 0) - r.creditedQty);
if (open <= EPS) continue;
const take = Math.min(open, remaining);
r.creditedQty = r3(r.creditedQty + take);
remaining = r3(remaining - take);
if (r.creditedQty >= (num(r.qty) || 0) - EPS) r.status = 'Credited';
if (num(r.paid) === null) priced = false; else expectedAmount += take * num(r.paid);
touched[r.id] = r;
}
if (remaining > EPS) issues.push(`${line.description || line.itemId}: זוכה ${fmt(qty)}, החוסר הפתוח ${fmt(qty - remaining)} – ${fmt(remaining)} עודף`);
if (amount !== null && priced && Math.abs(amount - expectedAmount) > o.amountTolerance) {
issues.push(`${line.description || line.itemId}: סכום הזיכוי ${r2(amount)} ₪, צפוי ${r2(expectedAmount)} ₪`);
}
continue;
}
const priceReqs = pool.filter(r => PRICE_REASONS.includes(r.reason) && r.status !== 'Credited' && (!line.itemId || r.itemId === line.itemId));
if (amount !== null && priceReqs.length) {
let sum = 0; const take = [];
for (const r of priceReqs) {
if (sum >= amount - o.amountTolerance) break;
sum += num(r.amount) || 0; take.push(r);
}
if (Math.abs(sum - amount) <= o.amountTolerance) {
for (const r of take) { r.status = 'Credited'; touched[r.id] = r; }
continue;
}
}
issues.push(`${line.description || line.itemId || 'שורה'}: אין בקשת זיכוי פתוחה שמתאימה`);
}
const updates = Object.values(touched).map(r => ({ id: r.id, creditedQty: QTY_REASONS.includes(r.reason) ? r.creditedQty : null,
status: r.status, creditNoteId: creditNote.id }));
return { period, updates, issues, matchStatus: issues.length ? 'Credit Unmatched' : 'Credit Applied' };
}
function unbilledNotes(notes, suppliers, settings, today) {
return (notes || []).filter(n => isApproved(n) && !(n.billedBy || []).length && n.docDate &&
daysBetween(n.docDate, today) > unbilledDays(suppliers[n.supplierId], settings))
.map(n => ({ id: n.id, supplierId: n.supplierId, docNumber: n.docNumber, docDate: n.docDate, days: daysBetween(n.docDate, today) }));
}
function orderIdsOfNotes(notes) {
return [...new Set((notes || []).map(n => n.orderId).filter(Boolean))];
}
const R2D_DOC_HE = { 'Tax Invoice': 'חשבונית מס', 'Delivery Note': 'תעודת משלוח', Receipt: 'קבלה', 'Tax Invoice Receipt': 'חשבונית מס/קבלה', 'Credit Note': 'תעודת זיכוי', Other: 'מסמך' };
const R2D_ISSUES = ['Shortage', 'Billed > received', 'Billed not received', 'Billed < received'];
const R2D_ALERT = ['Partial', 'Missing Notes', 'Billed Twice', 'Credit Unmatched'];
const R2D_STATUS_HE = { Partial: 'יש הפרשים בין החשבונית לתעודות', 'Missing Notes': 'חסרות תעודות משלוח', 'Billed Twice': 'תעודה חויבה פעמיים', 'Credit Unmatched': 'זיכוי שלא הותאם' };
const gSel = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v.name : (v || '');
const gFirst = v => (Array.isArray(v) ? v[0] : v) || '';
const gList = v => (Array.isArray(v) ? v : (v ? [v] : [])).filter(Boolean);
const gD10 = s => String(s || '').slice(0, 10);
const gEsc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function docModel(r) {
const f = r.fields || {};
return {
id: r.id, docType: gSel(f['Doc Type']), status: gSel(f.Status), supplierId: gFirst(f.Supplier), docNumber: String(f['Doc Number'] || ''),
docDate: gD10(f['Doc Date']), orderId: gFirst(f.Order), billedBy: gList(f['Billed By']), covers: gList(f['Covers Delivery Notes']),
subtotal: num(f.Subtotal), deliveryNoteNumbersRead: f['Delivery Note Numbers Read'] || '', creditPeriodRead: f['Credit Period Read'] || '',
matchStatus: gSel(f['Match Status']), matchedAt: f['Matched At'] || '', token: f.Token || '', name: f.Invoice || '',
};
}
function lineModel(r) {
const f = r.fields || {};
return {
id: r.id, docId: gFirst(f.Invoice), itemId: gFirst(f.Item), lineNo: num(f['Line No']), description: f['Description Read'] || '',
qty: num(f.Qty), receivedQty: num(f['Received Qty']), unit: f.Unit || '', lineTotal: num(f['Line Total']), issues: gList(f.Issue).map(gSel),
};
}
function itemsMap(itemRecs) {
const out = {};
for (const r of itemRecs) {
const f = r.fields || {};
out[r.id] = { name: f.Item || '', countUnit: gSel(f['Count Unit']), packName: f['Pack Name'] || '', packSize: num(f['Pack Size']),
qtyTolerancePct: num(f['Qty Tolerance %']), currentCost: num(f['Current Cost']) };
}
return out;
}
function creditModel(r, docById) {
const f = r.fields || {};
const invoices = gList(f.Invoice);
const ownDate = gD10(f['Doc Date']);
const linked = invoices.map(id => docById[id]).filter(Boolean).sort((a, b) => a.docDate.localeCompare(b.docDate))[0];
return {
id: r.id, key: f.Key || '', reason: gSel(f.Reason), status: gSel(f.Status), supplierId: gFirst(f.Supplier), itemId: gFirst(f.Item),
qty: num(f.Qty), creditedQty: num(f['Credited Qty']), paid: num(f.Paid), amount: num(f.Amount), orderLineId: gFirst(f['Order Line']),
docDate: ownDate || (linked ? linked.docDate : ''), invoices, creditNotes: gList(f['Credit Note']),
};
}
/**
* job: {restaurant, baseId, invoiceId}
* recs: {docs, lines, items, suppliers, orderLines, credits, settings}  (Airtable records)
* Returns {skip?, docType, matchStatus, invoiceUpdates, lineUpdates, creditUpserts, creditUpdates, alert, priceCheck, rerun}
*/
function planMatch(job, recs, nowIso, pageBase) {
const now = nowIso || new Date().toISOString();
const today = now.slice(0, 10);
const out = { docType: '', matchStatus: '', invoiceUpdates: [], lineUpdates: [], creditUpserts: [], creditUpdates: [], alert: '', priceCheck: false, rerun: [], issues: [] };
const docs = (recs.docs || []).map(docModel);
const docById = {}; docs.forEach(d => { docById[d.id] = d; });
const doc = docById[job.invoiceId];
if (!doc) return Object.assign(out, { skip: 'המסמך לא נמצא' });
out.docType = doc.docType;
if (!isApproved(doc)) return Object.assign(out, { skip: 'המסמך לא מאושר (' + doc.status + ')' });
const lines = (recs.lines || []).map(lineModel);
const linesOf = id => lines.filter(l => l.docId === id).sort((a, b) => (a.lineNo || 0) - (b.lineNo || 0));
const items = itemsMap(recs.items || []);
const settingsF = recs.settings || {};
const settings = { produceTolerancePct: num(settingsF['Produce Tolerance %']), unbilledDays: num(settingsF['Unbilled Days']) };
const supRec = (recs.suppliers || []).find(s => s.id === doc.supplierId);
const supplierName = supRec ? (supRec.fields.Supplier || '') : '';
const supplierCategory = supRec ? gSel(supRec.fields.Category) : '';
const ctx = { items, supplierCategory, settings };
const credits = (recs.credits || []).map(r => creditModel(r, docById));
const creditByKey = {}; credits.forEach(c => { if (c.key) creditByKey[c.key] = c; });
const supplierDocs = docs.filter(d => d.supplierId && d.supplierId === doc.supplierId);
const docLabel = (R2D_DOC_HE[doc.docType] || 'מסמך') + ' ' + doc.docNumber;
const invUpdate = { id: doc.id, 'Matched At': now };
out.invoiceUpdates.push(invUpdate);
const isInvoiceType = t => t === 'Tax Invoice' || t === 'Tax Invoice Receipt';
const touchedByInvoice = c => c.invoices.some(id => docById[id] && isInvoiceType(docById[id].docType));
const finish = (status, issues) => {
out.matchStatus = status;
out.issues = issues;
if (status) invUpdate['Match Status'] = status;
invUpdate['Match Issues'] = issues.join('\n');
if (R2D_ALERT.includes(status)) {
const link = pageBase && doc.token ? pageBase + encodeURIComponent(job.restaurant || '') + '?id=' + doc.id + '&t=' + doc.token : '';
out.alert = '<b>התאמת מסמכים – ' + gEsc(supplierName) + ', ' + gEsc(docLabel) + '</b>\n' + gEsc(R2D_STATUS_HE[status] || status) +
(issues.length ? '\n' + issues.slice(0, 12).map(i => '• ' + gEsc(i)).join('\n') : '') +
(link ? '\n\n<a href="' + gEsc(link) + '">לדף המסמך</a>' : '');
}
return out;
};
if (doc.docType === 'Delivery Note') {
out.priceCheck = true;
const issues = [];
let wanted = [];
if (doc.orderId) {
const oLines = (recs.orderLines || []).filter(r => gFirst(r.fields.Order) === doc.orderId && gFirst(r.fields.Item))
.map(r => ({ id: r.id, itemId: gFirst(r.fields.Item), finalPacks: num(r.fields['Final Packs']) }));
const orderNotes = supplierDocs.filter(d => d.docType === 'Delivery Note' && isApproved(d) && d.orderId === doc.orderId);
const noteLines = [].concat(...orderNotes.map(n => linesOf(n.id)));
const s = shortagesForOrder(oLines, noteLines, ctx);
issues.push(...s.issues);
const lastDate = orderNotes.map(n => n.docDate).sort().pop() || doc.docDate;
wanted = s.requests.map(r => Object.assign(r, { docDate: lastDate }));
} else {
wanted = shortagesWithoutOrder({ lines: linesOf(doc.id) }, ctx).map(r => Object.assign(r, { docDate: doc.docDate }));
}
for (const r of wanted) {
const ex = creditByKey[r.key];
if (ex && (['Credited', 'Dropped'].includes(ex.status) || touchedByInvoice(ex))) continue; // never overwrite a closed or invoiced request
if (r.qty <= EPS) {
if (ex && OPEN_STATUSES.includes(ex.status)) out.creditUpserts.push({ Key: r.key, Status: 'Dropped', Note: 'החוסר התקבל בתעודה ' + doc.docNumber });
continue;
}
const paid = ex && ex.paid !== null ? ex.paid : (items[r.itemId] ? items[r.itemId].currentCost : null);
const row = { Key: r.key, Reason: 'Shortage', Supplier: [doc.supplierId], Item: [r.itemId], Invoice: [doc.id], 'Doc Date': r.docDate || null,
Qty: r.qty, Paid: paid, Expected: 0, Amount: paid === null ? null : r2(paid * r.qty) };
if (r.orderLineId) row['Order Line'] = [r.orderLineId];
if (!ex) row.Status = 'Open';
const it = items[r.itemId] || {};
row.Note = 'חסר ' + fmt(r.qty) + ' ' + (it.countUnit || '') + ' ' + (it.name || '') + ' בתעודה ' + doc.docNumber + (paid === null ? '' : '. מחיר לפי העלות הנוכחית עד שתגיע חשבונית');
out.creditUpserts.push(row);
}
invUpdate['Match Status'] = doc.billedBy.length ? (doc.billedBy.length > 1 ? 'Billed Twice' : 'Billed') : 'Not Billed';
const nr = normDocNumber(doc.docNumber);
out.rerun = supplierDocs.filter(d => isInvoiceType(d.docType) && isApproved(d) && d.id !== doc.id &&
parseDocNumbers(d.deliveryNoteNumbersRead).includes(nr) && (!d.matchedAt || d.matchStatus === 'Missing Notes')).map(d => d.id);
out.matchStatus = invUpdate['Match Status'];
invUpdate['Match Issues'] = issues.join('\n');
out.issues = issues;
return out;
}
if (isInvoiceType(doc.docType)) {
out.priceCheck = true;
const usesNotes = supplierUsesNotes(supplierDocs, doc.docDate || today);
if (!usesNotes) return finish('No Notes', []);
const toNote = d => ({ id: d.id, supplierId: d.supplierId, docNumber: d.docNumber, docDate: d.docDate, status: d.status, billedBy: d.billedBy, orderId: d.orderId, lines: linesOf(d.id) });
const candidates = supplierDocs.filter(d => d.docType === 'Delivery Note' && isApproved(d)).map(toNote);
const inv = { id: doc.id, supplierId: doc.supplierId, docDate: doc.docDate, docNumber: doc.docNumber, subtotal: doc.subtotal,
deliveryNoteNumbersRead: doc.deliveryNoteNumbersRead, lines: linesOf(doc.id) };
const found = findDeliveryNotes(inv, candidates, items);
const notes = candidates.filter(n => found.notes.includes(n.id));
invUpdate['Covers Delivery Notes'] = found.notes;
for (const d of supplierDocs) {
if (d.docType === 'Delivery Note' && d.billedBy.includes(doc.id) && !found.notes.includes(d.id)) {
const others = d.billedBy.filter(id => id !== doc.id);
out.invoiceUpdates.push({ id: d.id, 'Match Status': others.length ? (others.length > 1 ? 'Billed Twice' : 'Billed') : 'Not Billed' });
}
}
if (found.method === 'none') return finish('Missing Notes', [found.reason || 'לא נמצאו תעודות משלוח לחשבונית']);
const twice = new Set(found.billedTwice.map(b => b.noteId));
for (const n of notes) out.invoiceUpdates.push({ id: n.id, 'Match Status': twice.has(n.id) ? 'Billed Twice' : 'Billed' });
const orders = orderIdsOfNotes(notes);
if (orders.length === 1) invUpdate.Order = orders;
if (found.missingNumbers.length) {
return finish('Missing Notes', ['תעודות שמודפסות בחשבונית ולא נמצאו במערכת: ' + found.missingNumbers.join(', ') + '. לבקש עותק או לצלם אותן.']);
}
if (found.billedTwice.length) {
return finish('Billed Twice', found.billedTwice.map(b => 'תעודה ' + b.docNumber + ' כבר חויבה בחשבונית ' +
b.otherInvoices.map(id => docById[id] ? docById[id].docNumber : id).join(', ')));
}
const cmp = compareInvoice(inv, notes, ctx);
const issues = cmp.issues.slice();
if (found.method === 'amount') issues.unshift('הותאם לפי סכום (' + notes.map(n => n.docNumber).join(', ') + '), לבדוק');
const lineById = {}; inv.lines.forEach(l => { lineById[l.id] = l; });
for (const u of cmp.lineUpdates) {
const keep = ((lineById[u.lineId] || {}).issues || []).filter(i => !R2D_ISSUES.includes(i));
out.lineUpdates.push({ id: u.lineId, 'Delivered Qty': u.deliveredQty, 'Billed vs Delivered': u.billedVsDelivered, Issue: u.issue ? keep.concat(u.issue) : keep });
}
const noteLineIds = new Set([].concat(...notes.map(n => n.lines.map(l => l.id))));
const orderLineIds = new Set((recs.orderLines || []).filter(r => orders.includes(gFirst(r.fields.Order))).map(r => r.id));
const shortages = credits.filter(c => c.reason === 'Shortage' && OPEN_STATUSES.includes(c.status) &&
((c.orderLineId && orderLineIds.has(c.orderLineId)) || (c.key.startsWith('short|line|') && noteLineIds.has(c.key.slice(11)))));
const ca = creditsAfterInvoice(cmp.results, shortages, inv);
const byId = {}; credits.forEach(c => { byId[c.id] = c; });
for (const u of ca.updates) {
const c = byId[u.id];
if (u.status === 'Dropped') { out.creditUpdates.push({ id: u.id, Status: 'Dropped', Note: u.note }); continue; }
const paid = u.paid === null || u.paid === undefined ? c.paid : u.paid;
out.creditUpdates.push({ id: u.id, Qty: u.qty, Paid: paid, Expected: 0, Amount: paid === null ? null : r2(paid * u.qty),
Invoice: Array.from(new Set(c.invoices.concat(doc.id))),
        ...(u.paid === null || u.paid === undefined || c.reason !== 'Shortage' ? {} : { Note: 'חסר ' + fmt(u.qty) + ' ' + ((items[c.itemId] || {}).countUnit || '') + ' ' + ((items[c.itemId] || {}).name || '') +
          (c.invoices.map(id => docById[id]).filter(d => d && d.docType === 'Delivery Note').map(d => ' בתעודה ' + d.docNumber).join(',') || '') + '. מחיר לפי חשבונית ' + doc.docNumber }) });
}
const created = new Set();
for (const c of ca.creates) {
const ex = creditByKey[c.key];
created.add(c.key);
if (ex && ['Credited', 'Dropped'].includes(ex.status)) continue;
const it = items[c.itemId] || {};
const row = { Key: c.key, Reason: 'Overbilled', Supplier: [doc.supplierId], Item: [c.itemId], Invoice: [doc.id], 'Doc Date': c.docDate || null,
Qty: c.qty, Paid: c.paid, Expected: 0, Amount: c.paid === null ? null : r2(c.paid * c.qty),
Note: 'חויב ' + fmt(c.qty) + ' ' + (it.countUnit || '') + ' ' + (it.name || '') + ' מעבר למה שהתקבל, חשבונית ' + doc.docNumber };
if (!ex) row.Status = 'Open';
out.creditUpserts.push(row);
}
for (const c of credits) {
if (c.reason === 'Overbilled' && c.status === 'Open' && c.invoices.includes(doc.id) && !created.has(c.key)) {
out.creditUpdates.push({ id: c.id, Status: 'Dropped', Note: 'בבדיקה חוזרת של חשבונית ' + doc.docNumber + ' אין פער' });
}
}
return finish(cmp.matchStatus, issues);
}
if (doc.docType === 'Credit Note') {
const cn = { id: doc.id, docDate: doc.docDate, creditPeriodRead: doc.creditPeriodRead,
lines: linesOf(doc.id).map(l => ({ id: l.id, itemId: l.itemId, description: l.description || (items[l.itemId] || {}).name,
qty: l.itemId ? toCount(l.qty, l.unit, items[l.itemId]) : null, amount: l.lineTotal })) };
const reqs = credits.filter(c => c.supplierId === doc.supplierId);
const a = allocateCredit(cn, reqs);
const byId = {}; reqs.forEach(c => { byId[c.id] = c; });
for (const u of a.updates) {
const c = byId[u.id];
const row = { id: u.id, Status: u.status, 'Credit Note': Array.from(new Set(c.creditNotes.concat(doc.id))) };
if (u.creditedQty !== null) row['Credited Qty'] = u.creditedQty;
if (u.status === 'Credited') row['Closed At'] = now;
out.creditUpdates.push(row);
}
return finish(a.matchStatus, a.issues);
}
out.priceCheck = true;
return out;
}
const PAGE_PATH = '/webhook/YOUR_REVIEW_PAGE_WEBHOOK_ID/pilot-invoice/';
const job = $('Loop Invoices').first().json;
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const settings = ($('Get Settings').all().map(i => i.json).find(r => r && r.fields) || {}).fields || {};
const base = String(settings['n8n Base URL'] || '').trim().replace(/\/+$/, '');
const o = planMatch(job, {
docs: all('Get Documents'), lines: all('Get Lines'), items: all('Get Items'), suppliers: all('Get Suppliers'),
orderLines: all('Get Order Lines'), credits: all('Get Credits'), settings,
}, new Date().toISOString(), base ? base + PAGE_PATH : '');
return [{ json: Object.assign({ restaurant: job.restaurant, baseId: job.baseId, invoiceId: job.invoiceId, chatId: String(settings['Alert Chat ID'] || '').trim() }, o) }];
