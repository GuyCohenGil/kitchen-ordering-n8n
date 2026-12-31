// Per-sender rate limit (ADR-001, S-10). Kept in workflow static data, which persists between production runs.
const LIMIT_MINUTE = 5;
const LIMIT_HOUR = 30;
const HOUR = 3600000;
const now = Date.now();
const from = $('Read Message').item.json.from;
const data = $getWorkflowStaticData('global');
data.rate = data.rate || {};
data.alerted = data.alerted || {};
for (const k of Object.keys(data.rate)) {
  data.rate[k] = data.rate[k].filter(t => now - t < HOUR);
  if (!data.rate[k].length) delete data.rate[k];
}
const recent = (data.rate[from] || []).concat(now);
data.rate[from] = recent;
const lastMinute = recent.filter(t => now - t < 60000).length;
const lastHour = recent.length;
const overLimit = lastMinute > LIMIT_MINUTE || lastHour > LIMIT_HOUR;
const alertDue = overLimit && (!data.alerted[from] || now - data.alerted[from] > HOUR);
if (alertDue) data.alerted[from] = now;
return { json: { ...$json, overLimit, alertDue, lastMinute, lastHour } };
