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

function pageData(link, invRecs, lineRecs, supplierRecs, itemRecs, staffRecs) {
  const inv = invRecs.find(r => r.id === link.id && r.fields && r.fields.Token && r.fields.Token === link.t);
  if (!inv) return { ok: false };
  const f = inv.fields;
  const img = (f.Image || [])[0] || null;
  const status = selName(f.Status);
  const unitOf = {}; itemRecs.forEach(r => { unitOf[r.id] = selName(r.fields && r.fields['Count Unit']); });
  return {
    ok: true, id: inv.id, t: link.t, status, editable: EDITABLE.includes(status), vatRate: VAT_RATE,
    inv: {
      name: f.Invoice || '', docType: selName(f['Doc Type']) || 'Other', docNumber: f['Doc Number'] || '', docDate: f['Doc Date'] || '',
      supplierId: (f.Supplier || [])[0] || '', supplierNameRead: f['Supplier Name Read'] || '', taxIdRead: f['Supplier Tax ID Read'] || '',
      subtotal: f.Subtotal ?? null, vat: f.VAT ?? null, total: f.Total ?? null,
      issues: String(f.Issues || '').split('\n').filter(Boolean), sentBy: f['Sent By'] || '', receivedAt: f['Received At'] || '',
      reviewedBy: f['Reviewed By'] || '', reviewedAt: f['Reviewed At'] || '', exportedAt: f['Exported At'] || '',
      orderName: [].concat(f['Order Name'] || [])[0] || '',
      imageUrl: img ? img.url : '', imageIsPdf: img ? /pdf/i.test(img.type || '') : false,
      // R2d: delivery-note match (invoice) and credit (credit note)
      deliveryNoteNumbersRead: f['Delivery Note Numbers Read'] || '', coversCount: (f['Covers Delivery Notes'] || []).length,
      matchStatus: selName(f['Match Status']), matchIssues: String(f['Match Issues'] || '').split('\n').filter(Boolean),
      creditPeriodRead: f['Credit Period Read'] || '', creditedCount: (f['Credited Requests'] || []).length,
    },
    lines: lineRecs.filter(r => (r.fields.Invoice || []).includes(inv.id)).sort((a, b) => lineNoOf(a) - lineNoOf(b)).map(r => ({
      id: r.id, lineNo: lineNoOf(r), itemId: (r.fields.Item || [])[0] || '', description: r.fields['Description Read'] || '',
      itemCode: r.fields['Item Code Read'] || '', qty: r.fields.Qty ?? null, unit: r.fields.Unit || '',
      unitPrice: r.fields['Unit Price'] ?? null, discountPct: r.fields['Discount %'] ?? null, lineTotal: r.fields['Line Total'] ?? null,
      lastUnitPrice: r.fields['Last Unit Price'] ?? null, countUnit: unitOf[(r.fields.Item || [])[0]] || '', issues: (r.fields.Issue || []).map(selName),
      ordered: r.fields.Ordered || '', receivedQty: r.fields['Received Qty'] ?? null, doorNote: r.fields['Door Note'] || '',
    })),
    suppliers: supplierRecs.filter(r => r.fields && r.fields.Supplier).map(r => ({ id: r.id, name: r.fields.Supplier })),
    items: itemRecs.filter(r => r.fields && r.fields.Item).map(r => ({ id: r.id, name: r.fields.Item, supplierId: (r.fields.Supplier || [])[0] || '' })),
    reviewers: staffRecs.filter(r => r.fields && r.fields.Name).map(r => r.fields.Name),
  };
}

const link = $('Read Link').first().json;
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const data = pageData(link, all('Get Invoice'), all('Get Lines'), all('Get Suppliers'), all('Get Items'), all('Get Reviewers'));
return [{ json: { ok: data.ok, dataJson: JSON.stringify(data).replace(/</g, '\\u003c') } }];
