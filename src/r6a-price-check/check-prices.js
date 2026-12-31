// R6a – price check of one approved document. Logic from price_core.js (test_price.js) + glue (test_r6a_glue.js).
// R6 – Price control core logic (pure functions, no I/O).
// Used by n8n Code nodes in R6a (Price Check) and R6c (Weekly Summary).
// All prices are before VAT. "Count unit" = Items.Count Unit.


const DEFAULTS = {
  tolerancePct: 3,          // Fixed item, no agreed price: alert above median by more than this
  agreedTolerancePct: 0.5,  // Agreed price: rounding allowance before it counts as overcharge
  fixedLookbackDays: 120,   // Fixed item: history window
  fixedPoints: 3,           // Fixed item: median of the last N prices
  rangeWindowDays: 42,      // Volatile item: window for the inferred range
  rangeMinPoints: 4,        // Volatile item: points needed for an inferred range
  rangeMarginPct: 5,        // Volatile item: margin above the inferred max before alerting
  learningTolerancePct: 15, // Volatile item with too little history
  volatileCvPct: 10,        // Suggest Volatile when price CV over 56 days is above this
  volatileWindowDays: 56,
  volatileMinPoints: 5,
  monthDays: 30,
};

const VOLATILE_CATEGORIES = ['ירקות ופירות', 'דגים'];

// ---------- units ----------

function norm(s) {
  return String(s == null ? '' : s)
    .replace(/[״“”"]/g, '"')
    .replace(/[׳’‘']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const BASE_UNITS = [
  { re: /^(ק"ג|קג|ק'ג|קילו|קילוגרם|kg)$/i, base: 'ק"ג', mult: 1 },
  { re: /^(גרם|גר'|גר|ג'|g)$/i, base: 'ק"ג', mult: 0.001 },
  { re: /^(ליטר|ל'|ל|lt|l)$/i, base: 'ליטר', mult: 1 },
  { re: /^(מ"ל|מל|ml)$/i, base: 'ליטר', mult: 0.001 },
  { re: /^(יחידה|יחידות|יח'|יח|unit|pcs)$/i, base: 'יחידה', mult: 1 },
];

const PACK_WORDS = {
  'ארגז': 'ארגז', 'ארגזים': 'ארגז',
  'קרטון': 'קרטון', 'קרטונים': 'קרטון', "קרט'": 'קרטון', 'קרט': 'קרטון',
  'שק': 'שק', 'שקים': 'שק',
  'חבילה': 'חבילה', 'חבילות': 'חבילה',
  'מגש': 'מגש', 'מגשים': 'מגש',
  'פח': 'פח', 'פחים': 'פח',
  'בקבוק': 'בקבוק', 'בקבוקים': 'בקבוק',
};

function baseUnit(word) {
  const w = norm(word);
  for (const u of BASE_UNITS) if (u.re.test(w)) return { base: u.base, mult: u.mult };
  return null;
}

function packWord(word) {
  const w = norm(word);
  return PACK_WORDS[w] || null;
}

// "ק"ג" -> {base}; "שק 10 ק"ג" -> {pack:'שק', size:10, base}; "4X5 ליטר" -> {size:20, base}; "ארגז" -> {pack}
function parseUnit(text) {
  const t = norm(text);
  if (!t) return { empty: true };
  const b = baseUnit(t);
  if (b) return { base: b.base, size: b.mult };
  const p = packWord(t);
  if (p) return { pack: p };
  // optional pack word, then "AxB" or "N", then base unit
  const m = t.match(/^(?:(\S+)\s+)?(\d+(?:\.\d+)?)\s*(?:[xX×*]\s*(\d+(?:\.\d+)?))?\s*(\S+)$/);
  if (m) {
    const pw = m[1] ? packWord(m[1]) : null;
    if (m[1] && !pw) return { unknown: t };
    const bu = baseUnit(m[4]);
    if (!bu) return { unknown: t };
    const size = (m[3] ? Number(m[2]) * Number(m[3]) : Number(m[2])) * bu.mult;
    return { pack: pw || null, size, base: bu.base };
  }
  return { unknown: t };
}

// How many count units are in ONE document unit. Returns {factor} or {factor:null, reason}.
function unitFactor(unitText, item) {
  const countUnit = norm(item.countUnit);
  const countBase = baseUnit(countUnit);
  const countIsPack = !countBase && !!packWord(countUnit);
  const packName = packWord(item.packName) || norm(item.packName) || null;
  const packSize = Number(item.packSize) > 0 ? Number(item.packSize) : null;
  const u = parseUnit(unitText);

  if (u.empty) {
    if (!packSize || packSize === 1) return { factor: 1, note: 'בלי יחידה במסמך, הונח ' + countUnit };
    return { factor: null, reason: 'אין יחידה במסמך, ולא ברור אם המחיר ל' + countUnit + ' או ל' + (item.packName || 'אריזה') };
  }
  if (u.unknown) return { factor: null, reason: 'יחידה לא מוכרת: ' + u.unknown };

  // base unit in the document (kg, gram, liter, unit), possibly with an embedded size
  if (u.base && !u.pack) {
    if (countBase && countBase.base === u.base) return { factor: u.size / countBase.mult };
    return { factor: null, reason: 'יחידה ' + norm(unitText) + ' לא מתאימה ליחידת הספירה ' + countUnit };
  }
  // pack with embedded size, e.g. "שק 10 ק"ג"
  if (u.pack && u.size) {
    if (countBase && countBase.base === u.base) return { factor: u.size / countBase.mult };
    if (countIsPack && packWord(countUnit) === u.pack) return { factor: 1 };
    return { factor: null, reason: 'אריזה ' + norm(unitText) + ' לא מתאימה ליחידת הספירה ' + countUnit };
  }
  // pack word only, e.g. "ארגז"
  if (u.pack) {
    if (countIsPack && packWord(countUnit) === u.pack) return { factor: 1 };
    if (packName && packWord(packName) === u.pack && packSize) return { factor: packSize };
    return { factor: null, reason: 'המחיר ל' + u.pack + ' בלי גודל אריזה ידוע (Pack Size)' };
  }
  return { factor: null, reason: 'יחידה לא מוכרת: ' + norm(unitText) };
}

// ---------- price of a line ----------

function round(n, d) {
  const f = Math.pow(10, d == null ? 2 : d);
  return Math.round(n * f) / f;
}

// Effective price per document unit, after discount. null when the line has no price.
function effectivePrice(line) {
  const qty = Number(line.qty);
  const total = Number(line.lineTotal);
  if (qty > 0 && total > 0) return total / qty;
  const up = Number(line.unitPrice);
  if (!(up > 0)) return null;
  const disc = Number(line.discountPct) || 0; // fraction, 0.1 = 10%
  return up * (1 - (disc > 1 ? disc / 100 : disc));
}

// ---------- reference price ----------

function daysBetween(a, b) {
  return Math.round((new Date(b) - new Date(a)) / 86400000);
}

function median(arr) {
  const s = arr.slice().sort((x, y) => x - y);
  const n = s.length;
  if (!n) return null;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

function priceMode(item) {
  if (item.priceMode === 'Fixed' || item.priceMode === 'Volatile') return item.priceMode;
  return VOLATILE_CATEGORIES.includes(item.supplierCategory) ? 'Volatile' : 'Fixed';
}

// History rows usable as a baseline: priced, before this document, not disputed, not waiting for a decision.
function usableHistory(history, docDate, excludeKey) {
  return (history || []).filter(h =>
    h.key !== excludeKey &&
    h.price > 0 &&
    h.date && h.date <= docDate &&
    !['Unconverted', 'No Price', 'Duplicate'].includes(h.status) &&
    !['Pending', 'Disputed'].includes(h.decision)
  ).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)); // newest first
}

// Returns the reference the paid price is compared to.
function referencePrice(item, history, docDate, opts, excludeKey) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  // 1. agreed price, valid on the document date
  if (Number(item.agreedPrice) > 0 &&
      (!item.agreedSince || item.agreedSince <= docDate) &&
      (!item.agreedUntil || item.agreedUntil >= docDate)) {
    const f = unitFactor(item.agreedUnit || item.countUnit, item);
    if (f.factor) return { type: 'Agreed', ref: item.agreedPrice / f.factor };
    return { type: 'None', note: 'המחיר המוסכם ביחידה שלא מומרת: ' + f.reason };
  }
  const expiredNote = Number(item.agreedPrice) > 0 ? 'המחיר המוסכם לא בתוקף בתאריך המסמך. ' : '';
  // 2. manual range (volatile items)
  if (Number(item.rangeMax) > 0) {
    return { type: 'Range Manual', min: Number(item.rangeMin) || 0, max: Number(item.rangeMax), note: expiredNote || undefined };
  }
  const hist = usableHistory(history, docDate, excludeKey);
  const mode = priceMode(item);
  if (mode === 'Volatile') {
    const win = hist.filter(h => daysBetween(h.date, docDate) <= o.rangeWindowDays);
    if (win.length >= o.rangeMinPoints) {
      const prices = win.map(h => h.price);
      return { type: 'Range Inferred', min: Math.min.apply(null, prices), max: Math.max.apply(null, prices), points: win.length, note: expiredNote || undefined };
    }
    const learn = (win.length ? win : hist.filter(h => daysBetween(h.date, docDate) <= o.fixedLookbackDays)).slice(0, o.fixedPoints);
    if (learn.length) return { type: 'Learning', ref: median(learn.map(h => h.price)), points: learn.length, note: expiredNote || undefined };
    return { type: 'None', note: expiredNote || undefined };
  }
  const recent = hist.filter(h => daysBetween(h.date, docDate) <= o.fixedLookbackDays).slice(0, o.fixedPoints);
  if (recent.length) return { type: 'Median', ref: median(recent.map(h => h.price)), points: recent.length, note: expiredNote || undefined };
  return { type: 'None', note: expiredNote || undefined };
}

// ---------- evaluate one line ----------

// line: {key, qty, unit, unitPrice, discountPct, lineTotal}
// doc:  {date, type}
// item: {id, name, countUnit, packName, packSize, priceMode, supplierCategory, agreedPrice, agreedUnit,
//        agreedSince, agreedUntil, rangeMin, rangeMax, dailyUsage}
// history: [{key, date, price (per count unit), status, decision}]
function evaluateLine(line, doc, item, history, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  const out = { key: line.key, docDate: doc.date, unitRead: norm(line.unit) };
  const eff = effectivePrice(line);
  if (eff == null) return Object.assign(out, { status: 'No Price', decision: 'Auto', note: 'אין מחיר בשורה' });

  const f = unitFactor(line.unit, item);
  if (!f.factor) return Object.assign(out, { status: 'Unconverted', decision: 'Auto', note: f.reason });
  out.factor = f.factor;
  out.qty = round(Number(line.qty) * f.factor, 3);
  out.paid = round(eff / f.factor, 4);
  const notes = [];
  if (f.note) notes.push(f.note);

  const r = referencePrice(item, history, doc.date, o, line.key);
  out.refType = r.type;
  if (r.note) notes.push(r.note);
  const usage = Number(item.dailyUsage) > 0 ? Number(item.dailyUsage) : 0;
  const impact = d => (usage ? round(d * usage * o.monthDays, 0) : null);
  const unitLabel = '₪/' + norm(item.countUnit);

  if (r.type === 'Agreed') {
    out.ref = round(r.ref, 4);
    out.diffPct = round((out.paid - r.ref) / r.ref * 100, 1);
    if (out.paid > r.ref * (1 + o.agreedTolerancePct / 100)) {
      out.status = 'Above Agreed';
      out.decision = 'Disputed';
      out.credit = round((out.paid - r.ref) * out.qty, 2);
      out.monthlyImpact = impact(out.paid - r.ref);
      notes.push('שולם ' + fmt(out.paid) + ' ' + unitLabel + ', מוסכם ' + fmt(r.ref) + '. זיכוי לבקש: ' + fmt(out.credit) + ' ₪');
    } else if (out.paid < r.ref * (1 - o.agreedTolerancePct / 100)) {
      out.status = 'Below Agreed';
      out.decision = 'Auto';
      notes.push('נמוך מהמחיר המוסכם (' + fmt(r.ref) + ')');
    } else {
      out.status = 'OK';
      out.decision = 'Auto';
    }
  } else if (r.type === 'Range Manual' || r.type === 'Range Inferred') {
    const margin = r.type === 'Range Inferred' ? o.rangeMarginPct / 100 : 0;
    out.rangeMin = round(r.min, 4);
    out.rangeMax = round(r.max, 4);
    out.ref = out.rangeMax;
    const top = r.max * (1 + margin);
    out.diffPct = round((out.paid - r.max) / r.max * 100, 1);
    const rangeText = fmt(r.min) + ' עד ' + fmt(r.max) + ' ' + unitLabel + (r.type === 'Range Inferred' ? ' (' + r.points + ' מחירים ב-' + o.rangeWindowDays + ' יום)' : ' (טווח מוסכם)');
    if (out.paid > top) {
      out.status = 'Above Range';
      out.decision = 'Pending';
      out.monthlyImpact = impact(out.paid - r.max);
      notes.push('מעל הטווח ' + rangeText);
    } else if (out.paid < r.min * (1 - margin)) {
      out.status = 'Below Range';
      out.decision = 'Auto';
      notes.push('מתחת לטווח ' + rangeText);
    } else {
      out.status = 'OK';
      out.decision = 'Auto';
    }
  } else if (r.type === 'Median' || r.type === 'Learning') {
    const tol = (r.type === 'Learning' ? o.learningTolerancePct : o.tolerancePct) / 100;
    out.ref = round(r.ref, 4);
    out.diffPct = round((out.paid - r.ref) / r.ref * 100, 1);
    const basis = r.type === 'Median' ? 'חציון ' + r.points + ' המחירים האחרונים' : 'עדיין לומד טווח (' + r.points + ' מחירים)';
    if (out.paid > r.ref * (1 + tol)) {
      out.status = 'Increase';
      out.decision = 'Pending';
      out.monthlyImpact = impact(out.paid - r.ref);
      notes.push('עלייה של ' + out.diffPct + '% מול ' + fmt(r.ref) + ' ' + unitLabel + ' (' + basis + ')');
    } else if (out.paid < r.ref * (1 - tol)) {
      out.status = 'Decrease';
      out.decision = 'Auto';
      notes.push('ירידה של ' + Math.abs(out.diffPct) + '% מול ' + fmt(r.ref) + ' ' + unitLabel);
    } else {
      out.status = 'OK';
      out.decision = 'Auto';
    }
  } else {
    out.status = 'New';
    out.decision = 'Auto';
    notes.push('מחיר ראשון לפריט');
  }
  out.note = notes.join('. ');
  return out;
}

function fmt(n) {
  return (Math.round(n * 100) / 100).toString();
}

// ---------- duplicates between documents of the same delivery ----------

const DOC_PRIORITY = { 'Tax Invoice': 3, 'Tax Invoice Receipt': 3, 'Delivery Note': 2 };

// One price per delivery and item. Key = supplierId|orderId|itemId when the document is matched to an order,
// otherwise the line id. The tax invoice wins over the delivery note.
function priceKey(supplierId, orderId, itemId, lineId) {
  return orderId ? supplierId + '|' + orderId + '|' + itemId : 'line|' + lineId;
}

// existing: the Price Log row already written under this key (or null). Returns 'write' | 'skip'.
function shouldWrite(existing, docType, lineId) {
  if (!existing) return 'write';
  if (existing.lineId === lineId) return 'write'; // same line, re-run
  const a = DOC_PRIORITY[existing.docType] || 1;
  const b = DOC_PRIORITY[docType] || 1;
  return b >= a ? 'write' : 'skip';
}

// ---------- mode suggestion ----------

function suggestMode(item, history, today, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  // Only items whose mode was never set by a person (empty Price Mode, default Fixed by category).
  if (item.priceMode || priceMode(item) === 'Volatile') return null;
  const win = usableHistory(history, today).filter(h => daysBetween(h.date, today) <= o.volatileWindowDays);
  if (win.length < o.volatileMinPoints) return null;
  const p = win.map(h => h.price);
  const mean = p.reduce((s, x) => s + x, 0) / p.length;
  const sd = Math.sqrt(p.reduce((s, x) => s + (x - mean) * (x - mean), 0) / p.length);
  const cv = sd / mean * 100;
  if (cv > o.volatileCvPct) return { suggest: 'Volatile', cvPct: round(cv, 1), points: p.length };
  return null;
}

// ---------- supplier message for open credits ----------

function creditMessage(businessName, supplierName, credits) {
  const lines = credits.map(c =>
    '• ' + c.itemName + ', ' + (c.docLabel || '') + ': ' + fmt(c.qty) + ' ' + c.unit +
    ', חויב ' + fmt(c.paid) + ' במקום ' + fmt(c.expected) + ' = ' + fmt(c.amount) + ' ₪');
  const total = credits.reduce((s, c) => s + c.amount, 0);
  return 'שלום ' + supplierName + ',\n' +
    'במסמכים האחרונים חויבנו מעל המחיר שסוכם:\n' + lines.join('\n') +
    '\nסה"כ לזיכוי: ' + fmt(round(total, 2)) + ' ₪ (לפני מע"מ).\n' +
    'נשמח לתעודת זיכוי. תודה, ' + businessName;
}

// ---------- reading sanity check (R2a) ----------

// Used by R2a before approval. Not a price control: only catches prices so far from the current cost that
// the document was probably misread (decimal point, price per box read as per kg). Normal increases are R6's job.
// Returns null when there is nothing to compare, otherwise {suspect, ratio, paid, ref, note}.
const READING_LIMITS = { Fixed: 1.5, Volatile: 2 };
function readingCheck(line, item) {
  const ref = Number(item.currentCost);
  if (!(ref > 0)) return null;
  const eff = effectivePrice(line);
  if (eff == null) return null;
  const f = unitFactor(line.unit, item);
  if (!f.factor) return null;
  const paid = eff / f.factor;
  const ratio = paid / ref;
  const lim = READING_LIMITS[priceMode(item)];
  const suspect = ratio > lim || ratio < 1 / lim;
  return {
    suspect, ratio: round(ratio, 2), paid: round(paid, 4), ref: round(ref, 4),
    note: suspect ? 'מחיר חשוד, אולי טעות קריאה: ' + fmt(paid) + ' ₪/' + norm(item.countUnit) + ' מול ' + fmt(ref) + ' בעלות הנוכחית (פי ' + round(ratio, 2) + ')' : null,
  };
}

// R6a glue: Airtable records -> price_core -> rows to write. Pasted into the Code node after price_core.
const OK_DOC_STATUSES = ['Approved', 'Auto Approved', 'Exported'];
const DOC_HE = { 'Tax Invoice': 'חשבונית מס', 'Delivery Note': 'תעודת משלוח', Receipt: 'קבלה', 'Tax Invoice Receipt': 'חשבונית מס/קבלה', Other: 'מסמך' };
const STATUS_HE = { 'Above Agreed': 'מעל המחיר המוסכם', Increase: 'עלייה', 'Above Range': 'מעל הטווח' };
const ALERT_STATUSES = ['Above Agreed', 'Increase', 'Above Range'];

const selName = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v.name : (v || '');
const first = v => (Array.isArray(v) ? v[0] : v) || '';
const numOrNull = v => (v === null || v === undefined || v === '' || !isFinite(Number(v))) ? null : Number(v);
const escHtml = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const d10 = s => String(s || '').slice(0, 10);

function itemModel(rec, supplierById) {
  const f = rec.fields || {};
  const sup = supplierById[first(f.Supplier)];
  return {
    id: rec.id, name: f.Item || '', countUnit: selName(f['Count Unit']), packName: f['Pack Name'] || '', packSize: numOrNull(f['Pack Size']),
    priceMode: selName(f['Price Mode']) || '', supplierCategory: sup ? selName(sup.fields.Category) : '',
    agreedPrice: numOrNull(f['Agreed Price']), agreedUnit: f['Agreed Unit'] || '', agreedSince: d10(f['Agreed Since']), agreedUntil: d10(f['Agreed Until']),
    rangeMin: numOrNull(f['Range Min']), rangeMax: numOrNull(f['Range Max']), dailyUsage: numOrNull(f['Daily Usage']),
    currentCostDate: d10(f['Current Cost Date']),
  };
}

function historyOf(logRecs) {
  return logRecs.map(r => ({
    key: r.fields.Key, itemId: first(r.fields.Item), date: d10(r.fields['Doc Date']), price: numOrNull(r.fields.Paid),
    status: selName(r.fields.Status), decision: selName(r.fields.Decision),
  }));
}

/**
 * job: {restaurant, baseId, invoiceId}. Returns what to write for one document.
 * Skips documents that are not approved (R2c also calls this after a rejection).
 */
function checkInvoice(job, invoiceRecs, lineRecs, itemRecs, supplierRecs, logRecs, creditRecs, settings, nowIso, pageLink) {
  const inv = invoiceRecs.find(r => r.id === job.invoiceId);
  const empty = { priced: false, logRows: [], credits: [], itemUpdates: [], invoiceUpdates: [], alert: '', summary: {} };
  if (!inv) return Object.assign(empty, { skip: 'המסמך לא נמצא' });
  const f = inv.fields;
  const status = selName(f.Status);
  if (!OK_DOC_STATUSES.includes(status)) return Object.assign(empty, { skip: 'המסמך לא מאושר (' + status + ')' });

  const supplierById = {};
  for (const s of supplierRecs) supplierById[s.id] = s;
  const itemById = {};
  for (const r of itemRecs) itemById[r.id] = itemModel(r, supplierById);

  const supplierId = first(f.Supplier);
  const supplierName = supplierById[supplierId] ? supplierById[supplierId].fields.Supplier : (f['Supplier Name Read'] || '');
  const orderId = first(f.Order);
  const docType = selName(f['Doc Type']);
  const doc = { date: d10(f['Doc Date']), type: docType };
  const docLabel = (DOC_HE[docType] || 'מסמך') + ' ' + (f['Doc Number'] || '');
  const tol = numOrNull(settings['Price Tolerance %']);
  const opts = tol != null ? { tolerancePct: tol } : {};

  const history = historyOf(logRecs);
  const logByKey = {};
  for (const r of logRecs) if (r.fields.Key) logByKey[r.fields.Key] = r;
  const creditByKey = {};
  for (const c of creditRecs) if (c.fields.Key) creditByKey[c.fields.Key] = c;

  const lines = lineRecs.filter(l => first(l.fields.Invoice) === inv.id && first(l.fields.Item))
    .sort((a, b) => (Number(a.fields['Line No']) || 0) - (Number(b.fields['Line No']) || 0));

  const out = { priced: true, logRows: [], credits: [], itemUpdates: [], invoiceUpdates: [{ id: inv.id, 'Priced At': nowIso }], alert: '',
    summary: { lines: lines.length, written: 0, skipped: 0, statuses: {} } };
  const costByItem = {};
  const alerts = [];

  for (const l of lines) {
    const lf = l.fields;
    const item = itemById[first(lf.Item)];
    if (!item) { out.summary.skipped++; continue; }
    const key = priceKey(supplierId, orderId, item.id, l.id);
    const existing = logByKey[key];
    const ex = existing ? { lineId: first(existing.fields['Invoice Line']), docType: existing.fields['Doc Type'] || '' } : null;
    if (shouldWrite(ex, docType, l.id) === 'skip') { out.summary.skipped++; continue; }

    const r = evaluateLine({ key, qty: lf.Qty, unit: lf.Unit, unitPrice: lf['Unit Price'], discountPct: lf['Discount %'], lineTotal: lf['Line Total'] },
      doc, item, history.filter(h => h.itemId === item.id), opts);

    // A person's decision on the same line survives a re-run when the result did not change.
    let decision = r.decision;
    if (existing && ex.lineId === l.id && selName(existing.fields.Status) === r.status && ['Accepted', 'Disputed'].includes(selName(existing.fields.Decision))) {
      decision = selName(existing.fields.Decision);
    }

    out.logRows.push({
      Key: key, Item: [item.id], Supplier: supplierId ? [supplierId] : [], Invoice: [inv.id], 'Invoice Line': [l.id],
      'Doc Date': doc.date || null, 'Doc Type': docType, Qty: r.qty ?? null, 'Unit Read': r.unitRead || '', Factor: r.factor ?? null,
      Paid: r.paid ?? null, 'Reference Type': r.refType || null, Reference: r.ref ?? null, 'Range Min': r.rangeMin ?? null, 'Range Max': r.rangeMax ?? null,
      'Diff %': r.diffPct ?? null, Status: r.status, Decision: decision, 'Monthly Impact': r.monthlyImpact ?? null, Note: r.note || '', 'Run At': nowIso,
    });
    out.summary.written++;
    out.summary.statuses[r.status] = (out.summary.statuses[r.status] || 0) + 1;

    if (r.status === 'Above Agreed') {
      const c = creditByKey[key];
      const cStatus = c ? selName(c.fields.Status) : '';
      if (!c || cStatus === 'Open') {
        out.credits.push({ Key: key, Supplier: supplierId ? [supplierId] : [], Item: [item.id], Invoice: [inv.id], Qty: r.qty, Paid: r.paid, Expected: r.ref,
          Amount: r.credit, Reason: 'Above Agreed', Status: 'Open' });
      }
    }
    if (r.paid != null && (!item.currentCostDate || doc.date >= item.currentCostDate)) {
      costByItem[item.id] = { id: item.id, 'Current Cost': r.status === 'Above Agreed' ? r.ref : r.paid, 'Current Cost Date': doc.date };
    }
    if (ALERT_STATUSES.includes(r.status)) {
      const unit = '₪/' + item.countUnit;
      const base = r.refType === 'Range Manual' || r.refType === 'Range Inferred' ? 'טווח ' + fmt(r.rangeMin) + ' עד ' + fmt(r.rangeMax) : 'בסיס ' + fmt(r.ref);
      alerts.push('• ' + escHtml(item.name) + ': ' + fmt(r.paid) + ' ' + escHtml(unit) + ' (' + escHtml(base) + ', ' + (STATUS_HE[r.status] || r.status) + ')' +
        (r.monthlyImpact ? ', ' + r.monthlyImpact + ' ₪ לחודש' : '') + (r.credit ? ', זיכוי ' + fmt(r.credit) + ' ₪' : ''));
    }
  }
  out.itemUpdates = Object.values(costByItem);
  if (alerts.length) {
    out.alert = '<b>מחירים – ' + escHtml(supplierName) + ', ' + escHtml(docLabel) + '</b>\n' + alerts.join('\n') +
      (pageLink ? '\n\n<a href="' + escHtml(pageLink) + '">לדף המחירים</a>' : '');
  }
  return out;
}

// R6b page. A webhook with a path parameter is served under its webhookId (node "Price Page" in R6b).
const PAGE_PATH = '/webhook/YOUR_PRICE_PAGE_WEBHOOK_ID/pilot-prices/';
const job = $('Loop Invoices').first().json;
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const settings = $('Get Settings').first().json.fields || {};
const base = String(settings['n8n Base URL'] || '').replace(/\/+$/, '');
const link = base && settings['Price Token'] ? base + PAGE_PATH + encodeURIComponent(job.restaurant || '') + '?t=' + settings['Price Token'] : '';
const o = checkInvoice(job, all('Get Invoice'), all('Get Lines'), all('Get Items'), all('Get Suppliers'), all('Get Price Log'), all('Get Credits'),
  settings, new Date().toISOString(), link);
return [{ json: Object.assign({ restaurant: job.restaurant, invoiceId: job.invoiceId, chatId: String(settings['Alert Chat ID'] || '') }, o) }];
