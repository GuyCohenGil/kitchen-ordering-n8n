// ---------- R4c GET: data for the approval page ----------
const sel = v => v && typeof v === 'object' ? v.name : (v || '');
// nodes after "Restaurant Found?" do not run for an unknown restaurant
const all = n => { try { return $(n).all().map(i => i.json).filter(r => r && r.id); } catch (e) { return []; } };
const link = $('Read Link').first().json;
const rest = ($('Find Restaurant').first().json || {}).fields || {};
const batch = all('Get Batch').find(r => r.id === link.b);
const bf = batch ? batch.fields : {};
let data = { ok: false };
if (batch && link.t && bf.Token === link.t && ['Ready', 'Approved'].includes(sel(bf.Status))) {
  const props = all('Get Proposals').filter(r => (r.fields.Batch || []).includes(batch.id));
  data = {
    ok: true, t: link.t, b: batch.id, restaurant: rest.Name || rest.Code || '', status: sel(bf.Status),
    approvedBy: bf['Approved By'] || '', period: bf.Period || '', docsRead: bf['Docs Read'] ?? null,
    batchNotes: String(bf.Notes || '').split('\n').filter(Boolean).slice(0, 40),
    suppliers: props.map(r => {
      let c = {};
      try { c = JSON.parse(r.fields['Catalog JSON'] || '{}'); } catch (e) {}
      return {
        id: r.id, status: sel(r.fields.Status), existing: !!(r.fields['Existing Supplier'] || [])[0],
        existingName: c.existingSupplierName || '', name: c.name || r.fields['Supplier Name'] || '',
        taxId: c.taxId || r.fields['Tax ID'] || '', category: c.category || '', orderDays: c.orderDaysSuggested || [],
        deliveryDays: c.deliveryDays || [], lead: c.leadDaysSuggested ?? 1, docs: c.docs ?? null, notes: c.notes || [],
        items: (c.items || []).map(i => ({
          key: i.key, name: i.name || '', aliases: i.aliases || [], storage: i.storage || '', countUnit: i.countUnit || '',
          packName: i.packName || '', packSize: i.packSize ?? null, dailyUsage: i.dailyUsage ?? null, notes: i.notes || [],
          existing: i.existingItemName || '', deliveries: i.deliveries || 0, total: i.totalPurchased ?? null,
          purchaseUnit: i.purchaseUnit || '', lastPrice: i.lastPrice ?? null,
        })),
      };
    }).sort((a, b) => b.items.length - a.items.length),
    reviewers: all('Get Reviewers').map(r => r.fields.Name).filter(Boolean),
  };
}
return [{ json: { ok: data.ok, dataJson: JSON.stringify(data).replace(/</g, '\\u003c') } }];
