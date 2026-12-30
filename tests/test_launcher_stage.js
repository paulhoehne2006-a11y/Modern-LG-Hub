// Picture and light behind the billboard (custom-launcher/com.custom.launcher/stage.js). Run: node --test tests/*.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { painter, createShelf, createQueue, createStage, createPatience } = require(path.join('..', 'custom-launcher', 'com.custom.launcher', 'stage.js'));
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

// all rows of a finished page, asked for in strips. light and picture: one colour each
function filmPage(light, colour, size, px = 1) {
  const at = painter.place(...size, [0.5, 0.35]), grey = new Uint8ClampedArray(960 * 540 * 4), left = Math.round(Math.floor(at.x) * px), wide = Math.round(1920 * px) - left;
  for (let i = 0; i < grey.length; i += 4) grey.set([...light, 255], i);
  const shot = (y, n) => { const d = new Uint8ClampedArray(wide * n * 4); for (let i = 0; i < d.length; i += 4) d.set([...colour, 255], i); return d; };
  const fill = painter.filmRows(grey, at, px, shot), page = new Uint8ClampedArray(1920 * px * 1080 * px * 4);
  for (let y = 0; y < 1080 * px; y += 100) { const n = Math.min(100, 1080 * px - y), strip = new Uint8ClampedArray(1920 * px * n * 4); fill(strip, y, n); page.set(strip, y * 1920 * px * 4); }
  return { at, pixel: (x, y) => [...page.slice((y * 1920 * px + x) * 4, (y * 1920 * px + x) * 4 + 4)] };
}

test('a finished page is the light, and over it the picture with its soft edges', () => {
  const light = [30, 20, 60], white = [255, 255, 255];
  for (const [size, px] of [[FILM, 1], [WIDE, 1], [FILM, 2]]) {
    const { at, pixel } = filmPage(light, white, size, px);
    for (const [x, y] of [[100, 300], [700, 300], [900, 250], [1200, 400], [1500, 260], [1900, 290], [1900, 600], [1500, 680], [1800, 900], [0, 1079], [1919, 1079]]) {
      const a = y < at.y + at.h && x >= at.x ? painter.opacityAt(x + 0.5, y + 0.5, at) : 0, got = pixel(x * px, y * px);
      light.forEach((l, k) => assert.ok(Math.abs(got[k] - (l * (1 - a) + 255 * a)) <= 1.5, [size, px, x, y, got] + ' instead of ' + (l * (1 - a) + 255 * a)));
      assert.strictEqual(got[3], 255);
    }
  }
});

test('behind the top bar a picture is calmer, further down it is as it was', () => {
  const { pixel } = filmPage([0, 0, 0], [200, 200, 200], WIDE), bright = [5, 60, 120, 180, 240, 299].map(y => pixel(1900, y)[0]);
  assert.ok(bright[0] > 70 && bright[0] < 95, String(bright));
  for (let i = 1; i < 5; i++) assert.ok(bright[i] >= bright[i - 1], String(bright));
  assert.deepStrictEqual(bright.slice(4), [200, 200]);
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

test('a logo or an icon never goes to make room for a page: that would free next to nothing', () => {
  const gone = [], shelf = createShelf(1000, v => gone.push(v.name)), page = (name, size) => ({ name, size });
  shelf.put('logo', page('logo', 5));
  for (const name of ['a', 'b', 'c', 'd', 'e']) shelf.put(name, page(name, 400));
  assert.deepStrictEqual(gone, ['a', 'b', 'c']);
  assert.strictEqual(shelf.get('logo').name, 'logo');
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

/* ---- an icon, larger than its file ---- */
// a grey picture w x h, valueAt(x, y) -> 0..255, enlarged to W x H; returns the values
const larger = (w, h, W, H, valueAt) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) data.set([valueAt(x, y), valueAt(x, y), valueAt(x, y), 255], i);
  const out = painter.enlarge(data, w, h, W, H);
  return (x, y) => out[(y * W + x) * 4];
};
const crossing = (row, W, level) => { for (let x = 1; x < W; x++) if (row(x) >= level) return x - 1 + (level - row(x - 1)) / (row(x) - row(x - 1)) + 0.5; return NaN; };

test('an enlarged icon keeps sharp edges, and they stay where they are', () => {
  const at = larger(48, 48, 80, 80, x => (x < 20 ? 0 : x === 20 ? 128 : 255)), row = x => at(x, 40);       // a soft pixel between black and white
  const width = crossing(row, 80, 230) - crossing(row, 80, 25);
  assert.ok(width < 1.7, 'from dark to light within ' + width.toFixed(2) + ' px');
  const middle = crossing(row, 80, 127.5), want = 20.5 * 80 / 48;
  assert.ok(Math.abs(middle - want) < 0.35, middle + ' instead of ' + want);
  assert.ok(row(0) === 0 && row(79) === 255);
});

test('an enlarged icon gets no steps where its colour changes slowly, and no rims', () => {
  const at = larger(48, 48, 80, 80, x => 40 + x * 4);
  for (let x = 4; x < 76; x++) assert.ok(Math.abs(at(x, 40) - (40 + ((x + 0.5) * 48 / 80 - 0.5) * 4)) < 2.5, x + ': ' + at(x, 40));
  const line = larger(48, 48, 80, 80, (x, y) => (y === 24 ? 200 : 60));
  let low = 255, high = 0;
  for (let y = 0; y < 80; y++) { low = Math.min(low, line(40, y)); high = Math.max(high, line(40, y)); }
  assert.ok(low >= 60 && high <= 200 && high > 185, low + '..' + high);
});

test('an enlarged icon without a ground keeps its colour up to its edge', () => {
  const data = new Uint8ClampedArray(32 * 32 * 4);
  for (let y = 0, i = 0; y < 32; y++) for (let x = 0; x < 32; x++, i += 4) if (x >= 12) data.set([240, 200, 40, 255], i);         // elsewhere transparent black
  const out = painter.enlarge(data, 32, 32, 56, 56);
  let seen = 0;
  for (let x = 0; x < 56; x++) {
    const [r, g, b, a] = out.slice((28 * 56 + x) * 4, (28 * 56 + x) * 4 + 4);
    if (a < 20) continue;
    seen++;
    assert.ok(Math.abs(r - 240) < 14 && Math.abs(g - 200) < 14 && Math.abs(b - 40) < 14, x + ': ' + [r, g, b, a]);
  }
  assert.ok(seen > 30 && seen < 40);
});

/* ---- the logo of an icon without its ground ---- */
const N = 96, WHITE = [255, 255, 255], RED = [229, 9, 20];
// an icon: colourAt(x, y) -> [r, g, b] or [r, g, b, a], x and y in pixels
const icon = colourAt => {
  const data = new Uint8ClampedArray(N * N * 4);
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i += 4) { const c = colourAt(x, y); data.set(c.length > 3 ? c : [...c, 255], i); }
  return data;
};
const within = (v, a, b) => v >= a && v < b;
const like = (a, b, d = 6) => a.every((v, k) => Math.abs(v - b[k]) <= d);
// lettering with soft edges: how much of a pixel it covers -> the pixel on that ground
const blend = (ink, ground, a) => ink.map((v, k) => v * a + ground[k] * (1 - a));
const bar = (ink, ground) => icon((x, y) => (!within(y, 40, 56) || !within(x, 15, 81) ? ground : blend(ink, ground, x === 15 || x === 80 ? 0.5 : 1)));

test('a logo is cut out of its ground, cropped, in its own colour', () => {
  for (const [ink, ground] of [[RED, WHITE], [WHITE, [0, 52, 128]], [[30, 215, 96], [25, 20, 20]]]) {
    const logo = painter.logoOf(bar(ink, ground), N, N);
    assert.deepStrictEqual([logo.w, logo.h], [66, 16]);
    const at = (x, y) => [...logo.data.slice((y * logo.w + x) * 4, (y * logo.w + x) * 4 + 4)];
    assert.ok(like(at(33, 8), [...ink, 255]), String(at(33, 8)));
    const soft = at(0, 8);
    assert.ok(like(soft.slice(0, 3), ink, 12), 'no trace of the ground in a soft edge: ' + soft);
    assert.ok(soft[3] > 90 && soft[3] < 190, 'half covered: ' + soft[3]);
  }
});

test('thin and pale parts of a logo stay', () => {
  const data = icon((x, y) => (within(y, 40, 56) && within(x, 10, 40) ? WHITE : y === 48 && within(x, 40, 86) ? [120, 150, 190] : [0, 52, 128]));
  const logo = painter.logoOf(data, N, N);
  assert.strictEqual(logo.w, 76);
  assert.ok(logo.data[(8 * logo.w + 70) * 4 + 3] > 200);
});

test('no logo without one ground, without anything on it, or if it could not be seen on a dark page', () => {
  assert.strictEqual(painter.logoOf(icon((x, y) => (y < 48 ? WHITE : [0, x * 2, 255])), N, N), null);
  assert.strictEqual(painter.logoOf(icon(() => WHITE), N, N), null);
  assert.strictEqual(painter.logoOf(bar([25, 25, 25], WHITE), N, N), null);
  assert.strictEqual(painter.logoOf(icon((x, y) => (Math.hypot(x - 48, y - 48) < 30 ? [255, 255, 255, 255] : [0, 0, 0, 0])), N, N), null);
});

/* ---- when to paint ---- */
test('a quick walk paints nothing: the focus has to rest longer than its keys are apart', () => {
  // a held key and a quick thumb, never quite regular; on the TV 110 ms easily become 125
  for (const gaps of [[110, 125, 108, 131, 112, 120, 140, 110], [150, 170, 145, 190, 160], [200, 185, 210, 190]]) {
    const patience = createPatience(120, 230);
    let now = 5000, wait = patience(now);
    for (const [i, gap] of gaps.entries()) {
      if (i) assert.ok(wait > gap, gap + ' ms after the last key, waited only ' + wait);
      now += gap;
      wait = patience(now);
      assert.ok(wait <= 230, 'not longer than the text needs anyway: ' + wait);
    }
  }
});

test('after a single step the page is painted soon', () => {
  const patience = createPatience(120, 230);
  for (const now of [5000, 5400, 6100, 9000]) assert.strictEqual(patience(now), 120);
});

/* ---- who paints ---- */
// Canvases that only remember what they were asked to do. What is read from them is a white bar on nothing.
class ImageDouble {
  constructor(a, b, c) { if (typeof a === 'number') Object.assign(this, { width: a, height: b, data: new Uint8ClampedArray(a * b * 4) }); else Object.assign(this, { data: a, width: b, height: c }); }
}
async function watched(work) {
  const canvases = [], before = { OffscreenCanvas: globalThis.OffscreenCanvas, ImageData: globalThis.ImageData, createImageBitmap: globalThis.createImageBitmap };
  const bar = (w, h) => { const i = new ImageDouble(w, h); for (let y = Math.floor(h * 0.3); y < h * 0.6; y++) i.data.fill(255, (y * w + Math.floor(w * 0.2)) * 4, (y * w + Math.floor(w * 0.8)) * 4); return i; };
  globalThis.ImageData = ImageDouble;
  globalThis.createImageBitmap = async () => ({ width: 1200, height: 675, close() {} });
  globalThis.OffscreenCanvas = class {
    constructor(width, height) { Object.assign(this, { width, height, full: [width, height], calls: [], strips: [], options: null, handedOver: false }); canvases.push(this); }
    getContext(type, options) {
      this.options = this.options || options || {};                                 // only the first call counts
      return new Proxy({}, { get: (o, name) => (name in o ? o[name] : (...a) => { this.calls.push(name); if (name === 'putImageData') this.strips.push([a[2], a[0].height, a[0].width]); return name === 'getImageData' ? bar(a[2], a[3]) : /^create/.test(name) ? { addColorStop() {} } : undefined; }) });
    }
    transferToImageBitmap() { this.handedOver = true; return { width: this.width, height: this.height }; }
  };
  try { await work(); } finally { Object.assign(globalThis, before); }
  return canvases;
}

const JOBS = [
  { picture: {}, focus: [0.5, 0.4], logo: {}, letters: { w: 560, h: 150, area: 50000 }, px: 1 },
  { cover: {}, at: { x: 1314, y: 146, w: 360, h: 360 }, px: 1 },
  { sources: [{ x: 1494, y: 326, rgb: [255, 200, 90] }], px: 1 },
  { icon: {}, size: 320, px: 1 }
];

test('the processor paints a page, the graphics chip only takes over the finished pixels', async () => {
  // Painted on the chip, one page held up everything that moves for as long as twenty frames. And what the chip is given
  // to draw it keeps: a page drawn from one canvas to the other was there twice.
  for (const job of JOBS) {
    const canvases = await watched(() => painter.paint(job)), finished = canvases.filter(c => c.handedOver), what = Object.keys(job)[0];
    assert.strictEqual(finished.length, job.logo || job.cover ? 2 : 1, what);
    for (const c of finished) assert.deepStrictEqual([[...new Set(c.calls)], !!c.options.willReadFrequently], [['putImageData'], false], what);
    for (const c of canvases) if (!c.handedOver) assert.strictEqual(c.options.willReadFrequently, true, what + ': ' + c.calls);
  }
});

test('a page goes to the graphics chip in strips, every row once', async () => {
  for (const job of JOBS) {
    for (const c of (await watched(() => painter.paint(job))).filter(c => c.handedOver)) {
      let next = 0;
      for (const [y, rows, wide] of c.strips) { assert.deepStrictEqual([y, wide], [next, c.full[0]]); next += rows; }
      assert.strictEqual(next, c.full[1]);
      assert.ok(c.strips.every(([, rows, wide]) => rows * wide <= 300000), 'none takes long');
    }
  }
});

test('nothing a page was painted with stays in memory', async () => {
  for (const job of JOBS) {
    const open = new Set(), canvases = await watched(async () => {
      globalThis.createImageBitmap = async () => { const b = { width: 1200, height: 675, close() { open.delete(b); } }; open.add(b); return b; };
      await painter.paint(job);
    });
    assert.strictEqual(open.size, 0);
    for (const c of canvases) assert.strictEqual(c.width * c.height, 0, Object.keys(job)[0] + ': ' + c.width + 'x' + c.height + ' ' + [...new Set(c.calls)]);
  }
});

require('v8').setFlagsFromString('--expose-gc');
const clearUp = require('vm').runInNewContext('gc');
test('what a page was painted with is given back at once, not when somebody clears up some time', async () => {
  // left to be collected, the pixels of a few pages took sixty megabytes on the TV
  for (const job of JOBS) {
    await watched(() => painter.paint(job));                // what is kept for all pages is there now
    clearUp();
    const before = process.memoryUsage().arrayBuffers, many = 3;
    await watched(async () => { for (let i = 0; i < many; i++) await painter.paint(job); });
    const left = (process.memoryUsage().arrayBuffers - before) / many / 1e6;
    assert.ok(left < 0.3, Object.keys(job)[0] + ': ' + left.toFixed(1) + ' MB a page');
  }
});

// Painters beside the page. answers(n): what the n-th one hired says to a job: 'done', 'error', 'later' (once finish() is
// called) or nothing at all, 'broken' if it does not even start. pass(ms) lets time go by.
async function studio(answers, work) {
  const hired = [], timers = new Map(), before = { Worker: globalThis.Worker, createObjectURL: URL.createObjectURL, document: globalThis.document, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  let clock = 0, count = 0;
  const turns = async () => { for (let i = 0; i < 50; i++) await null; };
  globalThis.document = { createElement: () => ({ style: {}, getContext: () => ({ transferFromImageBitmap() {} }) }) };
  URL.createObjectURL = () => 'blob:painter';
  globalThis.setTimeout = (f, ms) => { timers.set(++count, { f, at: clock + ms }); return count; };
  globalThis.clearTimeout = id => timers.delete(id);
  globalThis.Worker = class {
    constructor() {
      const says = answers(hired.push(this));
      Object.assign(this, { jobs: 0, gone: false, says });
      if (says === 'broken') Promise.resolve().then(() => this.onerror({}));
    }
    postMessage({ id }) {
      this.jobs++;
      this.finish = () => this.onmessage({ data: { id, made: { page: { width: 960, height: 540 }, ms: 5 } } });
      const data = { done: { id, made: { page: { width: 960, height: 540 }, ms: 5 } }, error: { id, error: 'not a picture' } }[this.says];
      if (data) Promise.resolve().then(() => { if (!this.gone) this.onmessage({ data }); });
    }
    terminate() { this.gone = true; }
  };
  const pass = async ms => { clock += ms; for (const [id, t] of [...timers]) if (t.at <= clock) { timers.delete(id); t.f(); } await turns(); };
  try {
    const job = key => ({ key, sources: [{ x: 1494, y: 326, rgb: [255, 200, 90] }] }), stage = createStage({ children: [] }, 1);
    return (await watched(() => work({ stage, job, hired, pass, turns }))).filter(c => c.handedOver).length;      // painted in the page itself
  } finally { URL.createObjectURL = before.createObjectURL; for (const k of ['Worker', 'document', 'setTimeout', 'clearTimeout']) globalThis[k] = before[k]; }
}

test('a painter that does not answer is replaced, and its job goes to the new one', async () => {
  // the TV stops the page while an app is in front: back again the time is up before the painter had any
  const here = await studio(n => (n > 1 ? 'done' : ''), async ({ stage, job, hired, pass, turns }) => {
    for (const key of ['a', 'b', 'c', 'd', 'e']) {                              // however often it happens
      const page = stage.page(job(key));
      await turns();
      await pass(6000);
      assert.ok(await page, key);
      assert.deepStrictEqual([stage.times.worker, hired.filter(w => !w.gone).length], [true, 1], key);
      hired[hired.length - 1].says = '';         // the next job is not answered either
    }
    assert.strictEqual(hired.length, 6);
  });
  assert.strictEqual(here, 0, 'nothing was painted in the page');
});

test('if no painter ever answers, the page paints by itself', async () => {
  const here = await studio(() => '', async ({ stage, job, hired, pass, turns }) => {
    const page = stage.page(job('a'));
    await turns();
    for (let i = 0; i < 6; i++) await pass(6000);
    assert.ok(await page);
    assert.ok(hired.length > 1 && hired.length < 5 && hired.every(w => w.gone), hired.length + ' hired');
    assert.strictEqual(stage.times.worker, false);
  });
  assert.strictEqual(here, 1);
});

test('a painter that cannot start is not called again', async () => {
  const here = await studio(() => 'broken', async ({ stage, job, hired, turns }) => {
    const page = stage.page(job('a'));
    await turns();
    assert.ok(await page);
    assert.deepStrictEqual([hired.length, hired[0].gone, stage.times.worker], [1, true, false]);
  });
  assert.strictEqual(here, 1);
});

test('while an app is in front there is no painter, the next job calls one again', async () => {
  const here = await studio(() => 'done', async ({ stage, job, hired, turns }) => {
    assert.ok(await stage.page(job('a')));
    stage.clear();
    assert.deepStrictEqual(hired.map(w => w.gone), [true], 'the TV needs the memory');
    const page = stage.page(job('b'));
    await turns();
    assert.ok(await page);
    assert.deepStrictEqual(hired.map(w => w.gone), [true, false]);
  });
  assert.strictEqual(here, 0, 'nothing was painted in the page itself');
});

test('a painter that has nothing to do goes after a while, and what it was painting with goes with it', async () => {
  const here = await studio(() => 'done', async ({ stage, job, hired, pass, turns }) => {
    await stage.page(job('a'));
    await pass(15000);
    await stage.page(job('b'));
    await pass(15000);
    assert.deepStrictEqual(hired.map(w => w.gone), [false], 'there was something to do in between');
    await pass(15000);
    assert.deepStrictEqual(hired.map(w => w.gone), [true]);
    assert.ok(await stage.page(job('c')));
    assert.deepStrictEqual([hired.length, stage.times.worker], [2, true]);
  });
  assert.strictEqual(here, 0);
});

test('what was only to be prepared is not painted behind an app', async () => {
  await studio(() => 'later', async ({ stage, job, hired, turns }) => {
    stage.prepare(['a', 'b', 'c'].map(job));
    await turns();
    stage.clear();
    hired[0].finish();
    await turns();
    assert.deepStrictEqual([hired.length, hired[0].jobs, hired[0].gone], [1, 1, true]);
  });
});

test('a painter that is still busy when an app comes to the front finishes first', async () => {
  const here = await studio(() => 'later', async ({ stage, job, hired, turns }) => {
    const page = stage.page(job('a'));
    await turns();
    stage.clear();
    assert.deepStrictEqual(hired.map(w => w.gone), [false]);
    hired[0].finish();
    assert.ok(await page);
    assert.deepStrictEqual(hired.map(w => w.gone), [true]);
  });
  assert.strictEqual(here, 0);
});

test('a picture that cannot be painted is not tried by another painter', async () => {
  const here = await studio(() => 'error', async ({ stage, job, hired }) => {
    assert.strictEqual(await stage.page(job('a')), null);
    assert.deepStrictEqual([hired.length, hired[0].jobs, hired[0].gone], [1, 1, false]);
  });
  assert.strictEqual(here, 0);
});

/* ---- pages on screen ---- */
// A stage with light pages a, b, c on a page that only knows canvases and movements. at(ms): what has ended by then
// after a movement began, tells so.
async function theatre(work) {
  const moves = [], before = globalThis.document;
  globalThis.document = {
    createElement() {
      const c = { style: {}, parent: null, getContext: () => ({ transferFromImageBitmap(b) { c.picture = b; } }), remove() { if (c.parent) c.parent.children = c.parent.children.filter(o => o !== c); c.parent = null; }, get isConnected() { return !!c.parent; } };
      c.animate = (frames, options) => { const m = { canvas: c, frames, options, rate: 1, running: true, onfinish: null, cancel() { m.running = false; }, updatePlaybackRate(r) { m.rate = r; } }; moves.push(m); return m; };
      return c;
    }
  };
  const host = { children: [], appendChild(c) { c.remove(); c.parent = host; host.children = [...host.children, c]; }, prepend(...cs) { for (const c of cs) { c.remove(); c.parent = host; } host.children = [...cs, ...host.children]; } };
  const at = ms => { for (const m of moves) if (m.running && m.options.duration / m.rate <= ms) { m.running = false; if (m.onfinish) m.onfinish(); } };
  try {
    await watched(async () => {
      const stage = createStage(host, 1), pages = [];
      for (const [i, key] of ['a', 'b', 'c'].entries()) pages.push(await stage.page({ key, sources: [{ x: 1494, y: 326, rgb: [80 * i, 120, 200] }] }));
      const names = (...more) => host.children.map(c => [...pages, ...more].find(p => p.canvas === c).key).join(' ');
      await work({ stage, pages, names, moves, at });
    });
  } finally { globalThis.document = before; }
}

test('ready are the page on screen and what the next key may ask for, not every page there ever was', () => theatre(async ({ stage, pages: [a] }) => {
  // the ones to the right and left, above and below, and the next title of the same app
  const film = key => stage.page({ key, picture: 'data:image/jpeg;base64,AAAA' }), next = ['right', 'left', 'down', 'up', 'title'];
  await film('old');
  stage.show(await film('here'), '');
  for (const key of next) await film(key);
  for (const key of ['here', ...next]) assert.ok(stage.ready(key), key);
  assert.strictEqual(stage.ready('old'), null);
  assert.strictEqual(stage.ready(a.key), null);
}));

test('the way back stays ready: a page that is needed again does not make room for a new one', () => theatre(async ({ stage }) => {
  const film = key => ({ key, picture: 'data:image/jpeg;base64,AAAA' }), go = async (to, around) => {
    stage.show(await stage.page(film(to)), 'right');
    stage.prepare(around.map(film));
    for (let i = 0; i < 200 && !around.every(stage.ready); i++) await new Promise(r => setTimeout(r, 5));
    assert.deepStrictEqual(around.filter(key => !stage.ready(key)), [], 'on ' + to);
  };
  await go('one', ['two', 'zero', 'one, next title', 'below one', 'above one']);
  await go('two', ['three', 'one', 'two, next title', 'below two', 'above two']);
}));

test('a page that goes gives its place on the graphics chip back', () => theatre(async ({ stage, pages: [a, b, c], names }) => {
  // a canvas that was on screen keeps its picture there, even without it, until it is on screen once more
  stage.show(a, '');
  stage.show(b, '');
  stage.clear();
  assert.deepStrictEqual([a, b, c].map(p => p.canvas.picture === null), [true, false, true]);
  assert.strictEqual(names(), 'a b', 'a once more, blank and covered by b; c never was on screen');
  await new Promise(r => setTimeout(r, 600));
  assert.strictEqual(names(), 'b');
}));

test('a page that goes while the cards move waits for the next change of the page', () => theatre(async ({ stage, names, at }) => {
  // each time something is put behind the cards or taken away, all their layers are gone through
  const job = key => ({ key, picture: 'data:image/jpeg;base64,AAAA' }), old = await stage.page(job('old')), here = await stage.page(job('here'));
  stage.show(old, '');
  stage.show(here, '');
  stage.prepare([]);                             // a key
  for (const key of ['1', '2', '3', '4', '5']) await stage.page(job(key));
  assert.deepStrictEqual([stage.ready('old'), old.canvas.picture], [null, null]);
  assert.strictEqual(names(old, here), 'here');
  const next = stage.ready('1');
  stage.show(next, 'right');
  assert.strictEqual(names(old, here, next), 'old here 1');
  at(350);
  assert.strictEqual(names(old, here, next), '1');
  stage.prepare([job('6')]);                     // at rest it does not wait
  for (let i = 0; i < 200 && !stage.ready('6'); i++) await new Promise(r => setTimeout(r, 5));
  assert.deepStrictEqual([stage.ready('here'), names(old, here, next)], [null, 'here 1']);
}));

test('a light that was only passing goes as soon as it is covered', () => theatre(async ({ stage, pages: [a], at }) => {
  const light = await stage.page({ key: 'a lamp while its slider moves', passing: true, sources: [{ x: 1494, y: 326, rgb: [200, 120, 80] }] });
  stage.show(light, '');
  stage.show(a, 'stay');
  assert.ok(light.canvas.picture, 'it still is behind the new one');
  at(350);
  assert.strictEqual(light.canvas.picture, null);
}));

test('a page fades in over the old one, which goes as soon as it is covered', () => theatre(({ stage, pages: [a, b], names, moves, at }) => {
  stage.show(a, '');
  assert.deepStrictEqual([names(), moves.length], ['a', 0], 'the first one is simply there');
  stage.show(b, 'right');
  assert.strictEqual(names(), 'a b');
  at(350);                                       // two pages on top of each other are the most the graphics chip has to draw
  assert.strictEqual(names(), 'b');
  assert.ok(moves.some(m => m.running), 'it still glides into its place');
  at(600);
  assert.ok(!moves.some(m => m.running));
  assert.deepStrictEqual([names(), stage.shown], ['b', 'b']);
}));

test('a page that comes while another one still fades in replaces both', () => theatre(({ stage, pages: [a, b, c], names, moves, at }) => {
  stage.show(a, '');
  stage.show(b, 'right');
  stage.hurry();                                 // a key: the change must be over soon
  assert.ok(moves.every(m => m.rate > 1));
  stage.show(c, 'right');
  assert.strictEqual(names(), 'b c');
  assert.ok(moves.every(m => m.running === (m.canvas === c.canvas)), 'nothing moves the old page any more');
  at(600);
  assert.deepStrictEqual([names(), stage.shown], ['c', 'c']);
}));
