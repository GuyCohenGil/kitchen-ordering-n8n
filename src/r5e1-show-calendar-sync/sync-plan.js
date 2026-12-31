// R5e1 – show calendar sync for one restaurant. Logic from events_core.js (test_events.js) + glue (test_r5e1_glue.js).
const DEFAULTS = {
  defaultGuestsPct: 60,     // show without an estimate: % of Venue Capacity (Settings.Default Guests %)
  minGuestsForSuggestion: 300,
  minIntervalsForSuggestion: 3,
  suggestChangePct: 15,
  pastYearGraceDays: 30,    // "23.11" seen in December is still this year if within 30 days back
};

// .../event/show-name-venue-12345678/  ->  "12345678"
function eventIdFromUrl(url) {
  const m = decodeURIComponentSafe(String(url || '')).match(/-(\d{5,})\/?(?:[?#].*)?$/);
  return m ? m[1] : null;
}

function decodeURIComponentSafe(s) {
  try { return decodeURIComponent(s); } catch (e) { return s; }
}

// "לא זמין" on the venue site = no tickets left, so it is Sold Out: planned at full capacity.
const STATUS = [
  { re: /אזלו|sold\s*out|לא\s*זמין|unavailable/i, value: 'Sold Out' },
  { re: /זמין|available/i, value: 'Available' },
];

function mapStatus(text) {
  const t = String(text || '');
  for (const s of STATUS) if (s.re.test(t)) return s.value;
  return 'Unknown';
}

function pad(n) { return String(n).padStart(2, '0'); }

function iso(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }

function daysBetween(a, b) { return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); }

// The listing shows "23.11" (or "23.11.2026"). The year is inferred: this year, unless that date is more than
// 30 days in the past, then next year (a January show seen in December).
function parseDate(text, today, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  const m = String(text || '').match(/(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?/);
  if (!m) return null;
  const d = Number(m[1]), mo = Number(m[2]);
  if (m[3]) {
    const y = Number(m[3].length === 2 ? '20' + m[3] : m[3]);
    return iso(y, mo, d);
  }
  const y0 = Number(today.slice(0, 4));
  const candidate = iso(y0, mo, d);
  return daysBetween(candidate, today) > o.pastYearGraceDays ? iso(y0 + 1, mo, d) : candidate;
}

function parseTime(text) {
  const m = String(text || '').match(/(\d{1,2}):(\d{2})/);
  return m ? pad(Number(m[1])) + ':' + m[2] : null;
}

// row: {dateText, timeText, title, url, statusText} as extracted from the venue page
function parseListingRow(row, today, opts) {
  const id = eventIdFromUrl(row.url);
  const date = parseDate(row.dateText, today, opts);
  if (!id || !date) return null;
  return {
    key: id,
    date,
    time: parseTime(row.timeText),
    title: String(row.title || '').replace(/\s+/g, ' ').trim(),
    url: row.url,
    siteStatus: mapStatus(row.statusText),
  };
}

// existing: Events rows from Airtable [{id, key, date, time, title, siteStatus, source}]
// scraped:  parsed rows from all pages of this run
// complete: true only if every page was read without errors (otherwise nothing is marked Removed)
// Returns {create, update:[{id, fields, changes}], removed:[{id, ...}], alerts:[text]}
function diffEvents(existing, scraped, today, complete) {
  const byKey = Object.fromEntries((existing || []).filter(e => e.key).map(e => [e.key, e]));
  const seen = new Set();
  const create = [], update = [], removed = [], alerts = [];
  for (const s of scraped || []) {
    if (seen.has(s.key)) continue;
    seen.add(s.key);
    const e = byKey[s.key];
    if (!e) {
      create.push(s);
      if (s.date >= today && daysBetween(today, s.date) <= 14) alerts.push('הופעה חדשה בשבועיים הקרובים: ' + label(s));
      continue;
    }
    const changes = [];
    if (e.date !== s.date) changes.push('תאריך ' + e.date + ' → ' + s.date);
    if ((e.time || null) !== (s.time || null)) changes.push('שעה ' + (e.time || '?') + ' → ' + (s.time || '?'));
    if (e.title !== s.title) changes.push('שם');
    if (e.siteStatus !== s.siteStatus) changes.push('סטטוס ' + (e.siteStatus || '?') + ' → ' + s.siteStatus);
    if (changes.length) {
      update.push({ id: e.id, fields: s, changes });
      const important = changes.filter(c => !c.startsWith('שם'));
      if (s.date >= today && important.length) alerts.push(label(s) + ': ' + important.join(', '));
    }
  }
  if (complete) {
    for (const e of existing || []) {
      if (e.source === 'Manual' || !e.key || seen.has(e.key)) continue;
      if (e.date >= today && e.siteStatus !== 'Removed') {
        removed.push(e);
        alerts.push('הופעה ירדה מהאתר (אולי בוטלה): ' + label(e));
      }
    }
  }
  return { create, update, removed, alerts };
}

function label(e) {
  return e.date.slice(8, 10) + '/' + e.date.slice(5, 7) + (e.time ? ' ' + e.time : '') + ' ' + e.title;
}

// R5e1 glue: venue pages -> events_core (parseListingRow, diffEvents) -> rows to write. Pasted after events_core.
const sn = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v.name : (v || '');
const eh = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * pages: HTML of every page read (in order). rows: [{dateText, timeText, title, url, statusText}] from the HTML nodes.
 * existingRecs: Events records [{id, fields}]. complete is decided here: at least one page, and events on page 1.
 * Returns {complete, creates, updates, alert, counts}.
 */
function syncPlan(restaurantName, pages, rows, existingRecs, todayIso, nowIso) {
  const first = String(pages[0] || '');
  const complete = pages.length > 0 && /event-listing-item/.test(first);
  const stated = Number((first.match(/(\d+)\s*אירועים/) || [])[1]) || null;
  const scraped = rows.map(r => parseListingRow(r, todayIso)).filter(Boolean);
  const unparsed = rows.length - scraped.length;
  const existing = existingRecs.filter(r => r && r.id).map(r => ({
    id: r.id, key: String(r.fields.Key || ''), date: String(r.fields.Date || '').slice(0, 10), time: r.fields.Time || null,
    title: r.fields.Title || '', siteStatus: sn(r.fields['Site Status']) || 'Unknown', source: sn(r.fields.Source) || 'Site', note: r.fields.Note || '',
  }));
  const d = diffEvents(existing, scraped, todayIso, complete);
  const unique = new Set(scraped.map(s => s.key));

  const siteFields = s => ({ Event: label(s), Key: s.key, Date: s.date, Time: s.time || '', Title: s.title, URL: s.url, 'Site Status': s.siteStatus });
  const creates = d.create.map(s => Object.assign(siteFields(s), { Source: 'Site', 'Last Seen At': nowIso }));
  const byId = {};
  for (const e of existing) if (e.key && unique.has(e.key)) byId[e.id] = { id: e.id, 'Last Seen At': nowIso };
  for (const u of d.update) Object.assign(byId[u.id] = byId[u.id] || { id: u.id }, siteFields(u.fields));
  for (const e of d.removed) byId[e.id] = { id: e.id, 'Site Status': 'Removed', Note: (e.note ? e.note + '\n' : '') + 'ירד מהאתר ב-' + todayIso };
  const updates = Object.values(byId);

  const warn = [];
  if (!complete) warn.push('לוח ההופעות לא נקרא (אין הופעות בעמוד הראשון). לא סומנו הופעות שירדו מהאתר.');
  if (complete && unparsed) warn.push(unparsed + ' שורות בלוח לא זוהו. אולי מבנה הדף השתנה.');
  if (complete && stated && stated !== unique.size) warn.push('באתר כתוב ' + stated + ' אירועים, נקראו ' + unique.size + '.');
  const lines = warn.concat(d.alerts);
  const alert = lines.length ? '<b>לוח ההופעות – ' + eh(restaurantName) + '</b>\n' + lines.map(l => '• ' + eh(l)).join('\n') : '';
  return {
    complete, creates, updates, alert,
    counts: { pages: pages.length, rows: rows.length, events: unique.size, stated, unparsed, created: creates.length,
      changed: d.update.length, removed: d.removed.length, seen: updates.length - d.update.length - d.removed.length },
  };
}

const restaurant = $('Loop Restaurants').first().json.fields || {};
const settings = $('Get Settings').first().json.fields || {};
const pages = $('Fetch Pages').all().map(i => String(i.json.data || ''));
const rows = $('Listing Row').all().map(i => i.json).filter(r => r && (r.url || r.dateText || r.title));
const existing = $('Get Events').all().map(i => i.json).filter(r => r && r.id);
const today = $now.setZone('Asia/Jerusalem').toISODate();
const o = syncPlan(settings['Business Name'] || restaurant.Code || '', pages, rows, existing, today, new Date().toISOString());
return [{ json: Object.assign({ restaurant: restaurant.Code, chatId: String(settings['Alert Chat ID'] || '') }, o) }];
