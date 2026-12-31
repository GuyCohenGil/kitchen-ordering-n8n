// Catalog onboarding: one month of extracted supplier documents -> proposed Suppliers + Items.
// Input docs use the R2a extraction shape (Read PDF / Read Image JSON).
// Pure functions, no n8n objects, so the same code runs in a Code node and in node tests.

const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const QTY_TYPES = ['delivery_note', 'tax_invoice', 'tax_invoice_receipt'];
const PACK_UNITS = ['קרטון', 'ארגז', 'שק', 'חבילה', 'מגש', 'דלי', 'בקבוק', 'פחית'];

// ---------- text helpers ----------
const clean = s => String(s || '')
  .replace(/[׳״'"`]/g, '')
  .replace(/[.,;:()\[\]\-_/\\]+/g, ' ')
  .replace(/\s+/g, ' ').trim().toLowerCase();

function normUnit(u) {
  const x = clean(u).replace(/\s/g, '');
  if (!x) return null;
  if (/^(קג|קילו|קילוגרם|kg|ק)$/.test(x)) return 'ק"ג';
  if (/^(יח|יחי|יחידה|יחידות|יחיד|unit|pcs|יחד)$/.test(x)) return 'יחידה';
  if (/^(ליטר|ל|ltr|l|ליט)$/.test(x)) return 'ליטר';
  if (/^(קרטון|קרט|קר|קרטונים)$/.test(x)) return 'קרטון';
  if (/^(ארגז|ארג|ארגזים)$/.test(x)) return 'ארגז';
  if (/^(שק|שקים|שקית)$/.test(x)) return 'שק';
  if (/^(חבילה|חב|חבילות|מארז)$/.test(x)) return 'חבילה';
  if (/^(מגש|מגשים)$/.test(x)) return 'מגש';
  if (/^(דלי|דליים)$/.test(x)) return 'דלי';
  if (/^(פח|פחים)$/.test(x)) return 'פח';
  if (/^(בקבוק|בקבוקים)$/.test(x)) return 'בקבוק';
  return String(u).trim();
}

// Unit printed with the pack size ("שק 25 ק\"ג", "פח 18 ל'", "ארגז 6 קג"): pack word -> unit, the rest is a pack hint.
function splitUnit(u) {
  const s = String(u || '').replace(/[׳״'"`]/g, '').replace(/\s+/g, ' ').trim();
  const m = s.match(/^([א-תa-z]+)\s*(\d+(?:[.,]\d+)?\s*[xX×*]?\s*\d*(?:[.,]\d+)?\s*[א-תa-z]*)$/i);
  if (m) {
    const word = normUnit(m[1]);
    if (PACK_UNITS.includes(word) || ['פח', 'בקבוק'].includes(word)) return { unit: word, hint: m[1] + ' ' + m[2] };
  }
  return { unit: normUnit(u), hint: null };
}

// Israeli company / dealer number check digit (same rule as R2a).
function validTaxId(id) {
  const d = String(id || '').replace(/\D/g, '');
  if (d.length < 8 || d.length > 9) return false;
  const p = d.padStart(9, '0');
  let sum = 0;
  for (let i = 0; i < 9; i++) { let n = +p[i] * (i % 2 ? 2 : 1); sum += n > 9 ? n - 9 : n; }
  return sum % 10 === 0;
}

// A line that only points at a delivery note (consolidated monthly invoice).
const isDeliveryRef = desc => /(תעודת\s*משלוח|ת\.?\s*משלוח|תמ\s*\d|ת\.מ|delivery note)/i.test(String(desc || '').replace(/["׳״']/g, ''));

// Pack size printed in the description: "6X1 ליטר", "קרטון 12 יח'", "ארגז 8 קג", "שק 25 ק\"ג".
function parsePack(desc) {
  const s = String(desc || '').replace(/["׳״']/g, '');
  let m = s.match(/(\d+)\s*[xX×*]\s*(\d+(?:\.\d+)?)\s*(קג|קילו|ליטר|ל|גר|גרם|מל|יח)?/);
  if (m) return { count: +m[1], inner: +m[2], innerUnit: m[3] || null };
  m = s.match(/(\d+(?:\.\d+)?)\s*(קג|קילו)(?![א-ת])/);
  if (m) return { weightKg: +m[1] };
  m = s.match(/(\d+(?:\.\d+)?)\s*(ליטר|ל)(?![א-ת])/);
  if (m) return { liters: +m[1] };
  m = s.match(/(\d+)\s*(יח|יחידות)(?![א-ת])/);
  if (m) return { count: +m[1] };
  return null;
}

// Proposed Count Unit + Pack Size for the purchase unit. Count Unit: ק"ג / ליטר / יחידה, or the pack itself
// (ארגז, קרטון...) when the size is unknown – Airtable gets the new choice through typecast.
function proposeUnits(purchaseUnit, descriptions) {
  if (['ק"ג', 'ליטר', 'יחידה'].includes(purchaseUnit)) {
    return { countUnit: purchaseUnit, packName: purchaseUnit, packSize: 1, sure: true };
  }
  for (const d of descriptions) {
    const p = parsePack(d);
    if (!p) continue;
    if (p.count) return { countUnit: 'יחידה', packName: purchaseUnit, packSize: p.count, sure: true };
    if (p.weightKg) return { countUnit: 'ק"ג', packName: purchaseUnit, packSize: p.weightKg, sure: true };
    if (p.liters) return { countUnit: 'ליטר', packName: purchaseUnit, packSize: p.liters, sure: true };
  }
  // Size not printed: count in the purchase unit itself (mushrooms by the box). Pack size 1, the page can change it.
  if (purchaseUnit) return { countUnit: purchaseUnit, packName: purchaseUnit, packSize: 1, sure: false, packAsUnit: true };
  return { countUnit: null, packName: null, packSize: null, sure: false };
}

const mostFrequent = arr => {
  const c = new Map();
  for (const x of arr) if (x != null && x !== '') c.set(x, (c.get(x) || 0) + 1);
  let best = null, n = 0;
  for (const [k, v] of c) if (v > n) { best = k; n = v; }
  return best;
};
const round1 = x => Math.round(x * 10) / 10;
const dayIdx = iso => new Date(iso + 'T12:00:00Z').getUTCDay();

// ---------- main ----------
function buildCatalog(docs, opts = {}) {
  const skipped = [];
  const seen = new Set();
  const usable = [];
  for (const d of docs || []) {
    const tag = `${d && d.supplier_name || '?'} ${d && d.doc_number || ''}`.trim();
    if (!d || d.is_supplier_document === false) { skipped.push({ doc: tag, reason: 'לא מסמך ספק' }); continue; }
    if (!QTY_TYPES.includes(d.doc_type)) { skipped.push({ doc: tag, reason: `סוג מסמך ${d.doc_type || 'לא ידוע'}` }); continue; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.doc_date || '')) { skipped.push({ doc: tag, reason: 'אין תאריך' }); continue; }
    const tax = String(d.supplier_tax_id || '').replace(/\D/g, '');
    const supKey = validTaxId(tax) ? 'tax:' + tax : 'name:' + clean(d.supplier_name);
    if (supKey === 'name:') { skipped.push({ doc: tag, reason: 'אין שם ספק' }); continue; }
    const dedupe = `${supKey}|${d.doc_type}|${clean(d.doc_number)}`;
    if (d.doc_number && seen.has(dedupe)) { skipped.push({ doc: tag, reason: 'מסמך כפול' }); continue; }
    seen.add(dedupe);
    usable.push({ ...d, supKey, tax: validTaxId(tax) ? tax : null });
  }

  // name-only supplier that matches a tax-id supplier's name -> merge into it
  const nameToTax = new Map();
  for (const d of usable) if (d.tax) nameToTax.set(clean(d.supplier_name), d.supKey);
  for (const d of usable) if (!d.tax && nameToTax.has(clean(d.supplier_name))) d.supKey = nameToTax.get(clean(d.supplier_name));

  const dates = usable.map(d => d.doc_date).sort();
  const start = opts.periodStart || dates[0] || null;
  const end = opts.periodEnd || dates[dates.length - 1] || null;
  const periodDays = start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 864e5) + 1 : 0;
  const weeks = periodDays / 7;

  const bySup = new Map();
  for (const d of usable) { if (!bySup.has(d.supKey)) bySup.set(d.supKey, []); bySup.get(d.supKey).push(d); }

  const suppliers = [];
  for (const [supKey, sdocs] of bySup) {
    const notes = [];
    const withLines = t => sdocs.filter(d => d.doc_type === t && (d.lines || []).some(l => !isDeliveryRef(l.description)));
    const dn = withLines('delivery_note');
    const inv = [...withLines('tax_invoice'), ...withLines('tax_invoice_receipt')];
    // Quantities from delivery notes when there are any, so the same goods are not counted twice.
    const qtyDocs = dn.length ? dn : inv;
    const qtySource = dn.length ? 'delivery_note' : (inv.length ? 'invoice' : null);
    const consolidated = sdocs.some(d => d.doc_type !== 'delivery_note' &&
      (d.lines || []).length > 0 && (d.lines || []).every(l => isDeliveryRef(l.description)));
    if (consolidated && !dn.length) notes.push('חשבונית מרכזת בלי פירוט פריטים – צריך את תעודות המשלוח');
    if (!qtySource) notes.push('אין שורות פריטים במסמכים של הספק');

    // items
    const items = new Map();
    const add = (l, d, forQty) => {
      if (isDeliveryRef(l.description)) return;
      const code = l.item_code ? String(l.item_code).trim() : null;
      const key = code ? 'code:' + code : 'desc:' + clean(l.description);
      if (key === 'desc:') return;
      if (!items.has(key)) items.set(key, { key, itemCode: code, descriptions: [], packHints: [], units: [], qtyLines: [], prices: [] });
      const it = items.get(key);
      const su = splitUnit(l.unit);
      if (forQty) {
        it.descriptions.push(String(l.description || '').trim());
        if (su.hint) it.packHints.push(su.hint);
        it.units.push(su.unit);
        if (typeof l.qty === 'number' && l.qty > 0) it.qtyLines.push({ qty: l.qty, unit: su.unit, date: d.doc_date });
      }
      if (typeof l.unit_price === 'number' && l.unit_price > 0) it.prices.push({ price: l.unit_price, unit: su.unit, date: d.doc_date });
    };
    for (const d of qtyDocs) for (const l of d.lines || []) add(l, d, true);
    // prices from the other documents too (delivery notes often have none)
    for (const d of sdocs) if (!qtyDocs.includes(d)) for (const l of d.lines || []) if (items.has(l.item_code ? 'code:' + String(l.item_code).trim() : 'desc:' + clean(l.description))) add(l, d, false);

    const outItems = [];
    for (const it of items.values()) {
      const inotes = [];
      const purchaseUnit = mostFrequent(it.units) || null;
      const unitsSeen = [...new Set(it.units.filter(Boolean))];
      if (!purchaseUnit) inotes.push('לא מודפסת יחידה');
      if (unitsSeen.length > 1) inotes.push('נקנה ביחידות שונות: ' + unitsSeen.join(', '));
      const u = proposeUnits(purchaseUnit, [...it.packHints, ...it.descriptions]);
      if (u.packAsUnit) inotes.push(`נספר ב${purchaseUnit} (לא כתוב כמה יש ב${purchaseUnit}). אפשר לשנות לק"ג או ליחידה`);

      // quantity in purchase units; lines in the count unit are converted when the pack size is known
      let total = 0, unconverted = 0;
      for (const q of it.qtyLines) {
        if (q.unit === purchaseUnit || (!q.unit && unitsSeen.length <= 1)) total += q.qty;
        else if (u.packSize && q.unit === u.countUnit) total += q.qty / u.packSize;
        else unconverted++;
      }
      if (unconverted) inotes.push(`${unconverted} שורות ביחידה אחרת לא נספרו`);
      const deliveries = new Set(it.qtyLines.map(q => q.date)).size;
      let dailyUsage = null;
      if (u.packSize && periodDays >= 7 && deliveries >= 2) dailyUsage = round1(total * u.packSize / periodDays);
      else if (deliveries < 2) inotes.push('הוזמן פעם אחת בתקופה – אין הערכת צריכה');

      const lp = it.prices.filter(p => p.unit === purchaseUnit || !p.unit).sort((a, b) => a.date < b.date ? 1 : -1)[0];
      outItems.push({
        key: it.key, itemCode: it.itemCode,
        name: mostFrequent(it.descriptions),
        aliases: [...new Set(it.descriptions)],
        purchaseUnit, countUnit: u.countUnit, packName: u.packName, packSize: u.packSize,
        deliveries, totalPurchased: round1(total), dailyUsage,
        lastPrice: lp ? lp.price : null, lastPriceDate: lp ? lp.date : null,
        notes: inotes,
      });
    }
    outItems.sort((a, b) => b.deliveries - a.deliveries || (a.name < b.name ? -1 : 1));

    // delivery weekdays: a weekday counts if it appears in at least half of the weeks (min 2 times)
    const ddates = [...new Set((qtyDocs.length ? qtyDocs : sdocs).map(d => d.doc_date))];
    const hist = Array(7).fill(0);
    for (const iso of ddates) hist[dayIdx(iso)]++;
    const need = Math.max(2, Math.floor(weeks / 2));
    const deliveryDays = DAYS.filter((_, i) => hist[i] >= need);
    const lead = opts.leadDays == null ? 1 : opts.leadDays;
    const orderDays = [...new Set(deliveryDays.map(name => {
      let i = (DAYS.indexOf(name) - lead + 70) % 7;
      if (i === 6) i = 5; // no orders on Saturday -> Friday
      return DAYS[i];
    }))].sort((a, b) => DAYS.indexOf(a) - DAYS.indexOf(b));
    if (!deliveryDays.length && ddates.length) notes.push('אין יום אספקה קבוע');

    suppliers.push({
      key: supKey,
      name: mostFrequent(sdocs.map(d => String(d.supplier_name || '').trim())),
      nameVariants: [...new Set(sdocs.map(d => String(d.supplier_name || '').trim()))],
      taxId: sdocs.find(d => d.tax) ? sdocs.find(d => d.tax).tax : null,
      docs: sdocs.length, deliveryDates: ddates.length, qtySource,
      deliveryDays, orderDaysSuggested: orderDays, leadDaysSuggested: lead,
      notes, items: outItems,
    });
  }
  suppliers.sort((a, b) => b.items.length - a.items.length);
  return { period: { start, end, days: periodDays }, suppliers, skipped };
}

// ---------- merge groups returned by Claude ----------
// clusters: [{ supplierKey, groups: [{ keys: [...], name, category, storage }] }]
// Keys that are unknown, belong to another supplier, or already used are ignored (reported).
function applyClusters(catalog, clusters, opts = {}) {
  const problems = [];
  const periodDays = catalog.period.days;
  for (const sup of catalog.suppliers) {
    const c = (clusters || []).find(x => x.supplierKey === sup.key);
    if (!c) continue;
    const byKey = new Map(sup.items.map(i => [i.key, i]));
    const used = new Set();
    const merged = [];
    for (const g of c.groups || []) {
      const members = [];
      for (const k of g.keys || []) {
        if (!byKey.has(k)) { problems.push(`${sup.name}: מפתח לא מוכר ${k}`); continue; }
        if (used.has(k)) { problems.push(`${sup.name}: ${k} בשתי קבוצות`); continue; }
        used.add(k); members.push(byKey.get(k));
      }
      if (!members.length) continue;
      const base = { ...members.sort((a, b) => b.deliveries - a.deliveries)[0] };
      const notes = [...base.notes];
      let total = base.totalPurchased;
      for (const m of members.slice(1)) {
        if (m.purchaseUnit === base.purchaseUnit) total += m.totalPurchased;
        else notes.push(`"${m.name}" נקנה ב${m.purchaseUnit || 'יחידה לא ידועה'} – לא חובר לכמות`);
      }
      const aliases = [...new Set(members.flatMap(m => m.aliases))];
      const deliveries = members.reduce((s, m) => s + m.deliveries, 0);
      merged.push({
        ...base,
        key: members.map(m => m.key).join('+'),
        name: (g.name || base.name || '').trim(),
        aliases, category: g.category || null, storage: g.storage || null,
        totalPurchased: round1(total), deliveries,
        dailyUsage: base.packSize && periodDays >= 7 && deliveries >= 2 ? round1(total * base.packSize / periodDays) : base.dailyUsage,
        mergedFrom: members.length, notes,
      });
    }
    for (const it of sup.items) if (!used.has(it.key)) merged.push(it);
    merged.sort((a, b) => b.deliveries - a.deliveries || (a.name < b.name ? -1 : 1));
    sup.items = merged;
    if (c.category) sup.category = c.category;
  }
  return { catalog, problems };
}

// ---------- R4b: read the batch's documents and build the catalog ----------
const sel = v => v && typeof v === 'object' ? v.name : (v || '');
const all = n => { try { return $(n).all().map(i => i.json).filter(r => r && r.id); } catch (e) { return []; } };
const inp = $('Read Input').first().json;
const batch = all('Get Batch').find(r => r.id === inp.batchId);
if (!batch) throw new Error('Onboarding batch not found: ' + inp.batchId);
if (sel(batch.fields.Status) === 'Approved') throw new Error('Batch already approved, not rebuilding: ' + inp.batchId);

const docRecs = all('Get Docs').filter(r => (r.fields.Batch || []).includes(batch.id));
const readRecs = docRecs.filter(r => sel(r.fields.Status) === 'Read');
const docs = [];
const unreadable = docRecs.filter(r => sel(r.fields.Status) !== 'Read')
  .map(r => ({ doc: r.fields['File Name'] || r.fields.Doc || r.id, reason: r.fields.Note || 'לא נקרא' }));
for (const r of readRecs) {
  try { docs.push(JSON.parse(r.fields['Raw JSON'])); }
  catch (e) { unreadable.push({ doc: r.fields['File Name'] || r.fields.Doc || r.id, reason: 'JSON לא תקין' }); }
}
const catalog = buildCatalog(docs, { leadDays: 1 });

// one Claude call per supplier with items: merge spellings, name, storage, category
const prompts = catalog.suppliers.filter(s => s.items.length).map(s => ({
  supplierKey: s.key,
  text: 'These are item lines from one month of documents of one Israeli food supplier: ' + s.name + '.\n' +
    'Each entry is one item key with the names printed on the documents, the purchase unit and how many deliveries had it.\n' +
    'Group keys that are the SAME product (spelling, abbreviation, geresh, size text, word order). Do not group different\n' +
    'products (cherry tomatoes ≠ tomatoes, white flour ≠ whole wheat flour, different sizes or brands of a packed product).\n' +
    'When unsure, keep them apart. For every group give a short clean Hebrew name the kitchen staff would use, a storage\n' +
    'place, and for the whole supplier one category.\n' +
    'Return ONLY JSON:\n' +
    '{"category": "ירקות ופירות|בשר ועוף|דגים|מוצרי חלב|יבשים|אחר",\n' +
    ' "groups": [{"keys": ["..."], "name": "...", "storage": "חדר ירקות|מקרר|מקפיא|מחסן יבש"}]}\n' +
    'Every key must appear in exactly one group (a group may have one key).\n\nItems:\n' +
    s.items.map(i => JSON.stringify({ key: i.key, names: i.aliases, unit: i.purchaseUnit, code: i.itemCode, deliveries: i.deliveries })).join('\n'),
}));

return [{ json: {
  restaurant: inp.restaurant, batchId: batch.id, batchName: batch.fields.Batch || batch.id, token: batch.fields.Token || '',
  docsTotal: docRecs.length, docsRead: docs.length, unreadable, catalog, prompts, hasPrompts: prompts.length > 0,
} }];
