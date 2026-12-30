// What an icon says about its app (custom-launcher/com.custom.launcher/icons.js). Run: node --test tests/*.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const Icons = require(path.join('..', 'custom-launcher', 'com.custom.launcher', 'icons.js'));
const { analyze, lightsOf, hueOf } = Icons;

const N = 48, WHITE = [255, 255, 255], BLACK = [0, 0, 0], RED = [229, 9, 20];
// an icon: colourAt(x, y) -> [r, g, b] or [r, g, b, a], x and y in pixels
function icon(colourAt, n = N) {
  const data = new Uint8ClampedArray(n * n * 4);
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) { const c = colourAt(x, y); data.set(c.length > 3 ? c : [...c, 255], i); }
  return data;
}
const within = (v, a, b) => v >= a && v < b;
const like = (a, b, d = 6) => a.every((v, k) => Math.abs(v - b[k]) <= d);

test('a card goes on in the colour of its icon', () => {
  const look = analyze(icon((x, y) => (within(x, 10, 38) && within(y, 18, 30) ? WHITE : [0, 120, 255])), N, '#0578ff');
  assert.strictEqual(look.mode, 'bleed');
  assert.ok(look.ground.every(c => like(c, [0, 120, 255])));
  assert.strictEqual(look.soft, 8);
});

test('lettering that nearly touches the edge does not spoil the ground', () => {
  const look = analyze(icon((x, y) => (within(x, 2, 47) && within(y, 19, 29) && (x + y) % 3 ? [30, 30, 30] : WHITE)), N, '#ffffff');
  assert.strictEqual(look.mode, 'bleed');
  assert.ok(look.ground.every(c => like(c, WHITE)), JSON.stringify(look.ground));
  assert.ok(look.soft > 0 && look.soft < 100 / 48, 'the soft edge of the icon ends before the lettering begins: ' + look.soft);
});

test('a ground that changes from top to bottom goes on row by row', () => {
  const look = analyze(icon((x, y) => [0, 40 + y * 3, 90]), N, null);
  assert.strictEqual(look.mode, 'bleed');
  assert.ok(look.ground[0][1] < 60 && look.ground[8][1] > 165);
});

test('a picture that reaches to the edge stays a picture on a card of its own', () => {
  const sky = icon((x, y) => (y < 24 ? WHITE : [0, x * 5, 255]));
  const look = analyze(sky, N, '#ffffff');
  assert.strictEqual(look.mode, 'badge');
  assert.ok(Icons.lum(look.color) < 0.2 && Icons.sat(look.color) > 0.12 && Math.abs(hueOf(look.color) - 225) < 30, 'a dark shade of its main colour, not a grey mean: ' + look.color);
});

test('an icon without a ground gets a card on which it can be seen', () => {
  const ring = c => icon((x, y) => { const r = Math.hypot(x - 23.5, y - 23.5); return r < 16 ? [...c, 255] : [0, 0, 0, 0]; });
  const light = analyze(ring(WHITE), N, '#ffffff'), dark = analyze(ring([20, 20, 30]), N, null);
  assert.strictEqual(light.mode, 'glyph');
  assert.ok(Icons.lum(light.color) < 0.3 && Icons.lum(dark.color) > 0.7);
});

test('the light of an icon has the hue of its artwork, a grey one has none', () => {
  const [main, second] = analyze(icon((x, y) => (within(x, 10, 38) && within(y, 18, 30) ? RED : WHITE)), N, '#ffffff').lights;
  assert.ok(hueOf(main) > 350 || hueOf(main) < 8);
  assert.strictEqual(second, null);
  assert.strictEqual(analyze(icon((x, y) => (within(x, 10, 38) && within(y, 18, 30) ? BLACK : WHITE)), N, '#ffffff').lights, null);
});

test('an app shines as its icon does; the colours written down for it only add to that', () => {
  const written = [[255, 31, 31], [255, 90, 31]], other = [[28, 80, 255], [25, 195, 255]];
  assert.deepStrictEqual(lightsOf([[255, 0, 0], null], written), written);                       // still the same red: with its second colour
  assert.deepStrictEqual(lightsOf([[0, 210, 255], null], [[138, 61, 255], [255, 61, 138]]), [[0, 210, 255], null]);      // the brand has changed its colour
  assert.deepStrictEqual(lightsOf([[255, 208, 18], [20, 67, 255]], other), other);               // several colours, one of them is the one written down
  assert.deepStrictEqual(lightsOf(null, other), other);                                          // grey icon, or not loaded yet
  assert.strictEqual(lightsOf(null, null), null);
});
