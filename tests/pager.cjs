// ui.pager on its own: node tests/pager.cjs. It needs no browser, only a stand-in page for ui.js to load into.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const noop = () => {};
const win = {};
const doc = { documentElement: { classList: { contains: () => false, add: noop } }, addEventListener: noop, querySelectorAll: () => [], readyState: 'complete' };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'look', 'static', 'ui.js'), 'utf8'),
  { window: win, document: doc, localStorage: { getItem: () => null }, HTMLDialogElement: { prototype: { closedBy: 1 } } });
const pager = win.ui.pager;

const text = (h) => (h.match(/<span class="ui-num">([^<]*)<\/span>/) || [])[1];
const prev = (h) => h.match(/data-p="(-?\d+)"( disabled)?>Prev/);
const next = (h) => h.match(/data-p="(-?\d+)"( disabled)?>Next/);

// A page past the end is the last page
let h = pager(5, 12, 5, 'data-p');
assert.strictEqual(text(h), '11 to 12 of 12');
assert.ok(next(h)[2], 'Next is disabled on the last page');
assert.strictEqual(prev(h)[1], '1');
assert.ok(!prev(h)[2]);

// A page below 0 is the first page
h = pager(-3, 12, 5, 'data-p');
assert.strictEqual(text(h), '1 to 5 of 12');
assert.ok(prev(h)[2]);
assert.strictEqual(next(h)[1], '1');

// A valid page is as it was
h = pager(1, 12, 5, 'data-p');
assert.strictEqual(text(h), '6 to 10 of 12');
assert.strictEqual(prev(h)[1], '0'); assert.ok(!prev(h)[2]);
assert.strictEqual(next(h)[1], '2'); assert.ok(!next(h)[2]);

// One page is no pager
assert.strictEqual(pager(3, 4, 5, 'data-p'), '');

// The start is never past the end
for (let total = 6; total < 40; total++) for (let page = -2; page < 12; page++) {
  const m = text(pager(page, total, 5, 'data-p')).match(/^(\d+) to (\d+) of (\d+)$/);
  assert.ok(Number(m[1]) <= Number(m[2]), 'start past end: page ' + page + ' of ' + total);
}
console.log('pager ok');
