/* Puts the pictures on the cards together: the still of a film or a photo cut to 16:9, a dark foot, the lettering of
 * the title (or its name in type) and the icon of the app. A song shows its cover on a calm tone of its own colours.
 * What comes out is one finished bitmap with round corners, so on screen a card is a single picture.
 *
 * Decoding and drawing run in a worker: the remote never waits for a picture. Without a worker the page does it.
 */
(root => {
  'use strict';

  /* ---------- runs in the worker (as source text) or in the page ---------- */
  function createStudio() {
    const FONT = '"Google Sans Flex", "LG Smart UI", "Segoe UI", sans-serif';
    const canvas = (w, h) => (typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }));

    // the part of a bw x bh picture that fills W x H, as close around the focus as the edges allow
    function crop(bw, bh, W, H, focus) {
      const k = Math.min(bw / W, bh / H), w = W * k, h = H * k, [fx, fy] = focus || [0.5, 0.5];
      const inside = (c, size, all) => Math.max(0, Math.min(all - size, c * all - size / 2));
      return { x: inside(fx, w, bw), y: inside(fy, h, bh), w, h };
    }

    // letterings come in every shape: give them the same area, within the limits
    function logoSize(w, h, max) {
      const k = Math.min(Math.sqrt(max.area / (w * h)), max.w / w, max.h / h, 2);
      return { w: w * k, h: h * k };
    }

    // break a title into at most `most` lines; what does not fit ends with an ellipsis
    function lines(text, width, room, most) {
      // whole words go first, letters only when a single word is left
      const cut = t => {
        while (t.length > 1 && width(t + '…') > room) t = t.includes(' ') ? t.slice(0, t.lastIndexOf(' ')) : t.slice(0, -1);
        return t.replace(/[\s:;,–-]+$/, '') + '…';
      };
      const out = [];
      let line = '';
      const words = text.split(/\s+/).filter(Boolean);
      for (let i = 0; i < words.length; i++) {
        const next = line ? line + ' ' + words[i] : words[i];
        if (width(next) <= room) { line = next; continue; }
        if (line) out.push(line);
        line = words[i];
        if (out.length === most || width(line) > room) {
          const rest = words.slice(i).join(' ');
          if (out.length === most) out[most - 1] = cut(out[most - 1] + ' ' + rest); else out.push(cut(rest));
          return out;
        }
      }
      if (line) out.push(line);
      return out;
    }

    // A description in at most `most` lines: all of it, or the sentences that fit, or cut between two words.
    function brief(text, width, room, most) {
      const fits = t => { const l = lines(t, width, room, most); return l.length && !l[l.length - 1].endsWith('…') ? t : ''; };
      const all = text.trim().replace(/\s+/g, ' ');
      if (fits(all)) return all;
      let best = '';
      for (const m of all.matchAll(/[.!?](?=\s+[A-ZÄÖÜ„"0-9])/g)) {
        const head = all.slice(0, m.index + 1);
        if (head.length > 14 && !/(^|\s)(Dr|Mr|Mrs|Ms|Nr|St|Jr|Sr|Prof|ca|bzw|[A-Za-zÄÖÜ]|\d+)\.$/.test(head) && fits(head)) best = head;
      }
      return best || lines(all, width, room, most).join(' ');
    }

    const lum = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    function pixels(bmp, most) {
      const k = Math.min(1, most / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      const x = canvas(w, h).getContext('2d', { willReadFrequently: true });
      x.drawImage(bmp, 0, 0, w, h);
      return { k, w, h, data: x.getImageData(0, 0, w, h).data };
    }

    // The lettering without its empty border. Dark letters would drown in the dark foot: they are drawn in white.
    // null: it is not a lettering, or cannot be made readable; then the name is set in type.
    async function lettering(blob) {
      const bmp = await createImageBitmap(blob), p = pixels(bmp, 320);
      let x0 = p.w, y0 = p.h, x1 = -1, y1 = -1, ink = 0, sum = 0, light = 0;
      for (let y = 0, i = 0; y < p.h; y++) {
        for (let x = 0; x < p.w; x++, i += 4) {
          if (p.data[i + 3] < 40) continue;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          const l = lum(p.data[i], p.data[i + 1], p.data[i + 2]);
          ink++; sum += l;
          if (l > 0.5) light++;
        }
      }
      if (x1 < 0 || ink > p.w * p.h * 0.94) return null;
      const dark = sum / ink < 0.24;
      if (dark && light / ink > 0.04) return null;
      const x = Math.max(0, (x0 - 1) / p.k), y = Math.max(0, (y0 - 1) / p.k);
      return { bmp, dark, x, y, w: Math.min(bmp.width - x, (x1 - x0 + 3) / p.k), h: Math.min(bmp.height - y, (y1 - y0 + 3) / p.k) };
    }

    // The main colour of a cover, dark enough for white letters. The most frequent hue counts, not the mean of all
    // (which is brown for most covers). data: RGBA; returns [r, g, b].
    function tone(data) {
      const N = 24, bins = Array.from({ length: N }, () => [0, 0, 0, 0]), mean = [0, 0, 0], count = data.length / 4;
      let colour = 0;
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]], max = Math.max(r, g, b), c = max - Math.min(r, g, b);
        mean[0] += r / count; mean[1] += g / count; mean[2] += b / count;
        if (c < 12) continue;
        const hue = (max === r ? (g - b) / c + 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4) % 6, bin = bins[Math.floor(hue / 6 * N) % N], w = c / 255;
        colour += w;
        bin[0] += w; bin[1] += r * w; bin[2] += g * w; bin[3] += b * w;
      }
      let base = mean, best = 0;
      if (colour / count > 0.03) {
        for (let k = 0; k < N; k++) {
          const near = [bins[(k + N - 1) % N], bins[k], bins[(k + 1) % N]], w = near[0][0] + 1.5 * near[1][0] + near[2][0];
          if (w > best) { best = w; base = [1, 2, 3].map(j => near.reduce((s, x) => s + x[j], 0) / near.reduce((s, x) => s + x[0], 0)); }
        }
      }
      const mid = (Math.max(...base) + Math.min(...base)) / 2, soft = base.map(v => v + (mid - v) * 0.15);
      const k = Math.min(0.17 / Math.max(0.01, lum(...soft)), 116 / Math.max(1, ...soft));
      return soft.map(v => Math.round(v * k));
    }

    function type(x, text, o) {               // o: { x, bottom, size, lead, weight, room, most, color }; returns the height used
      x.font = o.weight + ' ' + o.size + 'px ' + FONT;
      x.letterSpacing = (o.size > 30 ? -0.012 * o.size : 0).toFixed(2) + 'px';
      x.fillStyle = o.color || '#fff';
      x.textBaseline = 'alphabetic';
      const l = lines(text, t => x.measureText(t).width, o.room, o.most);
      l.forEach((t, i) => x.fillText(t, o.x, o.bottom - (l.length - 1 - i) * o.lead));
      return l.length * o.lead;
    }

    function foot(x, W, H) {                  // the picture gets dark towards the bottom, without a visible edge
      const g = x.createLinearGradient(0, H, 0, H * 0.32);
      for (let i = 0; i <= 10; i++) { const t = i / 10; g.addColorStop(t, 'rgba(0,0,0,' + (0.86 * (1 - t) * (1 - t) * (1 + 0.7 * t)).toFixed(3) + ')'); }
      x.fillStyle = g;
      x.fillRect(0, 0, W, H);
    }

    async function badge(x, icon, left, top, size) {
      const bmp = await createImageBitmap(icon.image), s = size * icon.fit;
      x.save();
      x.beginPath();
      x.roundRect(left, top, size, size, size * 0.23);
      x.clip();
      x.fillStyle = 'rgb(' + icon.color.map(Math.round).join(',') + ')';
      x.fillRect(left, top, size, size);
      x.drawImage(bmp, left + (size - s) / 2, top + (size - s) / 2, s, s);
      x.restore();
      bmp.close();
    }

    // job: { W, H, px, radius, title } and { still, focus, logo, icon } or { cover, artist, icon }
    async function paint(job) {
      const { W, H, px } = job, big = H > 300, s = big ? H / 496 : 1;
      const main = await createImageBitmap(job.still || job.cover);
      const letters = job.logo ? await lettering(job.logo).catch(() => null) : null;
      const c = canvas(Math.round(W * px), Math.round(H * px)), x = c.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.scale(px, px);
      x.beginPath();
      x.roundRect(0, 0, W, H, job.radius);
      x.clip();
      const pad = big ? 34 * s : 16, low = big ? 34 * s : 17;
      if (job.cover) {
        x.fillStyle = 'rgb(' + tone(pixels(main, 48).data).join(',') + ')';
        x.fillRect(0, 0, W, H);
        const cut = crop(main.width, main.height, H, H);
        x.drawImage(main, cut.x, cut.y, cut.w, cut.h, W - H, 0, H, H);
        const room = W - H - pad - (big ? 28 * s : 12);
        const artist = job.artist ? type(x, job.artist, { x: pad, bottom: H - low, size: big ? 25 * s : 16, lead: big ? 31 * s : 20, weight: 440, room, most: 2, color: 'rgba(255,255,255,.72)' }) : 0;
        const sizes = big ? [42, 36, 31] : [21, 18];
        const fits = sizes.find(v => { x.font = '600 ' + v * s + 'px ' + FONT; return !lines(job.title, t => x.measureText(t).width, room, 3).some(l => l.endsWith('…')); }) || sizes[sizes.length - 1];
        type(x, job.title, { x: pad, bottom: H - low - artist - (big ? 6 * s : 2), size: fits * s, lead: fits * s * 1.14, weight: 600, room, most: 3 });
        if (job.icon && big) await badge(x, job.icon, pad, pad, 52 * s);
      } else {
        const cut = crop(main.width, main.height, W, H, job.focus);
        x.drawImage(main, cut.x, cut.y, cut.w, cut.h, 0, 0, W, H);
        foot(x, W, H);
        if (letters) {
          const size = logoSize(letters.w, letters.h, big ? { w: 520 * s, h: 128 * s, area: 34000 * s * s } : { w: 230, h: 60, area: 8000 });
          const part = canvas(Math.ceil(size.w * px), Math.ceil(size.h * px)), y = part.getContext('2d');
          y.imageSmoothingQuality = 'high';
          y.drawImage(letters.bmp, letters.x, letters.y, letters.w, letters.h, 0, 0, part.width, part.height);
          if (letters.dark) { y.globalCompositeOperation = 'source-in'; y.fillStyle = '#fff'; y.fillRect(0, 0, part.width, part.height); }
          x.drawImage(part, pad, H - low - size.h, size.w, size.h);
          letters.bmp.close();
        } else if (job.title) {
          type(x, job.title, { x: pad, bottom: H - low - (big ? 3 * s : 1), size: big ? 50 * s : 25, lead: big ? 54 * s : 28, weight: 600, room: big ? 620 * s : 260, most: 2 });
        }
        if (job.icon && big) await badge(x, job.icon, W - pad - 58 * s, H - low - 58 * s, 58 * s);
      }
      main.close();
      return c.transferToImageBitmap ? c.transferToImageBitmap() : createImageBitmap(c);
    }

    return { crop, logoSize, lines, brief, tone, paint };
  }

  /* ---------- the page's side ---------- */
  const isLocal = url => !/^(https?|data|blob):/.test(url);
  // a file as a blob; null if it cannot be had. fetch() does not read file:// URLs, XMLHttpRequest does.
  function load(url, ms) {
    if (!isLocal(url) && typeof AbortController === 'function') {
      const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), ms || 8000);
      return fetch(url, { signal: ctrl.signal }).then(r => (r.ok ? r.blob() : null)).then(b => (b && b.size ? b : null)).catch(() => null).finally(() => clearTimeout(timer));
    }
    return new Promise(resolve => {
      const xhr = new XMLHttpRequest();
      xhr.responseType = 'blob';
      xhr.onload = () => resolve(xhr.response && xhr.response.size ? xhr.response : null);
      xhr.onerror = () => resolve(null);
      xhr.open('GET', url);
      xhr.send();
    });
  }

  // fonts: [{ url, range }], the page's own font for titles without a lettering
  function createPictures(fonts) {
    let worker = null, here = null, ready = null, giveUp = () => {};
    const api = { paint, load, times: null, get worker() { return !!worker; } };

    function noWorker() {                    // it could not start or does not answer: draw in the page from now on
      if (worker) worker.terminate();
      worker = null;
      giveUp(new Error('no worker'));
    }
    function begin() {
      const code = 'const studio = (' + createStudio + ')();' +
        'onmessage = async e => { try {' +
        ' if (e.data.fonts) { for (const f of e.data.fonts) { const face = new FontFace("Google Sans Flex", f.bytes, { weight: "1 1000", unicodeRange: f.range }); self.fonts.add(await face.load()); } postMessage({}); return; }' +
        ' const t = performance.now(), bitmap = await studio.paint(e.data); postMessage({ bitmap, ms: Math.round(performance.now() - t) }, [bitmap]);' +
        '} catch (err) { postMessage({ error: String(err) }); } };';
      try {
        worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
        worker.onerror = noWorker;
      } catch (e) { return Promise.resolve(); }
      return Promise.all(fonts.map(f => load(f.url).then(b => b && b.arrayBuffer()).then(bytes => bytes && { bytes, range: f.range })))
        .then(list => ask({ fonts: list.filter(Boolean) })).catch(() => {});
    }
    function ask(message) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(noWorker, 9000);
        giveUp = err => { clearTimeout(timer); reject(err); };
        worker.onmessage = e => { clearTimeout(timer); if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data); };
        worker.postMessage(message);
      });
    }

    // one after the other; resolves to a bitmap, or null if the picture cannot be made
    let queue = Promise.resolve();
    function paint(job) {
      ready = ready || begin();
      const done = queue.then(() => ready).then(async () => {
        if (worker) {
          try { const made = await ask(job); api.times = { ms: made.ms, worker: true }; return made.bitmap; } catch (e) { if (worker) return null; }
        }
        here = here || createStudio();
        const t = performance.now(), bitmap = await here.paint(job);
        api.times = { ms: Math.round(performance.now() - t), worker: false };
        return bitmap;
      }).catch(() => null);
      queue = done;
      return done;
    }
    return api;
  }

  const Pictures = { studio: createStudio(), createPictures, load };
  if (typeof module === 'object') module.exports = Pictures; else root.Pictures = Pictures;
})(typeof window === 'object' ? window : globalThis);
