#!/usr/bin/env node
// Renders the pictures behind the billboard (com.custom.launcher/scenes/*.webp) from the shaders in this folder.
// Only needed when a shader changes: the finished pictures are in the repo. Needs a Chromium-like browser, nothing else.
//
//   node --experimental-websocket render.js [--png <dir>] [name ...]      (no name = all, see scenes.json)
//
// "light" pictures are not coloured: their red, green and blue channel are three separate lights. The launcher
// mixes them with the colours of the focused app or lamp (stage.js). "colour" pictures are used as they are.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { findBrowser, rootFlags } = require('../browser');

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'scenes.json'), 'utf8'));
const out = path.join(__dirname, '..', '..', 'com.custom.launcher', 'scenes');
const args = process.argv.slice(2);
let png = null;
if (args[0] === '--png') { args.shift(); png = args.shift(); fs.mkdirSync(png, { recursive: true }); }
const all = Object.assign({}, cfg.light, cfg.colour);
const names = args.length ? args : Object.keys(all);
for (const n of names) if (!all[n]) { console.error('unknown picture ' + n); process.exit(2); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = 9900 + (process.pid % 500);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scenes-'));
const child = spawn(findBrowser(), ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run',
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'].concat(rootFlags(), ['about:blank']), { stdio: 'ignore' });
function quit(code) {
  try { child.kill(); } catch (e) { /* ignore */ }
  setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ } process.exit(code); }, 300);
}

// runs in the page: draw one picture in small tiles (a long draw call would trip the GPU watchdog)
async function draw(source, W, H, values, quality) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const gl = c.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false });
  if (!gl) throw new Error('no WebGL2');
  const prog = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, '#version 300 es\nin vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'], [gl.FRAGMENT_SHADER, source]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, text); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(prog, s);
  }
  gl.linkProgram(prog);
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(gl.getAttribLocation(prog, 'p'), 2, gl.FLOAT, false, 0, 0);
  gl.uniform2f(gl.getUniformLocation(prog, 'R'), W, H);
  for (const k in values) { const l = gl.getUniformLocation(prog, k); if (l) gl.uniform1f(l, values[k]); }
  gl.enable(gl.SCISSOR_TEST);
  const T = 160;
  for (let y = 0; y < H; y += T) {
    for (let x = 0; x < W; x += T) { gl.scissor(x, y, T, T); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.finish(); await new Promise(r => setTimeout(r)); }
  }
  const url = type => c.toDataURL(type, quality).split(',')[1];
  return { webp: url('image/webp'), png: url('image/png') };
}

(async () => {
  let page = null;
  for (let i = 0; i < 100 && !page; i++) {
    try { page = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(p => p.type === 'page'); } catch (e) { /* not up yet */ }
    if (!page) await sleep(150);
  }
  if (!page) throw new Error('browser did not start');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('websocket failed')); });
  let id = 0; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const evaluate = expression => new Promise((resolve, reject) => {
    pending.set(++id, m => {
      const bad = m.error || m.result.exceptionDetails;
      if (bad) reject(new Error(m.error ? m.error.message : (bad.exception && bad.exception.description) || bad.text)); else resolve(m.result.result.value);
    });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  const common = fs.readFileSync(path.join(__dirname, 'common.glsl'), 'utf8');
  fs.mkdirSync(out, { recursive: true });
  for (const n of names) {
    const t0 = Date.now(), v = all[n];
    const source = '#version 300 es\nprecision highp float;\n' + common + fs.readFileSync(path.join(__dirname, (v.shader || n) + '.glsl'), 'utf8');
    const r = await evaluate('(' + draw + ')(' + [source, cfg.size[0], cfg.size[1], v, v.quality || cfg.quality].map(x => JSON.stringify(x)).join(',') + ')');
    const file = path.join(out, n + '.webp');
    fs.writeFileSync(file, Buffer.from(r.webp, 'base64'));
    if (png) fs.writeFileSync(path.join(png, n + '.png'), Buffer.from(r.png, 'base64'));
    console.log(n.padEnd(14) + Math.round(fs.statSync(file).size / 1024) + ' KB  ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  }
  quit(0);
})().catch(e => { console.error('render: ' + e.message); quit(1); });
