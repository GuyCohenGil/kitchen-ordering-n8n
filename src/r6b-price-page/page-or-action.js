// R6b – price page logic: page data (GET) and action plan (POST). Pasted into the Code nodes of R6b.
const VOLATILE_CATS = ['ירקות ופירות', 'דגים'];
const DOC_HE_B = { 'Tax Invoice': 'חשבונית מס', 'Delivery Note': 'תעודת משלוח', Receipt: 'קבלה', 'Tax Invoice Receipt': 'חשבונית מס/קבלה', Other: 'מסמך' };
const sel = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v.name : (v || '');
const one = v => (Array.isArray(v) ? v[0] : v) || '';
const numv = v => { if (v === null || v === undefined || v === '') return null; const n = Number(String(v).replace(/[₪,\s]/g, '')); return isFinite(n) ? n : null; };
const r2 = n => Math.round(n * 100) / 100;
const r4 = n => Math.round(n * 10000) / 10000;
const fmtB = n => (Math.round(n * 100) / 100).toString();
const day10 = s => String(s || '').slice(0, 10);

function creditMessage(businessName, supplierName, credits) {
  const lines = credits.map(c =>
    '• ' + c.itemName + ', ' + (c.docLabel || '') + ': ' + fmtB(c.qty) + ' ' + c.unit +
    ', חויב ' + fmtB(c.paid) + ' במקום ' + fmtB(c.expected) + ' = ' + fmtB(c.amount) + ' ₪');
  const total = credits.reduce((s, c) => s + c.amount, 0);
  return 'שלום ' + supplierName + ',\n' +
    'במסמכים האחרונים חויבנו מעל המחיר שסוכם:\n' + lines.join('\n') +
    '\nסה"כ לזיכוי: ' + fmtB(r2(total)) + ' ₪ (לפני מע"מ).\n' +
    'נשמח לתעודת זיכוי. תודה, ' + businessName;
}

// 050-1234567 -> 972501234567 ; already international stays.
function intlPhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('972')) return d;
  if (d.startsWith('0')) return '972' + d.slice(1);
  return d;
}

function indexes(itemRecs, supplierRecs, invoiceRecs) {
  const sup = {}; for (const s of supplierRecs) sup[s.id] = s.fields || {};
  const inv = {}; for (const i of invoiceRecs) inv[i.id] = i.fields || {};
  const items = {};
  for (const r of itemRecs) {
    const f = r.fields || {};
    const sid = one(f.Supplier);
    const cat = sup[sid] ? sel(sup[sid].Category) : '';
    const pm = sel(f['Price Mode']);
    items[r.id] = { id: r.id, name: f.Item || '', unit: sel(f['Count Unit']), active: f.Active === true, supplierId: sid,
      supplierName: sup[sid] ? sup[sid].Supplier || '' : '', priceMode: pm,
      mode: pm === 'Fixed' || pm === 'Volatile' ? pm : (VOLATILE_CATS.includes(cat) ? 'Volatile' : 'Fixed'),
      agreedPrice: numv(f['Agreed Price']), agreedUnit: f['Agreed Unit'] || '', agreedSince: day10(f['Agreed Since']), agreedUntil: day10(f['Agreed Until']),
      rangeMin: numv(f['Range Min']), rangeMax: numv(f['Range Max']), currentCost: numv(f['Current Cost']), currentCostDate: day10(f['Current Cost Date']),
      packName: f['Pack Name'] || '', packSize: numv(f['Pack Size']) };
  }
  const docLabel = id => { const f = inv[id]; return f ? (DOC_HE_B[sel(f['Doc Type'])] || 'מסמך') + ' ' + (f['Doc Number'] || '') : ''; };
  return { sup, inv, items, docLabel };
}

/** GET: everything the page shows. */
function pageData(link, settings, pendingRecs, creditRecs, itemRecs, supplierRecs, invoiceRecs, staffRecs) {
  const { sup, items, docLabel } = indexes(itemRecs, supplierRecs, invoiceRecs);
  const businessName = settings['Business Name'] || '';

  // 1. pending decisions, grouped by item
  const byItem = {};
  for (const r of pendingRecs) {
    const f = r.fields || {};
    if (sel(f.Decision) !== 'Pending') continue;
    const id = one(f.Item);
    const it = items[id];
    if (!it) continue;
    const g = byItem[id] = byItem[id] || { itemId: id, name: it.name, unit: it.unit, supplierName: it.supplierName, mode: it.mode, rows: [] };
    g.rows.push({ id: r.id, date: day10(f['Doc Date']), doc: docLabel(one(f.Invoice)), status: sel(f.Status), paid: numv(f.Paid),
      refType: sel(f['Reference Type']), ref: numv(f.Reference), rangeMin: numv(f['Range Min']), rangeMax: numv(f['Range Max']),
      diffPct: numv(f['Diff %']), monthly: numv(f['Monthly Impact']), qty: numv(f.Qty), note: f.Note || '' });
  }
  const pending = Object.values(byItem).map(g => {
    g.rows.sort((a, b) => (a.date < b.date ? 1 : -1));
    const last = g.rows[0];
    return Object.assign(g, { lastPaid: last.paid, ref: last.ref, refType: last.refType, rangeMin: last.rangeMin, rangeMax: last.rangeMax,
      diffPct: last.diffPct, monthly: last.monthly });
  }).sort((a, b) => (b.monthly || 0) - (a.monthly || 0));

  // 2. credits by supplier (Open and Requested)
  const bySup = {};
  for (const c of creditRecs) {
    const f = c.fields || {};
    const st = sel(f.Status);
    if (st !== 'Open' && st !== 'Requested') continue;
    const sid = one(f.Supplier);
    const s = sup[sid] || {};
    const it = items[one(f.Item)] || { name: '', unit: '' };
    const g = bySup[sid] = bySup[sid] || { supplierId: sid, name: s.Supplier || '', channel: sel(s.Channel), phone: intlPhone(s['Contact Phone']),
      email: s['Contact Email'] || '', credits: [], total: 0, openTotal: 0 };
    const amount = numv(f.Amount) || 0;
    g.credits.push({ id: c.id, itemName: it.name, unit: it.unit, docLabel: docLabel(one(f.Invoice)), qty: numv(f.Qty) || 0, paid: numv(f.Paid) || 0,
      expected: numv(f.Expected) || 0, amount, status: st, reason: sel(f.Reason), requestedAt: day10(f['Requested At']) });
    g.total = r2(g.total + amount);
    if (st === 'Open') g.openTotal = r2(g.openTotal + amount);
  }
  const credits = Object.values(bySup).map(g => {
    const open = g.credits.filter(c => c.status === 'Open');
    const msg = creditMessage(businessName, g.name, open.length ? open : g.credits);
    return Object.assign(g, {
      message: msg,
      whatsapp: g.phone ? 'https://wa.me/' + g.phone + '?text=' + encodeURIComponent(msg) : '',
      mailto: g.email ? 'mailto:' + g.email + '?subject=' + encodeURIComponent('בקשת זיכוי – ' + businessName) + '&body=' + encodeURIComponent(msg) : '',
    });
  }).sort((a, b) => b.total - a.total);

  // 3. all active items
  const prices = Object.values(items).filter(i => i.active).sort((a, b) => (a.supplierName + a.name).localeCompare(b.supplierName + b.name, 'he'));

  return {
    ok: true, r: link.r, t: link.t, businessName, today: link.today,
    reviewers: staffRecs.filter(r => r.fields && r.fields.Name).map(r => r.fields.Name),
    pending, credits, prices,
  };
}

/** POST: validate and turn one action into Airtable writes. */
function planAction(req, settings, pendingRecs, creditRecs, itemRecs, staffRecs, nowIso) {
  const now = nowIso || new Date().toISOString();
  const today = req.today || now.slice(0, 10);
  const out = { ok: true, message: '', logUpdates: [], creditUpserts: [], creditUpdates: [], itemUpdates: [] };
  const fail = (code, error) => ({ ok: false, code, error, logUpdates: [], creditUpserts: [], creditUpdates: [], itemUpdates: [] });
  const staff = staffRecs.map(r => r.fields && r.fields.Name).filter(Boolean);
  const who = staff.includes(req.reviewer) ? req.reviewer : '';
  if (!who) return fail(400, 'בחרו מי מאשר.');
  const items = {}; for (const r of itemRecs) items[r.id] = r;
  const a = req.action;

  if (['accept', 'acceptAgreed', 'acceptRange', 'dispute'].includes(a)) {
    const item = items[req.itemId];
    if (!item) return fail(400, 'הפריט לא נמצא.');
    const rows = pendingRecs.filter(r => sel(r.fields.Decision) === 'Pending' && one(r.fields.Item) === item.id)
      .sort((x, y) => (day10(x.fields['Doc Date']) < day10(y.fields['Doc Date']) ? 1 : -1));
    if (!rows.length) return fail(409, 'אין מחירים שמחכים להחלטה בפריט הזה. רעננו את הדף.');
    const decision = a === 'dispute' ? 'Disputed' : 'Accepted';
    for (const r of rows) out.logUpdates.push({ id: r.id, Decision: decision, 'Decided By': who, 'Decided At': now });
    const name = item.fields.Item || '';
    if (a === 'acceptAgreed') {
      const paid = numv(rows[0].fields.Paid);
      if (!(paid > 0)) return fail(400, 'אין מחיר אחרון לקבוע כמוסכם.');
      out.itemUpdates.push({ id: item.id, 'Agreed Price': r2(paid), 'Agreed Unit': '', 'Agreed Since': today, 'Agreed Until': null });
      out.message = name + ': המחיר התקבל ונקבע כמחיר מוסכם (' + fmtB(r2(paid)) + ' ₪).';
    } else if (a === 'acceptRange') {
      const min = numv(req.min), max = numv(req.max);
      if (!(min > 0) || !(max > 0) || min > max) return fail(400, 'טווח לא תקין: מינימום ומקסימום חיוביים, מינימום ≤ מקסימום.');
      out.itemUpdates.push({ id: item.id, 'Range Min': r2(min), 'Range Max': r2(max) });
      out.message = name + ': המחיר התקבל והטווח עודכן ל-' + fmtB(min) + '–' + fmtB(max) + ' ₪.';
    } else if (a === 'dispute') {
      for (const r of rows) {
        const f = r.fields;
        const paid = numv(f.Paid), ref = numv(f.Reference), qty = numv(f.Qty);
        if (!(paid > 0) || !(ref > 0) || !(qty > 0) || paid <= ref) continue;
        out.creditUpserts.push({ Key: f.Key, Supplier: [].concat(f.Supplier || []), Item: [item.id], Invoice: [].concat(f.Invoice || []), 'Price Log': [r.id],
          Qty: qty, Paid: paid, Expected: ref, Amount: r2((paid - ref) * qty), Reason: 'Disputed Increase', Status: 'Open' });
      }
      out.message = name + ': נפתחו ' + out.creditUpserts.length + ' בקשות זיכוי. הן בלשונית הזיכויים.';
    } else {
      out.message = name + ': המחיר התקבל ויהיה הבסיס מעכשיו.';
    }
    return out;
  }

  if (a === 'markSent') {
    const open = creditRecs.filter(c => sel(c.fields.Status) === 'Open' && one(c.fields.Supplier) === req.supplierId);
    if (!open.length) return fail(409, 'אין זיכויים פתוחים לספק הזה. רעננו את הדף.');
    for (const c of open) out.creditUpdates.push({ id: c.id, Status: 'Requested', 'Requested At': now });
    out.message = 'סומן שנשלח (' + open.length + ' זיכויים).';
    return out;
  }
  if (a === 'credited' || a === 'drop') {
    const c = creditRecs.find(x => x.id === req.creditId);
    if (!c || !['Open', 'Requested'].includes(sel(c.fields.Status))) return fail(409, 'הזיכוי כבר נסגר. רעננו את הדף.');
    if (a === 'credited') {
      out.creditUpdates.push({ id: c.id, Status: 'Credited', 'Closed At': now });
      out.message = 'סומן שהתקבל זיכוי.';
    } else {
      const reason = String(req.reason || '').trim().slice(0, 300);
      if (!reason) return fail(400, 'כתבו למה מוותרים.');
      out.creditUpdates.push({ id: c.id, Status: 'Dropped', 'Closed At': now, Note: ((c.fields.Note ? c.fields.Note + '\n' : '') + 'ויתור (' + who + '): ' + reason) });
      out.message = 'הזיכוי סומן כוויתור.';
    }
    return out;
  }
  if (a === 'saveItem') {
    const item = items[req.itemId];
    if (!item) return fail(400, 'הפריט לא נמצא.');
    const f = item.fields;
    const p = req.item || {};
    const mode = ['Fixed', 'Volatile'].includes(p.priceMode) ? p.priceMode : null;
    const bad = [];
    const money = (k, label) => { if (p[k] === '' || p[k] == null) return null; const v = numv(p[k]); if (!(v > 0)) { bad.push(label); return undefined; } return v; };
    const agreed = money('agreedPrice', 'מחיר מוסכם');
    const rMin = money('rangeMin', 'טווח מינימום');
    const rMax = money('rangeMax', 'טווח מקסימום');
    const cost = money('currentCost', 'עלות נוכחית');
    const until = String(p.agreedUntil || '');
    if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) bad.push('תאריך סיום');
    if (rMin != null && rMax != null && rMin > rMax) bad.push('טווח (מינימום גדול ממקסימום)');
    if (rMin != null && rMax == null) bad.push('טווח בלי מקסימום');
    if (bad.length) return fail(400, 'ערכים לא תקינים: ' + bad.join(', ') + '.');
    const upd = { id: item.id, 'Price Mode': mode, 'Agreed Price': agreed, 'Agreed Unit': String(p.agreedUnit || '').trim().slice(0, 40),
      'Agreed Until': until || null, 'Range Min': rMin, 'Range Max': rMax };
    if (agreed == null) upd['Agreed Since'] = null;
    else if (numv(f['Agreed Price']) !== agreed) upd['Agreed Since'] = today;
    if (cost != null && r4(cost) !== r4(numv(f['Current Cost']) || 0)) { upd['Current Cost'] = cost; upd['Current Cost Date'] = today; }
    out.itemUpdates.push(upd);
    out.message = (f.Item || '') + ': נשמר. מסמכים שכבר נבדקו לא מחושבים מחדש.';
    return out;
  }
  return fail(400, 'פעולה לא מוכרת.');
}

const req = $('Read Request').first().json;
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const settings = $('Get Settings').first().json.fields || {};
const today = $now.setZone('Asia/Jerusalem').toISODate();
if (req.isPost) {
  const plan = planAction(Object.assign({}, req, { today }), settings, all('Get Pending'), all('Get Credits'), all('Get Items'), all('Get Reviewers'));
  return [{ json: Object.assign({ isPost: true }, plan) }];
}
const data = pageData({ r: req.r, t: req.t, today }, settings, all('Get Pending'), all('Get Credits'), all('Get Items'), all('Get Suppliers'), all('Get Invoices'), all('Get Reviewers'));
return [{ json: { isPost: false, ok: true, dataJson: JSON.stringify(data).replace(/</g, '\\u003c') } }];
