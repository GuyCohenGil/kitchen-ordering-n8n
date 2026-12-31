'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { runNode, rec } = require('./run-node');

const show = (id, dateText, statusText = 'זמין') => ({ dateText, timeText: '21:30', title: 'הופעה ' + id, url: 'https://venue.example/event/show-' + id + '/', statusText });
const known = rec('e9', { Key: '10000009', Date: '2026-12-20', Time: '21:30', Title: 'הופעה 10000009', 'Site Status': 'Available', Source: 'Site' });
function sync(rows, existing = [], page = '<div class="event-listing-item"></div>') {
  return runNode('r5e1-show-calendar-sync/sync-plan', {
    'Fetch Pages': [{ data: page }], 'Listing Row': rows, 'Get Events': existing, 'Get Settings': [{ fields: { 'Business Name': 'מועדון הדגמה' } }],
  }, { today: '2026-12-10' })[0];
}

test('a January show seen in December belongs to next year', () => {
  assert.strictEqual(sync([show(10000001, '5.1')]).creates[0].Date, '2027-01-05');
});
test('a show that left the site is marked Removed, not deleted', () => {
  const o = sync([show(10000001, '15.12')], [known]);
  assert.strictEqual(o.updates.find(u => u.id === 'e9')['Site Status'], 'Removed');
});
test('a failed read never marks shows as Removed', () => {
  const o = sync([], [known], '<html>blocked</html>');
  assert.strictEqual(o.complete, false);
  assert.strictEqual(o.updates.length, 0);
  assert.notStrictEqual(o.alert, '');
});
test('a private event added by hand is never removed', () => {
  const manual = rec('m1', { Date: '2026-12-21', Title: 'אירוע פרטי', 'Site Status': 'Available', Source: 'Manual' });
  assert.ok(!sync([show(10000001, '15.12')], [manual]).updates.some(u => u.id === 'm1'));
});

function save(expected) {
  return runNode('r5e2-guests-page/page-or-action', {
    'Read Request': [{ isPost: true, action: 'save', reviewer: 'דנה', rows: [{ id: 'e9', expected }] }],
    'Get Settings': [{ fields: { 'Venue Capacity': 400 } }], 'Get Events': [known], 'Get Staff': [rec('p1', { Name: 'דנה', Role: 'Chef', Active: true })],
  }, { today: '2026-12-10' })[0];
}
test('the chef can enter expected guests', () => {
  assert.strictEqual(save(250).eventUpdates[0]['Expected Guests'], 250);
});
test('more guests than the venue holds is refused', () => {
  assert.strictEqual(save(4000).ok, false);
});
