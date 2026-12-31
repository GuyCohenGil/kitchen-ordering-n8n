// R5e2 – guests page and its actions. Logic from events_core.js (test_events.js) + glue (test_r5e2.js).
const DEFAULTS = {
  defaultGuestsPct: 60,     // show without an estimate: % of Venue Capacity (Settings.Default Guests %)
  minGuestsForSuggestion: 300,
  minIntervalsForSuggestion: 3,
  suggestChangePct: 15,
  pastYearGraceDays: 30,    // "23.11" seen in December is still this year if within 30 days back
};

function addDays(isoDate, n) {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a, b) { return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); }

function isCount(v) {
  return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;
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

// Which events the chef is asked about: upcoming in [today, today+aheadDays], and past [today-backDays, today) for actuals.
function pageEvents(events, today, aheadDays, backDays) {
  const ahead = (events || []).filter(e => e.siteStatus !== 'Removed' && e.date >= today && daysBetween(today, e.date) <= aheadDays);
  const back = (events || []).filter(e => e.siteStatus !== 'Removed' && e.date < today && daysBetween(e.date, today) <= backDays);
  const sort = (a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''));
  return { upcoming: ahead.sort(sort), past: back.sort(sort), missing: ahead.filter(e => !isCount(e.expectedGuests)).length };
}

// R5e2 glue: guests page data, page actions and the weekly message. Pasted after events_core (pageEvents, eventGuests).
const sn = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v.name : (v || '');
const eh = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const DAY_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const AHEAD_DAYS = 10, BACK_DAYS = 7, REMIND_DAYS = 3;
const REVIEWER_ROLES = ['Chef', 'Orderer', 'Admin'];
// Weeks are Sunday-Saturday. The page always reaches the end of next week, so next week's forecast can be
// filled at the weekend: Sunday = 13 days ahead, Wednesday-Saturday = 10.
function aheadDays(today) { return Math.max(AHEAD_DAYS, 13 - new Date(today + 'T12:00:00Z').getUTCDay()); }
function weekStart(d) { return addDays(d, -new Date(d + 'T12:00:00Z').getUTCDay()); }
function weekOf(date, today) { const w = daysBetween(weekStart(today), weekStart(date)) / 7; return w <= 0 ? 'this' : w === 1 ? 'next' : 'later'; }
function nextWeek(today) { const from = addDays(weekStart(today), 7); return { from, to: addDays(from, 6) }; }
// Venue Capacity = the most people a show can have (full house + 5%). More is a typo.
function overCapacity(v, settings) { const max = Number(settings['Venue Capacity']) || 0; return max > 0 && v != null && v > max ? max : 0; }

function toEvent(r) {
  const f = r.fields || {};
  return { id: r.id, date: String(f.Date || '').slice(0, 10), time: f.Time || '', title: f.Title || f.Event || '', siteStatus: sn(f['Site Status']),
    source: sn(f.Source) || 'Site', expectedGuests: f['Expected Guests'], actualGuests: f['Actual Guests'], url: f.URL || '' };
}
function guestSettings(settings) {
  const s = { venueCapacity: Number(settings['Venue Capacity']) || 0 };
  if (Number(settings['Default Guests %']) > 0) s.defaultGuestsPct = Number(settings['Default Guests %']);
  return s;
}
function ddmm(d) { return d.slice(8, 10) + '/' + d.slice(5, 7); }
function dayName(d) { return DAY_HE[new Date(d + 'T12:00:00Z').getUTCDay()]; }
function staffNames(staffRecs) {
  return staffRecs.filter(r => r.fields && r.fields.Name && r.fields.Active === true && REVIEWER_ROLES.includes(sn(r.fields.Role))).map(r => r.fields.Name);
}
// What the system will assume when the chef leaves the field empty (shown as a placeholder).
function assumption(ev, gs) {
  const g = eventGuests(Object.assign({}, ev, { expectedGuests: null, actualGuests: null }), gs);
  if (g.basis === 'sold out') return 'אזלו הכרטיסים: ' + g.guests;
  if (g.basis === 'default') return 'ברירת מחדל: ' + g.guests;
  return 'אין קיבולת מוגדרת';
}

function pageData(link, settings, eventRecs, staffRecs, today) {
  const gs = guestSettings(settings);
  const p = pageEvents(eventRecs.map(toEvent).filter(e => e.date), today, aheadDays(today), BACK_DAYS);
  const row = e => ({ id: e.id, date: e.date, ddmm: ddmm(e.date), day: dayName(e.date), time: e.time, title: e.title, siteStatus: e.siteStatus, source: e.source });
  const nw = nextWeek(today);
  return {
    ok: true, r: link.r, t: link.t, today, businessName: settings['Business Name'] || '', reviewers: staffNames(staffRecs),
    capacity: gs.venueCapacity || null, nextWeek: ddmm(nw.from) + '–' + ddmm(nw.to),
    upcoming: p.upcoming.map(e => Object.assign(row(e), { week: weekOf(e.date, today), expected: isCount(e.expectedGuests) ? Number(e.expectedGuests) : null, placeholder: assumption(e, gs) })),
    past: p.past.map(e => Object.assign(row(e), { actual: isCount(e.actualGuests) ? Number(e.actualGuests) : null, expected: isCount(e.expectedGuests) ? Number(e.expectedGuests) : null })),
    missing: p.missing,
  };
}

const intOrNull = v => (v === '' || v === null || v === undefined) ? null : (/^\d{1,5}$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN);

// req: {action: 'save'|'addEvent', reviewer, rows:[{id, expected, actual}], event:{date, time, title, guests}}
function planAction(req, settings, eventRecs, staffRecs, nowIso, today) {
  const fail = (code, error) => ({ ok: false, code, error });
  if (!staffNames(staffRecs).includes(req.reviewer)) return fail(400, 'בחרו מי ממלא.');
  const stamp = { 'Updated By': req.reviewer, 'Updated At': nowIso };
  const byId = {}; for (const r of eventRecs) byId[r.id] = toEvent(r);
  if (req.action === 'save') {
    const updates = [];
    for (const row of req.rows || []) {
      const e = byId[row.id];
      if (!e) return fail(400, 'הופעה לא מוכרת. רעננו את הדף.');
      const f = {};
      if ('expected' in row) {
        const v = intOrNull(row.expected);
        if (Number.isNaN(v)) return fail(400, 'כמות לא תקינה: ' + e.title);
        if (overCapacity(v, settings)) return fail(400, 'יותר מהקיבולת (' + overCapacity(v, settings) + '): ' + e.title);
        if (e.date < today) return fail(400, 'ההופעה כבר עברה, מלאו כמות בפועל: ' + e.title);
        if (v !== (isCount(e.expectedGuests) ? Number(e.expectedGuests) : null)) f['Expected Guests'] = v;
      }
      if ('actual' in row) {
        const v = intOrNull(row.actual);
        if (Number.isNaN(v)) return fail(400, 'כמות לא תקינה: ' + e.title);
        if (overCapacity(v, settings)) return fail(400, 'יותר מהקיבולת (' + overCapacity(v, settings) + '): ' + e.title);
        if (e.date >= today) return fail(400, 'ההופעה עוד לא הייתה: ' + e.title);
        if (v !== (isCount(e.actualGuests) ? Number(e.actualGuests) : null)) f['Actual Guests'] = v;
      }
      if (Object.keys(f).length) updates.push(Object.assign({ id: e.id }, f, stamp));
    }
    if (!updates.length) return { ok: true, eventUpdates: [], eventCreates: [], message: 'אין שינויים.' };
    return { ok: true, eventUpdates: updates, eventCreates: [], message: 'נשמר (' + updates.length + ' הופעות).' };
  }
  if (req.action === 'addEvent') {
    const ev = req.event || {};
    const date = String(ev.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date + 'T00:00:00Z'))) return fail(400, 'תאריך לא תקין.');
    const days = Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
    if (days < -BACK_DAYS || days > 60) return fail(400, 'אפשר להוסיף אירוע מ-7 ימים אחורה עד 60 ימים קדימה.');
    const time = String(ev.time || '');
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return fail(400, 'שעה לא תקינה.');
    const title = String(ev.title || '').replace(/\s+/g, ' ').trim();
    if (!title || title.length > 80) return fail(400, 'שם האירוע חסר או ארוך מדי.');
    const guests = intOrNull(ev.guests);
    if (guests === null || Number.isNaN(guests)) return fail(400, 'כמה אנשים? חובה במספר.');
    if (overCapacity(guests, settings)) return fail(400, 'יותר מהקיבולת (' + overCapacity(guests, settings) + ').');
    const fields = { Event: ddmm(date) + (time ? ' ' + time : '') + ' ' + title, Date: date, Time: time, Title: title, Source: 'Manual' };
    fields[days < 0 ? 'Actual Guests' : 'Expected Guests'] = guests;
    return { ok: true, eventUpdates: [], eventCreates: [Object.assign(fields, stamp)], message: 'האירוע נוסף.' };
  }
  return fail(400, 'פעולה לא מוכרת.');
}

// kind: 'forecast' (Friday: next week, only if it has shows), 'weekly' (Sunday, always)
// or 'reminder' (Monday, only if a show in the next 3 days has no expected guests)
function weeklyMessage(kind, restaurantName, today, eventRecs, settings, link) {
  const p = pageEvents(eventRecs.map(toEvent).filter(e => e.date), today, aheadDays(today), BACK_DAYS);
  const line = e => '• ' + ddmm(e.date) + ' ' + eh(dayName(e.date)) + (e.time ? ' ' + e.time : '') + ' ' + eh(e.title);
  const a = link ? '\n\n<a href="' + eh(link) + '">לעדכון כמות האנשים</a>' : '';
  if (kind === 'forecast') {
    const nw = nextWeek(today);
    const next = p.upcoming.filter(e => e.date >= nw.from && e.date <= nw.to);
    if (!next.length) return { send: false, text: '' };
    const miss = next.filter(e => !isCount(e.expectedGuests)).length;
    return { send: true, text: '<b>תחזית לשבוע הבא (' + ddmm(nw.from) + '–' + ddmm(nw.to) + ') – ' + eh(restaurantName) + '</b>\n' +
      next.length + ' הופעות, ' + (miss ? miss + ' בלי כמות צפויה' : 'לכולן יש כמות') + '. ההזמנות של תחילת השבוע מחושבות לפי מה שממולא עכשיו.\n' +
      next.map(e => line(e) + ': ' + (isCount(e.expectedGuests) ? Number(e.expectedGuests) : 'חסר')).join('\n') + a };
  }
  if (kind === 'reminder') {
    const soon = p.upcoming.filter(e => !isCount(e.expectedGuests) && daysBetween(today, e.date) <= REMIND_DAYS);
    if (!soon.length) return { send: false, text: '' };
    return { send: true, text: '<b>תזכורת: הופעות בלי כמות צפויה – ' + eh(restaurantName) + '</b>\n' + soon.map(line).join('\n') +
      '\nבלי כמות, ההזמנה מחושבת לפי ההנחה (אזלו = קיבולת, אחרת ברירת מחדל).' + a };
  }
  const head = '<b>הופעות – ' + eh(restaurantName) + '</b>\n';
  const up = p.upcoming.length
    ? 'הופעות השבוע ובשבוע הבא (' + p.upcoming.length + ', ' + p.missing + ' בלי כמות צפויה):\n' +
      p.upcoming.map(e => line(e) + ': ' + (isCount(e.expectedGuests) ? Number(e.expectedGuests) : 'חסר')).join('\n')
    : 'אין הופעות השבוע ובשבוע הבא.';
  const pastMissing = p.past.filter(e => !isCount(e.actualGuests)).length;
  const back = pastMissing ? '\n\nשבוע שעבר: ' + pastMissing + ' הופעות בלי כמות בפועל.' : '';
  return { send: true, text: head + up + back + a };
}

const req = $('Read Request').first().json;
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const settings = $('Get Settings').first().json.fields || {};
const today = $now.setZone('Asia/Jerusalem').toISODate();
if (req.isPost) {
  const plan = planAction(req, settings, all('Get Events'), all('Get Staff'), new Date().toISOString(), today);
  return [{ json: Object.assign({ isPost: true }, plan) }];
}
const data = pageData({ r: req.r, t: req.t }, settings, all('Get Events'), all('Get Staff'), today);
return [{ json: { isPost: false, ok: true, dataJson: JSON.stringify(data).replace(/</g, '\\u003c') } }];
