const VAT_RATE = 0.18;
const CLEAN_TARGET = 10;        // consecutive approvals without reading corrections before suggesting Auto
const EDITABLE = ['Needs Review', 'Duplicate'];
const DOC_TYPES = ['Tax Invoice', 'Delivery Note', 'Receipt', 'Tax Invoice Receipt', 'Credit Note', 'Other'];

function norm(s) {
  return String(s || '').replace(/[֑-ׇ]/g, '').replace(/["'״׳.,:;\-–_()/\\]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}
function digits(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[₪,\s]/g, ''));
  return isFinite(n) ? n : null;
}
function round2(n) { return Math.round(n * 100) / 100; }
function same(a, b) {
  const x = num(a); const y = num(b);
  if (x === null || y === null) return x === y;
  return Math.abs(x - y) < 0.005;
}
function validTaxId(d) {
  if (!/^\d{5,9}$/.test(d)) return false;
  const s = d.padStart(9, '0');
  let sum = 0;
  for (let i = 0; i < 9; i++) { let n = Number(s[i]) * ((i % 2) + 1); if (n > 9) n -= 9; sum += n; }
  return sum % 10 === 0;
}
function selName(v) { return v && typeof v === 'object' ? v.name : (v || ''); }
function lineNoOf(r) { return Number(r.fields['Line No']) || 0; }

function planAction(req, invRecs, lineRecs, supplierRecs, itemRecs, staffRecs, nowIso) {
  const now = nowIso || new Date().toISOString();
  const fail = (code, error) => ({ ok: false, code, error, invoiceUpdates: [], lineUpdates: [], lineCreates: [], lineDeletes: [], itemUpdates: [], supplierUpdates: [], notify: '' });
  const inv = invRecs.find(r => r.id === req.id && r.fields && r.fields.Token && r.fields.Token === req.t);
  if (!inv) return fail(403, 'הקישור לא תקין או שפג תוקפו.');
  const f = inv.fields;
  const status = selName(f.Status);
  if (!EDITABLE.includes(status)) return fail(409, 'המסמך כבר טופל (' + status + '). רעננו את הדף.');
  const staff = staffRecs.map(r => r.fields && r.fields.Name).filter(Boolean);
  const reviewer = staff.includes(req.reviewer) ? req.reviewer : '';
  if (!reviewer) return fail(400, 'בחרו מי מאשר.');

  if (req.action === 'reject') {
    const reason = String(req.reason || '').trim().slice(0, 300);
    if (!reason) return fail(400, 'כתבו סיבה לדחייה.');
    return {
      ok: true, status: 'Rejected', message: 'המסמך נדחה ולא ייוצא.', notify: '',
      invoiceUpdates: [{ id: inv.id, Status: 'Rejected', 'Reviewed By': reviewer, 'Reviewed At': now, Issues: ('נדחה: ' + reason + '\n' + (f.Issues || '')).trim() }],
      lineUpdates: [], lineCreates: [], lineDeletes: [], itemUpdates: [], supplierUpdates: [],
    };
  }
  if (req.action !== 'approve') return fail(400, 'פעולה לא מוכרת.');

  const h = req.header || {};
  const supplier = supplierRecs.find(r => r.id === h.supplierId);
  if (!supplier) return fail(400, 'בחרו ספק.');
  const docType = DOC_TYPES.includes(h.docType) ? h.docType : 'Other';
  const docNumber = String(h.docNumber || '').trim().slice(0, 40);
  if (!docNumber) return fail(400, 'חסר מספר מסמך.');
  const docDate = /^\d{4}-\d{2}-\d{2}$/.test(String(h.docDate || '')) ? h.docDate : '';
  if (!docDate) return fail(400, 'חסר תאריך מסמך.');
  const subtotal = num(h.subtotal); const vat = num(h.vat); const total = num(h.total);

  const existing = lineRecs.filter(r => (r.fields.Invoice || []).includes(inv.id));
  const byId = {}; existing.forEach(r => { byId[r.id] = r; });
  const itemsById = {}; itemRecs.forEach(r => { itemsById[r.id] = r; });
  const sent = Array.isArray(req.lines) ? req.lines.slice(0, 200) : [];

  // reading corrections: anything the model read that the reviewer changed (not item links, not supplier picking when unmatched)
  const corrections = [];
  const prevSupplier = (f.Supplier || [])[0] || '';
  if (prevSupplier && prevSupplier !== supplier.id) corrections.push('ספק');
  if (selName(f['Doc Type']) !== docType) corrections.push('סוג מסמך');
  if (String(f['Doc Number'] || '') !== docNumber) corrections.push('מספר מסמך');
  if (String(f['Doc Date'] || '') !== docDate) corrections.push('תאריך');
  if (!same(f.Subtotal, subtotal)) corrections.push('סה"כ לפני מע"מ');
  if (!same(f.VAT, vat)) corrections.push('מע"מ');
  if (!same(f.Total, total)) corrections.push('סה"כ');

  const lineUpdates = []; const lineCreates = []; const lineDeletes = [];
  const itemPatch = {};
  let maxNo = existing.reduce((m, r) => Math.max(m, lineNoOf(r)), 0);
  const kept = new Set();
  // R2d: Received Qty (delivery note only). Empty = Qty. Changing it is not a reading correction.
  const isNote = docType === 'Delivery Note';
  const badReceived = [];
  const issuesWith = (prev, qty, rec) => {
    const out = (prev || []).map(selName).filter(i => i && i !== 'Shortage');
    if (rec != null && qty != null && rec < qty - 1e-9) out.push('Shortage');
    return out;
  };
  for (const l of sent) {
    const itemId = l.itemId && itemsById[l.itemId] ? l.itemId : '';
    const qty = num(l.qty); const price = num(l.unitPrice); const lt = num(l.lineTotal);
    const rec = isNote ? num(l.receivedQty) : null;
    const old = l.id ? byId[l.id] : null;
    if (l.id && !old) continue;                       // not a line of this invoice: ignore
    if (old && l.remove) { lineDeletes.push({ id: old.id }); corrections.push('שורה ' + lineNoOf(old) + ' נמחקה'); continue; }
    if (!old && l.remove) continue;
    if (rec != null && (rec < 0 || (qty != null && rec > qty + 1e-9))) { badReceived.push(old ? lineNoOf(old) : 'חדשה'); continue; }
    let desc;
    if (old) {
      kept.add(old.id);
      const of = old.fields;
      if (!same(of.Qty, qty) || !same(of['Unit Price'], price) || !same(of['Line Total'], lt)) corrections.push('שורה ' + lineNoOf(old));
      desc = of['Description Read'] || '';
      const item = itemId ? itemsById[itemId] : null;
      lineUpdates.push({ id: old.id, Item: itemId ? [itemId] : [], Qty: qty, Unit: String(l.unit || of.Unit || '').slice(0, 30), 'Unit Price': price, 'Line Total': lt,
        'Received Qty': rec, Issue: issuesWith(of.Issue, qty, rec),
        Line: lineNoOf(old) + '. ' + (item ? item.fields.Item : desc || '?') });
    } else {
      desc = String(l.description || '').trim().slice(0, 120);
      if (!desc && !itemId) continue;
      maxNo += 1;
      corrections.push('שורה חדשה');
      const item = itemId ? itemsById[itemId] : null;
      lineCreates.push({ Line: maxNo + '. ' + (item ? item.fields.Item : desc), Invoice: [inv.id], Item: itemId ? [itemId] : [], 'Line No': maxNo,
        'Description Read': desc, Qty: qty, Unit: String(l.unit || '').slice(0, 30), 'Unit Price': price, 'Line Total': lt, 'Line Key': inv.id + '|' + maxNo,
        'Received Qty': rec, Issue: issuesWith([], qty, rec) });
    }
    if (itemId) {
      const p = itemPatch[itemId] || (itemPatch[itemId] = { id: itemId });
      if (price != null && docType !== 'Credit Note') { // a credit note is not a purchase price
        const disc = old ? (num(old.fields['Discount %']) || 0) : 0;
        p['Last Unit Price'] = round2(price * (1 - disc));
        p['Last Price Date'] = docDate;
      }
      if (l.alias && desc) {
        const it = itemsById[itemId].fields;
        const current = p.Aliases != null ? p.Aliases : String(it.Aliases || '');
        const keys = [it.Item].concat(current.split('\n')).map(norm);
        if (!keys.includes(norm(desc))) p.Aliases = (current ? current + '\n' : '') + desc;
      }
    }
  }
  // lines missing from the request stay untouched (safer than deleting)
  if (badReceived.length) return fail(400, 'הכמות שהתקבלה לא תקינה (שלילית או יותר ממה שבתעודה) בשורות: ' + badReceived.join(', ') + '.');

  const corrected = corrections.length > 0;
  const sf = supplier.fields;
  const prevClean = Number(sf['Clean Approvals']) || 0;
  const clean = corrected ? 0 : prevClean + 1;
  const supUpdate = { id: supplier.id, 'Clean Approvals': clean };
  const taxRead = digits(f['Supplier Tax ID Read']);
  let taxNote = '';
  if (!digits(sf['Tax ID']) && taxRead && validTaxId(taxRead) && !corrections.includes('ספק')) { supUpdate['Tax ID'] = taxRead; taxNote = ' מספר העוסק נשמר לספק.'; }
  const mode = selName(sf['Invoice Mode']) || 'Review';
  const notify = (!corrected && mode !== 'Auto' && clean === CLEAN_TARGET)
    ? '<b>ספק מוכן לאישור אוטומטי</b>\n' + sf.Supplier + ': ' + CLEAN_TARGET + ' מסמכים ברצף אושרו בלי תיקון קריאה.\nכדי להפעיל: ב-Airtable, טבלת Suppliers, Invoice Mode = Auto. מאז, רק מסמך עם חריגה יגיע אליך.'
    : '';

  const dedupeKey = supplier.id + '|' + docType + '|' + docNumber.replace(/\s+/g, '');
  const uniq = Array.from(new Set(corrections));
  return {
    ok: true, status: 'Approved', notify, corrected,
    message: 'אושר.' + (corrected ? ' תיקונים: ' + uniq.join(', ') + '. מונה האישורים הנקיים של הספק התאפס.' : ' בלי תיקונים (' + clean + '/' + CLEAN_TARGET + ' לספק).') + taxNote,
    invoiceUpdates: [{ id: inv.id, Status: 'Approved', 'Reviewed By': reviewer, 'Reviewed At': now, Corrected: corrected, Supplier: [supplier.id],
      'Doc Type': docType, 'Doc Number': docNumber, 'Doc Date': docDate, Subtotal: subtotal, VAT: vat, Total: total, 'Dedupe Key': dedupeKey,
      Invoice: sf.Supplier + ' – ' + ({ 'Tax Invoice': 'חשבונית מס', 'Delivery Note': 'תעודת משלוח', Receipt: 'קבלה', 'Tax Invoice Receipt': 'חשבונית מס/קבלה', 'Credit Note': 'תעודת זיכוי', Other: 'מסמך' })[docType] + ' ' + docNumber }],
    lineUpdates, lineCreates, lineDeletes, itemUpdates: Object.values(itemPatch).filter(p => Object.keys(p).length > 1), supplierUpdates: [supUpdate],
  };
}

const req = $('Read Action').first().json;
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
return [{ json: planAction(req, all('Get Invoice For Action'), all('Get Lines For Action'), all('Get Suppliers For Action'), all('Get Items For Action'), all('Get Reviewers For Action')) }];
