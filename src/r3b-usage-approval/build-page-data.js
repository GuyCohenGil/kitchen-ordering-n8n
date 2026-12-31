const sel = v => v && typeof v === 'object' ? v.name : (v || '');
// nodes after "Restaurant Found?" do not run for an unknown restaurant
const all = n => { try { return $(n).all().map(i => i.json).filter(r => r && r.id); } catch (e) { return []; } };
// R5e: a Usage per Guest suggestion is shown in grams / ml per guest when the count unit is kg / liter.
// The page sends back count units (value / factor).
function display(field, unit) {
  if (field !== 'Usage per Guest') return { factor: 1, unit: unit, dp: 1 };
  if (unit === 'ק"ג') return { factor: 1000, unit: 'גרם לאדם', dp: 1 };
  if (unit === 'ליטר') return { factor: 1000, unit: 'מ"ל לאדם', dp: 1 };
  return { factor: 1, unit: unit + ' לאדם', dp: 4 };
}
const link = $('Read Link').first().json;
const rest = ($('Find Restaurant').first().json || {}).fields || {};
const items = {};
all('Get Items').forEach(r => { items[r.id] = r.fields; });
const rows = all('Get Suggestions').filter(r => link.t && r.fields.Token === link.t && sel(r.fields.Status) !== 'Superseded');

const data = !rows.length ? { ok: false } : {
  ok: true, t: link.t, restaurant: rest.Name || rest.Code || '',
  rows: rows.map(r => {
    const f = r.fields;
    const it = items[(f.Item || [])[0]] || {};
    const field = sel(f.Field) || 'Daily Usage';
    const pg = field === 'Usage per Guest';
    const d = display(field, sel(it['Count Unit']));
    return {
      id: r.id, item: it.Item || f.Suggestion || '?', field, unit: d.unit, factor: d.factor, dp: d.dp,
      // per guest: 0 = no value yet
      current: pg && !(f.Current > 0) ? null : (f.Current ?? null),
      measured: f.Measured ?? null, changePct: f['Change %'] ?? null, days: f.Days ?? null, pairs: f.Pairs ?? null,
      received: f.Received ?? null, period: f.Period || '', note: f.Note || '', status: sel(f.Status),
      reviewedBy: f['Reviewed By'] || '', now: it[field] ?? null,
    };
  }).sort((a, b) => Math.abs(b.changePct || 0) - Math.abs(a.changePct || 0)),
  reviewers: all('Get Reviewers').map(r => r.fields.Name).filter(Boolean),
};
if (data.ok) data.perGuest = data.rows.every(r => r.field === 'Usage per Guest');
return [{ json: { ok: data.ok, dataJson: JSON.stringify(data).replace(/</g, '\\u003c') } }];
