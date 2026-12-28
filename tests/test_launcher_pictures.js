// How a card picture is put together (custom-launcher/com.custom.launcher/pictures.js). Run: node --test tests/*.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { studio } = require(path.join('..', 'custom-launcher', 'com.custom.launcher', 'pictures.js'));
const { crop, logoSize, lines } = studio;

test('a wide still is cut to 16:9 around its focus', () => {
  // Prime Video: 2347x880, the people stand on the right
  const c = crop(2347, 880, 882, 496, [0.6, 0.4]);
  assert.ok(Math.abs(c.w / c.h - 882 / 496) < 1e-6);
  assert.strictEqual(c.h, 880);
  assert.ok(Math.abs(c.x + c.w / 2 - 0.6 * 2347) < 1e-6);
  const edge = crop(2347, 880, 882, 496, [0.9, 0.4]);      // as close to the focus as the edge allows
  assert.ok(Math.abs(edge.x + edge.w - 2347) < 1e-6);
});

test('the cut never leaves the still', () => {
  for (const focus of [[0, 0], [1, 1], [0.95, 0.5], null]) {
    for (const [w, h] of [[2347, 880], [1920, 1080], [600, 900]]) {
      const c = crop(w, h, 384, 216, focus);
      assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= w + 1e-6 && c.y + c.h <= h + 1e-6, JSON.stringify([focus, w, h, c]));
    }
  }
});

test('title logos look equally big, whatever their shape', () => {
  const max = { w: 560, h: 130, area: 34000 };
  const square = logoSize(500, 500, max), line = logoSize(867, 46, max), normal = logoSize(900, 300, max);
  assert.ok(square.h <= 130 && Math.abs(square.w - square.h) < 1);
  assert.strictEqual(Math.round(line.w), 560);
  assert.ok(Math.abs(normal.w * normal.h - 34000) < 1, 'the usual logo gets the usual area');
  for (const s of [square, line, normal]) assert.ok(s.w <= 560.01 && s.h <= 130.01);
});

test('a small logo is not blown up more than twice', () => {
  const s = logoSize(80, 40, { w: 560, h: 130, area: 34000 });
  assert.deepStrictEqual([s.w, s.h], [160, 80]);
});

const width = t => t.length * 10;      // ten px per letter

test('a title breaks between words and stays within its lines', () => {
  assert.deepStrictEqual(lines('Slow Horses', width, 200, 2), ['Slow Horses']);
  assert.deepStrictEqual(lines('Slow Horses', width, 80, 2), ['Slow', 'Horses']);
  assert.deepStrictEqual(lines('Der Herr der Ringe', width, 100, 2), ['Der Herr', 'der Ringe']);
});

test('a title that is too long ends with an ellipsis', () => {
  const l = lines('Der Herr der Ringe: Die Rückkehr des Königs', width, 100, 2);
  assert.strictEqual(l.length, 2);
  assert.ok(l[1].endsWith('…') && l.every(x => width(x) <= 100), l.join('|'));
  const word = lines('Donaudampfschifffahrt', width, 100, 2);
  assert.ok(word.every(x => width(x) <= 100) && word[word.length - 1].endsWith('…'), word.join('|'));
});

test('a text that is too long ends with its last whole sentence', () => {
  assert.strictEqual(studio.brief('Kurz und gut.', width, 200, 2), 'Kurz und gut.');
  assert.strictEqual(studio.brief('Ein erster Satz. Ein zweiter, der nicht mehr hineinpasst.', width, 200, 2), 'Ein erster Satz.');
  assert.strictEqual(studio.brief('Dr. No jagt den Kapitän um die ganze weite Welt.', width, 200, 2), 'Dr. No jagt den Kapitän um die…');       // "Dr." is no sentence
});

test('a text without a sentence that fits is cut between two words', () => {
  const t = studio.brief('Patsy und John trauern um ihre Tochter, während andere ermitteln', width, 200, 2);
  assert.strictEqual(t, 'Patsy und John trauern um ihre…');
  assert.deepStrictEqual(studio.lines(t, width, 200, 2).join(' '), t);      // and really fits
});

test('the tone beside a cover is its main colour, dark', () => {
  const px = (...parts) => Uint8ClampedArray.from(parts.flatMap(([n, ...c]) => Array.from({ length: n }, () => [...c, 255]).flat()));
  const [r, g, b] = studio.tone(px([60, 200, 40, 120], [40, 250, 160, 50], [100, 20, 18, 22]));
  assert.ok(r > g * 1.8 && b > g * 1.2 && r > b, 'magenta stays magenta, not a mix with the orange: ' + [r, g, b]);
  const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  assert.ok(light > 0.15 && light < 0.2, 'dark enough for white letters, but still a colour: ' + light);
  const grey = studio.tone(px([100, 128, 128, 128], [100, 230, 230, 230]));
  assert.ok(Math.max(...grey) - Math.min(...grey) < 6, 'a black and white cover stays grey: ' + grey);
});
