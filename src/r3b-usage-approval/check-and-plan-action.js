const sel = v => v && typeof v === 'object' ? v.name : (v || '');
// nodes after "Restaurant Found For Action?" do not run for an unknown restaurant
const all = n => { try { return $(n).all().map(i => i.json).filter(r => r && r.id); } catch (e) { return []; } };

function plan(req, suggestionRecs, staffRecs, now) {
  const fail = (code, error) => ({ ok: false, code, error, itemUpdates: [], suggestionUpdates: [] });
  const rows = suggestionRecs.filter(r => req.t && r.fields.Token === req.t);
  if (!rows.length) return fail(403, 'הקישור לא תקין או שפג תוקפו.');
  const staff = staffRecs.map(r => r.fields.Name).filter(Boolean);
  if (!staff.includes(req.reviewer)) return fail(400, 'בחרו מי מאשר.');
  const byId = {};
  rows.forEach(r => { byId[r.id] = r; });
  const sent = req.rows.filter(x => x && byId[x.id]);
  if (!sent.length) return fail(400, 'אין שורות לשמירה.');
  if (sent.some(x => sel(byId[x.id].fields.Status) !== 'Pending')) return fail(409, 'ההצעות כבר טופלו. רעננו את הדף.');

  const itemUpdates = []; const suggestionUpdates = [];
  for (const x of sent) {
    const f = byId[x.id].fields;
    const itemId = (f.Item || [])[0];
    // R5e: the suggestion says which Items field it is for (empty = Daily Usage). Values arrive in count units.
    const field = sel(f.Field) === 'Usage per Guest' ? 'Usage per Guest' : 'Daily Usage';
    const base = { id: x.id, 'Reviewed By': req.reviewer, 'Reviewed At': now };
    if (!x.apply) { suggestionUpdates.push(Object.assign(base, { Status: 'Rejected' })); continue; }
    const raw = String(x.value ?? '').trim().replace(',', '.');
    const v = Number(raw);
    if (!raw || !isFinite(v) || v < 0 || v > 100000) return fail(400, 'ערך לא תקין: ' + (f.Suggestion || 'פריט') + '.');
    if (!itemId) return fail(400, 'להצעה אין פריט: ' + (f.Suggestion || '') + '.');
    const dec = field === 'Usage per Guest' ? 100000 : 100;
    const val = Math.round(v * dec) / dec;
    itemUpdates.push({ id: itemId, [field]: val });
    const upd = Object.assign(base, { Status: 'Approved' });
    if (val !== f.Measured) upd.Note = ((f.Note ? f.Note + '\n' : '') + 'אושר עם ערך ' + val).trim();
    suggestionUpdates.push(upd);
  }
  const a = itemUpdates.length, r = suggestionUpdates.length - a;
  return { ok: true, itemUpdates, suggestionUpdates, message: 'נשמר. עודכנו ' + a + ' פריטים' + (r ? ', ' + r + ' הצעות נדחו' : '') + '.' };
}

const req = $('Read Action').first().json;
return [{ json: plan(req, all('Get Suggestions For Action'), all('Get Reviewers For Action'), new Date().toISOString()) }];
