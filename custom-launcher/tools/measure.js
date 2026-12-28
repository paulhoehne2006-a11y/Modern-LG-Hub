// How smooth is the hub on the TV? Bring it to the front, then:
//
//   tools/cdp.sh --timeout 120000 evalfile tools/measure.js
//
// Walks through the rows by itself for about 30 s and prints the frame times in ms. It only uses the arrow keys and
// Back, so no app is started and no lamp is switched. Works with older versions too: run it before and after an update.
//   fast   a key every 110 ms, like a held arrow key
//   calm   a key every 1.1 s, so every card opens completely and its texts and pictures have time to change
//   picture (4.0.0 and later)   ms: the longest time one picture for a card took, worker: made beside the page (true) or in it
(async () => {
  'use strict';
  const hub = window.__launcher;
  if (!hub || document.hidden) return 'Der Hub ist nicht vorne.';
  const CODES = { L: 37, U: 38, R: 39, D: 40, B: 461 };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  function press(name) {
    for (const type of ['keydown', 'keyup']) {
      const e = new KeyboardEvent(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'keyCode', { value: CODES[name] });
      document.dispatchEvent(e);
    }
  }

  let frames = [], last = 0, running = true;
  requestAnimationFrame(function step(t) {
    if (last) frames.push(t - last);
    last = t;
    if (running) requestAnimationFrame(step);
  });
  const round = v => Math.round(v * 10) / 10;
  function summary() {
    const l = frames.slice().sort((a, b) => a - b), at = p => round(l[Math.min(l.length - 1, Math.floor(l.length * p))] || 0);
    return { frames: l.length, median: at(0.5), p95: at(0.95), p99: at(0.99), worst: at(1), over25: l.filter(d => d > 25).length, over50: l.filter(d => d > 50).length };
  }
  async function walk(keys, gap, each) {
    press('B');
    await sleep(1500);
    frames = [];
    for (const k of keys) { press(k); await sleep(gap); if (each) each(); }
    await sleep(700);
    return summary();
  }

  const version = await new Promise(resolve => {
    const xhr = new XMLHttpRequest();
    xhr.onload = () => { try { resolve(JSON.parse(xhr.responseText).version); } catch (e) { resolve('?'); } };
    xhr.onerror = () => resolve('?');
    xhr.open('GET', 'appinfo.json');
    xhr.send();
  });
  const picture = { ms: 0, worker: null };
  const fast = await walk('RRRRRRLLLLLLDRRRRRRLLLLDDRRRRRDLLLUUUURRDDDDDUUUUU', 110);
  const calm = await walk('RRRRDRRRDDRRDLUUU', 1100, () => {
    const p = hub.frames && hub.frames.picture;
    if (!p) return;
    picture.ms = Math.max(picture.ms, p.ms);
    picture.worker = p.worker;
  });
  running = false;
  press('B');
  const heap = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
  return { version, fast, calm, picture: hub.frames ? picture : 'nicht in dieser Version',
    font: getComputedStyle(document.body).fontFamily.split(',')[0] + ' ' + [...document.fonts].filter(f => f.status === 'loaded').length + ' geladen', heapMB: heap };
})()
