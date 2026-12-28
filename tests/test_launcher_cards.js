// Geometry and motion of the card rows (custom-launcher/com.custom.launcher/cards.js). Run: node --test tests/*.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { geometry, motion, easing, MS } = require(path.join('..', 'custom-launcher', 'com.custom.launcher', 'cards.js'));

const BIG = { w: 222, W: 882, gap: 20, side: 80, view: 1920 };
const SMALL = { w: 144, W: 384, gap: 18, side: 80, view: 1920 };
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, a + ' is not ' + b);

test('a closed row: every card is narrow, one gap apart', () => {
  const g = geometry(SMALL);
  assert.deepStrictEqual([0, 1, 2].map(k => g.left(k, null)), [0, 162, 324]);
  assert.strictEqual(g.length(3, null), 3 * 144 + 2 * 18);
});

test('the open card is wide, the others keep their width and their gaps', () => {
  const g = geometry(BIG);
  for (const open of [0, 2, 6]) {
    for (let k = 0; k < 7; k++) {
      const width = g.left(k + 1, open) - g.left(k, open) - BIG.gap;
      assert.strictEqual(width, k === open ? BIG.W : BIG.w, 'card ' + k + ' while ' + open + ' is open');
    }
    assert.strictEqual(g.length(7, open), 6 * 222 + 882 + 6 * 20);
  }
});

test('the open card stays at the left margin until the end of the row is reached', () => {
  const g = geometry(BIG), max = g.length(7, 0) + 160 - 1920;
  assert.deepStrictEqual([0, 1, 2, 3, 6].map(open => g.offset(7, open, 0)), [0, 242, 484, max, max]);
  const last = 80 + g.left(6, 6) - max;
  assert.strictEqual(last + BIG.W, 1920 - 80);          // the last card ends at the right margin
});

test('a row that fits never slides', () => {
  const g = geometry(SMALL);
  for (let open = 0; open < 5; open++) assert.strictEqual(g.offset(5, open, 0), 0);
  assert.strictEqual(g.offset(0, null, 300), 0);
});

test('a row that closes stays where it is, but not beyond its end', () => {
  const g = geometry(SMALL);
  const max = g.length(14, null) + 160 - 1920;
  assert.strictEqual(g.offset(14, null, 100), 100);
  assert.strictEqual(g.offset(14, null, 5000), max);
});

test('the pointer moves a row only as far as a cut off card needs it', () => {
  const g = geometry(BIG);
  assert.strictEqual(g.reveal(7, 0, 2, 0), 0);                               // fully on screen: nothing moves
  const off = g.reveal(7, 0, 4, 0);                                          // cut off on the right
  assert.strictEqual(80 + g.left(4, 0) - off + BIG.w, 1920 - 80);
  const back = g.reveal(7, 3, 2, 574);                                       // cut off on the left
  assert.strictEqual(80 + g.left(2, 3) - back, 80);
});

test('a motion starts where it is with the speed it has, and ends on its target', () => {
  const m = { from: 660, to: 0, v: -900 };
  near(motion(m, 0).x, 660);
  near(motion(m, 0).v, -900);
  const dt = 0.01, a = motion(m, 100), b = motion(m, 100 + dt);
  near((b.x - a.x) / (dt / 1000), a.v, 1);                                    // the speed is the slope
  assert.deepStrictEqual(motion(m, MS), { x: 0, v: 0 });
  assert.deepStrictEqual(motion(m, MS + 500), { x: 0, v: 0 });
  assert.ok(Math.abs(motion(m, MS - 0.001).x) < 0.5, 'no visible jump at the end');
});

test('from rest it never runs past its target', () => {
  for (let t = 0, last = 0; t <= MS; t += 5) {
    const { x } = motion({ from: 0, to: 660, v: 0 }, t);
    assert.ok(x >= last - 1e-9 && x <= 660, 'at ' + t + ' ms: ' + x);
    last = x;
  }
});

// Every card edge is a door that slides over the picture to its left. If a door overtook the next one, a card would
// have a negative width. Pressing the keys fast, changing direction and jumping home must not lead to that.
test('doors never overtake each other, whatever is pressed', () => {
  const g = geometry(BIG), n = 7;
  let seed = 5;
  const rnd = k => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % k; };
  let open = 3, now = 0;
  const doors = Array.from({ length: n + 1 }, (_, k) => ({ from: g.shift(k, open), to: g.shift(k, open), v: 0, t0: -9999 }));
  for (let press = 0; press < 400; press++) {
    const wait = 30 + rnd(200);
    for (let t = 0; t < wait; t += 10) {
      const xs = doors.map(d => motion(d, now + t - d.t0).x);
      for (let k = 0; k < n; k++) assert.ok(xs[k + 1] - xs[k] >= -0.5, 'card ' + k + ' has a negative width after press ' + press);
    }
    now += wait;
    open = rnd(12) === 0 ? 0 : Math.max(0, Math.min(n - 1, open + (rnd(2) ? 1 : -1)));
    doors.forEach((d, k) => {
      const to = g.shift(k, open);
      if (to === d.to) return;
      const at = motion(d, now - d.t0);
      doors[k] = { from: at.x, to, v: at.v, t0: now };
    });
  }
});

test('the easing for the browser follows the motion', () => {
  const read = s => s.match(/^linear\((.*)\)$/)[1].split(',').map(Number);
  for (const m of [{ from: 660, to: 0, v: 0 }, { from: 300, to: 660, v: -1500 }, { from: 0, to: -242, v: -800 }]) {
    const p = read(easing(m));
    assert.strictEqual(p[0], 0);
    assert.strictEqual(p[p.length - 1], 1);
    p.forEach((v, i) => near(m.from + (m.to - m.from) * v, motion(m, MS * i / (p.length - 1)).x, 0.6));
  }
  assert.strictEqual(easing({ from: 0, to: 1, v: 0 }), easing({ from: 900, to: 3, v: 0 }));   // from rest: always the same curve
});
