// R6c – weekly price summary for one restaurant. Logic from price_core.js (test_price.js) + glue (test_r6c.js).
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
    const rangeText = fmt(r.min) + '–' + fmt(r.max) + ' ' + unitLabel + (r.type === 'Range Inferred' ? ' (' + r.points + ' מחירים ב-' + o.rangeWindowDays + ' יום)' : ' (טווח מוסכם)');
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

// R6c glue: weekly price summary for one restaurant (Telegram HTML). Pasted into the Code node after price_core.
const sn = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v.name : (v || '');
const fst = v => (Array.isArray(v) ? v[0] : v) || '';
const nn = v => (v === null || v === undefined || v === '' || !isFinite(Number(v))) ? null : Number(v);
const eh = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ten = s => String(s || '').slice(0, 10);
const money2 = n => '₪' + (Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
const UP = ['Increase', 'Above Range', 'Above Agreed'];
const UP_HE = { Increase: 'עלייה', 'Above Range': 'מעל הטווח', 'Above Agreed': 'מעל המוסכם' };

/**
 * logRecs: Price Log rows (60 days by Doc Date, plus everything checked this week, plus all Pending).
 * Returns { text, empty, counts }.
 */
function weeklySummary(restaurantName, todayIso, logRecs, creditRecs, itemRecs, supplierRecs, pageLink) {
  const weekStart = new Date(Date.parse(todayIso + 'T00:00:00Z') - 7 * 86400000).toISOString().slice(0, 10);
  const sup = {}; for (const s of supplierRecs) sup[s.id] = s.fields || {};
  const items = {};
  for (const r of itemRecs) {
    const f = r.fields || {};
    const s = sup[fst(f.Supplier)];
    items[r.id] = { id: r.id, name: f.Item || '', unit: sn(f['Count Unit']), active: f.Active === true, priceMode: sn(f['Price Mode']),
      supplierCategory: s ? sn(s.Category) : '' };
  }
  const rows = logRecs.map(r => ({ id: r.id, key: r.fields.Key, itemId: fst(r.fields.Item), date: ten(r.fields['Doc Date']), runAt: ten(r.fields['Run At']),
    price: nn(r.fields.Paid), status: sn(r.fields.Status), decision: sn(r.fields.Decision), monthly: nn(r.fields['Monthly Impact']),
    diffPct: nn(r.fields['Diff %']), unitRead: r.fields['Unit Read'] || '', note: r.fields.Note || '' }));
  const thisWeek = r => r.runAt && r.runAt >= weekStart;

  // 1. open credits by supplier
  const bySup = {};
  for (const c of creditRecs) {
    const st = sn(c.fields.Status);
    if (st !== 'Open' && st !== 'Requested') continue;
    const sid = fst(c.fields.Supplier);
    const g = bySup[sid] = bySup[sid] || { name: (sup[sid] || {}).Supplier || 'ספק', open: 0, requested: 0, n: 0 };
    const a = nn(c.fields.Amount) || 0;
    if (st === 'Open') g.open += a; else g.requested += a;
    g.n++;
  }
  const creditGroups = Object.values(bySup).sort((a, b) => (b.open + b.requested) - (a.open + a.requested));
  const creditTotal = creditGroups.reduce((s, g) => s + g.open + g.requested, 0);

  // 2. items waiting for a decision
  const pendingItems = new Set(rows.filter(r => r.decision === 'Pending').map(r => r.itemId));

  // 3. biggest increases this week (one per item, by ₪ per month)
  const ups = {};
  for (const r of rows.filter(r => thisWeek(r) && UP.includes(r.status))) {
    if (!ups[r.itemId] || (r.monthly || 0) > (ups[r.itemId].monthly || 0)) ups[r.itemId] = r;
  }
  const top = Object.values(ups).sort((a, b) => (b.monthly || 0) - (a.monthly || 0)).slice(0, 5);

  // 4. unconverted lines this week
  const unconv = rows.filter(r => thisWeek(r) && r.status === 'Unconverted');

  // 5. Volatile suggestions (the switch itself is manual)
  const sugg = [];
  for (const it of Object.values(items)) {
    if (!it.active) continue;
    const s = suggestMode(it, rows.filter(r => r.itemId === it.id), todayIso);
    if (s) sugg.push({ name: it.name, cv: s.cvPct, points: s.points });
  }

  const empty = !creditGroups.length && !pendingItems.size && !top.length && !unconv.length && !sugg.length;
  const head = '<b>מחירים – סיכום שבועי</b>\n' + eh(restaurantName);
  const link = pageLink ? '\n\n<a href="' + eh(pageLink) + '">לדף המחירים</a>' : '';
  if (empty) return { empty: true, text: head + '\n\nאין חריגות מחיר השבוע.' + link, counts: {} };

  const parts = [head];
  if (creditGroups.length) {
    parts.push('<b>זיכויים פתוחים: ' + money2(creditTotal) + '</b>\n' + creditGroups.map(g =>
      '• ' + eh(g.name) + ': ' + money2(g.open + g.requested) + (g.requested && g.open ? ' (' + money2(g.requested) + ' כבר נשלח)' : g.requested ? ' (נשלח, מחכה לזיכוי)' : ' (עוד לא נשלח)')).join('\n'));
  }
  if (pendingItems.size) parts.push('<b>מחכים להחלטה:</b> ' + pendingItems.size + ' פריטים');
  if (top.length) {
    parts.push('<b>העליות הגדולות השבוע</b>\n' + top.map(r => {
      const it = items[r.itemId] || { name: '?', unit: '' };
      return '• ' + eh(it.name) + ': ' + money2(r.price) + ' ל' + eh(it.unit) + ' (' + (UP_HE[r.status] || r.status) + (r.diffPct != null ? ', ' + (r.diffPct > 0 ? '+' : '') + r.diffPct + '%' : '') + ')' +
        (r.monthly ? ', ' + money2(r.monthly) + ' לחודש' : '');
    }).join('\n'));
  }
  if (unconv.length) {
    parts.push('<b>שורות שלא הומרו (' + unconv.length + ')</b> – לתקן Pack Size או יחידה ב-Items\n' + unconv.slice(0, 8).map(r =>
      '• ' + eh((items[r.itemId] || {}).name || '?') + ': "' + eh(r.unitRead) + '" – ' + eh(r.note)).join('\n') + (unconv.length > 8 ? '\nועוד ' + (unconv.length - 8) + '…' : ''));
  }
  if (sugg.length) {
    parts.push('<b>הצעה לסמן כמחיר משתנה (Volatile)</b>\n' + sugg.map(s => '• ' + eh(s.name) + ' (סטייה ' + s.cv + '% ב-' + s.points + ' מחירים)').join('\n') +
      '\nהמעבר ידני: בדף, לשונית מחירים, סוג מחיר.');
  }
  return { empty: false, text: parts.join('\n\n') + link,
    counts: { credits: creditGroups.length, creditTotal: Math.round(creditTotal * 100) / 100, pending: pendingItems.size, increases: top.length, unconverted: unconv.length, suggestions: sugg.length } };
}

// R6b page. A webhook with a path parameter is served under its webhookId (node "Price Page" in R6b).
const PAGE_PATH = '/webhook/YOUR_PRICE_PAGE_WEBHOOK_ID/pilot-prices/';
const rest = $('Loop Restaurants').first().json.fields || {};
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const settings = $('Get Settings').first().json.fields || {};
const today = $now.setZone('Asia/Jerusalem').toISODate();
const base = String(settings['n8n Base URL'] || '').replace(/\/+$/, '');
const link = base && settings['Price Token'] ? base + PAGE_PATH + encodeURIComponent(rest.Code || '') + '?t=' + settings['Price Token'] : '';
const o = weeklySummary(settings['Business Name'] || rest.Name || rest.Code || '', today, all('Get Price Log'), all('Get Credits'), all('Get Items'), all('Get Suppliers'), link);
return [{ json: Object.assign({ restaurant: rest.Code, chatId: String(settings['Alert Chat ID'] || '') }, o) }];
