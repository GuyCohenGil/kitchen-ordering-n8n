// R3a, Events mode – one-time initial usage per guest. From events_core.js (test_events.js) + glue (test_r3pg.js).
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

// Initial value at onboarding: purchases in the period (in count units) / guests in the period.
// R4 gives Daily Usage = qty / periodDays, so qty = Daily Usage × periodDays.
function initialPerGuest(dailyUsage, periodDays, guestsInPeriod) {
  if (!(dailyUsage > 0) || !(periodDays > 0) || !(guestsInPeriod > 0)) return null;
  return round(dailyUsage * periodDays / guestsInPeriod, 5);
}

// From Usage History rows (R5b, Quality OK) of one item: Used between counts vs guests in the same days.
// interval days = From .. To-1 (same rule as R5b).
function measuredPerGuest(rows, gByDay, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  let used = 0, guests = 0, days = 0, n = 0;
  for (const r of rows || []) {
    if (r.quality && r.quality !== 'OK') continue;
    const len = daysBetween(r.from, r.to);
    if (len <= 0) continue;
    let g = 0;
    for (let i = 0; i < len; i++) g += (gByDay[addDays(r.from, i)] || {}).guests || 0;
    if (g <= 0) continue;
    used += Number(r.used) || 0; guests += g; days += len; n++;
  }
  if (n < o.minIntervalsForSuggestion || guests < o.minGuestsForSuggestion) return { enough: false, intervals: n, guests };
  const value = used / guests;
  return { enough: true, perGuest: round(Math.max(value, 0), 5), intervals: n, guests, days };
}

function perGuestSuggestion(current, measured, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  if (!measured || !measured.enough) return null;
  if (!(current > 0)) return { suggested: measured.perGuest, changePct: null };
  const ch = (measured.perGuest - current) / current * 100;
  if (Math.abs(ch) < o.suggestChangePct) return null;
  return { suggested: measured.perGuest, changePct: round(ch, 1) };
}

function round(n, d) {
  const f = Math.pow(10, d == null ? 2 : d);
  return Math.round(n * f) / f;
}

// R3a (Events mode) glue: Usage per Guest suggestions and the one-time init. Pasted after events_core
// (guestsByDay, measuredPerGuest, perGuestSuggestion, initialPerGuest).
const sel = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v.name : (v || '');
const nn = v => (v === null || v === undefined || v === '' || !isFinite(Number(v))) ? null : Number(v);
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const HISTORY_DAYS = 35;   // Usage History intervals ending in the last 35 days

function guestSettingsOf(settings) {
  const s = { venueCapacity: Number(settings['Venue Capacity']) || 0, prepLeadDays: Number(settings['Prep Lead Days']) || 0 };
  if (Number(settings['Default Guests %']) > 0) s.defaultGuestsPct = Number(settings['Default Guests %']);
  return s;
}
function eventsOf(eventRecs) {
  return eventRecs.filter(r => r && r.fields && r.fields.Date).map(r => ({ date: String(r.fields.Date).slice(0, 10), time: r.fields.Time || '',
    title: r.fields.Title || r.fields.Event || '', siteStatus: sel(r.fields['Site Status']), expectedGuests: r.fields['Expected Guests'], actualGuests: r.fields['Actual Guests'] }));
}
// "grams per guest" for kg, "ml per guest" for liter: the per-guest values are small.
function perGuestLabel(unit, v) {
  if (v == null) return '–';
  if (unit === 'ק"ג') return Math.round(v * 1000 * 10) / 10 + ' גרם לאדם';
  if (unit === 'ליטר') return Math.round(v * 1000 * 10) / 10 + ' מ"ל לאדם';
  return Math.round(v * 1000) / 1000 + ' ' + unit + ' לאדם';
}
function makeToken() {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  let t = '';
  for (let i = 0; i < 24; i++) t += abc[Math.floor(Math.random() * abc.length)];
  return t;
}
function supersede(existing, keys, items) {
  const out = [];
  for (const r of existing) {
    if (sel(r.fields.Status) === 'Pending' && sel(r.fields.Field) === 'Usage per Guest' && r.fields.Key && !keys.has(r.fields.Key) && items.has((r.fields.Item || [])[0])) out.push({ Key: r.fields.Key, Status: 'Superseded' });
  }
  return out;
}
function messageOf(title, restaurantName, sug, link, footer) {
  if (!sug.length) return '';
  // no current value (new item / init): only the suggested value
  const line = s => '• ' + esc(s.item) + ': ' + (s.current > 0 ? 'היום ' + perGuestLabel(s.unit, s.current) + ', מוצע ' : 'מוצע ') + perGuestLabel(s.unit, s.suggested) + (s.changePct != null ? ' (' + (s.changePct > 0 ? '+' : '') + s.changePct + '%)' : '');
  return '<b>' + title + ': ' + sug.length + ' הצעות</b>\n' + esc(restaurantName) + '\n\n' + sug.slice(0, 3).map(line).join('\n') +
    (sug.length > 3 ? '\nועוד ' + (sug.length - 3) + '…' : '') + '\n\n<a href="' + esc(link) + '">לבדיקה ואישור</a>\n' + footer;
}

// Weekly (Events mode): measured usage per guest from Usage History (OK rows) vs guests on the same days.
function perGuestPlan(itemRecs, historyRecs, eventRecs, existingSug, settings, today, token, link, restaurantName) {
  const g = guestsByDay(eventsOf(eventRecs), guestSettingsOf(settings));
  const byItem = {};
  for (const h of historyRecs) {
    const id = (h.fields.Item || [])[0];
    if (!id || !h.fields.From || !h.fields.To) continue;
    (byItem[id] = byItem[id] || []).push({ from: String(h.fields.From).slice(0, 10), to: String(h.fields.To).slice(0, 10), used: nn(h.fields.Used), quality: sel(h.fields.Quality) || 'OK' });
  }
  const handled = new Set(existingSug.filter(r => sel(r.fields.Status) !== 'Pending').map(r => r.fields.Key));
  const sug = [];
  const results = [];
  for (const r of itemRecs) {
    const f = r.fields || {};
    if (!f.Item || f.Active === false) continue;
    const current = nn(f['Usage per Guest']) || 0;
    const m = measuredPerGuest(byItem[r.id] || [], g);
    const s = perGuestSuggestion(current, m);
    results.push({ itemId: r.id, item: f.Item, intervals: m.intervals, guests: m.guests, measured: m.perGuest ?? null, suggest: !!s });
    if (!s || handled.has(r.id + '|' + today + '|guest')) continue;
    sug.push({ itemId: r.id, item: f.Item, unit: sel(f['Count Unit']), current, suggested: s.suggested, changePct: s.changePct, m });
  }
  const keys = new Set(sug.map(s => s.itemId + '|' + today + '|guest'));
  const writes = sug.map(s => ({
    Key: s.itemId + '|' + today + '|guest', Suggestion: s.item + ' – לאדם – ' + today, Item: [s.itemId], Field: 'Usage per Guest',
    Current: s.current, Measured: s.suggested, 'Change %': s.changePct, Days: s.m.days, Pairs: s.m.intervals,
    Period: addDays(today, -HISTORY_DAYS) + '..' + today, Note: s.m.guests + ' אנשים ב-' + s.m.intervals + ' מרווחי ספירה (' + s.m.days + ' ימים)',
    Status: 'Pending', 'Run Date': today, Token: token,
  })).concat(supersede(existingSug, keys, new Set(sug.map(s => s.itemId))));
  return { count: sug.length, writes, results,
    message: messageOf('צריכה לאדם', restaurantName, sug, link, 'לפי ספירות וכמות האנשים בהופעות. שום דבר לא משתנה בלי אישור.') };
}

// One-time init (manual): Daily Usage (from R4) × days of the approved onboarding period ÷ guests in that period.
// periodText: Onboarding Batches.Period of the approved batch, e.g. "04/10–31/10, 28 ימים".
function initPlan(itemRecs, existingSug, periodText, guestsInPeriod, today, token, link, restaurantName) {
  const days = Number((String(periodText || '').match(/(\d+)\s*ימים/) || [])[1]) || 0;
  const guests = Number(guestsInPeriod) || 0;
  if (!days || !(guests > 0)) return { ok: false, error: 'חסר: ' + (!days ? 'תקופת קליטה מאושרת (Onboarding Batches.Period)' : '') + (!days && !(guests > 0) ? ' ו' : '') + (!(guests > 0) ? 'כמות אנשים בתקופה' : ''), count: 0, writes: [], message: '' };
  const handled = new Set(existingSug.filter(r => sel(r.fields.Status) !== 'Pending').map(r => r.fields.Key));
  const sug = [];
  for (const r of itemRecs) {
    const f = r.fields || {};
    if (!f.Item || f.Active === false || nn(f['Usage per Guest']) > 0) continue;
    const v = initialPerGuest(nn(f['Daily Usage']), days, guests);
    if (v == null || handled.has(r.id + '|' + today + '|guest')) continue;
    sug.push({ itemId: r.id, item: f.Item, unit: sel(f['Count Unit']), current: 0, suggested: v, changePct: null, dailyUsage: nn(f['Daily Usage']) });
  }
  const keys = new Set(sug.map(s => s.itemId + '|' + today + '|guest'));
  const writes = sug.map(s => ({
    Key: s.itemId + '|' + today + '|guest', Suggestion: s.item + ' – לאדם (התחלה) – ' + today, Item: [s.itemId], Field: 'Usage per Guest',
    Current: 0, Measured: s.suggested, Days: days, Period: String(periodText || ''),
    Note: 'ערך התחלתי: צריכה יומית ' + s.dailyUsage + ' × ' + days + ' ימים ÷ ' + guests + ' אנשים בתקופה',
    Status: 'Pending', 'Run Date': today, Token: token,
  })).concat(supersede(existingSug, keys, new Set(sug.map(s => s.itemId))));
  return { ok: true, count: sug.length, writes, days, guests,
    message: messageOf('צריכה לאדם, ערכים התחלתיים', restaurantName, sug, link, 'מהצריכה היומית בתקופת הקליטה. שום דבר לא משתנה בלי אישור.') };
}

// R3b page. A webhook with a path parameter is served under its webhookId (node "Open Usage Page" in R3b).
const PAGE_PATH = '/webhook/YOUR_USAGE_PAGE_WEBHOOK_ID/pilot-usage/';
const all = n => $(n).all().map(i => i.json).filter(r => r && r.id);
const today = $now.setZone('Asia/Jerusalem').toISODate();
const token = makeToken();
const input = $('Init Input').first().json;
const rest = $('Find Init Restaurant').first().json.fields || {};
const cfg = $('Init Config').first().json.fields || {};
// the most recently approved onboarding batch (R4)
const batch = all('Init Batch').sort((a, b) => String(b.fields['Approved At'] || '').localeCompare(String(a.fields['Approved At'] || '')))[0];
const link = String(cfg['n8n Base URL'] || '').replace(/\/+$/, '') + PAGE_PATH + encodeURIComponent(rest.Code || '') + '?t=' + token;
const o = initPlan(all('Init Items'), all('Init Suggestions'), batch ? batch.fields.Period : '', input.guestsInPeriod, today, token, link, rest.Name || rest.Code || '');
return [{ json: Object.assign({ restaurant: rest.Code, period: batch ? batch.fields.Period : '' }, o) }];
