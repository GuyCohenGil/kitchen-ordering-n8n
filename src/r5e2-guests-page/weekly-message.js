// R5e2 – forecast for next week (Friday), weekly guests message (Sunday) and reminder (Monday). From events_core.js (test_events.js) + glue (test_r5e2.js).
function addDays(isoDate, n) {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a, b) { return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); }

function isCount(v) {
  return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;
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
// Weeks are Sunday-Saturday. The page always reaches the end of next week, so next week's forecast can be
// filled at the weekend: Sunday = 13 days ahead, Wednesday-Saturday = 10.
function aheadDays(today) { return Math.max(AHEAD_DAYS, 13 - new Date(today + 'T12:00:00Z').getUTCDay()); }
function weekStart(d) { return addDays(d, -new Date(d + 'T12:00:00Z').getUTCDay()); }
function nextWeek(today) { const from = addDays(weekStart(today), 7); return { from, to: addDays(from, 6) }; }
function toEvent(r) {
  const f = r.fields || {};
  return { id: r.id, date: String(f.Date || '').slice(0, 10), time: f.Time || '', title: f.Title || f.Event || '', siteStatus: sn(f['Site Status']),
    source: sn(f.Source) || 'Site', expectedGuests: f['Expected Guests'], actualGuests: f['Actual Guests'], url: f.URL || '' };
}
function ddmm(d) { return d.slice(8, 10) + '/' + d.slice(5, 7); }
function dayName(d) { return DAY_HE[new Date(d + 'T12:00:00Z').getUTCDay()]; }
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

// R5e2 page. A webhook with a path parameter is served under its webhookId (node "Guests Page").
const PAGE_PATH = '/webhook/YOUR_GUESTS_PAGE_WEBHOOK_ID/pilot-events/';
const kind = $('Forecast Kind').isExecuted ? 'forecast' : $('Reminder Kind').isExecuted ? 'reminder' : 'weekly';
const rest = $('Loop Restaurants').first().json.fields || {};
const settings = $('Weekly Settings').first().json.fields || {};
const events = $('Weekly Events').all().map(i => i.json).filter(r => r && r.id);
const today = $now.setZone('Asia/Jerusalem').toISODate();
const base = String(settings['n8n Base URL'] || '').trim().replace(/\/+$/, '');
const link = base && settings['Guests Token'] ? base + PAGE_PATH + encodeURIComponent(rest.Code || '') + '?t=' + settings['Guests Token'] : '';
const m = weeklyMessage(kind, settings['Business Name'] || rest.Code || '', today, events, settings, link);
// While the WhatsApp number (WABA) is blocked: Telegram to Alert Chat ID, the operator forwards. Later: WhatsApp template to Staff with Role = Chef.
return [{ json: Object.assign({ kind, restaurant: rest.Code, chatId: String(settings['Alert Chat ID'] || '') }, m) }];
