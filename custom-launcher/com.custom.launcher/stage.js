/* The stage: one large picture behind the billboard for whatever is focused (scenes/*.webp).
 *
 * Most pictures are not coloured. Their red, green and blue channel are three separate lights, mixed here with
 * three colours: an app's palette, the real colour of a lamp, one colour per lamp of a room. The others (weather,
 * glass) are used as they are. How the pictures are made: tools/scenes/.
 *
 * Rules that keep the TV fast (see README): the picture is one opaque layer that never moves together with the
 * cards. It changes once the focus rests and cross-fades by opacity only. Decoding and mixing run in a worker, so
 * the remote never waits for a picture. At rest a single canvas is left; the other one gives its memory back.
 */
window.createStage = host => {
  'use strict';
  const W = 1920, H = 800;
  const FADE = { duration: 620, easing: 'cubic-bezier(.25, .7, .25, 1)' };
  const AS_IS = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];

  const sent = new Set();                // pictures the mixer already has
  let spare = null;                      // buffer of the last picture, used again for the next one

  /* ---- decoding and mixing: runs in the worker (as source text) and, should there be none, in the page ---- */
  function createMixer(W, H) {
    const files = new Map();             // name -> bytes of the .webp (all of them together: about 2 MB)
    let name = '', src = null;           // the picture decoded last (6 MB)
    const noise = new Uint8Array(65536);
    for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 256;

    async function open(scene, bytes) {
      if (bytes) files.set(scene, bytes);
      if (scene === name) return;
      name = '';
      const bmp = await createImageBitmap(new Blob([files.get(scene)]), { colorSpaceConversion: 'none' });
      const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
      const ctx = c.getContext('2d', { alpha: false, willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, W, H);
      bmp.close();
      src = ctx.getImageData(0, 0, W, H).data;
      c.width = 1; c.height = 1;
      name = scene;
    }

    // out = R² * c1 + G² * c2 + B² * c3. The files hold square roots, so the dark parts have enough steps.
    // Noise below one step of the 8 bit result, added before it is cut off, hides the bands an OLED shows in dark
    // gradients; a black pixel stays exactly black.
    function mix(colors, out) {
      const table = (light, channel) => {
        const t = new Uint16Array(257);
        for (let i = 3; i < 257; i++) t[i] = Math.min(65279, i * i / 65025 * colors[light][channel] * 256);
        return t;
      };
      const r1 = table(0, 0), g1 = table(0, 1), b1 = table(0, 2), r2 = table(1, 0), g2 = table(1, 1), b2 = table(1, 2), r3 = table(2, 0), g3 = table(2, 1), b3 = table(2, 2);
      for (let y = 0, i = 0; y < H; y++) {
        let q = Math.random() * 65536 | 0;
        for (const end = i + W * 4; i < end; i += 4) {
          let a = src[i], b = src[i + 1], c = src[i + 2];
          out[i + 3] = 255;
          if (a + b + c < 6) { out[i] = out[i + 1] = out[i + 2] = 0; continue; }
          q = (q + 4) & 65535;
          const n = noise[q];            // three random bits also blur the steps of the file itself
          a += n & 1; b += (n >> 1) & 1; c += (n >> 2) & 1;
          out[i] = (r1[a] + r2[b] + r3[c] + noise[(q + 1) & 65535]) >> 8;
          out[i + 1] = (g1[a] + g2[b] + g3[c] + noise[(q + 2) & 65535]) >> 8;
          out[i + 2] = (b1[a] + b2[b] + b3[c] + noise[(q + 3) & 65535]) >> 8;
        }
      }
    }

    return async job => {
      if (!job.scene) { name = ''; src = null; return null; }        // the launcher went into the background
      const t0 = performance.now();
      await open(job.scene, job.bytes);
      if (!job.colors) return null;
      const t1 = performance.now(), out = new Uint8ClampedArray(job.spare || W * H * 4);
      mix(job.colors, out);
      return { out, decode: Math.round(t1 - t0), mix: Math.round(performance.now() - t1) };
    };
  }

  let worker = null, mixer = null;
  let giveUp = () => {};                 // rejects the job the worker is busy with
  function noWorker() {                  // it could not start or does not answer: mix in the page from now on
    if (worker) worker.terminate();
    worker = null;
    sent.clear();
    giveUp(new Error('no worker'));
  }
  try {
    const code = 'const run = (' + createMixer + ')(' + W + ', ' + H + ');' +
      'onmessage = e => run(e.data).then(r => postMessage(r, r ? [r.out.buffer] : []), err => postMessage({ error: String(err) }));';
    worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    worker.onerror = noWorker;
  } catch (e) { /* mixed in the page instead */ }

  function bytesOf(name) {               // fetch() does not read file:// URLs, XMLHttpRequest does
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.responseType = 'arraybuffer';
      xhr.onload = () => (xhr.response && xhr.response.byteLength ? resolve(xhr.response) : reject(new Error('empty picture ' + name)));
      xhr.onerror = () => reject(new Error('cannot load picture ' + name));
      xhr.open('GET', 'scenes/' + name + '.webp');
      xhr.send();
    });
  }

  function send(job) {
    if (!worker) { mixer = mixer || createMixer(W, H); return mixer(job); }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(noWorker, 5000);
      giveUp = reject;
      worker.onmessage = e => { clearTimeout(timer); if (e.data && e.data.error) reject(new Error(e.data.error)); else resolve(e.data); };
      worker.postMessage(job, [job.bytes, job.spare].filter(Boolean));
    });
  }

  async function make(scene, colors) {
    const bytes = scene && !sent.has(scene) ? await bytesOf(scene) : null;
    const job = { scene, colors, bytes, spare: colors ? spare : null };
    if (colors) spare = null;
    const made = await send(job);
    if (bytes) sent.add(scene);
    return made;
  }

  // One job at a time. Only the latest wish waits for its turn, wishes in between are dropped (they resolve undefined).
  let busy = false, waiting = null;
  function ask(scene, colors) {
    return new Promise(resolve => {
      if (waiting) waiting.resolve();
      waiting = { scene, colors, resolve };
      if (!busy) work();
    });
  }
  async function work() {
    busy = true;
    while (waiting) {
      const job = waiting;
      waiting = null;
      const had = worker;
      let made = null;
      try { made = await make(job.scene, job.colors); } catch (e) {
        if (had && !worker) made = await make(job.scene, job.colors).catch(() => null);   // the worker just gave up
      }
      job.resolve(made);                 // null: no picture, black
    }
    busy = false;
  }

  /* ---- on screen ---- */
  function newCanvas() {
    const c = document.createElement('canvas');
    c.className = 'stage-layer';
    c.width = 1; c.height = 1;
    host.appendChild(c);
    return c;
  }
  const layers = [newCanvas(), newCanvas()];
  let top = 0;                           // index of the canvas on screen
  let shown = '', wanted = '';           // specs as strings
  let fade = null;

  function paint(c, made) {
    const t0 = performance.now();
    if (c.width !== W) { c.width = W; c.height = H; }
    const ctx = c.getContext('2d', { alpha: false });
    if (made) ctx.putImageData(new ImageData(made.out, W, H), 0, 0);
    else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
    api.times = { decode: made ? made.decode : 0, mix: made ? made.mix : 0, paint: Math.round((performance.now() - t0) * 10) / 10, worker: !!worker };
  }

  function finish() {                    // end of a cross-fade (or no fade at all): one canvas stays
    if (fade) { const f = fade; fade = null; f.onfinish = null; f.cancel(); }
    const back = layers[1 - top];
    layers[top].style.visibility = '';
    layers[top].style.zIndex = '';
    back.style.visibility = 'hidden';
    if (back.width !== 1) { back.width = 1; back.height = 1; }
  }

  function present(made, animate) {
    if (fade) finish();
    if (!animate || api.lite) {
      paint(layers[top], made);
      finish();
      return;
    }
    const next = layers[1 - top], prev = layers[top];
    paint(next, made);
    next.style.visibility = '';
    next.style.zIndex = '1';
    prev.style.zIndex = '0';
    top = 1 - top;
    fade = next.animate([{ opacity: 0, transform: 'scale(1.03)' }, { opacity: 1, transform: 'none' }], FADE);
    fade.onfinish = finish;
  }

  // Change the picture. spec: { scene, colors: [[r,g,b] x3] | null }. animate: true cross-fades, false repaints in
  // place (a slider that is being moved). hold: a promise; the picture is mixed meanwhile but not shown before.
  // Resolves once it is on screen (true) or something else came first (false).
  function show(spec, animate, hold) {
    const key = JSON.stringify(spec);
    wanted = key;
    if (key === shown) return Promise.resolve(hold).then(() => false);
    return Promise.all([ask(spec.scene, spec.colors || AS_IS), hold]).then(([made]) => {
      const now = made !== undefined && wanted === key && shown !== key;
      if (now) { shown = key; present(made, animate); }
      if (made) spare = made.out.buffer;
      return now;
    });
  }

  // an app is in front: give back what is only needed for the next change
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    if (spare && spare.transfer) spare.transfer(0);
    spare = null;
    if (!waiting && !busy) ask('', null);
  });

  const api = {
    show,
    prepare: scene => { ask(scene, null); },                      // on focus: decoded by the time the text changes
    hurry: () => { if (fade) fade.updatePlaybackRate(5); },       // a key while fading: cards and a large fade must not run together
    get shown() { return shown ? JSON.parse(shown) : null; },
    lite: false,
    times: null                                                   // ms of the last picture: decode and mix (worker), paint (page)
  };
  return api;
};
