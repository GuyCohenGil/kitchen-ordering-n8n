// catalog_core.js (part): clean, round1, applyClusters
const clean = s => String(s || '')
  .replace(/[׳״'"`]/g, '')
  .replace(/[.,;:()\[\]\-_/\\]+/g, ' ')
  .replace(/\s+/g, ' ').trim().toLowerCase();
const round1 = x => Math.round(x * 10) / 10;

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

// ---------- R4b: apply Claude's groups, match existing data, build the rows and the alert ----------
const sel = v => v && typeof v === 'object' ? v.name : (v || '');
const all = n => { try { return $(n).all().map(i => i.json).filter(r => r && r.id); } catch (e) { return []; } };
const tryAll = n => { try { return $(n).all().map(i => i.json); } catch (e) { return []; } };
const CATS = ['ירקות ופירות', 'בשר ועוף', 'דגים', 'מוצרי חלב', 'יבשים', 'אחר'];
const STORAGES = ['חדר ירקות', 'מקרר', 'מקפיא', 'מחסן יבש'];
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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

const B = $('Build Catalog').first().json;
const catalog = B.catalog;

// Claude answers, paired with the prompts by position (the node continues on error, one item per prompt)
const asked = tryAll('Split Prompts');
const answers = tryAll('Merge Items');
const clusters = [];
asked.forEach((a, i) => {
  const sup = catalog.suppliers.find(s => s.key === a.supplierKey);
  const j = parseModel(modelText(answers[i]));
  if (!j || !Array.isArray(j.groups)) {
    if (sup) sup.notes.push('איחוד הכתיבים לא הצליח – כל כתיב מופיע כפריט נפרד');
    return;
  }
  clusters.push({
    supplierKey: a.supplierKey,
    category: CATS.includes(j.category) ? j.category : null,
    groups: j.groups.filter(g => g && Array.isArray(g.keys)).map(g => ({
      keys: g.keys.map(String), name: String(g.name || '').slice(0, 80), storage: STORAGES.includes(g.storage) ? g.storage : null,
    })),
  });
});
const { problems } = applyClusters(catalog, clusters);

// existing suppliers (tax id, then name) and their items (name or alias)
const exSup = all('Get Suppliers');
const exItems = all('Get Items');
const digits = s => String(s || '').replace(/\D/g, '');
for (const s of catalog.suppliers) {
  const names = [s.name, ...(s.nameVariants || [])].map(clean);
  const m = (s.taxId && exSup.find(r => digits(r.fields['Tax ID']) === s.taxId)) ||
    exSup.find(r => names.includes(clean(r.fields.Supplier)));
  if (!m) continue;
  s.existingSupplierId = m.id;
  s.existingSupplierName = m.fields.Supplier || '';
  const pool = exItems.filter(r => (r.fields.Supplier || []).includes(m.id));
  for (const it of s.items) {
    const want = new Set([it.name, ...(it.aliases || [])].map(clean));
    const hit = pool.find(r => [r.fields.Item, ...String(r.fields.Aliases || '').split('\n')].some(n => n && want.has(clean(n))));
    if (hit) { it.existingItemId = hit.id; it.existingItemName = hit.fields.Item || ''; }
  }
}

// Proposed Suppliers rows (Catalog JSON under 90,000 chars)
const rows = catalog.suppliers.map(s => {
  let json = JSON.stringify(s);
  if (json.length > 90000) {
    s.items.forEach(i => { if (i.aliases && i.aliases.length > 10) i.aliases = i.aliases.slice(0, 10); });
    s.notes.push('רשימת הכתיבים קוצרה ל-10 לכל פריט');
    json = JSON.stringify(s);
  }
  return {
    Proposal: (s.name || s.key) + ' – ' + B.batchName, Batch: [B.batchId], 'Supplier Key': s.key,
    'Supplier Name': s.name || '', 'Tax ID': s.taxId || '', 'Existing Supplier': s.existingSupplierId ? [s.existingSupplierId] : [],
    'Items Count': s.items.length, 'Catalog JSON': json.slice(0, 99000), Status: 'Pending',
  };
});
const oldIds = all('Get Old Proposals').filter(r => (r.fields.Batch || []).includes(B.batchId)).map(r => ({ id: r.id }));

// batch fields
const dm = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '?';
const p = catalog.period;
const period = p.start ? dm(p.start) + '–' + dm(p.end) + ', ' + p.days + ' ימים' : '';
const skipped = [...B.unreadable, ...catalog.skipped];
const notes = [
  ...skipped.map(x => 'דולג: ' + x.doc + ' – ' + x.reason),
  ...problems.map(x => 'איחוד: ' + x),
].join('\n').slice(0, 20000);
const itemsAll = catalog.suppliers.flatMap(s => s.items);
const noUnit = itemsAll.filter(i => !i.countUnit).length;
const byPack = itemsAll.filter(i => i.countUnit && i.countUnit === i.packName && !['ק"ג', 'ליטר', 'יחידה'].includes(i.countUnit)).length;

// alert
const rest = ($('Find Restaurant').first().json.fields || {});
const cfg = ($('Get Config').first().json.fields || {});
const base = String(cfg['n8n Base URL'] || 'https://YOUR-N8N.app.n8n.cloud').trim().replace(/\/+$/, '');
const link = base + '/webhook/YOUR_CATALOG_PAGE_WEBHOOK_ID/pilot-catalog/' + B.restaurant + '?b=' + B.batchId + '&t=' + B.token;
const lines = [
  '<b>קטלוג מוכן לאישור – ' + esc(rest.Name || B.restaurant) + '</b>',
  catalog.suppliers.length + ' ספקים, ' + itemsAll.length + ' פריטים מתוך ' + B.docsRead + ' מסמכים' + (period ? ' (' + esc(period) + ')' : ''),
];
if (noUnit) lines.push(noUnit + ' פריטים בלי יחידה – צריך להשלים בדף');
if (byPack) lines.push(byPack + ' פריטים נספרים באריזה (ארגז/קרטון) – כדאי לבדוק');
if (skipped.length) lines.push(skipped.length + ' מסמכים דולגו');
if (problems.length || clusters.length < asked.length) lines.push('יש הערות באיחוד – פרטים בדף');
lines.push('', '<a href="' + esc(link) + '">לבדיקה ואישור</a>');

return [{ json: {
  rows, oldIds,
  batchUpdate: { id: B.batchId, Status: 'Ready', 'Docs Read': B.docsRead, 'Docs Skipped': skipped.length, Period: period, Notes: notes },
  chatId: String(cfg['Alert Chat ID'] || 'YOUR_TELEGRAM_CHAT_ID'),
  alert: lines.join('\n'),
} }];
