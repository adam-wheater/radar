// Where the sun and stars stand in Look up, against known places: node tests/sky.cjs. It takes the two functions out of the page's script.
const js = require('fs').readFileSync(require('path').join(__dirname, '..', 'static', 'radar.js'), 'utf8'), assert = require('assert');
const from = js.indexOf('  function risen('), to = js.indexOf('  var LIGHT3'); assert.ok(from > 0 && to > from);
const { risen, sunAt } = new Function('RAD', js.slice(from, to) + 'return { risen, sunAt };')(Math.PI / 180);
const near = (what, got, az, el) => { const off = Math.abs(((got.az - az + 540) % 360) - 180); assert.ok(off < 1.5 && Math.abs(got.el - el) < 0.5, what + ': ' + got.az.toFixed(1) + ', ' + got.el.toFixed(1)); };
near('the sun at noon, Greenwich, 27 December', sunAt([51.5, 0], Date.UTC(2026, 11, 27, 12, 1)), 180, 15.2);
near('the sun at midsummer noon, Greenwich', sunAt([51.5, 0], Date.UTC(2026, 5, 21, 12, 2)), 180, 61.9);
near('Sirius at its highest, London, new year', risen(6.752 * 15, -16.72, [51.5, 0], Date.UTC(2027, 0, 1, 0, 5)), 180, 21.8);
near('the North Star stands as high as you are north', risen(2.53 * 15, 89.26, [51.5, 0], Date.UTC(2026, 11, 27, 12)), 0, 51.5 - 0.4);
console.log('sky ok');
