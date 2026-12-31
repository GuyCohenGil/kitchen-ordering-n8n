// Runs the source of an n8n Code node outside n8n, with mocked upstream nodes.
// runNode('r1b-.../plan-orders', { 'Node Name': [json, json] }, { today: '2026-12-01' })
'use strict';
const fs = require('fs');
const path = require('path');

function runNode(file, nodes, opts = {}) {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', file + '.js'), 'utf8');
  const wrap = list => list.map(json => ({ json, binary: {} }));
  const $ = name => {
    const items = nodes[name] ? wrap(nodes[name]) : null;
    return {
      isExecuted: !!items,
      all: () => items || [],
      first: () => (items && items[0]) || { json: {} },
    };
  };
  const $now = { setZone: () => ({ toISODate: () => opts.today }) };
  return new Function('$', '$now', '$input', code)($, $now, { all: () => [], first: () => ({ json: {} }) }).map(i => i.json);
}
const rec = (id, fields) => ({ id, fields });
module.exports = { runNode, rec };
