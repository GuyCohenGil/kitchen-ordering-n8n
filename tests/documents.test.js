'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { runNode, rec } = require('./run-node');

const TAX_ID = '123456782'; // made up, passes the check digit
const today = new Date().toISOString().slice(0, 10);
const items = [rec('i1', { Item: 'עגבניות', Supplier: ['s1'], 'Count Unit': 'ק"ג', 'Pack Name': 'ארגז', 'Pack Size': 6, 'Daily Usage': 10, 'Agreed Price': 5, 'Agreed Unit': 'ק"ג' })];
const printed = {
  is_supplier_document: true, doc_type: 'tax_invoice', supplier_name: 'ירקות הדגמה', supplier_tax_id: TAX_ID, doc_number: '100', doc_date: today,
  lines: [{ description: 'עגבניות', item_code: null, qty: 12, unit: 'ק"ג', unit_price: 6, discount_pct: null, line_total: 72 }],
  subtotal: 72, vat: 12.96, total: 84.96, prices_include_vat: false, unreadable_fields: [], delivery_note_numbers: [],
};
function read(changes = {}, { mode = 'Auto', keys = [] } = {}) {
  return runNode('r2a-supplier-document-reader/check-document', {
    'Prepare Document': [{ source: 'Form', sentBy: 'דנה', receivedAt: new Date().toISOString() }],
    'Read Image': [{ content: [{ type: 'text', text: JSON.stringify({ ...printed, ...changes }) }] }],
    'Get Suppliers': [rec('s1', { Supplier: 'ירקות הדגמה', 'Invoice Mode': mode, 'Tax ID': TAX_ID })],
    'Get Items': items, 'Get Invoice Keys': keys,
  })[0];
}

test('a clean document from a trusted supplier is approved automatically', () => {
  const r = read();
  assert.deepStrictEqual(r.issues, []);
  assert.strictEqual(r.status, 'Auto Approved');
});
test('the same document from a supplier still in Review goes to a person', () => {
  assert.strictEqual(read({}, { mode: 'Review' }).status, 'Needs Review');
});
test('totals that do not add up go to a person', () => {
  const r = read({ total: 99 });
  assert.strictEqual(r.status, 'Needs Review');
  assert.ok(r.issues.length > 0);
});
test('a misread tax id fails the check digit', () => {
  assert.strictEqual(read({ supplier_tax_id: '123456789' }).status, 'Needs Review');
});
test('a document that was already received is flagged', () => {
  const r = read({}, { keys: [rec('x', { 'Dedupe Key': 's1|Tax Invoice|100' })] });
  assert.strictEqual(r.status, 'Duplicate');
});
test('an answer that is not JSON never loses the document', () => {
  const r = runNode('r2a-supplier-document-reader/check-document', {
    'Prepare Document': [{ source: 'Form', sentBy: 'דנה', receivedAt: new Date().toISOString() }],
    'Read Image': [{ content: [{ type: 'text', text: 'sorry' }] }],
  })[0];
  assert.strictEqual(r.status, 'Needs Review');
});

function price(unitPrice, itemList = items, status = 'Approved') {
  return runNode('r6a-price-check/check-prices', {
    'Loop Invoices': [{ restaurant: 'demo', invoiceId: 'v1' }],
    'Get Invoice': [rec('v1', { Status: status, Supplier: ['s1'], 'Doc Type': 'Tax Invoice', 'Doc Number': '100', 'Doc Date': '2026-12-01' })],
    'Get Lines': [rec('l1', { Invoice: ['v1'], Item: ['i1'], 'Line No': 1, Qty: 12, Unit: 'ק"ג', 'Unit Price': unitPrice, 'Line Total': 12 * unitPrice })],
    'Get Items': itemList, 'Get Suppliers': [rec('s1', { Supplier: 'ירקות הדגמה' })],
  })[0];
}
test('a price above the agreed one opens a credit request for the difference', () => {
  const o = price(6);
  assert.strictEqual(o.logRows[0].Status, 'Above Agreed');
  assert.strictEqual(o.credits[0].Amount, 12);
});
test('the agreed price opens nothing', () => {
  const o = price(5);
  assert.strictEqual(o.credits.length, 0);
  assert.strictEqual(o.alert, '');
});
test('a document that was not approved is not priced', () => {
  assert.strictEqual(price(6, items, 'Rejected').priced, false);
});
