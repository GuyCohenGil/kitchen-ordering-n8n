// ---------- R4c POST: link items and proposals to the created suppliers ----------
const p = $('Check And Plan Action').first().json;
let created = [];
try { created = $('Create Suppliers').all().map(i => i.json.id); } catch (e) {}
if (created.length !== p.newSuppliers.length || created.some(id => !id)) throw new Error('Created suppliers do not match the plan');
const sid = g => g.supplierId || created[g.ref];
const items = p.groups.flatMap(g => g.items.map(f => Object.assign({}, f, { Supplier: [sid(g)] })));
const proposalUpdates = p.proposalUpdates.map(u => {
  const o = Object.assign({}, u);
  if ('ref' in o) { o['Created Supplier'] = [created[o.ref]]; delete o.ref; }
  return o;
});
return [{ json: { items, proposalUpdates, batchUpdate: p.batchUpdate, message: p.message } }];
