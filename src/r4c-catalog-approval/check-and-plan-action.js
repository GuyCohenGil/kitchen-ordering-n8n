// ---------- R4c POST: validate and plan the writes ----------
const sel = v => v && typeof v === 'object' ? v.name : (v || '');
// nodes after "Restaurant Found For Action?" do not run for an unknown restaurant
const all = n => { try { return $(n).all().map(i => i.json).filter(r => r && r.id); } catch (e) { return []; } };
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const CATS = ['ירקות ופירות', 'בשר ועוף', 'דגים', 'מוצרי חלב', 'יבשים', 'אחר'];
const STORAGES = ['חדר ירקות', 'מקרר', 'מקפיא', 'מחסן יבש'];
const CHANNELS = ['WhatsApp', 'Email', 'Phone'];
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = v => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return null; const n = Number(s); return isFinite(n) ? n : NaN; };
function validTaxId(id) {
  const d = String(id || '').replace(/\D/g, '');
  if (d.length < 8 || d.length > 9) return false;
  const p = d.padStart(9, '0');
  let sum = 0;
  for (let i = 0; i < 9; i++) { const n = +p[i] * (i % 2 ? 2 : 1); sum += n > 9 ? n - 9 : n; }
  return sum % 10 === 0;
}

function plan(req, batchRecs, propRecs, staffRecs, now) {
  const fail = (code, error) => ({ ok: false, code, error });
  const batch = batchRecs.find(r => r.id === req.b);
  if (!batch || !req.t || batch.fields.Token !== req.t) return fail(403, 'הקישור לא תקין או שפג תוקפו.');
  const st = sel(batch.fields.Status);
  if (st === 'Approved') return fail(409, 'הקטלוג כבר אושר. רעננו את הדף.');
  if (st !== 'Ready') return fail(409, 'הקטלוג עוד לא מוכן לאישור.');
  if (!staffRecs.map(r => r.fields.Name).filter(Boolean).includes(req.reviewer)) return fail(400, 'בחרו מי מאשר.');
  const props = propRecs.filter(r => (r.fields.Batch || []).includes(batch.id) && sel(r.fields.Status) === 'Pending');
  if (!props.length) return fail(409, 'אין הצעות שממתינות לאישור.');
  const sent = new Map((Array.isArray(req.suppliers) ? req.suppliers : []).map(s => [s && s.id, s]));

  const newSuppliers = [], groups = [], proposalUpdates = [];
  let sort = 0, existingUsed = 0;
  for (const p of props) {
    const s = sent.get(p.id);
    let cat = {};
    try { cat = JSON.parse(p.fields['Catalog JSON'] || '{}'); } catch (e) {}
    if (!s || s.skip) { proposalUpdates.push({ id: p.id, Status: 'Skipped' }); continue; }
    const name = txt(s.name, 100) || txt(cat.name, 100);
    if (!name) return fail(400, 'חסר שם ספק.');
    const byKey = new Map((cat.items || []).map(i => [i.key, i]));
    const items = [];
    for (const x of Array.isArray(s.items) ? s.items : []) {
      if (!x || !x.keep) continue;
      const src = byKey.get(x.key);
      if (!src) continue;
      const iname = txt(x.name, 100);
      const label = name + ': ' + (iname || src.name || '');
      const unit = txt(x.countUnit, 20);
      const packName = txt(x.packName, 30) || unit;
      const size = num(x.packSize), usage = num(x.dailyUsage), safety = num(x.safetyStock);
      if (!iname) return fail(400, 'חסר שם פריט אצל ' + name + '.');
      if (!unit) return fail(400, 'חסרה יחידת ספירה: ' + label + '.');
      if (!(size > 0) || size > 100000) return fail(400, 'חסר גודל אריזה: ' + label + '.');
      if (Number.isNaN(usage) || Number.isNaN(safety) || usage < 0 || safety < 0 || usage > 100000 || safety > 100000) return fail(400, 'ערך לא תקין: ' + label + '.');
      const aliases = [...new Set(String(x.aliases ?? '').split('\n').map(a => txt(a, 100)).filter(a => a && a !== iname))].slice(0, 30);
      const f = { Item: iname, 'Count Unit': unit, 'Pack Name': packName, 'Pack Size': size, Active: true, Sort: (sort += 10) };
      if (aliases.length) f.Aliases = aliases.join('\n');
      if (STORAGES.includes(x.storage)) f.Storage = x.storage;
      if (usage != null) f['Daily Usage'] = Math.round(usage * 100) / 100;
      if (safety != null) f['Safety Stock'] = Math.round(safety * 100) / 100;
      if (typeof src.lastPrice === 'number' && src.lastPrice > 0) { f['Last Unit Price'] = src.lastPrice; f['Last Price Date'] = src.lastPriceDate; }
      items.push(f);
    }
    const existing = (p.fields['Existing Supplier'] || [])[0];
    if (existing) {
      existingUsed++;
      groups.push({ supplierId: existing, items });
      proposalUpdates.push({ id: p.id, Status: 'Approved', 'Created Supplier': [existing] });
      continue;
    }
    const sf = { Supplier: name, Active: true, 'Invoice Mode': 'Review', 'Clean Approvals': 0 };
    if (CATS.includes(s.category)) sf.Category = s.category;
    const days = (Array.isArray(s.orderDays) ? s.orderDays : []).filter(d => DAYS.includes(d));
    if (days.length) sf['Order Days'] = DAYS.filter(d => days.includes(d));
    const lead = num(s.lead);
    sf['Lead Days'] = lead != null && Number.isInteger(lead) && lead >= 0 && lead <= 14 ? lead : 1;
    const cm = String(s.cutoff ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (cm && +cm[1] < 24 && +cm[2] < 60) sf.Cutoff = cm[1].padStart(2, '0') + ':' + cm[2];
    if (CHANNELS.includes(s.channel)) sf.Channel = s.channel;
    const phone = String(s.phone ?? '').replace(/[^\d+]/g, '').slice(0, 20);
    if (phone.replace(/\D/g, '').length >= 9) sf['Contact Phone'] = phone;
    if (validTaxId(cat.taxId)) sf['Tax ID'] = String(cat.taxId).replace(/\D/g, '');
    groups.push({ ref: newSuppliers.length, items });
    proposalUpdates.push({ id: p.id, Status: 'Approved', ref: newSuppliers.length });
    newSuppliers.push(sf);
  }
  const itemCount = groups.reduce((n, g) => n + g.items.length, 0);
  if (!newSuppliers.length && !itemCount) return fail(400, 'לא נבחר שום ספק או פריט להקמה.');
  const message = 'נוצרו ' + newSuppliers.length + ' ספקים ו-' + itemCount + ' פריטים' +
    (existingUsed ? ' (' + existingUsed + ' ספקים קיימים)' : '') + '.';
  return {
    ok: true, newSuppliers, hasNew: newSuppliers.length > 0, groups, proposalUpdates, message,
    batchUpdate: { id: batch.id, Status: 'Approved', 'Approved By': req.reviewer, 'Approved At': now },
  };
}

const req = $('Read Action').first().json;
return [{ json: plan(req, all('Get Batch For Action'), all('Get Proposals For Action'), all('Get Reviewers For Action'), new Date().toISOString()) }];
