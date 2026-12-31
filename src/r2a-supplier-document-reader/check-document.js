// R2a – validation of a supplier document read by the model. Price check = readingCheck (price_core.js, 25/11).
// R2d (16/12): credit notes, Received Qty / Door Note, WhatsApp caption, invoice vs order only for suppliers without delivery notes.
// Pure logic: no n8n globals. The Code node wraps checkDocument().
// Rule: the model only reads. Every number is re-checked here; anything that
// does not add up becomes an Issue and sends the document to a person.

const VAT_RATE = 0.18;          // Israel VAT since 01/2025. Change here if it changes.
// Price: only a reading sanity check against Items.Current Cost (R6), see PC.readingCheck below.
// A normal price increase is R6's job and does not stop Auto Approved.
const MAX_AGE_DAYS = 120;       // older documents are suspicious (old photo re-sent)

const DOC_TYPES = {
  tax_invoice: 'Tax Invoice', delivery_note: 'Delivery Note', receipt: 'Receipt',
  tax_invoice_receipt: 'Tax Invoice Receipt', credit_note: 'Credit Note', other: 'Other',
};
const DOC_TYPES_HE = {
  'Tax Invoice': 'חשבונית מס', 'Delivery Note': 'תעודת משלוח', Receipt: 'קבלה',
  'Tax Invoice Receipt': 'חשבונית מס/קבלה', 'Credit Note': 'תעודת זיכוי', Other: 'מסמך',
};

function norm(s) {
  return String(s || '').replace(/[֑-ׇ]/g, '').replace(/["'״׳.,:;\-–_()/\\]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}
function digits(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  let s = String(v).replace(/[₪\s]/g, '');
  if (/^-?[\d,]+\.\d+$/.test(s) || /^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
  else s = s.replace(',', '.');
  const n = Number(s.replace(/[^\d.\-]/g, ''));
  return s && isFinite(n) ? n : null;
}
function round2(n) { return Math.round(n * 100) / 100; }
function near(a, b, tol) { return Math.abs(a - b) <= tol; }
function fmt(n) { return n == null ? '–' : '₪' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

// Israeli 9-digit business/ID number check digit (same algorithm for ח.פ and ע.מ).
function validTaxId(d) {
  if (!/^\d{5,9}$/.test(d)) return false;
  const s = d.padStart(9, '0');
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let n = Number(s[i]) * ((i % 2) + 1);
    if (n > 9) n -= 9;
    sum += n;
  }
  return sum % 10 === 0;
}

function modelText(j) {
  if (!j) return '';
  if (typeof j === 'string') return j;
  if (Array.isArray(j.content)) return j.content.map(c => (c && c.text) || '').join('\n');
  if (typeof j.content === 'string') return j.content;
  if (typeof j.text === 'string') return j.text;
  if (typeof j.output === 'string') return j.output;
  if (Array.isArray(j.output)) return j.output.map(c => (c && (c.text || (c.content && modelText(c)))) || '').join('\n');
  if (j.message && j.message.content) return modelText(j.message);
  return '';
}
function parseModel(text) {
  const t = String(text || '').replace(/```(?:json)?/gi, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}

function makeToken() {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  let t = '';
  for (let i = 0; i < 24; i++) t += abc[Math.floor(Math.random() * abc.length)];
  return t;
}

// ---- from price_core.js (R6, test_price.js). Copied verbatim; kept in its own scope because
// norm() and fmt() there differ from the ones above. Only readingCheck is used here. ----
const PC = (function () {
const VOLATILE_CATEGORIES = ['ירקות ופירות', 'דגים'];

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

function priceMode(item) {
  if (item.priceMode === 'Fixed' || item.priceMode === 'Volatile') return item.priceMode;
  return VOLATILE_CATEGORIES.includes(item.supplierCategory) ? 'Volatile' : 'Fixed';
}

function fmt(n) {
  return (Math.round(n * 100) / 100).toString();
}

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

return { readingCheck, priceMode };
})();

function selName(v) { return v && typeof v === 'object' ? v.name : (v || ''); }

function parseDate(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 ? d : null;
}

// R2d: a supplier works with delivery notes if it has an approved delivery note in the last 60 days.
// Then its tax invoices are not compared to the order here (R2d compares them to the notes).
const NOTES_WINDOW_DAYS = 60;
function supplierUsesNotes(supplierId, docRecs, now) {
  return (docRecs || []).some(r => {
    const f = r.fields || {};
    const d = parseDate(String(f['Doc Date'] || '').slice(0, 10));
    const age = d ? (now - d) / 86400000 : null;
    return (f.Supplier || []).includes(supplierId) && selName(f['Doc Type']) === 'Delivery Note' &&
      ['Approved', 'Auto Approved', 'Exported'].includes(selName(f.Status)) && age != null && age >= -1.5 && age <= NOTES_WINDOW_DAYS;
  });
}
// delivery_note_numbers from the model (array or text) -> "0045, 0046"
function docNumbersText(v) {
  const arr = Array.isArray(v) ? v : (v == null ? [] : String(v).split(/[\s,;|]+/));
  return Array.from(new Set(arr.map(x => String(x == null ? '' : x).trim()).filter(Boolean))).join(', ');
}
function escHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

// input: { source, sentBy, receivedAt, fileName }
// raw: model node output json (or error json)
// suppliers / items: Airtable records [{id, fields}]
// existingKeys: Dedupe Keys already in Invoices (not Rejected)
// orderRecs / orderLineRecs: approved or sent orders of the last 30 days and their lines
// docRecs: Invoices with Doc Type, Status, Supplier, Doc Date (for supplierUsesNotes)
// input.caption: WhatsApp caption sent with the photo (the model applies it to the lines)
function checkDocument(input, raw, supplierRecs, itemRecs, existingKeys, nowIso, orderRecs, orderLineRecs, docRecs) {
  const now = nowIso ? new Date(nowIso) : new Date();
  const issues = [];
  let checksRun = 0;
  let checksOk = 0;
  function check(ok, msg) { checksRun++; if (ok) checksOk++; else if (msg) issues.push(msg); return ok; }

  const modelError = raw && raw.error ? String(raw.error.message || raw.error).slice(0, 200) : '';
  const text = modelText(raw);
  const doc = modelError ? null : parseModel(text);

  const base = {
    source: input.source || 'Upload', sentBy: input.sentBy || '', receivedAt: input.receivedAt || now.toISOString(),
    token: makeToken(), rawJson: (text || modelError || '').slice(0, 90000),
  };

  if (!doc) {
    const why = modelError ? 'הקריאה האוטומטית נכשלה: ' + modelError : 'לא הצלחתי לקרוא את המסמך (התשובה לא הייתה JSON תקין).';
    return Object.assign(base, {
      status: 'Needs Review', needsPerson: true, docType: 'Other', invoiceName: 'מסמך לא נקרא ' + now.toISOString().slice(0, 16).replace('T', ' '),
      supplierId: null, supplierName: '', supplierNameRead: '', taxIdRead: '', docNumber: '', docDate: null,
      clean: false, subtotal: null, vat: null, total: null, confidence: 0, issues: [why], issuesText: why, dedupeKey: '',
      lines: [], priceUpdates: [], summary: why, orderId: null, orderName: '',
      deliveryNoteNumbersRead: '', creditPeriodRead: '', usesNotes: false, shortages: [], shortageAlert: '',
    });
  }

  const docType = DOC_TYPES[String(doc.doc_type || '').toLowerCase()] || 'Other';
  const isDelivery = docType === 'Delivery Note';
  const isReceipt = docType === 'Receipt';
  const isCredit = docType === 'Credit Note';
  // Credit notes are stored with positive quantities and amounts (some print them with a minus).
  const pos = v => { const n = num(v); return n == null ? null : (isCredit ? Math.abs(n) : n); };

  if (doc.is_supplier_document === false) issues.push('לא נראה כמו מסמך ספק. לבדוק שזו התמונה הנכונה.');
  // A delivery note without prices: empty price fields are 'not printed', not 'unreadable'.
  const noPrices = isDelivery && num(doc.total) == null && num(doc.subtotal) == null;
  const unreadable = (Array.isArray(doc.unreadable_fields) ? doc.unreadable_fields : [])
    .filter(f => f && !(noPrices && /price|total|vat|subtotal|discount/i.test(String(f))));
  if (unreadable.length) issues.push('שדות שלא נקראו בבירור: ' + unreadable.join(', '));

  // ---- supplier ----
  const nameRead = String(doc.supplier_name || '').trim();
  const taxRead = digits(doc.supplier_tax_id);
  if (taxRead) check(validTaxId(taxRead), 'מספר העוסק שנקרא (' + taxRead + ') לא תקין. כנראה טעות קריאה.');
  const suppliers = supplierRecs.map(r => ({
    id: r.id, name: r.fields.Supplier || '', tax: digits(r.fields['Tax ID']), category: selName(r.fields.Category),
    mode: r.fields['Invoice Mode'] || 'Review', key: norm(r.fields.Supplier),
  }));
  let supplier = taxRead ? suppliers.find(s => s.tax && s.tax === taxRead) : null;
  let matchedBy = supplier ? 'tax' : '';
  if (!supplier && nameRead) {
    const n = norm(nameRead);
    const cands = suppliers.filter(s => s.key && (n.includes(s.key) || s.key.includes(n)));
    if (cands.length === 1) { supplier = cands[0]; matchedBy = 'name'; }
  }
  if (!check(!!supplier, 'ספק לא מזוהה: "' + (nameRead || '?') + '"' + (taxRead ? ' (' + taxRead + ')' : '') + '. להוסיף לטבלת Suppliers או לתקן.')) {
    // nothing
  } else if (matchedBy === 'name') {
    if (supplier.tax && taxRead && supplier.tax !== taxRead) issues.push('מספר העוסק במסמך (' + taxRead + ') שונה מהרשום לספק ' + supplier.name + ' (' + supplier.tax + ').');
    else if (!supplier.tax) issues.push('לספק ' + supplier.name + ' אין מספר עוסק במערכת. לאשר שזה הספק ולהוסיף Tax ID.');
  }

  // ---- header fields ----
  const docNumber = String(doc.doc_number == null ? '' : doc.doc_number).trim();
  check(!!docNumber, 'חסר מספר מסמך.');
  const date = parseDate(doc.doc_date);
  if (check(!!date, 'תאריך המסמך לא נקרא.')) {
    const ageDays = (now - date) / 86400000;
    check(ageDays > -1.5, 'תאריך המסמך בעתיד (' + doc.doc_date + ').');
    check(ageDays < MAX_AGE_DAYS, 'המסמך ישן מ-' + MAX_AGE_DAYS + ' יום (' + doc.doc_date + '). אולי נשלח שוב בטעות.');
  }

  const subtotal = pos(doc.subtotal);
  const vat = pos(doc.vat);
  const total = pos(doc.total);
  const docDiscount = num(doc.document_discount) || 0;
  const inclVat = doc.prices_include_vat === true;
  const vatRate = num(doc.vat_rate);

  // ---- lines ----
  const supplierById = {}; suppliers.forEach(s => { supplierById[s.id] = s; });
  const items = itemRecs.map(r => ({
    id: r.id, name: r.fields.Item || '', supplierIds: r.fields.Supplier || [],
    // for PC.readingCheck: Current Cost per count unit, raw pack fields, price mode
    pc: {
      currentCost: num(r.fields['Current Cost']), countUnit: selName(r.fields['Count Unit']), packName: String(r.fields['Pack Name'] || ''),
      packSize: num(r.fields['Pack Size']), priceMode: selName(r.fields['Price Mode']),
      supplierCategory: ((supplierById[(r.fields.Supplier || [])[0]] || {}).category) || '',
    },
    packSize: num(r.fields['Pack Size']) || 1, packName: String(r.fields['Pack Name'] || ''), countUnit: String(r.fields['Count Unit'] || ''),
    keys: [r.fields.Item].concat(String(r.fields.Aliases || '').split('\n')).map(norm).filter(Boolean),
  }));
  const pool = supplier ? items.filter(i => i.supplierIds.includes(supplier.id)) : [];
  function findItem(desc, code) {
    const n = norm(desc);
    if (!n) return null;
    let best = null;
    let bestLen = 0;
    for (const it of pool) {
      for (const k of it.keys) {
        if (k === n) return it;
        if (k.length >= 3 && n.includes(k) && k.length > bestLen) { best = it; bestLen = k.length; }
      }
    }
    return best;
  }

  const rawLines = Array.isArray(doc.lines) ? doc.lines : [];
  const lines = [];
  const priceUpdates = [];
  let sumLines = 0;
  let linesWithTotal = 0;
  const badReceived = [];
  rawLines.forEach((l, idx) => {
    const qty = pos(l.qty);
    const price = pos(l.unit_price);
    const disc = num(l.discount_pct) || 0;
    const lt = pos(l.line_total);
    const lineIssues = [];
    // Delivery note: what arrived at the door (handwritten correction or the caption). null = as printed.
    const received = isDelivery ? num(l.received_qty) : null;
    const doorNote = isDelivery ? String(l.door_note || '').trim().slice(0, 300) : '';
    if (received != null && (received < 0 || (qty != null && received > qty + 1e-9))) badReceived.push(idx + 1);
    else if (received != null && qty != null && received < qty - 1e-9) lineIssues.push('Shortage');
    const desc = String(l.description || '').trim();
    const item = findItem(desc, l.item_code);
    if (!item) lineIssues.push('Unknown item');
    if (lt != null) { sumLines += lt; linesWithTotal++; }
    const pricesExpected = !isDelivery || price != null || lt != null;
    if (qty == null || (pricesExpected && (price == null || lt == null))) {
      lineIssues.push('Low confidence');
    } else if (pricesExpected) {
      const expected = qty * price * (1 - disc / 100);
      const tol = Math.max(0.1, Math.abs(lt) * 0.005);
      if (!check(near(expected, lt, tol))) lineIssues.push('Line sum mismatch');
    }
    // Reading check: price per count unit vs Items.Current Cost. null = nothing to compare.
    const rc = item && !isCredit ? PC.readingCheck({ qty, unit: l.unit, unitPrice: price, discountPct: disc / 100, lineTotal: lt }, item.pc) : null;
    const change = rc ? Math.round((rc.paid / rc.ref - 1) * 1000) / 1000 : null;
    if (rc && rc.suspect) lineIssues.push('Price suspect');
    if (item && price != null && !isCredit) priceUpdates.push({ itemId: item.id, price: round2(price * (1 - disc / 100)) });
    lines.push({
      lineNo: idx + 1, description: desc, itemCode: String(l.item_code || ''), itemId: item ? item.id : null, itemName: item ? item.name : '',
      qty, unit: String(l.unit || ''), unitPrice: price, discountPct: disc ? disc / 100 : null, lineTotal: lt,
      receivedQty: received, doorNote,
      lastUnitPrice: item && item.pc.currentCost > 0 ? item.pc.currentCost : null, priceChange: change, priceNote: rc && rc.suspect ? rc.note : '',
      issues: lineIssues, ordered: '', name: (idx + 1) + '. ' + (item ? item.name : desc || '?'),
    });
  });

  const unknownItems = lines.filter(l => l.issues.includes('Unknown item'));
  if (unknownItems.length) issues.push('פריטים לא מזוהים (' + unknownItems.length + '): ' + unknownItems.map(l => l.description || '?').slice(0, 6).join(', ') + '. להוסיף Alias או לקשר ידנית.');
  const badLines = lines.filter(l => l.issues.includes('Line sum mismatch'));
  if (badLines.length) issues.push('שורות שהחשבון שלהן לא מסתדר (כמות × מחיר ≠ סה"כ): ' + badLines.map(l => l.lineNo).join(', ') + '.');
  const weakLines = lines.filter(l => l.issues.includes('Low confidence'));
  if (weakLines.length) issues.push('שורות עם ערכים חסרים: ' + weakLines.map(l => l.lineNo).join(', ') + '.');
  lines.filter(l => l.issues.includes('Price suspect')).forEach(l => issues.push('שורה ' + l.lineNo + ', ' + l.itemName + ': ' + l.priceNote + '. לבדוק מול הצילום.'));
  if (badReceived.length) issues.push('כמות שהתקבלה לא הגיונית (שלילית או יותר ממה שבתעודה) בשורות: ' + badReceived.join(', ') + '. לבדוק מול הצילום.');
  const caption = String(input.caption || '').trim();
  if (caption && doc.caption_applied !== true) issues.push('כיתוב לא הותאם לשורה: "' + caption.slice(0, 120) + '". לבדוק ולתקן את הכמות שהתקבלה.');

  // ---- compare with the order (delivery note / tax invoice) ----
  // The order is the approved or sent order of this supplier whose delivery date is closest to the document date
  // (from one day after the document to three days before it).
  let order = null;
  const goodsDoc = ['Delivery Note', 'Tax Invoice', 'Tax Invoice Receipt'].includes(docType);
  // No double check: a supplier with delivery notes has its invoice compared to the notes in R2d, not to the order.
  const usesNotes = !!supplier && !isDelivery && goodsDoc && supplierUsesNotes(supplier.id, docRecs, now);
  if (supplier && goodsDoc && date && !usesNotes) {
    const cands = (orderRecs || [])
      .filter(o => (o.fields.Supplier || []).includes(supplier.id) && ['Approved', 'Sent'].includes(String(o.fields.Status && o.fields.Status.name || o.fields.Status || '')))
      .map(o => ({ o, d: parseDate(o.fields['Delivery Date']) }))
      .filter(x => x.d)
      .map(x => ({ o: x.o, diff: (date - x.d) / 86400000 }))
      .filter(x => x.diff >= -1 && x.diff <= 3)
      .sort((a, b) => Math.abs(a.diff) - Math.abs(b.diff));
    order = cands.length ? cands[0].o : null;
  }
  if (supplier && isDelivery && !order) issues.push('לא נמצאה הזמנה מאושרת של ' + supplier.name + ' עם אספקה סביב ' + doc.doc_date.slice(8, 10) + '/' + doc.doc_date.slice(5, 7) + '. אולי הוזמן בטלפון.');
  if (order) {
    const unitWord = u => norm(String(u || '').replace(/["״׳']/g, ''));
    const KG = ['קג', 'ק ג', 'קילו', 'קילוגרם', 'kg'];
    const UNIT = ['יח', 'יחידה', 'יחידות'];
    const sameUnit = (a, b) => { const x = unitWord(a), y = unitWord(b); if (!x || !y) return false; if (x === y) return true; if (KG.includes(x) && KG.includes(y)) return true; if (UNIT.includes(x) && UNIT.includes(y)) return true; return false; };
    const itemById = {}; items.forEach(i => { itemById[i.id] = i; });
    const oLines = (orderLineRecs || []).filter(l => (l.fields.Order || [])[0] === order.id && num(l.fields['Final Packs']) > 0 && (l.fields.Item || [])[0]);
    const orderedIds = new Set();
    const missing = []; const diffs = [];
    for (const ol of oLines) {
      const it = itemById[ol.fields.Item[0]];
      if (!it) continue;
      orderedIds.add(it.id);
      const packs = num(ol.fields['Final Packs']);
      const inUnits = round2(packs * it.packSize);
      const label = packs + ' ' + (it.packName || 'יח') + (it.countUnit && it.packSize !== 1 ? ' (' + inUnits + ' ' + it.countUnit + ')' : '');
      const got = lines.filter(l => l.itemId === it.id);
      if (!got.length) { missing.push(it.name + ' ' + label); continue; }
      const qty = got.reduce((s, l) => s + (l.qty || 0), 0);
      const unit = got[0].unit;
      let ok;
      if (it.packName && sameUnit(unit, it.packName)) ok = Math.abs(qty - packs) < 0.01;
      else if (it.countUnit && sameUnit(unit, it.countUnit)) ok = Math.abs(qty - inUnits) <= Math.max(0.5, inUnits * 0.1); // weighed goods: up to 10%
      else ok = Math.abs(qty - packs) < 0.01 || Math.abs(qty - inUnits) <= Math.max(0.5, inUnits * 0.1);
      got.forEach(l => { l.ordered = label; if (!ok) l.issues.push('Qty vs order'); });
      if (!ok) diffs.push(it.name + ': הוזמן ' + label + ', במסמך ' + round2(qty) + (unit ? ' ' + unit : ''));
    }
    const extra = lines.filter(l => l.itemId && !orderedIds.has(l.itemId)).map(l => l.itemName);
    if (diffs.length) issues.push('כמות שונה מההזמנה: ' + diffs.join('; ') + '.');
    if (missing.length) issues.push('הוזמן ולא מופיע במסמך: ' + missing.join(', ') + '.');
    if (extra.length) issues.push('במסמך ולא בהזמנה: ' + Array.from(new Set(extra)).join(', ') + '.');
  }

  // ---- totals ----
  if (isDelivery && total == null && subtotal == null) {
    // delivery note without prices: quantities only
  } else if (isReceipt && !rawLines.length) {
    check(total != null && total > 0, 'לא נקרא סכום בקבלה.');
  } else {
    check(total != null, 'לא נקרא סה"כ לתשלום.');
    if (linesWithTotal && linesWithTotal === rawLines.length) {
      const target = inclVat ? total : subtotal;
      if (target != null) {
        const net = sumLines - docDiscount;
        check(near(net, target, Math.max(1, Math.abs(target) * 0.002)),
          'סכום השורות (' + fmt(round2(net)) + ') לא שווה ל' + (inclVat ? 'סה"כ' : 'סה"כ לפני מע"מ') + ' (' + fmt(target) + ').');
      }
    }
    if (!inclVat && subtotal != null && vat != null && total != null) {
      check(near(subtotal + vat, total, 0.5), 'סה"כ לפני מע"מ + מע"מ (' + fmt(round2(subtotal + vat)) + ') לא שווה לסה"כ (' + fmt(total) + ').');
      check(near(subtotal * VAT_RATE, vat, Math.max(0.5, vat * 0.005)), 'המע"מ (' + fmt(vat) + ') לא ' + Math.round(VAT_RATE * 100) + '% מהסכום (' + fmt(round2(subtotal * VAT_RATE)) + ').');
    }
    if (vatRate != null && Math.abs(vatRate - VAT_RATE * 100) > 0.01 && vatRate !== 0) issues.push('שיעור מע"מ במסמך ' + vatRate + '% ולא ' + Math.round(VAT_RATE * 100) + '%.');
  }

  // ---- duplicate ----
  const who = supplier ? supplier.id : (taxRead || norm(nameRead));
  const dedupeKey = who && docNumber ? who + '|' + docType + '|' + docNumber.replace(/\s+/g, '') : '';
  const isDup = !!dedupeKey && (existingKeys || []).includes(dedupeKey);

  const clean = !issues.length;
  let status;
  if (isDup) { status = 'Duplicate'; issues.unshift('המסמך כבר נקלט (אותו ספק, סוג ומספר). לא נוסף שוב לייצוא.'); }
  else if (!issues.length && supplier && supplier.mode === 'Auto') status = 'Auto Approved';
  else status = 'Needs Review';
  if (status === 'Needs Review' && !issues.length) issues.push('ספק במצב בדיקה ידנית (Invoice Mode = Review). הכול נבדק ונראה תקין.');

  const supplierName = supplier ? supplier.name : nameRead;
  const typeHe = DOC_TYPES_HE[docType];
  const confidence = checksRun ? Math.round((checksOk / checksRun) * 100) / 100 : 0;
  const shortages = lines.filter(l => l.issues.includes('Shortage')).map(l => ({
    lineNo: l.lineNo, item: l.itemName || l.description || '?', qty: l.qty, received: l.receivedQty, unit: l.unit, doorNote: l.doorNote }));
  const shortageAlert = shortages.length
    ? '<b>להעביר לשף</b>\n<b>חוסר בקבלת סחורה – ' + escHtml(supplierName || 'ספק לא ידוע') + ', תעודה ' + escHtml(docNumber || '?') + '</b>\n' +
      shortages.map(x => '• ' + escHtml(x.item) + ': בתעודה ' + x.qty + ', התקבל ' + x.received + (x.unit ? ' ' + escHtml(x.unit) : '') + (x.doorNote ? ' (' + escHtml(x.doorNote) + ')' : '')).join('\n') +
      '\n\nבקשת זיכוי נפתחת אחרי אישור התעודה.'
    : '';
  const summary = (supplierName || 'ספק לא ידוע') + ' | ' + typeHe + ' ' + (docNumber || '?') + (date ? ' | ' + doc.doc_date.slice(8, 10) + '/' + doc.doc_date.slice(5, 7) : '') + (total != null ? ' | ' + fmt(total) : '') + ' | ' + lines.length + ' שורות' + (order ? ' | מול הזמנה ' + String(order.fields.Order || '') : '');

  return Object.assign(base, {
    status, needsPerson: status !== 'Auto Approved', clean: clean && !isDup, docType,
    invoiceName: (supplierName || 'ספק לא ידוע') + ' – ' + typeHe + ' ' + (docNumber || '?'),
    orderId: order ? order.id : null, orderName: order ? String(order.fields.Order || '') : '',
    supplierId: supplier ? supplier.id : null, supplierName, supplierNameRead: nameRead, taxIdRead: taxRead,
    docNumber, docDate: date ? doc.doc_date : null, subtotal, vat, total, confidence,
    issues, issuesText: issues.join('\n'), dedupeKey, lines,
    priceUpdates: status === 'Auto Approved' ? priceUpdates : [], summary,
    deliveryNoteNumbersRead: isDelivery || isCredit ? '' : docNumbersText(doc.delivery_note_numbers),
    creditPeriodRead: isCredit ? String(doc.credit_period == null ? '' : doc.credit_period).trim().slice(0, 100) : '',
    usesNotes, shortages, shortageAlert,
  });
}


const input = $('Prepare Document').first().json;
let raw = null;
for (const n of ['Read Image', 'Read PDF', 'Not Readable']) {
  try { if ($(n).isExecuted) { raw = $(n).first().json; break; } } catch (e) {}
}
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const keys = $('Get Invoice Keys').all().map(i => i.json && i.json.fields && i.json.fields['Dedupe Key']).filter(Boolean);
return [{ json: checkDocument(input, raw, all('Get Suppliers'), all('Get Items'), keys, undefined, all('Get Recent Orders'), all('Get Order Lines'), all('Get Invoice Keys')) }];
