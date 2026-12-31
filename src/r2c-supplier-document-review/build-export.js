function round2(n) { return Math.round(n * 100) / 100; }
function selName(v) { return v && typeof v === 'object' ? v.name : (v || ''); }
function lineNoOf(r) { return Number(r.fields['Line No']) || 0; }

function exportRows(invRecs, lineRecs, supplierRecs, itemRecs, mode, nowIso) {
  const now = nowIso || new Date().toISOString();
  const ready = invRecs.filter(r => ['Approved', 'Auto Approved'].includes(selName(r.fields.Status)) && !r.fields['Exported At']);
  const sup = {}; supplierRecs.forEach(r => { sup[r.id] = r.fields; });
  const items = {}; itemRecs.forEach(r => { items[r.id] = r.fields; });
  const rows = [];
  const sorted = ready.slice().sort((a, b) => String(a.fields['Doc Date'] || '').localeCompare(String(b.fields['Doc Date'] || '')));
  for (const inv of sorted) {
    const f = inv.fields;
    const s = sup[(f.Supplier || [])[0]] || {};
    const head = {
      doc_type: selName(f['Doc Type']), doc_number: f['Doc Number'] || '', doc_date: f['Doc Date'] || '',
      supplier_name: s.Supplier || f['Supplier Name Read'] || '', supplier_tax_id: s['Tax ID'] || f['Supplier Tax ID Read'] || '',
    };
    const tail = { doc_subtotal: f.Subtotal ?? '', doc_vat: f.VAT ?? '', doc_total: f.Total ?? '', status: selName(f.Status), approved_by: f['Reviewed By'] || (selName(f.Status) === 'Auto Approved' ? 'auto' : ''), record_id: inv.id };
    const lines = lineRecs.filter(l => (l.fields.Invoice || []).includes(inv.id)).sort((a, b) => lineNoOf(a) - lineNoOf(b));
    if (!lines.length) rows.push(Object.assign({}, head, { line_no: '', item: '', supplier_item_code: '', description: '', qty: '', unit: '', unit_price: '', discount_pct: '', line_total: '' }, tail));
    for (const l of lines) {
      const lf = l.fields;
      const it = items[(lf.Item || [])[0]] || {};
      rows.push(Object.assign({}, head, {
        line_no: lineNoOf(l), item: it.Item || '', supplier_item_code: lf['Item Code Read'] || '', description: lf['Description Read'] || '',
        qty: lf.Qty ?? '', unit: lf.Unit || '', unit_price: lf['Unit Price'] ?? '', discount_pct: lf['Discount %'] != null ? round2(lf['Discount %'] * 100) : '', line_total: lf['Line Total'] ?? '',
      }, tail));
    }
  }
  const marks = mode === 'mark' ? sorted.map(r => ({ id: r.id, Status: 'Exported', 'Exported At': now })) : [];
  return { rows, marks, docs: sorted.length, fileName: 'supplier-documents-' + now.slice(0, 10) + '.csv' };
}

const form = $('Export Form').first().json;
const choice = String(form.mode ?? form['מה לעשות'] ?? '');
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
return [{ json: exportRows(all('Get Ready Documents'), all('Get Export Lines'), all('Get Export Suppliers'), all('Get Export Items'), choice.startsWith('ייצוא') ? 'mark' : 'preview') }];
