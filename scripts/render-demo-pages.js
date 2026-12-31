// Builds the phone pages with made-up data, from the same node code and HTML templates the workflows use.
// node scripts/render-demo-pages.js <output folder>
'use strict';
const fs = require('fs');
const path = require('path');
const { runNode, rec } = require('../tests/run-node');
const out = process.argv[2] || 'demo-pages';
fs.mkdirSync(out, { recursive: true });

const html = (file, json) => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8').replace(/^=/, '')
  .replace(/\{\{\s*\$json\.(\w+)\s*\}\}/g, (_, k) => json[k]);
const save = (name, file, json) => fs.writeFileSync(path.join(out, name + '.html'), html(file, json));

const settings = [{ fields: { 'Business Name': 'מועדון הדגמה', 'Venue Capacity': 400 } }];
const suppliers = [
  rec('s1', { Supplier: 'ירקות הדגמה', Cutoff: '14:00', Channel: 'WhatsApp', 'Contact Phone': '050-0000000' }),
  rec('s2', { Supplier: 'יבשים הדגמה', Cutoff: '12:00', Channel: 'Email', 'Contact Email': 'orders@example.com' }),
];
const item = (id, name, s, unit, pack, size, usage, safety, extra) => rec(id, { Item: name, Supplier: [s], 'Count Unit': unit, 'Pack Name': pack,
  'Pack Size': size, 'Daily Usage': usage, 'Safety Stock': safety, Active: true, ...extra });
const items = [
  item('i1', 'עגבניות', 's1', 'ק"ג', 'ארגז', 6, 10, 5, { 'Price Mode': 'Volatile', 'Range Min': 4, 'Range Max': 7, 'Current Cost': 6.5 }),
  item('i2', 'מלפפונים', 's1', 'ק"ג', 'ארגז', 5, 4, 2, { 'Price Mode': 'Volatile', 'Current Cost': 5 }),
  item('i3', 'פטריות', 's1', 'ארגז', 'ארגז', 1, 1, 1, { 'Current Cost': 48 }),
  item('i4', 'קמח', 's2', 'ק"ג', 'שק', 25, 8, 10, { 'Price Mode': 'Fixed', 'Agreed Price': 3.2, 'Current Cost': 3.2 }),
];
const line = (o, i, onHand, packs, days) => rec('l' + o + i, { 'Line Key': o + '|' + i, Item: [i], Source: 'Count', 'On Hand': onHand, 'Coverage Days': days, 'Suggested Packs': packs, 'Final Packs': packs });
save('orders', 'r1c-orderer-form/orders-page-html.html', runNode('r1c-orderer-form/build-page-data', {
  'Read Link': [{ d: '2026-12-01', t: 'demo', r: 'demo' }], 'Get Settings': settings, 'Get Suppliers': suppliers, 'Get Items': items,
  'Get Day Orders': [
    rec('o1', { Supplier: ['s1'], 'Delivery Date': '2026-12-02', 'Counted By': 'דנה', 'Updated At': '2026-12-01T08:10:00Z', Status: 'Draft' }),
    rec('o2', { Supplier: ['s2'], 'Delivery Date': '2026-12-03', 'Counted By': 'דנה', 'Updated At': '2026-12-01T08:10:00Z', Status: 'Draft' }),
  ],
  'Get Day Lines': [line('o1', 'i1', 12, 4, 3), line('o1', 'i2', 6, 2, 3), line('o1', 'i3', 2, 2, 3), line('o2', 'i4', 20, 2, 7)],
})[0]);

const show = (id, date, title, status, expected) => rec(id, { Date: date, Time: '21:30', Title: title, 'Site Status': status, Source: 'Site', 'Expected Guests': expected });
save('guests', 'r5e2-guests-page/page-html.html', runNode('r5e2-guests-page/page-or-action', {
  'Read Request': [{ isPost: false, r: 'demo', t: 'demo' }], 'Get Settings': settings, 'Get Staff': [rec('p1', { Name: 'דנה', Role: 'Chef', Active: true })],
  'Get Events': [show('e1', '2026-12-02', 'ערב ג\'אז', 'Available', 220), show('e2', '2026-12-03', 'להקת הדגמה', 'Sold Out'), show('e3', '2026-12-05', 'סטנדאפ', 'Available'),
    show('e4', '2026-12-08', 'מופע אקוסטי', 'Available', 180), show('e0', '2026-11-28', 'מופע פתיחה', 'Available', 300)],
}, { today: '2026-12-01' })[0]);

save('prices', 'r6b-price-page/page-html.html', runNode('r6b-price-page/page-or-action', {
  'Read Request': [{ isPost: false, r: 'demo', t: 'demo' }], 'Get Settings': settings, 'Get Items': items, 'Get Suppliers': suppliers,
  'Get Reviewers': [rec('p1', { Name: 'דנה' })],
  'Get Invoices': [rec('v1', { 'Doc Type': 'Tax Invoice', 'Doc Number': '1001', 'Doc Date': '2026-12-01' })],
  'Get Pending': [rec('g1', { Decision: 'Pending', Item: ['i1'], Invoice: ['v1'], 'Doc Date': '2026-12-01', Status: 'Above Range', Paid: 8.5, 'Reference Type': 'Range Manual', 'Range Min': 4, 'Range Max': 7, 'Diff %': 21.4, 'Monthly Impact': 450, Qty: 24 })],
  'Get Credits': [rec('c1', { Status: 'Open', Supplier: ['s2'], Item: ['i4'], Invoice: ['v1'], Qty: 50, Paid: 3.6, Expected: 3.2, Amount: 20, Reason: 'Above Agreed' })],
}, { today: '2026-12-01' })[0]);
console.log('Pages written to ' + out);
