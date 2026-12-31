const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
// מילת יחידה -> יחידת הספירה בטבלת Items
const UNITS = { 'קילוגרם': 'ק"ג', 'ק"ג': 'ק"ג', 'קג': 'ק"ג', 'קילו': 'ק"ג', 'kg': 'ק"ג', 'ליטר': 'ליטר', "יח'": 'יחידה', 'יחידות': 'יחידה', 'יחידה': 'יחידה',
  // אריזות: פריט שנספר באריזה (פטריות בארגז), או המרה לפי Pack Size כשהפריט נספר בק"ג/ליטר/יחידה
  'ארגזים': 'ארגז', 'ארגז': 'ארגז', 'קרטונים': 'קרטון', 'קרטון': 'קרטון', "קרט'": 'קרטון', 'שקים': 'שק', 'שק': 'שק',
  'חבילות': 'חבילה', 'חבילה': 'חבילה', 'מגשים': 'מגש', 'מגש': 'מגש' };
const unitOf = w => UNITS[String(w || '').trim().toLowerCase()] || String(w || '').trim();
const DAY_DONE_MIN = 16 * 60;   // ספירה אחרי השעה הזו: הצריכה של היום כבר ירדה מהמלאי
const NIGHT_END_MIN = 6 * 60;   // ספירה לפני השעה הזו שייכת למשמרת הסגירה של אתמול
const DRAFT_AHEAD_DAYS = 1;     // טיוטה נפתחת רק להזמנה של היום או של מחר
const HIGH_DAYS = 21;           // כמות מעל צריכה של 21 יום + מלאי ביטחון מסומנת כחשודה

function norm(s) {
  return String(s || '').replace(/[֑-ׇ]/g, '').replace(/["'״׳.,:;\-–_()]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

// מנקה שורה לפני קריאה: גרשיים עבריים ומסולסלים, תבליט בתחילת שורה, נקודה או אימוג'י בסוף
function tidy(line) {
  return String(line || '')
    .replace(/[״”“„]/g, '"').replace(/[׳’‘]/g, "'")
    .replace(/^[\s•*·]+/, '')
    .replace(/[\s.!?…‍-‏️☀-➿\u{1F000}-\u{1FAFF}]+$/u, '')
    .trim();
}

function parseLines(text) {
  const lines = String(text || '').split(/\n|،|,(?![0-9])|(?<![0-9]),/).map(tidy).filter(Boolean);
  const parsed = [];
  const bad = [];
  const unit = '(' + Object.keys(UNITS).sort((a, b) => b.length - a.length).map(u => u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')';
  const nameFirst = new RegExp('^(.+?)[\\s:=\\-–]*([0-9]+(?:[.,][0-9]+)?)\\s*' + unit + '?\\s*$', 'i');
  const numFirst = new RegExp('^([0-9]+(?:[.,][0-9]+)?)\\s*' + unit + '?\\s+(.+)$', 'i');
  for (const raw of lines) {
    let m = raw.match(nameFirst);
    if (m && norm(m[1])) { parsed.push({ raw, name: m[1].trim(), qty: Number(m[2].replace(',', '.')), unit: m[3] ? UNITS[m[3].toLowerCase()] : '' }); continue; }
    m = raw.match(numFirst);
    if (m && norm(m[3])) { parsed.push({ raw, name: m[3].trim(), qty: Number(m[1].replace(',', '.')), unit: m[2] ? UNITS[m[2].toLowerCase()] : '' }); continue; }
    bad.push(raw);
  }
  return { parsed, bad };
}

// מתי אפשר באמת להזמין מהספק, מתי זה מגיע, וכמה ימי שירות ההזמנה צריכה לכסות.
// מחליף את coverage(): מתחשב בשעת הספירה ובשעת הסגירה (Cutoff) של הספק.
function orderWindow(orderDays, todayIdx, nowMin, cutoff, leadDays) {
  const idx = (orderDays || []).map(d => DAYS.indexOf(d)).filter(i => i >= 0);
  if (!idx.length) return null;
  const c = String(cutoff || '').match(/^(\d{1,2}):(\d{2})$/);
  const cut = c ? Number(c[1]) * 60 + Number(c[2]) : 24 * 60;
  const lead = Number(leadDays) || 0;
  let place = -1, next = -1;
  for (let k = 0; k < 15 && next < 0; k++) {
    if (!idx.includes((todayIdx + k) % 7)) continue;
    if (place < 0) { if (k > 0 || nowMin <= cut) place = k; }
    else next = k;
  }
  const usageToday = nowMin < DAY_DONE_MIN ? 1 : 0;
  return { placeIn: place, arrivesIn: place + lead, nextArrivesIn: next + lead, coverDays: next + lead - 1 + usageToday, usageToday };
}

function packsFor(dailyUsage, cov, safety, onHand, packSize) {
  const need = Math.round((dailyUsage * cov + safety - onHand) * 10000) / 10000;
  return { need, packs: Math.max(0, Math.ceil(need / (packSize || 1))) };
}

function makeToken() {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  let t = '';
  for (let i = 0; i < 24; i++) t += abc[Math.floor(Math.random() * abc.length)];
  return t;
}

function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function ddmm(iso) { return iso.slice(8, 10) + '/' + iso.slice(5, 7); }
function dayOf(iso) { return DAYS[new Date(iso + 'T12:00:00Z').getUTCDay()]; }
function num(n) { return String(Math.round(n * 100) / 100); }

// ---- R5e Events mode: from events_core.js (test_events.js), copied verbatim. Own scope: addDays() and round() here
// differ from the ones above. ----
const EV = (function () {
const DEFAULTS = {
  defaultGuestsPct: 60,     // show without an estimate: % of Venue Capacity (Settings.Default Guests %)
  minGuestsForSuggestion: 300,
  minIntervalsForSuggestion: 3,
  suggestChangePct: 15,
  pastYearGraceDays: 30,    // "23.11" seen in December is still this year if within 30 days back
};

function pad(n) { return String(n).padStart(2, '0'); }

function addDays(isoDate, n) {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// settings: {venueCapacity, defaultGuestsPct}
// Guests used for planning one event: actual (past) > expected > sold out = capacity > default % of capacity.
function eventGuests(ev, settings, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {}, settings || {});
  if (ev.siteStatus === 'Removed' || ev.cancelled) return { guests: 0, basis: 'removed' };
  if (isCount(ev.actualGuests)) return { guests: Number(ev.actualGuests), basis: 'actual' };
  if (isCount(ev.expectedGuests)) return { guests: Number(ev.expectedGuests), basis: 'expected' };
  const cap = Number(o.venueCapacity) || 0;
  if (ev.siteStatus === 'Sold Out' && cap) return { guests: cap, basis: 'sold out', assumed: true };
  if (cap) return { guests: Math.round(cap * o.defaultGuestsPct / 100), basis: 'default', assumed: true };
  return { guests: 0, basis: 'unknown', assumed: true };
}

function isCount(v) {
  return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;
}

// Keyed by the day the stock is needed. settings.prepLeadDays (Settings.Prep Lead Days, default 0):
// prep for a show starts that many days before it, so its demand counts on that earlier day.
function guestsByDay(events, settings, opts) {
  const m = {};
  const lead = Math.max(0, Number((settings || {}).prepLeadDays) || 0);
  for (const ev of events || []) {
    const g = eventGuests(ev, settings, opts);
    const day = lead ? addDays(ev.date, -lead) : ev.date;
    const d = (m[day] = m[day] || { guests: 0, events: [], assumed: [] });
    d.guests += g.guests;
    d.events.push({ title: ev.title, time: ev.time, guests: g.guests, basis: g.basis });
    if (g.assumed) d.assumed.push(ev);
  }
  return m;
}

// item: {name, usagePerGuest, dailyUsage, countUnit}
// No fixed daily part: staff meals are rung up as dishes and vary day to day, so they are part
// of the measured usage per guest, not a separate constant.
// days: ISO dates in the coverage window (same window R1b already computes)
// Returns {demand, byDay:[{date, guests, demand}], notes:[...], fallback:boolean}
function windowDemand(item, days, gByDay) {
  const perGuest = Number(item.usagePerGuest);
  const notes = [];
  if (!(perGuest > 0)) {
    // Not set up for events yet: keep the old behaviour so the order is not zero.
    const du = Number(item.dailyUsage) || 0;
    return { demand: round(du * days.length, 3), byDay: days.map(d => ({ date: d, guests: null, demand: du })), notes: ['אין צריכה לאדם, חושב לפי צריכה יומית'], fallback: true };
  }
  const byDay = days.map(d => {
    const g = (gByDay[d] && gByDay[d].guests) || 0;
    return { date: d, guests: g, demand: round(perGuest * g, 3) };
  });
  const demand = round(byDay.reduce((s, x) => s + x.demand, 0), 3);
  return { demand, byDay, notes, fallback: false };
}

// Lines for the counter / orderer: which shows the order covers and what was assumed.
function windowSummary(days, gByDay) {
  const lines = [];
  const assumed = [];
  for (const d of days) {
    const x = gByDay[d];
    if (!x || !x.events.length) continue;
    for (const e of x.events) lines.push(d.slice(8, 10) + '/' + d.slice(5, 7) + ' ' + e.title + ': ' + e.guests + (e.basis === 'expected' || e.basis === 'actual' ? '' : ' (הנחה)'));
    for (const e of x.assumed) assumed.push(e.title);
  }
  const total = days.reduce((s, d) => s + ((gByDay[d] && gByDay[d].guests) || 0), 0);
  return { total, lines, assumed, text: lines.length ? 'ההזמנה מכסה ' + lines.length + ' הופעות, ' + total + ' אנשים' : 'אין הופעות בתקופה שההזמנה מכסה' };
}

function round(n, d) {
  const f = Math.pow(10, d == null ? 2 : d);
  return Math.round(n * f) / f;
}

return { guestsByDay, windowDemand, windowSummary };
})();

// ev (R5e, Settings.Demand Mode = Events): { gByDay, link }. null = Daily, exactly as before.
// Events mode: demand over every calendar day of the same order window = Usage per Guest × guests that day
// (EV.windowDemand). Safety stock, on hand, inbound and pack rounding are unchanged.
function plan(input, supplierRecs, itemRecs, orderRecs, countRecs, lineRecs, ev) {
  const date = input.date;
  const todayIdx = Number(input.dayIndex);
  const nowMin = Number(input.nowMin);
  const { parsed, bad } = parseLines(input.text);
  const suppliers = supplierRecs.map(r => ({
    id: r.id, name: r.fields.Supplier, orderDays: r.fields['Order Days'] || [], cutoff: r.fields.Cutoff || '',
    lead: r.fields['Lead Days'] === undefined || r.fields['Lead Days'] === null ? 1 : Number(r.fields['Lead Days']) || 0,
  }));
  const supplierIds = new Set(suppliers.map(s => s.id));
  const items = itemRecs
    .filter(r => (r.fields.Supplier || []).some(id => supplierIds.has(id)))
    .map(r => ({
      id: r.id, name: r.fields.Item, supplierId: (r.fields.Supplier || []).find(id => supplierIds.has(id)),
      keys: [r.fields.Item].concat(String(r.fields.Aliases || '').split('\n')).map(norm).filter(Boolean),
      unit: r.fields['Count Unit'] || '', packName: r.fields['Pack Name'] || 'יחידה', packSize: Number(r.fields['Pack Size']) || 1,
      packUnit: unitOf(r.fields['Pack Name']), packSizeSet: Number(r.fields['Pack Size']) > 0,
      dailyUsage: Number(r.fields['Daily Usage']) || 0, safety: Number(r.fields['Safety Stock']) || 0,
      storage: r.fields.Storage || '', sort: Number(r.fields.Sort) || 0,
      usagePerGuest: Number(r.fields['Usage per Guest']) || 0,
    }));

  // Events mode: the calendar days from the first day of use (today before 16:00, else tomorrow) to the day before `end`.
  const windowDays = (w, end) => { const out = []; for (let k = 1 - w.usageToday; k <= end - 1; k++) out.push(addDays(date, k)); return out; };
  const winOf = {};
  if (ev) for (const s of suppliers) winOf[s.id] = orderWindow(s.orderDays, todayIdx, nowMin, s.cutoff, s.lead);
  // Average daily demand for the "high count" check: Daily Usage, or in Events mode the average over the item's order window.
  const dailyFor = i => {
    if (!ev) return i.dailyUsage;
    const w = winOf[i.supplierId];
    if (!w || w.placeIn < 0) return i.dailyUsage;
    const d = windowDays(w, w.nextArrivesIn);
    return d.length ? EV.windowDemand(i, d, ev.gByDay).demand / d.length : i.dailyUsage;
  };

  // ספירות שמורות: של היום, ובמשמרת לילה (אחרי חצות) גם של אתמול. ספירה של היום גוברת.
  const counted = {};
  const recs = (countRecs || []).filter(c => c.fields.Qty !== undefined && (c.fields.Item || [])[0])
    .filter(c => c.fields.Date === date || (nowMin < NIGHT_END_MIN && c.fields.Date === input.datePrev))
    .sort((a, b) => String(a.fields.Date).localeCompare(String(b.fields.Date)));
  for (const c of recs) counted[c.fields.Item[0]] = Number(c.fields.Qty);

  // ההודעה הנוכחית: פריט שמופיע כמה פעמים באותה הודעה מסוכם (מקרר ומקרר קו). הודעה חדשה מחליפה ספירה קודמת.
  const fresh = {};
  const pieces = {};
  const unknown = [];
  const mismatched = [];
  const converted = [];
  for (const p of parsed) {
    const item = items.find(i => i.keys.includes(norm(p.name)));
    if (!item) { unknown.push(p.name); continue; }
    let qty = p.qty;
    if (p.unit && item.unit && p.unit !== item.unit) {
      // נכתב באריזה של הפריט (2 ארגז) והפריט נספר בק"ג/ליטר/יחידה: ממירים לפי Pack Size
      if (p.unit === item.packUnit && item.packSizeSet && item.packUnit !== unitOf(item.unit)) {
        qty = Math.round(p.qty * item.packSize * 10000) / 10000;
        converted.push(item.name + ' ' + num(p.qty) + ' ' + p.unit + ' = ' + num(qty) + ' ' + item.unit);
      } else { mismatched.push(item.name + ' (נכתב ב' + p.unit + ', נספר ב' + item.unit + ')'); continue; }
    }
    fresh[item.id] = Math.round(((fresh[item.id] || 0) + qty) * 10000) / 10000;
    (pieces[item.id] = pieces[item.id] || []).push(qty);
  }
  const summed = [];
  const high = [];
  const counts = [];
  for (const i of items) {
    if (fresh[i.id] === undefined) continue;
    counted[i.id] = fresh[i.id];
    if (pieces[i.id].length > 1) summed.push(i.name + ' ' + pieces[i.id].map(num).join(' + ') + ' = ' + num(fresh[i.id]));
    const du = dailyFor(i);
    if (du > 0 && fresh[i.id] > du * HIGH_DAYS + i.safety) high.push(i.name + ' ' + num(fresh[i.id]) + ' ' + i.unit);
    counts.push({ itemId: i.id, item: i.name, onHand: fresh[i.id], countKey: date + '|' + i.id, date, countedBy: input.countedBy, source: input.source });
  }

  const existingByKey = {};
  const tokenByDate = {};
  for (const o of orderRecs) {
    existingByKey[o.fields['Order Key']] = o;
    if (o.fields.Token && o.fields['Order Date']) tokenByDate[o.fields['Order Date']] = o.fields.Token;
  }
  // שורות שהמזמין שינה ידנית (אחרי אישור ופתיחה מחדש): ספירה חוזרת לא דורסת אותן
  const editedFinal = {};
  for (const l of (lineRecs || [])) {
    const f = l.fields;
    if (f.Source === 'Count' && f['Line Key'] && f['Final Packs'] !== undefined && Number(f['Final Packs']) !== Number(f['Suggested Packs'])) editedFinal[f['Line Key']] = Number(f['Final Packs']);
  }
  // סחורה בדרך: הזמנות שאושרו או נשלחו והאספקה שלהן עוד לא הגיעה. נוספת למלאי בחישוב, כדי לא להזמין פעמיים.
  const night = nowMin < NIGHT_END_MIN;
  const inboundOrders = {};
  for (const o of orderRecs) {
    const dd = o.fields['Delivery Date'];
    if (['Approved', 'Sent'].includes(o.fields.Status) && dd && (dd > date || (night && dd === date))) inboundOrders[o.id] = dd;
  }
  const packSizeOf = {};
  for (const i of items) packSizeOf[i.id] = i.packSize;
  const inbound = {};
  for (const l of (lineRecs || [])) {
    const f = l.fields;
    const orderId = (f.Order || [])[0], itemId = (f.Item || [])[0];
    if (!inboundOrders[orderId] || !packSizeOf[itemId]) continue;
    inbound[itemId] = (inbound[itemId] || 0) + (Number(f['Final Packs']) || 0) * packSizeOf[itemId];
  }

  const orders = [];
  const locked = [];
  const waiting = [];
  const later = [];
  const urgent = [];
  const onTheWay = [];
  for (const s of suppliers) {
    const its = items.filter(i => i.supplierId === s.id).sort((a, b) => (a.storage + a.sort).localeCompare(b.storage + b.sort));
    const w = orderWindow(s.orderDays, todayIdx, nowMin, s.cutoff, s.lead);
    if (!its.length || !w || w.placeIn < 0) continue;
    const countedItems = its.filter(i => counted[i.id] !== undefined);
    const hasFresh = countedItems.some(i => fresh[i.id] !== undefined);
    if (w.placeIn > DRAFT_AHEAD_DAYS) {
      if (hasFresh) later.push(s.name + ' (יום ' + dayOf(addDays(date, w.placeIn)) + ')');
    } else if (!countedItems.length) {
      waiting.push(s.name);
    }
    // פריט שייגמר לפני האספקה הקרובה ביותר: שום טיוטה לא תציל אותו, צריך טלפון לספק
    for (const i of countedItems.filter(x => fresh[x.id] !== undefined)) {
      if (!ev) {
        if (i.dailyUsage > 0 && counted[i.id] + (inbound[i.id] || 0) - i.dailyUsage * (w.arrivesIn - 1 + w.usageToday) < 0) urgent.push(i.name + ' (' + s.name + ', אספקה ב-' + ddmm(addDays(date, w.arrivesIn)) + ')');
      } else {
        const use = EV.windowDemand(i, windowDays(w, w.arrivesIn), ev.gByDay).demand;
        if (use > 0 && counted[i.id] + (inbound[i.id] || 0) - use < 0) urgent.push(i.name + ' (' + s.name + ', אספקה ב-' + ddmm(addDays(date, w.arrivesIn)) + ')');
      }
    }
    if (w.placeIn > DRAFT_AHEAD_DAYS || !hasFresh) continue;
    const orderDate = addDays(date, w.placeIn);
    const orderKey = s.id + '|' + orderDate;
    const prev = existingByKey[orderKey];
    if (prev && prev.fields.Status && prev.fields.Status !== 'Draft') { locked.push(s.name); continue; }
    const deliveryDate = addDays(date, w.arrivesIn);
    const coverDates = ev ? windowDays(w, w.nextArrivesIn) : null;
    const allRows = countedItems.map(i => {
      const wd = ev ? EV.windowDemand(i, coverDates, ev.gByDay) : null;
      const r = ev ? packsFor(wd.demand, 1, i.safety, counted[i.id] + (inbound[i.id] || 0), i.packSize)
        : packsFor(i.dailyUsage, w.coverDays, i.safety, counted[i.id] + (inbound[i.id] || 0), i.packSize);
      const kept = prev ? editedFinal[prev.id + '|' + i.id] : undefined;
      const row = {
        itemId: i.id, item: i.name, unit: i.unit, packName: i.packName, packSize: i.packSize,
        dailyUsage: i.dailyUsage, safetyStock: i.safety, onHand: counted[i.id], inbound: inbound[i.id] || 0, coverageDays: w.coverDays,
        neededQty: r.need, packs: r.packs, finalPacks: kept === undefined ? r.packs : kept,
        lineKeySuffix: '|' + i.id,
      };
      if (wd) Object.assign(row, { windowDemand: wd.demand, usagePerGuest: i.usagePerGuest, demandNote: wd.notes.join('; ') });
      return row;
    });
    const rows = allRows.filter(r => fresh[r.itemId] !== undefined);
    const notCounted = its.filter(i => counted[i.id] === undefined).map(i => i.name);
    const toOrder = allRows.filter(r => r.finalPacks > 0);
    for (const r of allRows) if (r.inbound > 0) onTheWay.push(r.item + ' ' + num(r.inbound) + ' ' + r.unit);
    const message = 'שלום ' + s.name + ',\nהזמנה לאספקה ביום ' + dayOf(deliveryDate) + ' ' + ddmm(deliveryDate) + ':\n' +
      (toOrder.length ? toOrder.map(r => '• ' + r.item + ' – ' + r.finalPacks + ' ' + r.packName).join('\n') : '(אין פריטים להזמנה)') +
      '\n\nתודה, ' + input.businessName;
    if (!tokenByDate[orderDate]) tokenByDate[orderDate] = makeToken();
    const order = {
      supplierId: s.id, supplier: s.name, orderKey, orderName: s.name + ' – ' + ddmm(orderDate),
      orderDate, deliveryDate, coverageDays: w.coverDays, cutoff: s.cutoff,
      existingOrderId: prev ? prev.id : null, token: tokenByDate[orderDate],
      rows, notCounted, notCountedText: notCounted.join('\n'), message, linesToOrder: toOrder.length,
    };
    if (ev) {
      const sm = EV.windowSummary(coverDates, ev.gByDay);
      const assumed = [];
      for (const d of coverDates) for (const e of ((ev.gByDay[d] || {}).events || [])) if (e.basis !== 'expected' && e.basis !== 'actual') assumed.push(e.title + ' (הונחו ' + e.guests + ')');
      Object.assign(order, { eventsText: sm.text, eventsGuests: sm.total, eventsLines: sm.lines, assumed });
    }
    orders.push(order);
  }

  // Events mode: which shows each draft covers, and which ones were assumed (no expected guests yet)
  let eventsLines = [];
  if (ev && orders.length) {
    const assumed = [...new Set([].concat(...orders.map(o => o.assumed)))];
    eventsLines = orders.map(o => o.supplier + ': ' + o.eventsText);
    if (assumed.length) eventsLines.push('לא הוזנה כמות צפויה: ' + assumed.join(', ') + (ev.link ? '. לעדכן כאן: ' + ev.link : ''));
  }

  const hasLines = parsed.length > 0;
  const name = input.countedBy && input.countedBy !== 'צוות' ? ' ' + input.countedBy : '';
  let reply;
  if (!hasLines) {
    reply = 'לא הצלחתי לקרוא כמויות. כתבו שורה לכל פריט עם מספר, למשל:\nעגבניות 12\nמלפפונים 4';
  } else {
    const parts = ['תודה' + name + '. נשמרו ' + counts.length + ' ספירות.'];
    if (converted.length) parts.push('הומר: ' + converted.join(', '));
    if (summed.length) parts.push('פריט שהופיע יותר מפעם אחת חובר: ' + summed.join(', '));
    if (orders.length) parts.push('טיוטות הזמנה: ' + orders.map(o => o.supplier + ' (להזמין ביום ' + dayOf(o.orderDate) + (o.cutoff ? ' עד ' + o.cutoff : '') + ')').join(', ') + '. המזמין יקבל קישור לאישור.');
    if (eventsLines.length) parts.push(eventsLines.join('\n'));
    if (later.length) parts.push('נשמר בלי טיוטה, ההזמנה הבאה רחוקה: ' + later.join(', '));
    if (urgent.length) parts.push('עלול להיגמר לפני האספקה הקרובה: ' + urgent.join(', ') + '. כדאי לעדכן את המזמין.');
    if (high.length) parts.push('כמות גבוהה מהרגיל, בדקו שלא נפלה טעות: ' + high.join(', '));
    if (mismatched.length) parts.push('לא נשמר בגלל יחידה אחרת: ' + mismatched.join(', ') + '. שלחו שוב ביחידת הספירה.');
    if (unknown.length) parts.push('לא זיהיתי: ' + unknown.join(', '));
    if (bad.length) parts.push('שורות בלי כמות: ' + bad.join(', '));
    if (waiting.length) parts.push('עוד לא נספרו: ' + waiting.join(', '));
    if (locked.length) parts.push('כבר אושרו ולכן לא שונו: ' + locked.join(', '));
    reply = parts.join('\n');
  }

  let messageToOrderer = '';
  if (!orders.length && urgent.length && hasLines) {
    messageToOrderer = 'ספירה של ' + input.countedBy + ', בלי טיוטת הזמנה.\nעלול להיגמר לפני האספקה הקרובה, כדאי לדבר עם הספק: ' + urgent.join(', ');
  }
  if (orders.length) {
    const dates = [...new Set(orders.map(o => o.orderDate))].sort();
    messageToOrderer = 'טיוטות הזמנה עודכנו (ספירה של ' + input.countedBy + '):\n' +
      orders.map(o => '• ' + o.supplier + ' · ' + o.linesToOrder + ' שורות · להזמין ביום ' + dayOf(o.orderDate) + (o.cutoff ? ' עד ' + o.cutoff : '') + (o.eventsText ? ' · ' + o.eventsText : '')).join('\n') +
      (ev && eventsLines.length > orders.length ? '\n\n' + eventsLines[eventsLines.length - 1] : '') +
      (onTheWay.length ? '\n\nכבר בדרך ונלקח בחשבון: ' + onTheWay.join(', ') : '') +
      (urgent.length ? '\n\nעלול להיגמר לפני האספקה, כדאי לדבר עם הספק: ' + urgent.join(', ') : '') +
      '\n\n' + dates.map(d => 'הזמנות של יום ' + dayOf(d) + ' ' + ddmm(d) + ': ' + input.formBaseUrl + '?d=' + d + '&t=' + tokenByDate[d]).join('\n') +
      '\nשום דבר לא נשלח לספק עד שתאשרו.';
  }

  return {
    replyToCounter: reply, messageToOrderer,
    status: !hasLines ? 'invalid' : (orders.length ? 'ok' : 'nothing'),
    date, countedBy: input.countedBy, source: input.source,
    countedTotal: counts.length, unknown, unparsed: bad, mismatched, converted, summed, high, locked, waiting, later, urgent, onTheWay,
    counts, orders,
  };
}

const input = $('Normalize Input').first().json;
const supplierRecs = $('Get Active Suppliers').all().map(i => i.json).filter(r => r.id);
const itemRecs = $('Get Active Items').all().map(i => i.json).filter(r => r.id);
const orderRecs = $('Get Open Orders').all().map(i => i.json).filter(r => r.id);
const countRecs = $('Get Recent Counts').all().map(i => i.json).filter(r => r.id);
const lineRecs = $('Get Recent Lines').all().map(i => i.json).filter(r => r.id);
// R5e: Events mode only when Settings.Demand Mode = Events. Daily (or empty) = ev null, same as before.
const settings = $('Get Settings').first().json.fields || {};
let ev = null;
if (settings['Demand Mode'] === 'Events') {
  const sel = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v.name : (v || '');
  const events = $('Get Events').all().map(i => i.json).filter(r => r && r.id && r.fields && r.fields.Date).map(r => ({
    date: String(r.fields.Date).slice(0, 10), time: r.fields.Time || '', title: r.fields.Title || r.fields.Event || '',
    siteStatus: sel(r.fields['Site Status']), expectedGuests: r.fields['Expected Guests'], actualGuests: r.fields['Actual Guests'],
  }));
  const gs = { venueCapacity: Number(settings['Venue Capacity']) || 0, prepLeadDays: Number(settings['Prep Lead Days']) || 0 };
  if (Number(settings['Default Guests %']) > 0) gs.defaultGuestsPct = Number(settings['Default Guests %']);
  const base = String(settings['n8n Base URL'] || '').trim().replace(/\/+$/, '');
  const link = base && settings['Guests Token'] ? base + '/webhook/YOUR_GUESTS_PAGE_WEBHOOK_ID/pilot-events/' + encodeURIComponent(input.restaurant || '') + '?t=' + settings['Guests Token'] : '';
  ev = { gByDay: EV.guestsByDay(events, gs), link };
}
return [{ json: plan(input, supplierRecs, itemRecs, orderRecs, countRecs, lineRecs, ev) }];
