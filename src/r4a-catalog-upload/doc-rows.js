// Onboarding Docs rows for one file: one row per document Claude found, or one row with the reason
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
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}

const f = $('Prepare File').first().json;
const base = { Batch: [$('Create Batch').first().json.id], 'File Name': f.fileName };
const rows = [];
const row = o => rows.push(Object.assign({}, base, o));
if (!f.readable) {
  row({ Doc: f.fileName, Status: f.kind === 'other' ? 'Skipped' : 'Not Readable', Note: f.reason });
} else {
  const j = $input.first().json || {};
  const err = j.error ? String(j.error.message || j.error) : '';
  const parsed = err ? null : parseModel(modelText(j));
  const docs = (parsed ? (Array.isArray(parsed.documents) ? parsed.documents : [parsed]) : []).filter(d => d && typeof d === 'object');
  if (!docs.length) row({ Doc: f.fileName, Status: 'Not Readable', Note: err ? 'הקריאה נכשלה: ' + err.slice(0, 300) : 'לא התקבלה קריאה תקינה של המסמך' });
  docs.forEach((d, i) => {
    const isDoc = d.is_supplier_document !== false;
    const r = {
      Doc: f.fileName + (docs.length > 1 ? ' #' + (i + 1) : ''), Status: isDoc ? 'Read' : 'Skipped',
      'Doc Type': String(d.doc_type || ''), 'Supplier Name Read': String(d.supplier_name || '').slice(0, 200),
      'Supplier Tax ID Read': String(d.supplier_tax_id || '').replace(/\D/g, ''), 'Doc Number': String(d.doc_number ?? '').slice(0, 60),
      Lines: Array.isArray(d.lines) ? d.lines.length : 0, 'Raw JSON': JSON.stringify(d).slice(0, 95000),
      Note: isDoc ? String(d.notes || '').slice(0, 1000) : 'לא מסמך ספק',
    };
    if (/^\d{4}-\d{2}-\d{2}$/.test(d.doc_date || '')) r['Doc Date'] = d.doc_date;
    row(r);
  });
}
return rows.map(r => ({ json: r }));
