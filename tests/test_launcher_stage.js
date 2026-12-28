// Picture and light behind the billboard (custom-launcher/com.custom.launcher/stage.js). Run: node --test tests/*.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { painter, createShelf, createQueue } = require(path.join('..', 'custom-launcher', 'com.custom.launcher', 'stage.js'));
const { GW, GH, SMALL } = painter;

const TEXT = { left: 96, right: 860, top: 130, bottom: 500 };                 // where the billboard writes
const PILLS = 120, ROWS = 508;                                                // lower edge of the top bar, upper edge of the rows

const picture = colourAt => {                                                 // a small picture: colourAt(x 0..1, y 0..1) -> [r, g, b]
  const { w, h } = SMALL, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { const c = colourAt((x + 0.5) / w, (y + 0.5) / h); data.set([...c, 255], i); }
  return data;
};
const plain = (...c) => picture(() => c);
const cell = (grid, x, y) => { const j = (Math.min(GH - 1, Math.floor(y / 20)) * GW + Math.min(GW - 1, Math.floor(x / 20))) * 3; return [grid[j], grid[j + 1], grid[j + 2]]; };
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;        // of linear light
const contrast = (bg, ink = 0.9) => (ink + 0.05) / (bg + 0.05);
const FILM = [1280, 720], WIDE = [2347, 880];

test('a picture lies flush with the right edge and never starts in the middle of the page', () => {
  for (const [w, h] of [FILM, WIDE, [1920, 1080], [1000, 1000]]) {
    const at = painter.place(w, h, [0.5, 0.5]);
    assert.ok(Math.abs(at.x + at.w - 1920) < 1e-6 && Math.abs(at.w / at.h - w / h) < 1e-6);
    assert.ok(at.y + at.h > ROWS, 'it reaches behind the first row');
  }
});

test('what matters in a picture stands between the top bar and the rows', () => {
  for (const [w, h] of [FILM, WIDE]) {
    for (let fy = 0.05; fy <= 0.8; fy += 0.05) {
      const at = painter.place(w, h, [0.6, fy]), y = at.y + fy * at.h;
      assert.ok(y > PILLS && y < ROWS - 10, fy.toFixed(2) + ' -> ' + y);
    }
  }
});

test('text stays readable, whatever the picture is: even a white one', () => {
  for (const [w, h] of [FILM, WIDE]) {
    const at = painter.place(w, h, [0.5, 0.35]), grid = painter.pictureLight(plain(255, 255, 255), at, 'scene');
    for (let y = TEXT.top; y <= TEXT.bottom; y += 20) {
      for (let x = TEXT.left; x <= TEXT.right; x += 20) {
        const a = painter.opacityAt(x, y, at), under = Math.pow(luminance(cell(grid, x, y)), 1 / 2.2), bg = Math.pow(a + (1 - a) * under, 2.2);
        const need = x < 700 ? 9 : 4.5;
        assert.ok(contrast(bg) >= need, w + 'x' + h + ' at ' + x + ',' + y + ': ' + contrast(bg).toFixed(1));
      }
    }
  }
});

test('the light comes from the right and leaves the rest of the page dark', () => {
  const at = painter.place(...FILM, [0.5, 0.35]);
  for (const c of [[230, 90, 20], [30, 60, 220], [240, 240, 240], [20, 160, 70]]) {
    const grid = painter.pictureLight(plain(...c), at, 'scene');
    const right = luminance(cell(grid, 1640, 250)), left = luminance(cell(grid, 200, 300)), low = luminance(cell(grid, 300, 1000));
    assert.ok(right > 6 * left && right > 6 * low, c + ': ' + [right, left, low]);
    assert.ok(left > 0.0004, 'but not black: the page has a colour everywhere');
  }
});

const HUES = Array.from({ length: 36 }, (_, i) => i * 10);
const hueOf = c => { const max = Math.max(...c), d = max - Math.min(...c); if (d < 1e-9) return 0; const [r, g, b] = c; return ((max === r ? (g - b) / d + 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) % 6) * 60; };
const ofHue = (h, s = 1) => { const f = n => { const k = (n + h / 60) % 6; return Math.round(255 * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))); }; return [f(5), f(3), f(1)]; };
const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
const srgb = c => { const m = Math.max(...c); return c.map(v => Math.pow(v / m, 1 / 2.2) * 255); };

test('the colour of the room is the main hue of the picture, not the mean of everything', () => {
  // 70 % magenta, 30 % orange: the mean would be a dull red-brown
  const c = painter.roomColour(picture(x => (x < 0.7 ? [200, 40, 120] : [250, 160, 50])));
  assert.ok(apart(hueOf(c), hueOf([200, 40, 120])) < 12, 'hue ' + hueOf(c));
});

test('black and white pictures give no colour', () => {
  for (const c of [[128, 128, 128], [20, 20, 20], [250, 250, 250]]) {
    const { lit, deep } = painter.shades(painter.roomColour(plain(...c)));
    for (const s of [lit, deep]) assert.ok(Math.max(...s) - Math.min(...s) < 0.1, String(s));
  }
});

const purity = c => 1 - Math.min(...srgb(c)) / 255;                            // 0 grey .. 1 pure colour
test('a picture in muted colours gives a muted light, a colourful one a rich light', () => {
  const at = painter.place(...FILM, [0.5, 0.35]), left = c => purity(cell(painter.pictureLight(plain(...c), at, 'scene'), 200, 700));
  assert.ok(left([120, 104, 98]) < 0.5, 'skin and wood must not paint the whole page brown: ' + left([120, 104, 98]));
  assert.ok(left([230, 90, 20]) > 0.85 && left([30, 60, 220]) > 0.85);
});

test('a black and white picture leaves the page nearly black instead of grey', () => {
  const at = painter.place(...FILM, [0.5, 0.35]), left = c => luminance(cell(painter.pictureLight(plain(...c), at, 'scene'), 200, 700));
  const grey = Math.pow(left([130, 130, 130]), 1 / 2.2) * 255;
  assert.ok(grey < 16, String(grey));
});

test('between the light and the dark a colour never passes through olive', () => {
  for (const h of [20, 30, 40, 50]) {
    const grid = painter.colourLight([{ x: 1590, y: 326, rgb: ofHue(h, 0.7) }]);
    for (let x = 400; x < 1500; x += 40) {
      const c = cell(grid, x, 326), dark = Math.max(...c) < 0.06, hue = hueOf(srgb(c));
      if (dark) assert.ok(hue < 33 || hue > 340, 'hue ' + h + ' at ' + x + ' becomes ' + hue.toFixed(0));
    }
  }
});

test('the dark shade of a colour stays clean: yellow and orange sink into red, never into olive or brown', () => {
  for (const h of HUES.filter(v => v >= 20 && v <= 60)) {
    const hue = hueOf(srgb(painter.shades(ofHue(h)).deep));
    assert.ok(hue <= 26 || hue >= 340, h + ' -> ' + hue.toFixed(0));
  }
});

test('the dark shade keeps the family of its colour', () => {
  for (const h of HUES) {
    const { lit, deep } = painter.shades(ofHue(h));
    assert.ok(apart(hueOf(srgb(lit)), h) <= 24, 'lit ' + h + ' -> ' + hueOf(srgb(lit)).toFixed(0));
    assert.ok(apart(hueOf(srgb(deep)), h) <= 48, 'deep ' + h + ' -> ' + hueOf(srgb(deep)).toFixed(0));
  }
});

test('all colours look equally bright', () => {
  for (const h of HUES) { const { lit, deep } = painter.shades(ofHue(h)); for (const s of [lit, deep]) assert.ok(Math.abs(painter.seen(...s) - 1) < 1e-6); }
});

test('a lamp lights the page by its brightness', () => {
  const at = power => painter.colourLight([{ x: 1660, y: 326, rgb: [255, 160, 80], power }]);
  const sum = g => g.reduce((s, v) => s + v, 0), dim = sum(at(0.1)), half = sum(at(0.5)), full = sum(at(1));
  assert.ok(dim < half * 0.6 && half < full * 0.8, [dim, half, full].join());
  assert.ok(luminance(cell(at(1), 300, 300)) < 0.02, 'the text side stays dark');
});

test('two lamps light the page in both colours', () => {
  const grid = painter.colourLight([{ x: 1300, y: 326, rgb: [255, 60, 40], power: 1 }, { x: 1760, y: 326, rgb: [40, 90, 255], power: 1 }]);
  assert.ok(apart(hueOf(cell(grid, 1300, 326)), 0) < 40 && apart(hueOf(cell(grid, 1760, 326)), 225) < 40);
});

test('a dialog takes the colour of the room and stays dark enough for its text', () => {
  const hue = ([r, g, b]) => { const max = Math.max(r, g, b), c = max - Math.min(r, g, b), h = max === r ? (g - b) / c : max === g ? 2 + (b - r) / c : 4 + (r - g) / c; return (h * 60 + 360) % 360; };
  for (const [c, from, to] of [[[255, 30, 20], 330, 380], [[255, 150, 40], 350, 400], [[30, 200, 90], 100, 170], [[40, 110, 255], 200, 250], [[170, 60, 255], 250, 300]]) {
    const ground = painter.dialog(c), light = ground.map(v => Math.pow(v / 255, 2.2)), h = hue(ground);
    assert.ok(contrast(luminance(light)) > 11, c + ' -> ' + ground);
    assert.ok((h >= from && h <= to) || (h + 360 >= from && h + 360 <= to), c + ' -> hue ' + h.toFixed());
    assert.ok(Math.max(...ground) - Math.min(...ground) > 12, 'one can see the colour: ' + ground);
  }
  const grey = painter.dialog([120, 120, 120], 0);
  assert.ok(Math.max(...grey) - Math.min(...grey) < 4 && Math.max(...grey) > 18, 'grey stays grey, and is not black: ' + grey);
});

test('a light can reach further than that of a lamp', () => {
  const lamp = { x: 960, y: 1100, rgb: [60, 110, 255] }, near = painter.colourLight([lamp]), wide = painter.colourLight([Object.assign({ spread: 1.6 }, lamp)]);
  const far = grid => luminance(cell(grid, 960, 420));
  assert.ok(far(wide) > 2 * far(near), far(near) + ' -> ' + far(wide));
  assert.ok(luminance(cell(wide, 960, 1070)) < 1.2 * luminance(cell(near, 960, 1070)), 'it is not brighter where it starts');
});

test('the enlarged light reaches all four edges', () => {
  const grid = new Float32Array(painter.GW * painter.GH * 3).fill(0.05), w = 960, h = 540, data = painter.develop(grid, w, h);
  const middle = data[(270 * w + 480) * 4];
  for (const [x, y] of [[0, 270], [w - 1, 270], [w - 3, 0], [480, 0], [480, h - 1], [w - 1, h - 1]]) assert.ok(Math.abs(data[(y * w + x) * 4] - middle) <= 2, x + ',' + y + ': ' + data[(y * w + x) * 4] + ' instead of ' + middle);
});

test('the enlarged light stays where it is on the grid', () => {
  const { GW, GH } = painter, grid = new Float32Array(GW * GH * 3), w = 960, h = 540;
  for (let y = 0, j = 0; y < GH; y++) for (let x = 0; x < GW; x++, j += 3) grid[j] = grid[j + 1] = grid[j + 2] = 0.4 / (1 + Math.hypot(x - (GW - 1) / 2, y - (GH - 1) / 2));
  const data = painter.develop(grid, w, h), mean = (x, y) => { let s = 0; for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) s += data[((y + j) * w + x + i) * 4]; return s / 64; };
  assert.ok(Math.abs(mean(400, 266) - mean(w - 408, 266)) < 1.5, 'left ' + mean(400, 266) + ', right ' + mean(w - 408, 266));
  assert.ok(Math.abs(mean(476, 200) - mean(476, h - 208)) < 1.5, 'above ' + mean(476, 200) + ', below ' + mean(476, h - 208));
});

test('the enlarged light is opaque and has no visible steps', () => {
  const at = painter.place(...FILM, [0.5, 0.35]), grid = painter.pictureLight(picture((x, y) => [255 * x, 90, 255 * y]), at, 'scene');
  const w = 960, h = 540, px = painter.develop(grid, w, h);
  assert.strictEqual(px.length, w * h * 4);
  const mean = (x, y, c) => { let s = 0; for (let j = 0; j < 10; j++) for (let i = 0; i < 10; i++) s += px[((y + j) * w + x + i) * 4 + c]; return s / 100; };
  for (let y = 40; y < h - 40; y += 50) {
    for (let x = 40; x < w - 40; x += 50) {
      assert.strictEqual(px[(y * w + x) * 4 + 3], 255);
      for (let c = 0; c < 3; c++) assert.ok(Math.abs(mean(x, y, c) - mean(x + 10, y, c)) < 7, 'a step at ' + x + ',' + y);
    }
  }
});

test('title logos look equally big, whatever their shape', () => {
  const max = { w: 560, h: 130, area: 34000 };
  const square = painter.logoSize(500, 500, max), line = painter.logoSize(867, 46, max), normal = painter.logoSize(900, 300, max);
  assert.ok(square.h <= 130 && Math.abs(square.w - square.h) < 1);
  assert.strictEqual(Math.round(line.w), 560);
  assert.ok(Math.abs(normal.w * normal.h - 34000) < 1, 'the usual logo gets the usual area');
  assert.deepStrictEqual(Object.values(painter.logoSize(80, 40, max)), [160, 80], 'a small one is not blown up more than twice');
});

const ink = (w, h, at) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { const c = at(x, y); if (c) d.set(c.length === 3 ? [...c, 255] : c, i); } return d; };
test('a lettering is found without its empty border, and one in dark letters is noticed', () => {
  const white = painter.inkOf(ink(100, 50, (x, y) => (x >= 20 && x < 80 && y >= 10 && y < 30 && x % 3 ? [250, 250, 250] : null)), 100, 50);
  assert.deepStrictEqual([white.x, white.y, white.w, white.h], [20, 10, 60, 20]);
  assert.ok(white.light > 0.9);
  const black = painter.inkOf(ink(100, 50, (x, y) => (y > 20 && y < 40 && x % 2 ? [10, 10, 10] : null)), 100, 50);
  assert.ok(black.light < 0.1);
  assert.strictEqual(painter.inkOf(ink(100, 50, () => null), 100, 50), null, 'nothing on it');
  assert.strictEqual(painter.inkOf(ink(100, 50, () => [90, 20, 20]), 100, 50), null, 'a full picture is no lettering');
});

test('finished pages stay ready until the memory for them is used up; the one on screen always stays', () => {
  const gone = [], shelf = createShelf(30, v => gone.push(v.name)), page = (name, size) => ({ name, size });
  shelf.put('a', page('a', 10));
  shelf.put('b', page('b', 10));
  shelf.keep('a');
  shelf.put('c', page('c', 10));
  assert.strictEqual(shelf.get('b').name, 'b');                 // used just now: c is older
  shelf.put('d', page('d', 10));
  assert.deepStrictEqual(gone, ['c']);
  shelf.clear();
  assert.deepStrictEqual(gone.sort(), ['b', 'c', 'd']);
  assert.strictEqual(shelf.get('a').name, 'a');
});

const tick = () => new Promise(resolve => setImmediate(resolve));
function workshop() {                                           // paints a page whenever `finish` is called
  const log = [];
  let done = null;
  const run = job => { log.push(job.key); return new Promise((resolve, reject) => { done = { resolve, reject }; }); };
  return { log, run, finish: v => { done.resolve(v); return tick(); }, fail: () => { done.reject(new Error('no picture')); return tick(); } };
}

test('only the latest wish is painted, wishes in between are dropped', async () => {
  const w = workshop(), q = createQueue(w.run);
  const a = q.want({ key: 'a' }), b = q.want({ key: 'b' }), c = q.want({ key: 'c' });
  assert.strictEqual(await b, undefined);
  await w.finish('A');
  assert.strictEqual(await a, 'A');
  await w.finish('C');
  assert.strictEqual(await c, 'C');
  assert.deepStrictEqual(w.log, ['a', 'c']);
});

test('what may be needed next is painted only while nobody waits, and a wish for it takes it over', async () => {
  const w = workshop(), q = createQueue(w.run);
  q.prepare([{ key: 'x' }, { key: 'y' }, { key: 'z' }]);
  await tick();
  assert.deepStrictEqual(w.log, ['x']);
  const x = q.want({ key: 'x' });                               // already being painted
  await w.finish('X');
  assert.strictEqual(await x, 'X');
  assert.deepStrictEqual(w.log, ['x', 'y']);
  const a = q.want({ key: 'a' });
  await w.finish('Y');
  assert.deepStrictEqual(w.log, ['x', 'y', 'a'], 'the wish goes before z');
  await w.finish('A');
  assert.strictEqual(await a, 'A');
  assert.deepStrictEqual(w.log, ['x', 'y', 'a', 'z']);
});

test('a picture that cannot be had answers with null, and the next one is painted', async () => {
  const w = workshop(), q = createQueue(w.run);
  const a = q.want({ key: 'a' });
  await w.fail();
  assert.strictEqual(await a, null);
  const b = q.want({ key: 'b' });
  await w.finish('B');
  assert.strictEqual(await b, 'B');
});
