'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { runNode, rec } = require('./run-node');

// Tuesday 2026-12-01. The supplier takes orders Sun / Tue / Thu until 14:00, delivery the next day.
const suppliers = [rec('s1', { Supplier: 'ירקות הדגמה', 'Order Days': ['ראשון', 'שלישי', 'חמישי'], Cutoff: '14:00', 'Lead Days': 1 })];
const items = [
  rec('i1', { Item: 'עגבניות', Aliases: 'עגבניה', Supplier: ['s1'], 'Count Unit': 'ק"ג', 'Pack Name': 'ארגז', 'Pack Size': 6, 'Daily Usage': 10, 'Safety Stock': 5, 'Usage per Guest': 0.05 }),
  rec('i2', { Item: 'מלפפונים', Supplier: ['s1'], 'Count Unit': 'ק"ג', 'Pack Name': 'ארגז', 'Pack Size': 5, 'Daily Usage': 4, 'Safety Stock': 2 }),
];
function count(text, { input = {}, nodes = {} } = {}) {
  return runNode('r1b-count-to-draft-orders/plan-orders', {
    'Normalize Input': [{ date: '2026-12-01', datePrev: '2026-11-30', dayIndex: 2, nowMin: 10 * 60, text, countedBy: 'דנה',
      source: 'Test', businessName: 'מסעדת הדגמה', formBaseUrl: 'https://example.com/orders', restaurant: 'demo', ...input }],
    'Get Active Suppliers': suppliers, 'Get Active Items': items, 'Get Settings': [{ fields: {} }], ...nodes,
  })[0];
}
const row = (o, id) => o.orders[0].rows.find(r => r.itemId === id);

test('suggested packs = usage x days + safety - on hand, rounded up to a pack', () => {
  const o = count('עגבניות 12');
  // 10 x 3 days + 5 - 12 = 23 kg -> 4 boxes of 6
  assert.strictEqual(row(o, 'i1').neededQty, 23);
  assert.strictEqual(row(o, 'i1').packs, 4);
  assert.strictEqual(o.orders[0].deliveryDate, '2026-12-02');
});

test('free text: alias, boxes converted to kg, repeated item summed, unknown item reported', () => {
  const o = count('עגבניה 4\nעגבניות 3 ק"ג\nמלפפונים 2 ארגז\nבצל 3');
  assert.strictEqual(row(o, 'i1').onHand, 7);
  assert.strictEqual(row(o, 'i2').onHand, 10);
  assert.deepStrictEqual(o.unknown, ['בצל']);
});

test('a wrong unit is refused, not guessed', () => {
  const o = count('עגבניות 5 ליטר');
  assert.strictEqual(o.counts.length, 0);
  assert.strictEqual(o.mismatched.length, 1);
});

test('after the cutoff no draft is opened for today', () => {
  const o = count('עגבניות 12', { input: { nowMin: 15 * 60 } });
  assert.strictEqual(o.orders.length, 0);
  assert.strictEqual(o.later.length, 1);
});

test('an approved order is never changed by a new count', () => {
  const o = count('עגבניות 12', { nodes: { 'Get Open Orders': [rec('o1', { 'Order Key': 's1|2026-12-01', Status: 'Approved', 'Order Date': '2026-12-01', 'Delivery Date': '2026-12-02' })] } });
  assert.strictEqual(o.orders.length, 0);
  assert.deepStrictEqual(o.locked, ['ירקות הדגמה']);
});

test('goods already on the way are not ordered twice', () => {
  const o = count('עגבניות 12', { nodes: {
    'Get Open Orders': [rec('o0', { 'Order Key': 's1|2026-11-30', Status: 'Sent', 'Order Date': '2026-11-30', 'Delivery Date': '2026-12-02' })],
    'Get Recent Lines': [rec('l0', { Order: ['o0'], Item: ['i1'], 'Final Packs': 2, 'Suggested Packs': 2, Source: 'Count', 'Line Key': 'o0|i1' })],
  } });
  // 23 - 12 on the way = 11 kg -> 2 boxes
  assert.strictEqual(row(o, 'i1').packs, 2);
});

test('events mode: demand follows expected guests, not calendar days', () => {
  const o = count('עגבניות 12', { nodes: {
    'Get Settings': [{ fields: { 'Demand Mode': 'Events', 'Venue Capacity': 400 } }],
    'Get Events': [rec('e1', { Date: '2026-12-03', Title: 'הופעה א', 'Expected Guests': 300 })],
  } });
  // 0.05 x 300 + 5 - 12 = 8 kg -> 2 boxes
  assert.strictEqual(row(o, 'i1').packs, 2);
  assert.strictEqual(o.orders[0].eventsGuests, 300);
});

test('events mode: a show without an estimate uses 60% of capacity and says so', () => {
  const o = count('עגבניות 12', { nodes: {
    'Get Settings': [{ fields: { 'Demand Mode': 'Events', 'Venue Capacity': 400 } }],
    'Get Events': [rec('e1', { Date: '2026-12-03', Title: 'הופעה א' })],
  } });
  assert.strictEqual(o.orders[0].eventsGuests, 240);
  assert.match(o.replyToCounter, /הונחו 240/);
});

function act(req, status) {
  return runNode('r1c-orderer-form/check-and-plan-action', {
    'Read Action': [req], 'Get Settings For Action': [{ fields: { 'Business Name': 'מסעדת הדגמה' } }],
    'Get Order': [rec('o1', { Status: status, Supplier: ['s1'], 'Delivery Date': '2026-12-02' })],
    'Get Order Lines': [rec('l1', { 'Line Key': 'o1|i1', Item: ['i1'], 'Final Packs': 4 })],
    'Get Items For Action': items, 'Get Suppliers For Action': suppliers,
  })[0];
}
test('approval uses the quantity the orderer entered', () => {
  const r = act({ action: 'approve', lines: [{ lineKey: 'o1|i1', final: 3 }] }, 'Draft');
  assert.strictEqual(r.ok, true);
  assert.match(r.message, /עגבניות – 3 ארגז/);
});
test('approving twice is refused with 409', () => {
  assert.strictEqual(act({ action: 'approve', lines: [] }, 'Approved').code, 409);
});
